// Fixed camera captures for the visual gaps pass, with the HUD hidden.
// node scripts/capture-visual-gaps.mjs --url http://127.0.0.1:4173 --out DIR [--only id,id] [--quality high] [--width 1280] [--frames 5]
// Add --toggle stream.feature=off (several with commas, for example materials.sss=off,materials.bevels=off) to
// shoot the same build without a feature, for an on and off pair.
// The page is told it runs on a real GPU, so stills use the full size and the same code path players get.
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const args = Object.fromEntries(
  process.argv.slice(2).join(" ").split("--").filter(Boolean).map((part) => {
    const [key, ...rest] = part.trim().split(" ");
    return [key, rest.join(" ") || "true"];
  }),
);
const url = args.url ?? "http://127.0.0.1:4173";
const out = args.out ?? "captures";
const quality = args.quality ?? "high";
const width = Number(args.width ?? 1280);
const height = Math.round((width * 10) / 16);
const format = args.format ?? "png";

// pose is [x, y, z, targetX, targetY, targetZ]. street is [side, height, along, ahead, target height] from the car. viewpoint uses a saved skyline camera instead.
export const SHOTS = [
  { id: "chase-day", time: "day", weather: "dry", camera: "chase" },
  { id: "chase-morning", time: "morning", weather: "dry", camera: "chase" },
  { id: "chase-dusk", time: "dusk", weather: "dry", camera: "chase" },
  { id: "chase-night", time: "night", weather: "dry", camera: "chase" },
  { id: "chase-rain", time: "day", weather: "rain", camera: "chase" },
  { id: "street-day", time: "day", weather: "dry", street: [2, 1.7, -14, 30] },
  { id: "street-shade", time: "day", weather: "dry", street: [-5, 1.7, 60, 30] },
  { id: "asphalt-day", time: "day", weather: "dry", street: [0, 1.5, 6, 6] },
  { id: "asphalt-chase", time: "morning", weather: "dry", camera: "chase" },
  { id: "asphalt-chase-rain", time: "dusk", weather: "rain", camera: "chase" },
  { id: "bevel-chase", time: "day", weather: "dry", street: [-1.6, 2.6, -6.5, 16, 0.6] },
  { id: "sss-backlit", time: "morning", weather: "dry", street: [-3, 2.2, 6, 24, 7] },
  { id: "sss-glow", time: "dusk", weather: "dry", street: [1, 2.6, 44, -24, 7] },
  { id: "sss-frontlit", time: "dusk", weather: "dry", street: [-3, 2.2, 6, 24, 7] },
  { id: "gi-bounce", time: "day", weather: "dry", pose: [-1383, 2.8, 112, -1345, 1.2, 122.7] },
  { id: "pbr-chase", time: "day", weather: "dry", street: [3, 2.8, -8, 16, 1] },
  { id: "morning-0731", time: "morning", weather: "dry", pose: [-40, 240, 680, -240, 60, -20] },
  { id: "clouds-day", time: "day", weather: "dry", pose: [-80, 280, 620, -260, 330, -40] },
  { id: "clouds-dusk", time: "dusk", weather: "dry", pose: [420, 260, 180, -80, 290, -180] },
  { id: "harbour-day", time: "day", weather: "dry", viewpoint: "harbour-panorama" },
  { id: "harbour-dusk", time: "dusk", weather: "dry", viewpoint: "full-silhouette" },
  { id: "harbour-night", time: "night", weather: "dry", viewpoint: "harbour-panorama" },
  { id: "aerial-core", time: "day", weather: "dry", viewpoint: "aerial-core-lake" },
  { id: "islands-day", time: "day", weather: "dry", pose: [-300, 60, -1500, -700, 0, -2600] },
  { id: "overcast", time: "day", weather: "rain", viewpoint: "harbour-panorama" },
];

const only = args.only ? new Set(args.only.split(",")) : null;
const shots = SHOTS.filter((shot) => !only || only.has(shot.id));
await mkdir(out, { recursive: true });

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width, height } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(msg.text());
});
await page.addInitScript(() => {
  for (const type of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
    const original = type.prototype.getParameter;
    type.prototype.getParameter = function (name) {
      return name === 0x9246 ? "Capture GPU" : original.call(this, name);
    };
  }
  // A drawn frame has to survive until the canvas is read back.
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, options) {
    return getContext.call(this, kind, /webgl/.test(kind) ? { ...options, preserveDrawingBuffer: true } : options);
  };
  // Frames only advance when asked, so a slow CPU rasterizer spends nothing between stills.
  const queue = [];
  window.__pump = (now) => queue.splice(0).forEach((callback) => callback(now));
  window.requestAnimationFrame = (callback) => queue.push(callback);
}, quality);

await page.goto(url);
await page.waitForFunction(() => Boolean(window.__RACE_TEST__));
let clock = 1000;
// Returns the time of each frame. Reading a pixel back waits for the drawing to finish.
const pump = async (count) => {
  const times = [];
  for (let i = 0; i < count; i++) {
    clock += 400;
    times.push(await page.evaluate((now) => {
      const started = performance.now();
      window.__pump(now);
      const gl = document.querySelector("#view").getContext("webgl2");
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      return performance.now() - started;
    }, clock));
  }
  return times;
};
await pump(1);
await page.evaluate((value) => {
  if (window.__RACE_TEST__.graphics().quality !== value) window.__RACE_TEST__.setGraphics(value);
}, quality);
await page.evaluate(() => window.__RACE_TEST__.start("free-roam"));
await page.addStyleTag({ content: "#hud,[id$='panel']{display:none !important}" });
// Scans and texture loads finish over the first frames.
await pump(2);
await page.waitForLoadState("networkidle");

for (const entry of args.toggle ? args.toggle.split(",") : []) {
  const [, stream, feature, state] = /^(\w+)\.(\w+)=(on|off)$/.exec(entry) ?? [];
  const found = await page.evaluate(([id, name, on]) => {
    const api = window.__fx?.[id];
    if (!api?.setEnabled) return false;
    api.setEnabled(name, on);
    return true;
  }, [stream, feature, state === "on"]);
  if (!found) throw new Error(`Cannot switch ${entry}. Use stream.feature=off.`);
}

const report = [];
for (const shot of shots) {
  const started = Date.now();
  const time = await page.evaluate(({ time, weather }) => {
    const race = window.__RACE_TEST__;
    race.setTimeOfDay(time);
    race.setWeather(weather);
    return race.getRace()?.timeOfDay ?? time;
  }, shot);
  await page.evaluate((item) => {
    const race = window.__RACE_TEST__;
    window.__fx?.skyline?.setViewpoint(item.viewpoint ?? null);
    if (item.pose) race.lookAt(...item.pose);
    else if (item.street) {
      const [side, y, along, ahead, aim] = item.street;
      const state = race.getState();
      const q = state.orientation;
      const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x));
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const x = state.position.x + fx * along + fz * side;
      const z = state.position.z + fz * along - fx * side;
      const drop = aim ?? (ahead < 10 ? 0 : y);
      race.lookAt(x, y, z, x + fx * ahead, drop, z + fz * ahead);
    } else race.setCamera(item.camera ?? "chase");
  }, shot);
  const frames = (await pump(Number(args.frames ?? 5))).slice(2).sort((a, b) => a - b);
  const data = await page.evaluate(({ kind }) => {
    const canvas = document.querySelector("#view");
    const small = document.createElement("canvas");
    small.width = 320;
    small.height = 200;
    const ctx = small.getContext("2d");
    ctx.drawImage(canvas, 0, 0, 320, 200);
    const px = ctx.getImageData(0, 0, 320, 200).data;
    let sum = 0;
    let black = 0;
    let blown = 0;
    let top = 0;
    let topCount = 0;
    const count = px.length / 4;
    for (let i = 0; i < px.length; i += 4) {
      const luma = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
      sum += luma;
      if (luma < 6) black += 1;
      if (px[i] > 250 && px[i + 1] > 250 && px[i + 2] > 250) blown += 1;
      if (i / 4 < count * 0.2) {
        top += luma;
        topCount += 1;
      }
    }
    return {
      image: canvas.toDataURL(kind === "png" ? "image/png" : "image/jpeg", 0.86),
      stats: {
        mean: +(sum / count).toFixed(1),
        top: +(top / topCount).toFixed(1),
        black: +(black / count).toFixed(4),
        blown: +(blown / count).toFixed(4),
        ...window.__RACE_TEST__.renderStats(),
        ...(({ memoryTextures, memoryGeometries, programs }) => ({ textures: memoryTextures, geometries: memoryGeometries, programs }))(
          window.__fx.lighting.stats().shadows,
        ),
      },
    };
  }, { kind: format });
  const file = path.join(out, `${shot.id}.${format === "png" ? "png" : "jpg"}`);
  await writeFile(file, Buffer.from(data.image.split(",")[1], "base64"));
  report.push({ id: shot.id, time, ...data.stats, frameMs: Math.round(frames[Math.floor(frames.length / 2)] ?? 0), seconds: (Date.now() - started) / 1000 });
  console.log(JSON.stringify(report.at(-1)));
}
await browser.close();
await writeFile(path.join(out, "report.json"), JSON.stringify({ quality, width, toggle: args.toggle ?? null, report, errors }, null, 2));
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
}
