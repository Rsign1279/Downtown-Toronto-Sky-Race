import { chromium } from "playwright";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = "/opt/cursor/artifacts";
mkdirSync(OUT, { recursive: true });

const SOURCE = "/workspace/src/fx/skyline/heroes/cnRogers.ts";
const DIST_CANDIDATES = [
  "/workspace/dist/assets",
];

function fileMtime(path) {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

function distMtime() {
  try {
    const dir = DIST_CANDIDATES[0];
    const files = [];
    // dist bundle names change; use the directory mtime plus index.html
    files.push(fileMtime("/workspace/dist/index.html"));
    files.push(fileMtime(dir));
    return Math.max(...files);
  } catch {
    return 0;
  }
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
  const sourceMtime = fileMtime(SOURCE);
  const builtMtime = distMtime();
  const staleDist = builtMtime > 0 && sourceMtime > builtMtime + 500;
  const viteUp = await probe("http://127.0.0.1:5173/");
  const previewUp = await probe("http://127.0.0.1:4173/");
  let url = null;
  let stale = false;
  let reason = "";
  if (viteUp) {
    url = "http://127.0.0.1:5173/";
    reason = "using Vite on 5173, which serves current workspace source";
    if (previewUp && staleDist) {
      stale = true;
      reason += "; 4173 preview dist is older than cnRogers.ts";
    }
  } else if (previewUp) {
    url = "http://127.0.0.1:4173/";
    stale = staleDist;
    reason = staleDist
      ? "4173 preview is serving a stale build older than cnRogers.ts"
      : "using preview on 4173";
  }
  return { url, stale, reason, sourceMtime, builtMtime, viteUp, previewUp };
}

function finiteStats(stats) {
  return stats && Number.isFinite(stats.calls) && Number.isFinite(stats.triangles);
}

async function readMemory(page) {
  return page.evaluate(() => {
    const hook = window.__RACE_TEST__;
    const stats = hook?.renderStats?.() ?? null;
    const canvas = document.querySelector("canvas");
    const keys = Object.keys(window).filter((key) => /renderer|scene|three|fx/i.test(key));
    let memory = null;
    const fx = window.__fx;
    if (fx && typeof fx === "object") {
      const skyline = fx.skyline;
      if (skyline && typeof skyline.stats === "function") {
        memory = { skyline: skyline.stats() };
      }
    }
    return {
      stats,
      memory,
      windowKeys: keys,
      canvas: Boolean(canvas),
    };
  });
}

async function snapshotMemory(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas#view") || document.querySelector("canvas");
    const info = {
      geometries: null,
      textures: null,
      programs: null,
      source: "unavailable",
    };
    const renderer = canvas && (canvas.__renderer || canvas.renderer);
    if (renderer?.info?.memory) {
      info.geometries = renderer.info.memory.geometries;
      info.textures = renderer.info.memory.textures;
      info.programs = renderer.info.programs?.length ?? null;
      info.source = "canvas renderer";
      return info;
    }
    const hook = window.__RACE_TEST__;
    if (hook && typeof hook.renderStats === "function") {
      info.source = "renderStats only; renderer.info.memory is not exposed";
    }
    return info;
  });
}

const preview = await choosePreview();
const report = {
  preview,
  errors: [],
  shots: [],
  toggles: [],
  cycles: [],
  memory: { before: null, after: null, leak: null, available: false },
  failed: false,
};

if (!preview.url) {
  report.failed = true;
  report.errors.push("no running preview on 5173 or 4173");
  writeFileSync(join(OUT, "cn-rogers-stress.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(1);
}

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.addInitScript(() => {
  const proto = WebGL2RenderingContext.prototype;
  const original = proto.getExtension;
  proto.getExtension = function (...args) {
    const canvas = this.canvas;
    if (canvas) canvas.__gl = this;
    return original.apply(this, args);
  };
});
page.on("pageerror", (error) => report.errors.push(String(error)));
page.on("console", (msg) => {
  if (msg.type() === "error") report.errors.push(msg.text());
});

await page.goto(`${preview.url}?v=${Date.now()}`, { waitUntil: "domcontentloaded", timeout: 180000 });
await page.waitForFunction(() => window.__RACE_TEST__?.ready === true, null, { timeout: 90000 });
await page.waitForFunction(() => window.__fx?.skyline, null, { timeout: 90000 });
await page.evaluate(() => {
  window.__fx.skyline.setFlyover(false);
  window.__RACE_TEST__.start("free-roam");
});
await page.waitForTimeout(800);
await page.evaluate(() => {
  document.getElementById("hud")?.style.setProperty("display", "none");
  document.getElementById("skyline-fx-panel")?.style.setProperty("display", "none");
});

async function settle() {
  await page.waitForTimeout(350);
  const stats = await page.evaluate(() => window.__RACE_TEST__.renderStats());
  if (!finiteStats(stats)) {
    report.failed = true;
    report.errors.push(`non-finite render stats ${JSON.stringify(stats)}`);
  }
  return stats;
}

async function shot(name) {
  const path = join(OUT, `cn-rogers-${name}.png`);
  try {
    await page.screenshot({ path, timeout: 90000, animations: "disabled" });
    report.shots.push(path);
  } catch (error) {
    report.errors.push(`screenshot ${name} failed: ${String(error)}`);
    report.failed = true;
  }
}

async function setView(id) {
  await page.evaluate((viewpoint) => {
    window.__fx.skyline.setViewpoint(viewpoint);
  }, id);
  await settle();
}

async function look(x, y, z, tx, ty, tz) {
  await page.evaluate(({ x, y, z, tx, ty, tz }) => {
    window.__fx.skyline.setViewpoint(null);
    window.__RACE_TEST__.lookAt(x, y, z, tx, ty, tz);
  }, { x, y, z, tx, ty, tz });
  await settle();
}

const memoryBefore = await snapshotMemory(page);
report.memory.before = memoryBefore;
report.memory.available = memoryBefore.geometries !== null;

await page.evaluate(() => window.__RACE_TEST__.setTimeOfDay("day"));
await setView("cn-rogers");
await shot("water-day");

await page.evaluate(() => window.__RACE_TEST__.setTimeOfDay("night"));
await settle();
await shot("water-night");

await page.evaluate(() => window.__RACE_TEST__.setTimeOfDay("day"));
await setView("aerial-core-lake");
await shot("air-day");
await page.evaluate(() => window.__RACE_TEST__.setTimeOfDay("night"));
await settle();
await shot("air-night");

await page.evaluate(() => window.__RACE_TEST__.setTimeOfDay("day"));
await setView("high-aerial-wide");
await shot("high-aerial-day");

// Street-level camera south of the published CN Tower / Rogers Centre pair.
await look(-610, 10, -520, -610, 90, -360);
await shot("street-day");
await page.evaluate(() => window.__RACE_TEST__.setTimeOfDay("night"));
await settle();
await shot("street-night");

await page.evaluate(() => window.__RACE_TEST__.setTimeOfDay("dusk"));
await settle();
report.cycles.push({ dusk: await page.evaluate(() => window.__RACE_TEST__.atmosphere()) });
await shot("street-dusk");

await page.evaluate(() => {
  window.__RACE_TEST__.setTimeOfDay("day");
  window.__RACE_TEST__.setWeather("rain");
});
await setView("cn-rogers");
report.cycles.push({ rain: await page.evaluate(() => window.__RACE_TEST__.renderStats()) });
await shot("water-rain");

await page.evaluate(() => window.__RACE_TEST__.setWeather("snow"));
await settle();
report.cycles.push({ snow: await page.evaluate(() => window.__RACE_TEST__.renderStats()) });
await shot("water-snow");

await page.evaluate(() => window.__RACE_TEST__.setWeather("dry"));

for (const quality of ["low", "medium", "high"]) {
  await page.evaluate((value) => window.__RACE_TEST__.setGraphics(value), quality);
  await page.waitForFunction((value) => window.__RACE_TEST__.graphics().quality === value, quality);
  const stats = await settle();
  const graphics = await page.evaluate(() => window.__RACE_TEST__.graphics());
  report.cycles.push({ quality, stats, graphics });
  if (!finiteStats(stats)) report.failed = true;
}
await shot("quality-high");

await setView("cn-rogers");
for (let i = 0; i < 6; i++) {
  await page.evaluate(() => window.__fx.skyline.setEnabled("landmarks", false));
  const off = await settle();
  await page.evaluate(() => window.__fx.skyline.setEnabled("landmarks", true));
  const on = await settle();
  report.toggles.push({ i, off, on });
  if (!finiteStats(off) || !finiteStats(on)) report.failed = true;
}
await shot("after-toggles");

const memoryAfter = await snapshotMemory(page);
report.memory.after = memoryAfter;
if (memoryBefore.geometries !== null && memoryAfter.geometries !== null) {
  report.memory.available = true;
  report.memory.leak = {
    geometries: memoryAfter.geometries - memoryBefore.geometries,
    textures: memoryAfter.textures - memoryBefore.textures,
  };
}

const finalStats = await page.evaluate(() => window.__RACE_TEST__.renderStats());
report.finalStats = finalStats;
report.hookMemory = await readMemory(page);
if (!finiteStats(finalStats)) report.failed = true;
if (report.errors.length) report.failed = true;

writeFileSync(join(OUT, "cn-rogers-stress.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await browser.close();
process.exit(report.failed ? 1 : 0);
