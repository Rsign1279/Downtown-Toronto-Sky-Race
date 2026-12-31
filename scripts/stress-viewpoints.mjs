import { chromium } from "playwright";
import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = "/opt/cursor/artifacts";
mkdirSync(OUT, { recursive: true });

const SOURCE_FILES = [
  "/workspace/data/toronto/viewpoints.json",
  "/workspace/src/fx/skyline/viewpoints.ts",
  "/workspace/src/fx/skyline/clearance.ts",
  "/workspace/src/fx/skyline/index.ts",
  "/workspace/src/fx/skyline/panel.ts",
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
      reason += "; 4173 preview dist is older than viewpoint source";
    }
  } else if (previewUp) {
    url = "http://127.0.0.1:4173/";
    stale = staleDist;
    reason = staleDist
      ? "4173 preview is serving a stale build older than viewpoint source"
      : "using preview on 4173";
  } else {
    reason = "no running preview on 5173 or 4173";
  }
  return {
    url,
    stale,
    reason,
    sourceMtime: latestSource,
    builtMtime,
    viteUp,
    previewUp,
    sourceFiles: Object.fromEntries(SOURCE_FILES.map((path) => [path, fileMtime(path)])),
  };
}

function finiteStats(stats) {
  return stats && Number.isFinite(stats.calls) && Number.isFinite(stats.triangles);
}

function finitePose(pose) {
  return pose && Number.isFinite(pose.x) && Number.isFinite(pose.y) && Number.isFinite(pose.z);
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

async function waitReady(page) {
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true, null, { timeout: 90000 });
  await page.waitForFunction(() => window.__fx?.skyline, null, { timeout: 90000 });
}

async function evalSafe(page, fn, arg) {
  let lastError = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await waitReady(page);
      return arg === undefined ? await page.evaluate(fn) : await page.evaluate(fn, arg);
    } catch (error) {
      lastError = error;
      const message = String(error);
      if (!/Execution context was destroyed|navigation|Target closed/i.test(message)) throw error;
      await page.waitForTimeout(700);
    }
  }
  throw lastError;
}

async function snapshotMemory(page) {
  return evalSafe(page, () => {
    const canvas = document.querySelector("canvas#view") || document.querySelector("canvas");
    const info = {
      geometries: null,
      textures: null,
      programs: null,
      jsHeapUsed: null,
      gpuMemory: null,
      source: "unavailable",
    };
    const renderer = canvas && (canvas.__renderer || canvas.renderer);
    if (renderer?.info?.memory) {
      info.geometries = renderer.info.memory.geometries;
      info.textures = renderer.info.memory.textures;
      info.programs = renderer.info.programs?.length ?? null;
      info.source = "canvas renderer";
    }
    const hook = window.__RACE_TEST__;
    const stats = hook?.renderStats?.() ?? null;
    if (stats) info.renderStats = stats;
    const perf = performance.memory;
    if (perf && Number.isFinite(perf.usedJSHeapSize)) {
      info.jsHeapUsed = perf.usedJSHeapSize;
      if (info.source === "unavailable") info.source = "performance.memory";
    }
    const gl = canvas && (canvas.getContext("webgl2") || canvas.getContext("webgl"));
    const ext = gl && gl.getExtension("GMAN_webgl_memory");
    if (ext?.getMemoryInfo) {
      info.gpuMemory = ext.getMemoryInfo();
      info.source = info.source === "unavailable" ? "GMAN_webgl_memory" : `${info.source}+GMAN_webgl_memory`;
    }
    return info;
  });
}

async function readState(page) {
  return evalSafe(page, () => {
    const hook = window.__RACE_TEST__;
    const fx = window.__fx?.skyline;
    return {
      pose: hook?.cameraPose?.() ?? null,
      car: hook?.getState?.()?.position ?? null,
      stats: hook?.renderStats?.() ?? null,
      camera: hook?.camera?.() ?? null,
      race: hook?.getRace?.() ?? null,
      skyline: typeof fx?.stats === "function" ? fx.stats() : null,
      fov: null,
    };
  });
}

const preview = await choosePreview();
const report = {
  preview,
  errors: [],
  shots: [],
  flyover: {},
  leave: {},
  toggles: [],
  cycles: [],
  memory: { before: null, after: null, leak: null, available: false },
  failed: false,
};

if (!preview.url) {
  report.failed = true;
  report.errors.push(preview.reason);
  writeFileSync(join(OUT, "viewpoints-flyover-stress.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(1);
}

if (preview.stale && preview.url.includes("4173")) {
  report.errors.push(preview.reason);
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

async function settle(ms = 400) {
  await page.waitForTimeout(ms);
  const stats = await evalSafe(page, () => window.__RACE_TEST__.renderStats());
  if (!finiteStats(stats)) {
    report.failed = true;
    report.errors.push(`non-finite render stats ${JSON.stringify(stats)}`);
  }
  return stats;
}

async function waitNearCar(page, timeoutMs = 8000) {
  const started = Date.now();
  let last = await readState(page);
  while (Date.now() - started < timeoutMs) {
    if (finitePose(last.pose) && last.car && dist(last.pose, last.car) < 40 && last.pose.y < 40) return last;
    await page.waitForTimeout(400);
    last = await readState(page);
  }
  return last;
}

async function shot(name) {
  const path = join(OUT, `viewpoints-flyover-${name}.png`);
  await page.screenshot({ path });
  report.shots.push(path);
}

report.memory.before = await snapshotMemory(page);
report.memory.available = report.memory.before.geometries !== null
  || report.memory.before.jsHeapUsed !== null
  || report.memory.before.gpuMemory !== null;

await evalSafe(page, () => {
  window.__fx.skyline.setFlyover(false);
  window.__fx.skyline.setViewpoint(null);
  window.__fx.skyline.setEnabled("viewpoints", true);
  window.__RACE_TEST__.start("free-roam");
  window.__RACE_TEST__.setCamera("chase");
});
await settle(1200);
await page.waitForFunction(() => {
  const stats = window.__RACE_TEST__?.renderStats?.();
  return stats && stats.triangles > 1000;
}, null, { timeout: 30000 }).catch(() => {});
const beforeFly = await readState(page);
report.flyover.before = beforeFly;
await shot("free-roam-before");

await evalSafe(page, () => {
  window.__fx.skyline.setViewpoint(null);
  window.__fx.skyline.setFlyover(true);
});
await settle(1600);
const duringFly = await readState(page);
report.flyover.during = duringFly;
await shot("flyover-on");

const flyMoved = finitePose(beforeFly.pose) && finitePose(duringFly.pose)
  && dist(beforeFly.pose, duringFly.pose) > 25;
const flyHigh = finitePose(duringFly.pose) && duringFly.pose.y > 8;
if (!flyMoved || !flyHigh) {
  report.failed = true;
  report.errors.push(
    `flyover did not take the camera: before ${JSON.stringify(beforeFly.pose)} during ${JSON.stringify(duringFly.pose)} moved=${flyMoved} high=${flyHigh}`,
  );
}

await evalSafe(page, () => {
  window.__fx.skyline.setFlyover(false);
  window.__fx.skyline.setViewpoint(null);
});
const afterFly = await waitNearCar(page, 8000);
report.leave.freeRoam = afterFly;
await shot("flyover-off-free-roam");

const car = afterFly.car;
const pose = afterFly.pose;
const nearCar = finitePose(pose) && car && Number.isFinite(car.x)
  && dist(pose, car) < 40
  && pose.y < 40;
const stillFlyover = finitePose(pose) && finitePose(duringFly.pose) && dist(pose, duringFly.pose) < 12;
if (!nearCar || stillFlyover) {
  report.failed = true;
  report.errors.push(
    `camera stayed stuck after leaving flyover in free-roam: pose ${JSON.stringify(pose)} car ${JSON.stringify(car)} distToCar=${pose && car ? dist(pose, car).toFixed(2) : "n/a"} distToFlyover=${pose && duringFly.pose ? dist(pose, duringFly.pose).toFixed(2) : "n/a"}`,
  );
}

await evalSafe(page, () => {
  window.__RACE_TEST__.quit();
});
await settle(500);
await evalSafe(page, () => {
  window.__fx.skyline.setFlyover(false);
  window.__fx.skyline.setViewpoint(null);
  window.__RACE_TEST__.start("time-trial");
  window.__RACE_TEST__.setCamera("chase");
});
await settle(900);
await evalSafe(page, () => {
  window.__fx.skyline.setFlyover(true);
});
await settle(1400);
const raceDuring = await readState(page);
await evalSafe(page, () => {
  window.__fx.skyline.setFlyover(false);
  window.__fx.skyline.setViewpoint(null);
});
const raceAfter = await waitNearCar(page, 8000);
report.leave.race = { during: raceDuring, after: raceAfter };
await shot("flyover-off-race");
const raceNear = finitePose(raceAfter.pose) && raceAfter.car
  && dist(raceAfter.pose, raceAfter.car) < 40
  && raceAfter.pose.y < 40;
const raceStuck = finitePose(raceAfter.pose) && finitePose(raceDuring.pose) && dist(raceAfter.pose, raceDuring.pose) < 12;
if (!raceNear || raceStuck) {
  report.failed = true;
  report.errors.push(
    `camera stayed stuck after leaving flyover in race: pose ${JSON.stringify(raceAfter.pose)} car ${JSON.stringify(raceAfter.car)} distToCar=${raceAfter.pose && raceAfter.car ? dist(raceAfter.pose, raceAfter.car).toFixed(2) : "n/a"}`,
  );
}

for (let i = 0; i < 3; i++) {
  await evalSafe(page, () => {
    window.__fx.skyline.setEnabled("viewpoints", false);
    window.__fx.skyline.setFlyover(false);
  });
  const viewOff = await settle(350);
  await evalSafe(page, () => {
    window.__fx.skyline.setEnabled("viewpoints", true);
  });
  const viewOn = await settle(350);
  await evalSafe(page, () => {
    window.__fx.skyline.setFlyover(true);
  });
  const flyOn = await settle(500);
  await evalSafe(page, () => {
    window.__fx.skyline.setFlyover(false);
    window.__fx.skyline.setViewpoint(null);
  });
  const flyOff = await settle(700);
  report.toggles.push({ i, viewOff, viewOn, flyOn, flyOff });
  if (![viewOff, viewOn, flyOn, flyOff].every(finiteStats)) report.failed = true;
}

await evalSafe(page, () => {
  const select = document.querySelector("[data-sky-view]");
  if (select) {
    select.value = "harbour-panorama";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    window.__fx.skyline.setViewpoint("harbour-panorama");
  }
});
await settle(400);
await shot("harbour-panorama");

for (const time of ["day", "dusk", "night"]) {
  await evalSafe(page, (value) => window.__RACE_TEST__.setTimeOfDay(value), time);
  await page.waitForFunction((value) => window.__RACE_TEST__.atmosphere()?.timeOfDay === value, time);
  const stats = await settle(350);
  const atmosphere = await evalSafe(page, () => window.__RACE_TEST__.atmosphere());
  report.cycles.push({ time, stats, atmosphere });
  if (!finiteStats(stats)) report.failed = true;
}
await shot("night");

for (const weather of ["dry", "rain", "snow"]) {
  await evalSafe(page, (value) => window.__RACE_TEST__.setWeather(value), weather);
  const stats = await settle(350);
  report.cycles.push({ weather, stats });
  if (!finiteStats(stats)) report.failed = true;
}

for (const quality of ["low", "medium", "high"]) {
  await evalSafe(page, (value) => window.__RACE_TEST__.setGraphics(value), quality);
  await page.waitForFunction((value) => window.__RACE_TEST__.graphics().quality === value, quality);
  const stats = await settle(700);
  const graphics = await evalSafe(page, () => window.__RACE_TEST__.graphics());
  report.cycles.push({ quality, stats, graphics });
  if (!finiteStats(stats)) report.failed = true;
}
await shot("quality-high");

await evalSafe(page, () => {
  window.__fx.skyline.setFlyover(false);
  window.__fx.skyline.setViewpoint(null);
  window.__fx.skyline.setEnabled("viewpoints", true);
});
await settle(800);

report.memory.after = await snapshotMemory(page);
if (report.memory.before?.geometries !== null && report.memory.after?.geometries !== null) {
  report.memory.available = true;
  report.memory.leak = {
    geometries: report.memory.after.geometries - report.memory.before.geometries,
    textures: report.memory.after.textures - report.memory.before.textures,
  };
} else if (report.memory.before?.jsHeapUsed !== null && report.memory.after?.jsHeapUsed !== null) {
  report.memory.available = true;
  report.memory.leak = {
    jsHeapUsed: report.memory.after.jsHeapUsed - report.memory.before.jsHeapUsed,
  };
}

const finalState = await readState(page);
report.final = finalState;
if (!finiteStats(finalState.stats) || !finitePose(finalState.pose)) {
  report.failed = true;
  report.errors.push(`final state not finite ${JSON.stringify(finalState)}`);
}
if (report.errors.length) report.failed = true;

writeFileSync(join(OUT, "viewpoints-flyover-stress.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await browser.close();
process.exit(report.failed ? 1 : 0);
