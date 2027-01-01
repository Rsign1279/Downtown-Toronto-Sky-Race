import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { preview } from "vite";
import { measure } from "./perf-browser.mjs";
import { compareBudget, featureLimits, parseBudgets } from "./perf-budget.mjs";

const { values } = parseArgs({ options: {
  scenario: { type: "string", default: "stationary" },
  quality: { type: "string", default: "high" },
  feature: { type: "string", default: "all" },
  samples: { type: "string", default: "20" },
  warmup: { type: "string", default: "6" },
  budgets: { type: "string" },
  reuse: { type: "boolean" },
  native: { type: "boolean" },
} });
function select(input, names) {
  if (input === "all") return names;
  const chosen = [...new Set(input.split(","))];
  for (const name of chosen) {
    if (!names.includes(name)) throw new Error(`Unknown selection ${name}. Choose from ${names.join(", ")}`);
  }
  return chosen;
}
const scenarios = select(values.scenario, ["stationary", "drive", "rain", "snow", "night", "dusk"]);
const qualities = select(values.quality, ["low", "medium", "high"]);
const samples = Number(values.samples);
const warmup = Number(values.warmup);
if (!Number.isInteger(warmup) || warmup < 1 || warmup > 1000) throw new Error("Expected 1 to 1000 warmup frames");
if (!Number.isInteger(samples) || samples < 1 || samples > 1000) throw new Error("Expected 1 to 1000 samples");
const defaults = parseBudgets(await readFile(new URL("./perf-budgets.json", import.meta.url), "utf8"));
const overrides = values.budgets ? parseBudgets(await readFile(values.budgets, "utf8")) : {};
const errors = [];
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
let browser, sharedPage;
async function trial(options) {
  const page = sharedPage ?? await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    if (!sharedPage) {
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
      await page.addInitScript(quality => {
        window.__PERF_GPU__ = window.__PERF_FIXED__ = true;
        // Avoid allocating the high quality city before measuring a lower preset.
        if (quality !== "high") localStorage.setItem("toronto-sky-race-v1",
          JSON.stringify({ version: 1, settings: { graphics: quality } }));
      }, options.quality);
      await page.goto(server.resolvedUrls.local[0], { waitUntil: "commit" });
      await page.waitForFunction(() => window.__RACE_TEST__?.ready, null, { timeout: 180000 });
      if (values.reuse) sharedPage = page;
    }
    const result = await page.evaluate(measure, { ...options, samples });
    for (const key of ["medianMs", "calls", "triangles", "textures", "programs"]) {
      if (!(Number.isFinite(result[key]) && result[key] > 0)) throw new Error("Invalid measurement " + key);
    }
    return result;
  } finally {
    if (!sharedPage) await page.close();
  }
}

try {
  browser = await chromium.launch({
    channel: process.env.CI ? "chromium" : "chrome",
    args: ["--enable-webgl-developer-extensions", ...(values.native ? [] :
      ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])],
  });
  for (const quality of qualities) for (const scenario of scenarios) {
    if (sharedPage && scenario === scenarios[0]) {
      await sharedPage.close();
      sharedPage = undefined;
    }
    const run = { quality, scenario, samples, warmup, reuse: !!values.reuse };
    const baseline = await trial(run);
    console.log(JSON.stringify({ ...run, baseline }));
    for (const name of Object.keys(overrides)) {
      if (name !== "*" && !baseline.features.includes(name)) throw new Error("Unknown budget feature " + name);
    }
    if (values.feature === "none") continue;
    const rows = [];
    for (const feature of select(values.feature, baseline.features)) {
      const off = await trial({ ...run, feature, on: false });
      const on = await trial({ ...run, feature, on: true });
      if (scenario !== "stationary" && (off.distance !== on.distance || off.speedKmh !== on.speedKmh)) {
        throw new Error("Mismatched driving samples for " + feature + ". Check the production build.");
      }
      const calibration = baseline.calibration.includes(feature);
      if (off.renderer !== on.renderer) throw new Error("Renderer changed while measuring " + feature);
      const hardware = !!values.native && !/swiftshader|llvmpipe|softpipe|unknown/i.test(on.renderer);
      const limits = featureLimits(defaults, overrides, feature, calibration, hardware);
      const delta = {};
      for (const key of Object.keys(defaults["*"])) {
        delta[key] = on[key] === null || off[key] === null ? null : on[key] - off[key];
      }
      const failures = compareBudget(delta, limits);
      console.log(JSON.stringify({ ...run, feature, off, on, delta, limits, failures }));
      rows.push({ feature, ...delta, failures: Object.keys(limits).length ? failures.length : "report only" });
      for (const reason of failures) errors.push(`${quality} ${scenario} ${feature} ${reason}`);
    }
    console.table(rows);
  }
  if (errors.length) throw new Error(errors.join("\n"));
} finally {
  await browser?.close();
  await server.close();
}
