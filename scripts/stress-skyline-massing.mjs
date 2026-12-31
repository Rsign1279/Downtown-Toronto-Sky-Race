import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BASE = process.env.SKYLINE_STRESS_URL ?? "http://127.0.0.1:4173";
const OUT = process.env.SKYLINE_STRESS_OUT ?? "/opt/cursor/artifacts";
mkdirSync(OUT, { recursive: true });

const VIEWPOINTS = ["harbour-panorama", "aerial-core-lake", "high-aerial-wide", "full-silhouette"];
const TOGGLES = 8;

function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

async function hideHud(page) {
  await page.evaluate(() => {
    document.getElementById("hud")?.style.setProperty("display", "none");
    document.getElementById("skyline-fx-panel")?.style.setProperty("display", "none");
  });
}

async function snapshot(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const gl = canvas?.getContext("webgl2") || canvas?.getContext("webgl");
    const stats = window.__RACE_TEST__?.renderStats?.() ?? { calls: NaN, triangles: NaN };
    const graphics = window.__RACE_TEST__?.graphics?.() ?? null;
    const atmosphere = window.__RACE_TEST__?.atmosphere?.() ?? null;
    const skyline = window.__fx?.skyline;
    const skyStats = typeof skyline?.stats === "function" ? skyline.stats() : null;
    return {
      triangles: stats.triangles,
      calls: stats.calls,
      contextLost: gl ? gl.isContextLost() : true,
      quality: graphics?.quality ?? null,
      timeOfDay: atmosphere?.timeOfDay ?? null,
      weather: atmosphere?.weather ?? null,
      viewpoint: skyStats?.viewpoint ?? null,
      massingBuildings: skyStats?.massing?.buildings ?? null,
      memory: null,
      memoryExposed: false,
    };
  });
}

async function waitFrame(page) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

const failures = [];
const log = [];

function record(entry) {
  log.push(entry);
  const badTriangles = !finiteNumber(entry.triangles) || entry.triangles < 0;
  if (badTriangles) failures.push(`non-finite triangles at ${entry.step}: ${entry.triangles}`);
  if (entry.contextLost) failures.push(`WebGL context lost at ${entry.step}`);
}

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(String(error)));
page.on("console", (msg) => {
  if (msg.type() === "error") pageErrors.push(msg.text());
});

await page.goto(`${BASE}/?stress=${Date.now()}`, { waitUntil: "domcontentloaded", timeout: 120000 });
await page.waitForFunction(() => window.__RACE_TEST__?.ready === true && window.__fx?.skyline, null, { timeout: 120000 });
await page.evaluate(() => {
  window.__fx.skyline.setFlyover(false);
  window.__RACE_TEST__.start("free-roam");
});
await page.waitForTimeout(800);
await hideHud(page);

const memoryProbe = await page.evaluate(() => {
  const hook = window.__RACE_TEST__;
  const sky = window.__fx?.skyline;
  const keys = {
    hook: hook ? Object.keys(hook) : [],
    skyline: sky ? Object.keys(sky) : [],
  };
  return {
    keys,
    hookHasMemory: Boolean(hook && ("memory" in hook || "rendererMemory" in hook || "info" in hook)),
    skylineHasMemory: Boolean(sky && ("memory" in sky || "rendererMemory" in sky)),
  };
});

let before = await snapshot(page);
record({ step: "boot", ...before });

for (let i = 0; i < TOGGLES; i++) {
  const on = i % 2 === 1;
  await page.evaluate((enabled) => {
    window.__fx.skyline.setEnabled("massing", enabled);
  }, on);
  await waitFrame(page);
  await page.waitForTimeout(120);
  const stats = await snapshot(page);
  record({ step: `toggle-massing-${i}-${on ? "on" : "off"}`, ...stats });
}
await page.evaluate(() => window.__fx.skyline.setEnabled("massing", true));
await waitFrame(page);
const afterToggles = await snapshot(page);
record({ step: "after-toggles", ...afterToggles });

for (const time of ["day", "dusk", "night"]) {
  await page.evaluate((value) => window.__RACE_TEST__.setTimeOfDay(value), time);
  await page.waitForFunction((value) => window.__RACE_TEST__.atmosphere()?.timeOfDay === value, time);
  await waitFrame(page);
  const stats = await snapshot(page);
  record({ step: `time-${time}`, ...stats });
}

for (const weather of ["dry", "rain", "snow"]) {
  await page.evaluate((value) => window.__RACE_TEST__.setWeather(value), weather);
  await page.waitForTimeout(200);
  await waitFrame(page);
  const stats = await snapshot(page);
  record({ step: `weather-${weather}`, ...stats });
}

for (const quality of ["low", "medium", "high"]) {
  await page.evaluate((value) => window.__RACE_TEST__.setGraphics(value), quality);
  await page.waitForFunction((value) => window.__RACE_TEST__.graphics().quality === value, quality);
  await page.waitForFunction(() => window.__fx?.skyline, null, { timeout: 60000 });
  await page.waitForTimeout(400);
  await hideHud(page);
  await waitFrame(page);
  const stats = await snapshot(page);
  record({ step: `quality-${quality}`, ...stats });
}

await page.evaluate(() => {
  window.__RACE_TEST__.setTimeOfDay("day");
  window.__RACE_TEST__.setWeather("dry");
  window.__fx.skyline.setEnabled("massing", true);
  window.__fx.skyline.setEnabled("landmarks", true);
  window.__fx.skyline.setFlyover(false);
});

for (const id of VIEWPOINTS) {
  await page.evaluate((viewpoint) => {
    window.__fx.skyline.setViewpoint(viewpoint);
    window.__RACE_TEST__.setTimeOfDay(viewpoint === "full-silhouette" ? "dusk" : "day");
  }, id);
  await page.waitForTimeout(450);
  await hideHud(page);
  await waitFrame(page);
  const stats = await snapshot(page);
  record({ step: `view-${id}`, ...stats });
  await page.screenshot({ path: join(OUT, `massing-stress-${id}.png`) });
}

const afterViews = await snapshot(page);
record({ step: "end", ...afterViews });

if (pageErrors.length) failures.push(`page errors: ${pageErrors.slice(0, 8).join(" | ")}`);

const triangleValues = log.map((entry) => entry.triangles);
const report = {
  url: BASE,
  toggles: TOGGLES,
  memoryExposed: memoryProbe.hookHasMemory || memoryProbe.skylineHasMemory,
  memoryProbe,
  memoryNote:
    memoryProbe.hookHasMemory || memoryProbe.skylineHasMemory
      ? "hook exposed memory"
      : "renderer.info.memory geometries/textures were not exposed by __RACE_TEST__ or __fx.skyline; GPU memory counters unavailable",
  before,
  afterToggles,
  afterViews,
  trianglesMin: Math.min(...triangleValues),
  trianglesMax: Math.max(...triangleValues),
  contextLostAny: log.some((entry) => entry.contextLost),
  pageErrors,
  failures,
  log,
};

writeFileSync(join(OUT, "massing-stress-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await browser.close();
if (failures.length) process.exit(1);
