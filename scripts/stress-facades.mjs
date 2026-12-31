import { chromium } from "playwright";
import { createHash } from "node:crypto";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";

const OUT = process.env.SKYLINE_STRESS_OUT ?? "/opt/cursor/artifacts";
mkdirSync(OUT, { recursive: true });

const VIEWS = ["balcony-diagrid", "waterfront-condos", "rooftop-detail"];
const TOGGLES = 6;
const SOURCE_FILES = [
  "/workspace/src/fx/skyline/facades.ts",
  "/workspace/src/fx/skyline/env.ts",
  "/workspace/src/fx/skyline/massing.ts",
  "/workspace/src/fx/skyline/index.ts",
];

function fileMtime(path) {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

function sourceMtime() {
  return Math.max(...SOURCE_FILES.map(fileMtime));
}

function distMtime() {
  return Math.max(fileMtime("/workspace/dist/index.html"), fileMtime("/workspace/dist/assets"));
}

async function probe(url) {
  try {
    const response = await fetch(url, { redirect: "manual" });
    return response.ok || response.status === 304;
  } catch {
    return false;
  }
}

async function choosePreview() {
  const src = sourceMtime();
  const dist = distMtime();
  const staleDist = dist > 0 && src > dist + 500;
  const viteUp = await probe("http://127.0.0.1:5173/");
  const previewUp = await probe("http://127.0.0.1:4173/");
  let url = null;
  let stale = false;
  let reason = "";
  if (previewUp && !staleDist) {
    url = "http://127.0.0.1:4173/";
    reason = "using preview on 4173; dist is not older than facade sources";
  } else if (viteUp) {
    url = "http://127.0.0.1:5173/";
    stale = staleDist;
    reason = staleDist
      ? "4173 preview dist is older than facade sources; using Vite on 5173"
      : previewUp
        ? "using Vite on 5173"
        : "4173 preview is down; using Vite on 5173";
  } else if (previewUp) {
    url = "http://127.0.0.1:4173/";
    stale = staleDist;
    reason = staleDist
      ? "4173 preview is serving a stale build older than facade sources"
      : "using preview on 4173";
  }
  return { url, stale, reason, sourceMtime: src, distMtime: dist, viteUp, previewUp, staleDist };
}

function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function finiteStats(stats) {
  return stats && finiteNumber(stats.calls) && finiteNumber(stats.triangles);
}

function decodePng(buffer) {
  if (buffer[0] !== 137 || buffer[1] !== 80 || buffer[2] !== 78 || buffer[3] !== 71) {
    throw new Error("screenshot is not a PNG");
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat = [];
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`unsupported PNG format bitDepth=${bitDepth} colorType=${colorType}`);
  }
  const inflated = inflateSync(Buffer.concat(idat));
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const rgba = Buffer.alloc(width * height * 4);
  let src = 0;
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = inflated[src];
    src += 1;
    const row = Buffer.from(inflated.subarray(src, src + stride));
    src += stride;
    for (let i = 0; i < stride; i++) {
      const left = i >= bpp ? row[i - bpp] : 0;
      const up = prev[i];
      const upLeft = i >= bpp ? prev[i - bpp] : 0;
      if (filter === 1) row[i] = (row[i] + left) & 255;
      else if (filter === 2) row[i] = (row[i] + up) & 255;
      else if (filter === 3) row[i] = (row[i] + Math.floor((left + up) / 2)) & 255;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        const pr = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        row[i] = (row[i] + pr) & 255;
      } else if (filter !== 0) {
        throw new Error(`unsupported PNG filter ${filter}`);
      }
    }
    for (let x = 0; x < width; x++) {
      const di = (y * width + x) * 4;
      const si = x * bpp;
      rgba[di] = row[si];
      rgba[di + 1] = row[si + 1];
      rgba[di + 2] = row[si + 2];
      rgba[di + 3] = bpp === 4 ? row[si + 3] : 255;
    }
    prev = row;
  }
  return { width, height, data: rgba };
}

function meanAbsDiff(a, b) {
  if (!a || !b || a.width !== b.width || a.height !== b.height) {
    return { comparable: false, meanAbs: null, changedRatio: null };
  }
  let sum = 0;
  let changed = 0;
  const pixels = a.width * a.height;
  for (let i = 0; i < a.data.length; i += 4) {
    const dr = Math.abs(a.data[i] - b.data[i]);
    const dg = Math.abs(a.data[i + 1] - b.data[i + 1]);
    const db = Math.abs(a.data[i + 2] - b.data[i + 2]);
    const delta = (dr + dg + db) / 3;
    sum += delta;
    if (delta > 12) changed += 1;
  }
  return {
    comparable: true,
    meanAbs: sum / pixels,
    changedRatio: changed / pixels,
  };
}

const preview = await choosePreview();
const failures = [];
const pageErrors = [];
const log = [];
const shots = [];

if (!preview.url) {
  const report = {
    preview,
    failures: ["no running preview on 5173 or 4173"],
    pageErrors,
    log,
  };
  writeFileSync(join(OUT, "facades-stress-report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(1);
}

if (preview.stale) {
  failures.push(`preview stale: ${preview.reason}`);
}

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("pageerror", (error) => pageErrors.push(String(error)));
page.on("console", (msg) => {
  if (msg.type() === "error") pageErrors.push(msg.text());
});

await page.goto(`${preview.url}?facadeStress=${Date.now()}`, { waitUntil: "domcontentloaded", timeout: 120000 });
await page.waitForFunction(() => window.__RACE_TEST__?.ready === true && window.__fx?.skyline, null, { timeout: 120000 });
await page.evaluate(() => {
  window.__fx.skyline.setFlyover(false);
  window.__fx.skyline.setEnabled("viewpoints", true);
  window.__fx.skyline.setEnabled("facades", true);
  window.__RACE_TEST__.start("free-roam");
});
await page.waitForTimeout(900);
await page.evaluate(() => {
  document.getElementById("hud")?.style.setProperty("display", "none");
  document.getElementById("skyline-fx-panel")?.style.setProperty("display", "none");
});

async function hideHud() {
  await page.evaluate(() => {
    document.getElementById("hud")?.style.setProperty("display", "none");
    document.getElementById("skyline-fx-panel")?.style.setProperty("display", "none");
  });
}

async function waitFrame() {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function snapshot() {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const gl = canvas?.getContext("webgl2") || canvas?.getContext("webgl");
    const stats = window.__RACE_TEST__?.renderStats?.() ?? { calls: NaN, triangles: NaN };
    const graphics = window.__RACE_TEST__?.graphics?.() ?? null;
    const atmosphere = window.__RACE_TEST__?.atmosphere?.() ?? null;
    const skyline = window.__fx?.skyline;
    const skyStats = typeof skyline?.stats === "function" ? skyline.stats() : null;
    const pose = window.__RACE_TEST__?.cameraPose?.() ?? null;
    return {
      triangles: stats.triangles,
      calls: stats.calls,
      contextLost: gl ? gl.isContextLost() : true,
      quality: graphics?.quality ?? null,
      timeOfDay: atmosphere?.timeOfDay ?? null,
      weather: atmosphere?.weather ?? null,
      viewpoint: skyStats?.viewpoint ?? null,
      pose,
    };
  });
}

async function readMemory() {
  return page.evaluate(() => {
    const hook = window.__RACE_TEST__;
    const sky = window.__fx?.skyline;
    const canvas = document.querySelector("canvas");
    const gl = canvas && (canvas.getContext("webgl2") || canvas.getContext("webgl"));
    const renderer = canvas && (canvas.__renderer || canvas.renderer);
    const heap = performance.memory
      ? {
          usedJSHeapSize: performance.memory.usedJSHeapSize,
          totalJSHeapSize: performance.memory.totalJSHeapSize,
          jsHeapSizeLimit: performance.memory.jsHeapSizeLimit,
        }
      : null;
    let gpu = null;
    let source = "unavailable";
    if (renderer?.info?.memory) {
      gpu = {
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        programs: renderer.info.programs?.length ?? null,
      };
      source = "canvas renderer.info.memory";
    } else if (hook && (hook.memory || hook.rendererMemory || hook.info)) {
      gpu = hook.memory?.() ?? hook.rendererMemory?.() ?? hook.info?.() ?? null;
      source = "RACE_TEST hook";
    }
    const debug = gl?.getExtension?.("WEBGL_debug_renderer_info");
    return {
      available: gpu !== null,
      source,
      gpu,
      heap,
      hookKeys: hook ? Object.keys(hook) : [],
      skylineKeys: sky ? Object.keys(sky) : [],
      rendererName: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl?.getParameter?.(gl.RENDERER) ?? null,
      vendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : gl?.getParameter?.(gl.VENDOR) ?? null,
    };
  });
}

function record(step, stats) {
  const entry = { step, ...stats };
  log.push(entry);
  if (!finiteStats(stats)) failures.push(`non-finite render stats at ${step}: ${JSON.stringify({ calls: stats.calls, triangles: stats.triangles })}`);
  if (stats.contextLost) failures.push(`WebGL context lost at ${step}`);
  return entry;
}

async function settle(step) {
  await waitFrame();
  await page.waitForTimeout(280);
  const stats = await snapshot();
  return record(step, stats);
}

async function shot(name) {
  await hideHud();
  await waitFrame();
  const path = join(OUT, `facades-${name}.png`);
  const buffer = await page.screenshot({ path, timeout: 60000, animations: "disabled" });
  shots.push(path);
  return { path, buffer, hash: createHash("sha1").update(buffer).digest("hex") };
}

const memoryBefore = await readMemory();
record("boot", await snapshot());

for (const view of VIEWS) {
  for (const time of ["day", "night"]) {
    await page.evaluate(({ view, time }) => {
      window.__fx.skyline.setEnabled("viewpoints", true);
      window.__fx.skyline.setViewpoint(view);
      window.__RACE_TEST__.setTimeOfDay(time);
      window.__RACE_TEST__.setWeather("dry");
    }, { view, time });
    await page.waitForFunction((value) => window.__RACE_TEST__.atmosphere()?.timeOfDay === value, time);
    await settle(`${view}-${time}`);
    await shot(`${view}-${time}`);
  }
}

await page.evaluate(() => {
  window.__fx.skyline.setViewpoint("balcony-diagrid");
  window.__RACE_TEST__.setTimeOfDay("dusk");
});
await page.waitForFunction(() => window.__RACE_TEST__.atmosphere()?.timeOfDay === "dusk");
await settle("cycle-dusk");
await shot("cycle-dusk");

await page.evaluate(() => {
  window.__RACE_TEST__.setTimeOfDay("day");
  window.__RACE_TEST__.setWeather("rain");
});
await page.waitForTimeout(400);
await settle("cycle-rain");
await shot("cycle-rain");

await page.evaluate(() => window.__RACE_TEST__.setWeather("snow"));
await page.waitForTimeout(400);
await settle("cycle-snow");
await shot("cycle-snow");

await page.evaluate(() => window.__RACE_TEST__.setWeather("dry"));

for (const quality of ["low", "medium", "high"]) {
  await page.evaluate((value) => window.__RACE_TEST__.setGraphics(value), quality);
  await page.waitForFunction((value) => window.__RACE_TEST__.graphics().quality === value, quality);
  await page.waitForFunction(() => window.__fx?.skyline, null, { timeout: 60000 });
  await page.waitForTimeout(450);
  await hideHud();
  await page.evaluate(() => {
    window.__fx.skyline.setEnabled("viewpoints", true);
    window.__fx.skyline.setViewpoint("waterfront-condos");
    window.__RACE_TEST__.setTimeOfDay("day");
  });
  await settle(`quality-${quality}`);
  await shot(`quality-${quality}`);
}

await page.evaluate(() => {
  window.__fx.skyline.setEnabled("facades", true);
  window.__fx.skyline.setViewpoint("balcony-diagrid");
  window.__RACE_TEST__.setTimeOfDay("day");
  window.__RACE_TEST__.setWeather("dry");
});
await settle("before-facade-toggles");

const toggleLog = [];
for (let i = 0; i < TOGGLES; i++) {
  await page.evaluate(() => window.__fx.skyline.setEnabled("facades", false));
  const off = await settle(`facade-toggle-${i}-off`);
  await page.evaluate(() => window.__fx.skyline.setEnabled("facades", true));
  const on = await settle(`facade-toggle-${i}-on`);
  toggleLog.push({ i, off, on });
}
await shot("after-facade-toggles");

await page.evaluate(() => {
  window.__fx.skyline.setEnabled("viewpoints", false);
  window.__fx.skyline.setViewpoint(null);
  window.__RACE_TEST__.setTimeOfDay("day");
  window.__RACE_TEST__.lookAt(40, 38, -180, 165, 100, -84);
});
await settle("shimmer-pose-a");
const poseA = await shot("shimmer-pose-a");
await page.evaluate(() => {
  window.__RACE_TEST__.lookAt(41.2, 38.3, -179.1, 165, 100, -84);
});
await settle("shimmer-pose-b");
const poseB = await shot("shimmer-pose-b");
await page.evaluate(() => {
  window.__RACE_TEST__.lookAt(40, 38, -180, 165, 100, -84);
});
await settle("shimmer-pose-a-return");
const poseA2 = await shot("shimmer-pose-a-return");

for (let i = 0; i < 8; i++) {
  const odd = i % 2 === 1;
  await page.evaluate((flip) => {
    if (flip) window.__RACE_TEST__.lookAt(41.2, 38.3, -179.1, 165, 100, -84);
    else window.__RACE_TEST__.lookAt(40, 38, -180, 165, 100, -84);
  }, odd);
  await waitFrame();
}
await settle("shimmer-after-rapid-moves");
const poseA3 = await shot("shimmer-after-rapid-moves");

let shimmer = {
  compared: false,
  nearby: null,
  returnDiff: null,
  afterRapid: null,
  risk: "unmeasured",
};
try {
  const imgA = decodePng(poseA.buffer);
  const imgB = decodePng(poseB.buffer);
  const imgA2 = decodePng(poseA2.buffer);
  const imgA3 = decodePng(poseA3.buffer);
  shimmer = {
    compared: true,
    nearby: meanAbsDiff(imgA, imgB),
    returnDiff: meanAbsDiff(imgA, imgA2),
    afterRapid: meanAbsDiff(imgA, imgA3),
    hashes: { a: poseA.hash, b: poseB.hash, a2: poseA2.hash, a3: poseA3.hash },
    risk: "low",
  };
  if (shimmer.returnDiff.comparable && shimmer.returnDiff.meanAbs > 6) {
    shimmer.risk = "high";
    failures.push(`shimmer risk: returning to the same pose changed mean abs ${shimmer.returnDiff.meanAbs.toFixed(2)}`);
  } else if (shimmer.afterRapid.comparable && shimmer.afterRapid.meanAbs > 6) {
    shimmer.risk = "high";
    failures.push(`shimmer risk: after rapid nearby moves mean abs ${shimmer.afterRapid.meanAbs.toFixed(2)}`);
  } else if (shimmer.nearby.comparable && shimmer.nearby.changedRatio > 0.55) {
    shimmer.risk = "elevated";
  }
} catch (error) {
  shimmer.risk = "compare-failed";
  shimmer.error = String(error);
}

const memoryAfter = await readMemory();
const finalStats = await snapshot();
record("end", finalStats);

if (pageErrors.length) failures.push(`page errors: ${pageErrors.slice(0, 12).join(" | ")}`);

const report = {
  preview,
  views: VIEWS,
  toggles: TOGGLES,
  toggleLog,
  memoryBefore,
  memoryAfter,
  memoryNote: memoryBefore.available
    ? "GPU memory counters were exposed"
    : "renderer.info.memory geometries/textures were not exposed by __RACE_TEST__ or the canvas; GPU memory counters unavailable",
  shimmer,
  shots,
  pageErrors,
  failures,
  log,
  finalStats,
};

writeFileSync(join(OUT, "facades-stress-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await browser.close();
process.exit(failures.length ? 1 : 0);
