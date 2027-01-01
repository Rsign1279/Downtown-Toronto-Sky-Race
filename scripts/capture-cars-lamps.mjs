// Captures review screenshots of the cars and street lamps with the HUD hidden.
// Usage: node scripts/capture-cars-lamps.mjs <outDir> [baseUrl] [nameFilter]
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";

const out = process.argv[2];
if (!out) throw new Error("Pass an output directory");
const base = process.argv[3] ?? "http://127.0.0.1:4173/";
const filter = process.argv[4] ? new RegExp(process.argv[4]) : null;
await mkdir(out, { recursive: true });

// camera "orbit": angle in degrees from the car's nose, clockwise seen from above.
const orbit = (angle, dist, height, targetY = 0.55) => ({ angle, dist, height, targetY });
const CARS = ["harbor-gt", "lakeshore-rs", "queen-compact", "don-valley-v8"];
const SHOTS = [];
for (const car of CARS) {
  SHOTS.push({ name: `car-${car}-front34-day`, car, time: "day", orbit: orbit(35, 5.6, 1.45) });
  SHOTS.push({ name: `car-${car}-rear34-day`, car, time: "day", orbit: orbit(145, 5.6, 1.5) });
  SHOTS.push({ name: `car-${car}-side-day`, car, time: "day", orbit: orbit(90, 6, 0.95) });
  SHOTS.push({ name: `car-${car}-chase-day`, car, time: "day", camera: "chase" });
  SHOTS.push({ name: `car-${car}-cockpit-day`, car, time: "day", camera: "cockpit" });
  SHOTS.push({ name: `car-${car}-hood-day`, car, time: "day", camera: "hood" });
}
SHOTS.push({ name: "car-wheel-close-day", car: "lakeshore-rs", time: "day", orbit: orbit(62, 2.9, 0.7, 0.35) });
for (const time of ["dusk", "night"]) {
  SHOTS.push({ name: `car-front34-${time}`, car: "harbor-gt", time, orbit: orbit(35, 5.6, 1.45) });
  SHOTS.push({ name: `car-rear34-${time}`, car: "lakeshore-rs", time, orbit: orbit(145, 5.6, 1.5) });
  SHOTS.push({ name: `car-chase-${time}`, car: "don-valley-v8", time, camera: "chase" });
}
SHOTS.push({ name: "grid-day", car: "harbor-gt", time: "day", mode: "quick", orbit: orbit(158, 13, 3.6) });
SHOTS.push({ name: "chase-rain-night", car: "harbor-gt", time: "night", weather: "rain", camera: "chase" });
SHOTS.push({ name: "chase-low", car: "harbor-gt", time: "day", camera: "chase", quality: "low" });
SHOTS.push({ name: "chase-medium", car: "harbor-gt", time: "day", camera: "chase", quality: "medium" });
for (const time of ["day", "dusk", "night"]) {
  for (const circuit of ["old-town-loop", "financial-loop"]) {
    const tag = circuit.startsWith("old") ? "heritage" : "main";
    SHOTS.push({ name: `lamps-${tag}-street-${time}`, car: "harbor-gt", time, mode: "time-trial", circuit, orbit: orbit(180, 12, 1.7, 3.2) });
  }
}
// Lamp views stand near one fixture. "head", "under" and "base" are close-ups; "walk" looks along the street at eye height.
const LAMPS = {
  led: { type: "led", circuit: "financial-loop" },
  cobra: { type: "cobra", circuit: "financial-loop" },
  heritage: { type: "heritage", circuit: "old-town-loop" },
  "front-e": { type: "heritage", circuit: "old-town-loop", street: "Front Street East", x: 600, z: 390 },
  "king-e": { type: "heritage", circuit: "old-town-loop", street: "King Street East", x: 600, z: 550 },
  church: { type: "heritage", circuit: "old-town-loop", street: "Church Street", x: 510, z: 480 },
};
for (const time of ["day", "dusk", "night"]) {
  for (const [tag, lamp] of Object.entries(LAMPS)) {
    for (const view of lamp.street ? ["walk"] : ["head", "under", "base", "pool", "walk"]) {
      SHOTS.push({ name: `lampview-${tag}-${view}-${time}`, car: "harbor-gt", time, mode: "time-trial", circuit: lamp.circuit, lamp, view });
    }
  }
}

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1120, height: 630 }, deviceScaleFactor: 1 });
page.setDefaultTimeout(120000);
// CPU rasterizers draw at 400 px wide, too coarse for a review. Raise that in the served bundle only.
// Pass FAST=1 to see what the software path really shows.
if (!process.env.FAST) {
  await page.route(/assets\/.*\.js$/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace(/Math\.min\(1,400\//g, "Math.min(1,1280/") });
  });
}
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(msg.text());
});
await page.goto(base);
await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
await page.addStyleTag({ content: "#hud,aside{visibility:hidden!important}" });

let started = "";
for (const shot of SHOTS) {
  if (filter && !filter.test(shot.name)) continue;
  const mode = shot.mode ?? "free-roam";
  const quality = shot.quality ?? "high";
  const key = [mode, shot.car, shot.circuit, quality].join("|");
  await page.evaluate(
    ({ shot, quality }) => {
      const hook = window.__RACE_TEST__;
      hook.setTimeOfDay(shot.time);
      hook.setWeather(shot.weather ?? "dry");
      if (hook.graphics().quality !== quality) hook.setGraphics(quality);
    },
    { shot, quality },
  );
  if (key !== started) {
    await page.evaluate(() => window.__RACE_TEST__.quit());
    const pick = async (selector, value) => {
      await page.evaluate(
        ({ selector, value }) => {
          const node = document.querySelector(selector);
          node.value = value;
          node.dispatchEvent(new Event("change", { bubbles: true }));
        },
        { selector, value },
      );
    };
    await pick("select[data-field='carId']", shot.car);
    if (shot.circuit) await pick("select[data-field='circuitId']", shot.circuit);
    await page.evaluate((mode) => {
      window.__RACE_TEST__.start(mode);
      window.__RACE_TEST__.step(120);
    }, mode);
    started = key;
  }
  await page.evaluate((shot) => {
    const hook = window.__RACE_TEST__;
    if (shot.camera) return hook.setCamera(shot.camera);
    // A cockpit or hood mode left over from the last shot would keep the roof and glass open up close.
    hook.setCamera("chase");
    const { position: p, orientation: q } = hook.getState();
    if (shot.lamp) {
      const { type, street, x = p.x, z = p.z } = shot.lamp;
      const f = window.__fx.streetlamps.nearest(5000, x, z).find((l) => l.type === type && (!street || l.street === street));
      const [fx, fz] = [Math.sin(f.yaw), Math.cos(f.yaw)];
      // Offsets are metres along the street, then towards the road, from the foot of the pole.
      const at = (along, out, y) => [f.x + fz * along + fx * out, y, f.z - fx * along + fz * out];
      const tall = type !== "heritage";
      const views = {
        head: tall ? [at(3.2, 1.2, f.headY - 0.2), at(0, 2, f.headY)] : [at(1.5, 1, 4.1), at(0, 0, 4.05)],
        under: tall ? [at(2.2, 4.5, f.headY - 2.4), at(0, 2.2, f.headY)] : [at(0.9, 1.2, 2.3), at(0, 0, 3.9)],
        base: [at(1.9, -0.8, 1.25), at(0, 0, 0.55)],
        pool: [at(-16, 5, 7), at(5, 3.5, 0)],
        walk: [at(-15, 1.6, 1.7), at(6, 1.2, 3.4)],
      };
      const [eye, target] = views[shot.view];
      return hook.lookAt(...eye, ...target);
    }
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x));
    const o = shot.orbit;
    const a = yaw + (o.angle * Math.PI) / 180;
    hook.lookAt(p.x + Math.sin(a) * o.dist, o.height, p.z + Math.cos(a) * o.dist, p.x, o.targetY, p.z);
  }, shot);
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))),
  );
  await page.screenshot({ path: `${out}/${shot.name}.png` });
  console.log(shot.name, JSON.stringify(await page.evaluate(() => window.__RACE_TEST__.renderStats())));
}
await browser.close();
if (errors.length) {
  console.error(errors);
  process.exit(1);
}
