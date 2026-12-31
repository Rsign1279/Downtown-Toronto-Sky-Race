import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";

const outDir = "/opt/cursor/artifacts";
const refDir = "/cursor/stores/bot/toronto-reference";

const shots = [
  { id: "7m00-sunny-clouds", ref: "5_07m00s_sunny-clouds-over-towers.jpg", time: "day", weather: "dry", pose: [-80, 280, 620, -260, 70, -40] },
  { id: "4m12-residential-towers", ref: "3_04m12s_residential-towers-and-field.jpg", time: "day", weather: "dry", pose: [-980, 160, -180, -1180, 18, -420] },
  { id: "7m31-soft-evening", ref: "5_07m31s_soft-evening-light.jpg", time: "dusk", weather: "dry", pose: [-40, 240, 680, -240, 60, -20] },
  { id: "8m01-golden-hour", ref: "5_08m01s_golden-hour-aerial.jpg", time: "dusk", weather: "dry", pose: [420, 260, 180, -80, 50, -180] },
  { id: "9m40-blue-hour", ref: "5_09m40s_blue-hour-city.jpg", time: "dusk", weather: "dry", pose: [40, 230, 760, -220, 40, 40] },
  { id: "3m18-overcast", ref: "5_03m18s_overcast-skyline.jpg", time: "day", weather: "rain", pose: [20, 220, 820, -240, 50, 20] },
  { id: "9m05-harbour-water", ref: "1_09m05s_waterfront-west-cluster.jpg", time: "day", weather: "dry", pose: [-420, 16, -1520, -480, 80, -280] },
  { id: "9m30-dusk-water", ref: "1_09m30s_full-skyline-silhouette.jpg", time: "dusk", weather: "dry", pose: [-280, 14, -1540, -360, 70, -260] },
  { id: "6m56-wet-street", ref: "4_06m56s_wet-street-blue-hour.jpg", time: "dusk", weather: "rain", pose: [-1220, 8, -340, -1100, 2, -250] },
  { id: "8m11-glass-reflect", ref: "3_08m11s_glass-reflection-closeup.jpg", time: "day", weather: "dry", pose: [-1228, 4.2, -352, -1180, 8, -300] },
];

async function hideHud(page) {
  await page.addStyleTag({ content: "#hud,#toronto-fx-lighting-panel{display:none !important}" });
}

function compose(refPath, gamePath, dest) {
  const py = `
from PIL import Image
left = Image.open(${JSON.stringify(refPath)}).convert("RGB")
right = Image.open(${JSON.stringify(gamePath)}).convert("RGB")
height = 540
left_w = round(left.width / left.height * height)
right_w = round(right.width / right.height * height)
left = left.resize((left_w, height), Image.Resampling.LANCZOS)
right = right.resize((right_w, height), Image.Resampling.LANCZOS)
out = Image.new("RGB", (left_w + right_w, height))
out.paste(left, (0, 0))
out.paste(right, (left_w, 0))
out.save(${JSON.stringify(dest)})
`;
  const result = spawnSync("python3", ["-c", py], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr || "compose failed");
}

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await mkdir(outDir, { recursive: true });
await page.goto("http://127.0.0.1:4173/");
await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
await page.getByRole("button", { name: "Free roam" }).click();
await page.getByRole("button", { name: "Start" }).click();
await page.waitForSelector(".street");
await hideHud(page);

const written = [];
for (const shot of shots) {
  await page.evaluate((value) => window.__RACE_TEST__.setTimeOfDay(value), shot.time);
  await page.evaluate((value) => window.__RACE_TEST__.setWeather(value), shot.weather);
  await page.evaluate((pose) => window.__RACE_TEST__.lookAt(...pose), shot.pose);
  await page.waitForTimeout(800);
  const gamePath = path.join(outDir, `lighting-${shot.id}-game.png`);
  await page.screenshot({ path: gamePath });
  written.push(gamePath);
  const comparePath = path.join(outDir, `lighting-${shot.id}-compare.png`);
  compose(path.join(refDir, shot.ref), gamePath, comparePath);
  written.push(comparePath);
}

await page.evaluate(() => {
  window.__RACE_TEST__.setCamera("chase");
  window.__RACE_TEST__.setTimeOfDay("day");
  window.__RACE_TEST__.setWeather("dry");
});
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(outDir, "lighting-chase-day.png") });
written.push(path.join(outDir, "lighting-chase-day.png"));

await page.evaluate(() => {
  window.__RACE_TEST__.setTimeOfDay("dusk");
  window.__RACE_TEST__.setWeather("rain");
});
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(outDir, "lighting-chase-dusk-rain.png") });
written.push(path.join(outDir, "lighting-chase-dusk-rain.png"));

await page.evaluate(() => {
  window.__RACE_TEST__.setTimeOfDay("night");
  window.__RACE_TEST__.setWeather("dry");
});
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(outDir, "lighting-chase-night.png") });
written.push(path.join(outDir, "lighting-chase-night.png"));

await page.evaluate(() => {
  window.__RACE_TEST__.setCamera("chase");
  window.__RACE_TEST__.setTimeOfDay("day");
  window.__RACE_TEST__.setWeather("dry");
});
for (const feature of ["shadows", "gi", "reflections", "sky"]) {
  await page.evaluate((id) => window.__fx.lighting.setEnabled(id, false), feature);
  await page.waitForTimeout(400);
  const offPath = path.join(outDir, `lighting-${feature}-off.png`);
  await page.screenshot({ path: offPath });
  written.push(offPath);
  await page.evaluate((id) => window.__fx.lighting.setEnabled(id, true), feature);
  await page.waitForTimeout(400);
  const onPath = path.join(outDir, `lighting-${feature}-on.png`);
  await page.screenshot({ path: onPath });
  written.push(onPath);
}

await browser.close();
console.log(written.join("\n"));
