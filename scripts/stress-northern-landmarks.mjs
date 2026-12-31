import { chromium } from "playwright";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = "/opt/cursor/artifacts";
mkdirSync(OUT, { recursive: true });

const SOURCE_CANDIDATES = [
  "/workspace/src/fx/skyline/landmarks.ts",
  "/workspace/src/fx/skyline/data.ts",
  "/workspace/data/toronto/viewpoints.json",
];

function fileMtime(path) {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

function sourceMtime() {
  return Math.max(...SOURCE_CANDIDATES.map((path) => fileMtime(path)));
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
  const latestSource = sourceMtime();
  const builtMtime = distMtime();
  const staleDist = builtMtime > 0 && latestSource > builtMtime + 500;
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
      reason += "; 4173 preview dist is older than northern landmark source";
    }
  } else if (previewUp) {
    url = "http://127.0.0.1:4173/";
    stale = staleDist;
    reason = staleDist
      ? "4173 preview is serving a stale build older than northern landmark source"
      : "using preview on 4173";
  }
  return { url, stale, reason, sourceMtime: latestSource, builtMtime, viteUp, previewUp };
}

function finiteStats(stats) {
  return stats && Number.isFinite(stats.calls) && Number.isFinite(stats.triangles);
}

async function snapshotMemory(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas#view") || document.querySelector("canvas");
    const info = {
      geometries: null,
      textures: null,
      programs: null,
      jsHeapUsed: null,
      source: "unavailable",
    };
    const renderer = canvas && (canvas.__renderer || canvas.renderer);
    if (renderer?.info?.memory) {
      info.geometries = renderer.info.memory.geometries;
      info.textures = renderer.info.memory.textures;
      info.programs = renderer.info.programs?.length ?? null;
      info.source = "canvas renderer";
    }
    const perf = performance.memory;
    if (perf && Number.isFinite(perf.usedJSHeapSize)) {
      info.jsHeapUsed = perf.usedJSHeapSize;
      if (info.source === "unavailable") info.source = "performance.memory";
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
  writeFileSync(join(OUT, "northern-landmarks-stress.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(1);
}

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("pageerror", (error) => report.errors.push(String(error)));
page.on("console", (msg) => {
  if (msg.type() === "error") report.errors.push(msg.text());
});

await page.goto(`${preview.url}?v=${Date.now()}`, { waitUntil: "domcontentloaded", timeout: 90000 });
await page.waitForFunction(() => window.__RACE_TEST__?.ready === true, null, { timeout: 90000 });
await page.waitForFunction(() => window.__fx?.skyline, null, { timeout: 90000 });
await page.evaluate(() => {
  window.__fx.skyline.setFlyover(false);
  window.__RACE_TEST__.start("free-roam");
});
await page.waitForTimeout(800);
await page.evaluate(() => {
  document.getElementById("hud")?.style.setProperty("display", "none");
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
  const path = join(OUT, `northern-landmarks-${name}.png`);
  await page.screenshot({ path });
  report.shots.push(path);
}

async function setView(id) {
  await page.evaluate((viewpoint) => {
    window.__fx.skyline.setViewpoint(viewpoint);
  }, id);
  await settle();
}

const memoryBefore = await snapshotMemory(page);
report.memory.before = memoryBefore;
report.memory.available = memoryBefore.geometries !== null || memoryBefore.jsHeapUsed !== null;

for (const viewpoint of ["queens-park", "rom-crystal"]) {
  await page.evaluate(() => window.__RACE_TEST__.setTimeOfDay("day"));
  await setView(viewpoint);
  await shot(`${viewpoint}-day`);
  await page.evaluate(() => window.__RACE_TEST__.setTimeOfDay("night"));
  await settle();
  await shot(`${viewpoint}-night`);
}

await page.evaluate(() => {
  window.__RACE_TEST__.setTimeOfDay("day");
  window.__RACE_TEST__.setWeather("rain");
});
await setView("queens-park");
report.cycles.push({ rain: await page.evaluate(() => window.__RACE_TEST__.renderStats()) });
await shot("queens-park-rain");

await page.evaluate(() => window.__RACE_TEST__.setWeather("snow"));
await setView("rom-crystal");
report.cycles.push({ snow: await page.evaluate(() => window.__RACE_TEST__.renderStats()) });
await shot("rom-crystal-snow");

await page.evaluate(() => {
  window.__RACE_TEST__.setWeather("dry");
  window.__RACE_TEST__.setTimeOfDay("dusk");
});
await settle();
report.cycles.push({ dusk: await page.evaluate(() => window.__RACE_TEST__.atmosphere()) });
await shot("rom-crystal-dusk");

await page.evaluate(() => window.__RACE_TEST__.setTimeOfDay("day"));

for (const quality of ["low", "medium", "high"]) {
  await page.evaluate((value) => window.__RACE_TEST__.setGraphics(value), quality);
  await page.waitForFunction((value) => window.__RACE_TEST__.graphics().quality === value, quality);
  const stats = await settle();
  const graphics = await page.evaluate(() => window.__RACE_TEST__.graphics());
  report.cycles.push({ quality, stats, graphics });
  if (!finiteStats(stats)) report.failed = true;
}
await shot("quality-high");

await setView("queens-park");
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
} else if (memoryBefore.jsHeapUsed !== null && memoryAfter.jsHeapUsed !== null) {
  report.memory.available = true;
  report.memory.leak = { jsHeapUsed: memoryAfter.jsHeapUsed - memoryBefore.jsHeapUsed };
}

const finalStats = await page.evaluate(() => window.__RACE_TEST__.renderStats());
report.finalStats = finalStats;
if (!finiteStats(finalStats)) report.failed = true;
if (report.errors.length) report.failed = true;

writeFileSync(join(OUT, "northern-landmarks-stress.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await browser.close();
process.exit(report.failed ? 1 : 0);
