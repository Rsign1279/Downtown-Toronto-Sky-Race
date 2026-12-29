import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";

const outDir = "/opt/cursor/artifacts";
const refDir = "/cursor/stores/bot/toronto-reference";

const shots = [
  { id: "7m00-sunny-clouds", ref: "5_07m00s_sunny-clouds-over-towers.jpg", time: "day", weather: "dry", pose: [180, 210, 260, -180, 70, -80] },
  { id: "7m31-soft-evening", ref: "5_07m31s_soft-evening-light.jpg", time: "dusk", weather: "dry", pose: [40, 160, 340, -220, 60, -40] },
  { id: "8m01-golden-hour", ref: "5_08m01s_golden-hour-aerial.jpg", time: "dusk", weather: "dry", pose: [320, 230, -40, -80, 50, -220] },
  { id: "9m40-blue-hour", ref: "5_09m40s_blue-hour-city.jpg", time: "dusk", weather: "dry", pose: [80, 150, 420, -200, 40, 20] },
  { id: "3m18-overcast", ref: "5_03m18s_overcast-skyline.jpg", time: "day", weather: "rain", pose: [60, 130, 520, -240, 50, 40] },
  { id: "9m05-harbour-water", ref: "1_09m05s_waterfront-west-cluster.jpg", time: "day", weather: "dry", pose: [-420, 14, -1480, -480, 90, -280] },
  { id: "9m30-dusk-water", ref: "1_09m30s_full-skyline-silhouette.jpg", time: "dusk", weather: "dry", pose: [-280, 10, -1520, -360, 70, -260] },
  { id: "6m56-wet-street", ref: "4_06m56s_wet-street-blue-hour.jpg", time: "dusk", weather: "rain", pose: [-1220, 6, -360, -1080, 2, -250] },
  { id: "8m11-glass-reflect", ref: "3_08m11s_glass-reflection-closeup.jpg", time: "day", weather: "dry", pose: [-90, 36, -70, -160, 48, -140] },
];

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

await browser.close();
console.log(written.join("\n"));
