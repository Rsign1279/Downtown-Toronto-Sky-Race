// Run with node scripts/capture-motionblur.mjs /absolute/output/directory [stills|clip|perf]
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const [, , directory, mode = "stills"] = process.argv;
if (!directory || !["stills", "clip", "perf"].includes(mode)) throw Error("Supply an output directory and capture mode");
await mkdir(directory, { recursive: true });

// Drive the normal frame loop from fixed simulation steps on a private local server.
// No changes to the game bundle or production clock.
const server = await createServer({
  server: { port: 0, strictPort: false, hmr: false },
  plugins: [{
    name: "fixed-step-capture",
    enforce: "pre",
    transform(source, id) {
      if (id !== resolve("src/main.ts")) return;
      return source.replaceAll("requestAnimationFrame(frame);", "")
        .replace("  simLoop();", "")
        .replace("      catchUp(performance.now());", "")
        .concat(`
          window.captureFrame = () => {
            cameraSnap = true;
            drawFrame(last + 1000 / 30);
            finishDrawing(view.renderer);
          };
        `);
    },
  }],
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({
    channel: process.env.CI ? "chromium" : "chrome",
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on("pageerror", console.error);
  page.on("console", m => { if (m.type() === "error") console.error(m.text()); });
  await page.goto(server.resolvedUrls.local[0], { timeout: 120000 });
  await page.waitForFunction(() => window.__RACE_TEST__?.ready, null, { timeout: 120000 });
  await page.evaluate(async mode => {
    const game = window.__RACE_TEST__;
    game.start("free-roam");
    if (mode === "clip") game.setTimeOfDay("dusk");
    game.setInput({ throttle: 1 });
    // Follow the bend on Front Street West. A straight run hits a prop.
    game.step(9 * 120);
    game.setInput({ steer: 0.022 });
    game.step(120);
    game.setInput({ steer: 0 });
    game.step(120 * (mode === "clip" ? 3 : 6));
    const canvas = document.querySelector("#view");
    window.shot = () => canvas.toDataURL().split(",")[1];
    if (mode === "stills") {
      // The second draw at the same instant must not advance eye adaptation.
      const { GradePass } = await import("/src/fx/postfx/grading.ts");
      const measure = GradePass.prototype.measureExposure;
      GradePass.prototype.measureExposure = function (...args) {
        if (window.__fx.postfx.toggles().motionBlur) measure.apply(this, args);
      };
    }
    if (mode === "perf") {
      const { MotionBlurPass } = await import("/src/fx/postfx/motionblur.ts");
      const apply = MotionBlurPass.prototype.apply;
      const gl = canvas.getContext("webgl2");
      const pixel = new Uint8Array(4);
      const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      MotionBlurPass.prototype.apply = function (...args) {
        sync();
        const t = performance.now();
        const drawn = apply.apply(this, args);
        sync();
        window.passMs = drawn ? performance.now() - t : null;
        return drawn;
      };
    }
    window.captureFrame();
  }, mode);
  async function save(name, data) {
    await writeFile(resolve(directory, name + ".png"), Buffer.from(data, "base64"));
    console.log(name);
  }
  if (mode === "stills") {
    for (const time of ["day", "dusk", "night"]) {
      const pair = await page.evaluate(time => {
        const game = window.__RACE_TEST__;
        game.setTimeOfDay(time);
        const fx = window.__fx.postfx;
        fx.setEnabled("motionBlur", true);
        for (let i = 0; i < 3; i++) {
          game.step(4);
          window.captureFrame();
        }
        const on = window.shot();
        const stats = fx.stats();
        fx.setEnabled("motionBlur", false);
        fx.module.render();
        return { on, off: window.shot(), speed: game.getState().speedKmh, stats };
      }, time);
      console.log(pair.speed, pair.stats);
      await save(time + "-off", pair.off);
      await save(time + "-on", pair.on);
    }
  } else if (mode === "clip") {
    for (let i = 0; i < 120; i++) {
      const frame = await page.evaluate(i => {
        const game = window.__RACE_TEST__;
        if (i % 60 === 0) window.__fx.postfx.setEnabled("motionBlur", i >= 60);
        const prev = game.cameraPose();
        game.step(4);
        window.captureFrame();
        const next = game.cameraPose();
        if (Math.hypot(next.x - prev.x, next.z - prev.z) < 1.35) throw Error("Chase camera stopped");
        return { image: window.shot(), speed: game.getState().speedKmh, strength: window.__fx.postfx.stats().motionBlurStrength };
      }, i);
      if (frame.speed < 150 || (i >= 60) !== (frame.strength > 0)) throw Error("Invalid driving frame");
      await save("frame_" + String(i).padStart(4, "0"), frame.image);
    }
  } else {
    for (const quality of ["low", "medium", "high"]) {
      const samples = await page.evaluate(quality => {
        const game = window.__RACE_TEST__;
        game.setGraphics(quality);
        const samples = [];
        for (let i = 0; i < 15; i++) {
          game.step(4);
          const start = performance.now();
          window.captureFrame();
          const frame = performance.now() - start;
          if (i >= 4) samples.push({ frame, pass: window.passMs, speed: game.getState().speedKmh });
        }
        return samples;
      }, quality);
      if (samples.some(s => !s.pass || s.speed < 150)) throw Error(JSON.stringify(samples));
      const median = key => samples.map(s => s[key]).sort((a, b) => a - b)[5];
      console.log({ quality, samples, frame: median("frame"), pass: median("pass"), percent: 100 * median("pass") / median("frame") });
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
