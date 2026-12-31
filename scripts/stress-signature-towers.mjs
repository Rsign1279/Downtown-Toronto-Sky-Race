import { chromium } from "playwright";
import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = "/opt/cursor/artifacts";
mkdirSync(OUT, { recursive: true });

const SOURCE_FILES = [
  "/workspace/src/fx/skyline/heroes/financial.ts",
  "/workspace/src/fx/skyline/heroes/residential.ts",
  "/workspace/src/fx/skyline/landmarks.ts",
  "/workspace/src/fx/skyline/index.ts",
];

function fileMtime(path) {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

function distMtime() {
  let newest = fileMtime("/workspace/dist/index.html");
  try {
    for (const name of readdirSync("/workspace/dist/assets")) {
      newest = Math.max(newest, fileMtime(join("/workspace/dist/assets", name)));
    }
  } catch {
    /* dist may be missing */
  }
  return newest;
}

function sourceMtime() {
  return Math.max(...SOURCE_FILES.map((path) => fileMtime(path)));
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
  const builtMtime = distMtime();
  const srcMtime = sourceMtime();
  const staleDist = builtMtime > 0 && srcMtime > builtMtime + 500;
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
      reason += "; 4173 preview dist is older than hero source";
    }
  } else if (previewUp) {
    url = "http://127.0.0.1:4173/";
    stale = staleDist;
    reason = staleDist
      ? "4173 preview is serving a stale build older than financial.ts or residential.ts"
      : "using preview on 4173";
  }
  return { url, stale, reason, sourceMtime: srcMtime, builtMtime, viteUp, previewUp };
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
      calls: null,
      triangles: null,
      source: "unavailable",
    };
    const hook = window.__RACE_TEST__;
    const stats = hook?.renderStats?.() ?? null;
    if (stats) {
      info.calls = stats.calls;
      info.triangles = stats.triangles;
    }
    const renderer = canvas && (canvas.__renderer || canvas.renderer);
    if (renderer?.info?.memory) {
      info.geometries = renderer.info.memory.geometries;
      info.textures = renderer.info.memory.textures;
      info.programs = renderer.info.programs?.length ?? null;
      info.source = "canvas renderer";
    }
    const gpu = performance?.memory
      ? {
          jsHeapUsed: performance.memory.usedJSHeapSize,
          jsHeapTotal: performance.memory.totalJSHeapSize,
        }
      : null;
    return { info, gpu, stats };
  });
}

const preview = await choosePreview();
const report = {
  preview,
  errors: [],
  cycles: [],
  toggles: [],
  memory: { before: null, after: null, leak: null, available: false },
  failed: false,
};

if (!preview.url) {
  report.failed = true;
  report.errors.push("no running preview on 5173 or 4173");
  writeFileSync(join(OUT, "signature-towers-stress.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(1);
}

if (preview.stale) {
  report.errors.push(`stale build note: ${preview.reason}`);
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

async function settle() {
  await page.waitForTimeout(350);
  const stats = await page.evaluate(() => window.__RACE_TEST__.renderStats());
  if (!finiteStats(stats)) {
    report.failed = true;
    report.errors.push(`non-finite render stats ${JSON.stringify(stats)}`);
  }
  return stats;
}

report.memory.before = await snapshotMemory(page);
report.memory.available = report.memory.before.info.geometries !== null || report.memory.before.gpu !== null;

await page.evaluate(() => {
  window.__fx.skyline.setViewpoint("financial-wall");
});
await settle();

for (const time of ["day", "dusk", "night"]) {
  await page.evaluate((value) => window.__RACE_TEST__.setTimeOfDay(value), time);
  const stats = await settle();
  const atmosphere = await page.evaluate(() => window.__RACE_TEST__.atmosphere());
  report.cycles.push({ timeOfDay: time, stats, atmosphere });
}

for (const weather of ["dry", "rain", "snow"]) {
  await page.evaluate((value) => window.__RACE_TEST__.setWeather(value), weather);
  const stats = await settle();
  report.cycles.push({ weather, stats });
}

await page.evaluate(() => window.__RACE_TEST__.setWeather("dry"));

for (const quality of ["low", "medium", "high"]) {
  await page.evaluate((value) => window.__RACE_TEST__.setGraphics(value), quality);
  await page.waitForFunction((value) => window.__RACE_TEST__.graphics().quality === value, quality);
  const stats = await settle();
  const graphics = await page.evaluate(() => window.__RACE_TEST__.graphics());
  report.cycles.push({ quality, stats, graphics });
}

await page.evaluate(() => {
  window.__fx.skyline.setViewpoint("east-cluster");
});
await settle();

for (let i = 0; i < 6; i++) {
  await page.evaluate(() => window.__fx.skyline.setEnabled("landmarks", false));
  const off = await settle();
  await page.evaluate(() => window.__fx.skyline.setEnabled("landmarks", true));
  const on = await settle();
  report.toggles.push({ i, off, on });
  if (!finiteStats(off) || !finiteStats(on)) report.failed = true;
}

await page.screenshot({ path: join(OUT, "signature-towers-after-stress.png") });

report.memory.after = await snapshotMemory(page);
if (report.memory.before.info.geometries !== null && report.memory.after.info.geometries !== null) {
  report.memory.available = true;
  report.memory.leak = {
    geometries: report.memory.after.info.geometries - report.memory.before.info.geometries,
    textures: report.memory.after.info.textures - report.memory.before.info.textures,
  };
}

const finalStats = await page.evaluate(() => window.__RACE_TEST__.renderStats());
report.finalStats = finalStats;
if (!finiteStats(finalStats)) report.failed = true;
const hardErrors = report.errors.filter((item) => !String(item).startsWith("stale build note:"));
if (hardErrors.length) report.failed = true;

writeFileSync(join(OUT, "signature-towers-stress.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await browser.close();
process.exit(report.failed ? 1 : 0);
