import { chromium } from "playwright";
import { preview } from "vite";

const limits = { medianMs: 1200, calls: 1450, triangles: 3450000 };
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.CI ? "chromium" : "chrome",
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
  await page.goto(server.resolvedUrls.local[0], { waitUntil: "commit" });
  await page.waitForFunction(() => window.__RACE_TEST__?.ready, null, { timeout: 90000 });
  await page.evaluate(() => window.__RACE_TEST__.start("time-trial"));
  const result = await page.evaluate(async () => {
    const game = window.__RACE_TEST__;
    const fx = window.__fx;
    const streams = ["dressing", "skyline", "lighting", "materials", "postfx", "crowd"];
    for (const name of streams) {
      if (!fx[name]?.stats()) throw new Error("Missing FX stream " + name);
    }
    const switches = [fx.lighting.features, fx.materials.toggles, fx.postfx.toggles()];
    if (switches.some(group => Object.values(group).includes(false)) ||
        document.querySelector('input[data-sky]:not([data-sky="flyover"]):not(:checked)') ||
        document.querySelector("#fx-dressing-panel input[data-feature]:not(:checked)")) {
      throw new Error("Expected all FX enabled");
    }
    if (game.preview().circuitId !== "financial-loop" || !fx.crowd.stats().enabled || !fx.crowd.stats().spectators ||
        game.camera() !== "chase" || game.graphics().quality !== "high") {
      throw new Error("Expected high quality chase view with spectators");
    }
    const frames = [];
    let last = game.renderStats();
    const start = performance.now();
    while (frames.length < 26) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const now = performance.now();
      if (now - start > 120000) throw new Error("Render sampling timed out");
      // presentScene replaces the stats object only when it renders a new frame.
      const stats = game.renderStats();
      if (stats !== last) {
        frames.push({ ...stats, now });
        last = stats;
      }
    }
    const samples = frames.slice(6);
    const times = samples.map((frame, i) => frame.now - frames[i + 5].now).sort((a, b) => a - b);
    return {
      circuit: game.preview().circuitId,
      streams,
      crowd: fx.crowd.stats(),
      medianMs: (times[9] + times[10]) / 2,
      p95Ms: times[18],
      calls: Math.max(...samples.map(f => f.calls)),
      triangles: Math.max(...samples.map(f => f.triangles)),
    };
  });
  console.log(JSON.stringify(result, null, 2));
  for (const [key, limit] of Object.entries(limits)) {
    const value = result[key];
    if (!(value > 0 && value <= limit)) errors.push(`${key} measured ${value}, expected (0, ${limit}]`);
  }
  if (errors.length) throw new Error(errors.join("\n"));
} finally {
  await browser?.close();
  await server.close();
}
