import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { preview } from "vite";
import { compare, PNG } from "./visual-diff.mjs";

const { values: { update, proof } } = parseArgs({
  options: { update: { type: "boolean" }, proof: { type: "boolean" } },
});
if (update && proof) throw new Error("Run --proof separately from --update");
const goldens = "tests/visual/goldens";
const output = "test-results/visual";
const grangePark = [-980, 39, 745, -938, 5, 822];
const shots = {
  "crowd.enabled": {},
  "dressing.instancing": {},
  "dressing.lod": { pose: grangePark },
  "dressing.streets": { pose: [-560, 15, 197, -530, 0, 206] },
  "dressing.vegetation": { pose: grangePark },
  "dressing.rail": { pose: [-1200, 28, -405, -1120, 0, -383] },
  "dressing.waterfront": { pose: [-300, 7, -870, -295, 1, -790] },
  "dressing.traffic": { pose: [605, 9, 546, 631, 1, 554] },
  "lighting.shadows": {},
  "lighting.gi": {},
  "lighting.sky": { pose: [-80, 280, 620, -260, 70, -40] },
  "materials.pbr": {},
  "materials.imperfections": {},
  "materials.sss": { pose: [-947, 1.5, 775, -943.5, 8, 769] },
  "materials.bevels": {},
  "surfaces.normals": {},
  "surfaces.roughness": { time: "dusk", weather: "rain", warm: 4 },
  "surfaces.ao": {},
  "surfaces.noise": { weather: "snow", warm: 12 },
  "surfaces.layers": { weather: "snow", warm: 12 },
  "surfaces.weatherPolish": { time: "dusk", weather: "rain", warm: 4 },
  "postfx.dof": { pose: [-11, 1.35, 364.45, -7.84, 0.95, 364.84] },
  "postfx.grading": { grading: true },
  "postfx.grain": { grading: true, look: "film", quality: "medium", pairTolerance: 1 },
  "postfx.vignette": { grading: true, look: "film", quality: "medium", pose: [-80, 280, 620, -260, 70, -40] },
  "postfx.ssr": { time: "dusk", weather: "rain" },
  "lighting.reflections": { time: "dusk", weather: "rain" },
  "postfx.bloom": { time: "night" },
  "postfx.volumetrics": { time: "night", weather: "rain" },
  "skyline.massing": { view: "high-aerial-wide" },
  "skyline.landmarks": { view: "cn-rogers" },
  "skyline.facades": { view: "aerial-core-lake", time: "night" },
  "skyline.viewpoints": { view: "harbour-panorama" },
  "cars.bodies": {},
  "cars.reflections": { pose: [-10.8, 1.9, 363.4, -6.6, 0.6, 365.6] },
  "cars.contactShadow": {},
  "cars.layeredPaint": { pose: [-10.8, 1.9, 363.4, -6.6, 0.6, 365.6] },
  "herocar.enabled": { pose: [-10.8, 1.9, 363.4, -6.6, 0.6, 365.6] },
  "streetlamps.fixtures": {},
  "streetlamps.glow": { time: "night" },
  "particles.weatherParticles": { weather: "rain", quality: "medium", spawn: 12 },
  // Moving-car shots run near the end so earlier static shots keep the same start pose.
  "particles.wheelSpray": { weather: "rain", quality: "medium", drive: 220, spawn: 12 },
  "postfx.motionBlur": { time: "night", quality: "medium", drive: 220, pan: true },
  // Last, because the flyover keeps the camera once it is on.
  "skyline.flyover": {},
};

// Hold the race clock and drive the real game loop one presentation at a time.
// Reading the canvas in the same task avoids WebGL buffer discard and excludes DOM overlays.
function installClock() {
  let seed = 42;
  let clock = 1000;
  Math.random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32;
  window.reseedRandom = () => { seed = 42; };
  performance.now = () => clock;
  let queue = [];
  window.requestAnimationFrame = callback => queue.push(callback);
  window.present = (dtMs = 0) => {
    if (dtMs > 0) clock += dtMs;
    const game = window.__RACE_TEST__;
    const previous = game.renderStats();
    for (let i = 0; i < 3; i++) {
      const pending = queue;
      queue = [];
      for (const run of pending) run(performance.now());
      if (game.renderStats() !== previous) return;
    }
    throw new Error("No game frame rendered");
  };
}

function initialize() {
  window.present();
  window.__RACE_TEST__.start("time-trial");
  window.__visualBaseQuality = window.__RACE_TEST__.graphics().quality;
  const fx = window.__fx;
  fx.postfx.setDofMode("cinematic");
  window.present();
  window.present();
  return Object.entries(fx).flatMap(([lane, api]) => {
    let ids;
    if (lane === "crowd" && !api.toggles) ids = ["enabled"];
    else if (lane === "dressing" && !api.toggles) {
      ids = [...document.querySelectorAll("#fx-dressing-panel input[data-feature]")].map(el => el.dataset.feature);
    } else if (lane === "skyline") ids = [...api.features.map(feature => feature.id), "flyover"];
    else {
      const flags = typeof api.toggles === "function" ? api.toggles() : api.toggles ?? api.features;
      ids = Object.keys(flags).filter(id => typeof flags[id] === "boolean");
    }
    if (!ids.length) throw new Error("No switches found for " + lane);
    return ids.map(id => lane + "." + id);
  });
}

function prepare({ shot }) {
  const game = window.__RACE_TEST__;
  const { time = "day", weather = "dry", drive = 0, warm = 0, quality } = shot;
  const targetQuality = quality ?? window.__visualBaseQuality;
  if (game.graphics().quality !== targetQuality) game.setGraphics(targetQuality);
  game.setWeather(weather);
  game.setTimeOfDay(time);
  game.setCamera("chase");
  if (drive > 0 && !window.__visualDriven) {
    window.__visualDriven = true;
    game.drivePlayer(true);
    game.step(drive);
    game.drivePlayer(false);
  }
  for (let i = 0; i < warm; i++) window.present(100);
}

function capture({ name, shot, on }) {
  const game = window.__RACE_TEST__;
  const fx = window.__fx;
  const [lane, id] = name.split(".");
  const { time = "day", weather = "dry", pose, view = null, grading = false, look, pan = false, quality, spawn = 0 } = shot;
  const targetQuality = quality ?? window.__visualBaseQuality;
  if (game.graphics().quality !== targetQuality) game.setGraphics(targetQuality);
  game.setWeather(weather);
  game.setTimeOfDay(time);
  game.setCamera("chase");
  if (pose) game.lookAt(...pose);
  fx.skyline.setViewpoint(view);
  // Keep adaptive exposure from carrying the previous camera into a new pair.
  fx.postfx.setEnabled("grading", Boolean(grading));
  if (look) fx.postfx.setLook(look);
  if (name === "crowd.enabled") fx.crowd.setEnabled(on);
  else if (name === "herocar.enabled") fx.herocar.setEnabled(on);
  else if (name === "skyline.flyover") fx.skyline.setFlyover(on);
  else fx[lane].setEnabled(id, on);
  if (pan) {
    const { position: p, orientation: q } = game.getState();
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x));
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    const back = (dist) => [p.x - s * dist, p.y + 2.2, p.z - c * dist];
    const ahead = [p.x + s * 10, p.y + 0.8, p.z + c * 10];
    game.lookAt(...back(8.2), ...ahead);
    window.present(33);
    game.lookAt(...back(5.4), ...ahead);
    window.present(33);
  } else if (spawn > 0) {
    for (let i = 0; i < spawn; i++) window.present(33);
  } else {
    window.present();
    window.present();
  }
  return document.querySelector("#view").toDataURL().split(",")[1];
}

async function recordProof(page) {
  const dir = "test-results/visual-proof";
  await mkdir(dir, { recursive: true });
  await page.evaluate(() => {
    const game = window.__RACE_TEST__;
    game.drivePlayer(true);
    game.step(600);
  });
  for (let i = 0; i < 120; i++) {
    const frame = await page.evaluate(index => {
      const game = window.__RACE_TEST__;
      if (index % 60 === 0) window.__fx.crowd.setEnabled(index >= 60);
      game.step(4);
      game.setCamera("chase");
      window.present();
      return document.querySelector("#view").toDataURL().split(",")[1];
    }, i);
    await writeFile(dir + "/frame_" + String(i).padStart(4, "0") + ".png", Buffer.from(frame, "base64"));
  }
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-framerate", "30", "-i", dir + "/frame_%04d.png",
    "-frames:v", "120", "-c:v", "libx264", "-pix_fmt", "yuv420p", dir + "/crowd.mp4"]);
}

// Models are still being unpacked after the last request. Waits until what is in the scene holds still for two
// seconds. No frame is drawn meanwhile, so every run goes on from the same frame count.
async function propsPlaced(page) {
  const placed = () => page.evaluate(() => JSON.stringify([
    window.__fx.dressing.stats(),
    window.__fx.materials.stats(),
    window.__fx.herocar?.stats().ready ?? true,
  ]));
  let last = await placed();
  for (let quiet = 0, tries = 0; quiet < 4; tries++) {
    if (tries > 120) throw new Error("The scene never stopped loading");
    await page.waitForTimeout(500);
    const now = await placed();
    const ready = await page.evaluate(() => window.__fx.herocar?.stats().ready ?? true);
    quiet = ready && now === last ? quiet + 1 : 0;
    last = now;
  }
}

async function checkShots(page, failures) {
  const pending = new Map();
  await mkdir(output, { recursive: true });
  // Props that load after the first frame keep stale shadows until the camera moves, so a slow machine would
  // start from a different picture. One unused look from somewhere else brings every start to the same state.
  const elsewhere = "dressing.streets";
  await page.evaluate(capture, { name: elsewhere, shot: shots[elsewhere], on: true });
  for (const [name, shot] of Object.entries(shots)) {
    if (shot.drive || shot.warm || shot.quality) await page.evaluate(prepare, { shot });
    let off;
    for (const on of [false, true]) {
      const file = name + (on ? "-on.png" : "-off.png");
      const actual = Buffer.from(await page.evaluate(capture, { name, shot, on }), "base64");
      if (!on) off = actual;
      else {
        const pair = compare(actual, off, shot.pairTolerance);
        console.log(name, pair.changed, "pixels between states");
        if (pair.pass) failures.push("Insufficient visual difference for " + name);
      }
      await writeFile(output + "/" + file, actual);
      if (update) {
        pending.set(file, PNG.sync.write(PNG.sync.read(actual), { colorType: 2 }));
        continue;
      }
      const expected = await readFile(goldens + "/" + file).catch(error => {
        if (error.code !== "ENOENT") throw error;
      });
      if (!expected) {
        failures.push("Missing golden " + file);
        continue;
      }
      const { pass, changed, total, diff } = compare(actual, expected);
      console.log(file, changed, "of", total, "pixels changed");
      if (!pass) {
        failures.push(file);
        await writeFile(output + "/diff-" + file, diff);
        await writeFile(output + "/expected-" + file, expected);
      }
    }
  }
  if (update && !failures.length) {
    await mkdir(goldens, { recursive: true });
    for (const [file, image] of pending) await writeFile(goldens + "/" + file, image);
  }
}

const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
let browser;
try {
  browser = await chromium.launch({
    channel: "chromium",
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
  const failures = [];
  page.on("pageerror", error => failures.push(error.message));
  page.on("console", msg => { if (msg.type() === "error") failures.push(msg.text()); });
  await page.addInitScript(installClock);
  await page.goto(server.resolvedUrls.local[0], { waitUntil: "networkidle", timeout: 90000 });
  const inventory = await page.evaluate(initialize);
  if (inventory.sort().join() !== Object.keys(shots).sort().join()) {
    throw new Error("Update visual shot list for runtime switches: " + inventory.join(", "));
  }
  await page.waitForLoadState("networkidle");
  await propsPlaced(page);
  await page.evaluate(() => window.reseedRandom());
  if (proof) await recordProof(page);
  else await checkShots(page, failures);
  if (failures.length) throw new Error(failures.join("\n"));
} finally {
  await browser?.close();
  await server.close();
}
