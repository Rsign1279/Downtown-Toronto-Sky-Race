import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const outDir = "/opt/cursor/artifacts";
mkdirSync(outDir, { recursive: true });

const shots = [
  {
    id: "6m46-red-transit",
    ref: "/cursor/stores/bot/toronto-reference/4_06m46s_red-transit-lane-street.jpg",
    time: "dusk",
    weather: "dry",
    pose: [-760, 7.5, 136, -640, 2.2, 174],
  },
  {
    id: "6m56-wet-blue-hour",
    ref: "/cursor/stores/bot/toronto-reference/4_06m56s_wet-street-blue-hour.jpg",
    time: "dusk",
    weather: "rain",
    pose: [-760, 7, 136, -640, 2, 174],
  },
  {
    id: "3m26-low-rise",
    ref: "/cursor/stores/bot/toronto-reference/4_03m26s_low-rise-corridor.jpg",
    time: "day",
    weather: "dry",
    pose: [-1228, 6.5, -368, -1226, 2.2, -280],
  },
  {
    id: "3m06-rail-corridor",
    ref: "/cursor/stores/bot/toronto-reference/4_03m06s_rail-corridor-green-roof.jpg",
    time: "day",
    weather: "dry",
    pose: [-78, 11, -248, -108, 2.2, -150],
  },
  {
    id: "5m50-rail-cut",
    ref: "/cursor/stores/bot/toronto-reference/4_05m50s_rail-cut-and-rooftops.jpg",
    time: "day",
    weather: "dry",
    pose: [-250, 22, -230, -180, 2, -150],
  },
  {
    id: "5m10-campus",
    ref: "/cursor/stores/bot/toronto-reference/4_05m10s_campus-and-parks.jpg",
    time: "day",
    weather: "dry",
    pose: [-255, 48, 1480, -255, 2, 1620],
  },
  {
    id: "5m30-tree-canopy",
    ref: "/cursor/stores/bot/toronto-reference/1_05m30s_distant-skyline-over-trees.jpg",
    time: "day",
    weather: "dry",
    pose: [-420, 42, 980, -80, 18, 200],
  },
  {
    id: "9m05-harbour",
    ref: "/cursor/stores/bot/toronto-reference/1_09m05s_waterfront-west-cluster.jpg",
    time: "day",
    weather: "dry",
    pose: [-300, 7, -870, -295, 1.2, -790],
  },
  {
    id: "9m30-boats",
    ref: "/cursor/stores/bot/toronto-reference/1_09m30s_full-skyline-silhouette.jpg",
    time: "dusk",
    weather: "dry",
    pose: [-300, 6.5, -868, -294, 1.3, -792],
  },
];

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto("http://127.0.0.1:4173/", { waitUntil: "networkidle" });
await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
await page.getByRole("button", { name: "Free roam" }).click();
await page.getByRole("button", { name: "Start" }).click();
await page.waitForTimeout(800);
await page.evaluate(() => {
  const panel = document.getElementById("fx-dressing-panel");
  if (panel) panel.style.display = "none";
});

const chasePath = `${outDir}/dressing-chase.png`;
await page.screenshot({ path: chasePath });

const stats = await page.evaluate(() => {
  const fx = window.__fx?.dressing;
  return fx?.stats?.() ?? null;
});
writeFileSync(`${outDir}/dressing-stats.json`, JSON.stringify(stats, null, 2));

for (const shot of shots) {
  await page.evaluate(({ time, weather, pose }) => {
    window.__RACE_TEST__.setTimeOfDay(time);
    window.__RACE_TEST__.setWeather(weather);
    window.__RACE_TEST__.lookAt(pose[0], pose[1], pose[2], pose[3], pose[4], pose[5]);
  }, shot);
  await page.waitForTimeout(350);
  const gamePath = `${outDir}/dressing-${shot.id}-game.png`;
  await page.screenshot({ path: gamePath });
  const side = `${outDir}/dressing-${shot.id}-side-by-side.png`;
  const py = `
from PIL import Image
ref = Image.open(${JSON.stringify(shot.ref)}).convert("RGB")
game = Image.open(${JSON.stringify(gamePath)}).convert("RGB")
h = 540
ref = ref.resize((int(ref.width * h / ref.height), h))
game = game.resize((int(game.width * h / game.height), h))
canvas = Image.new("RGB", (ref.width + game.width, h), (12, 16, 22))
canvas.paste(ref, (0, 0))
canvas.paste(game, (ref.width, 0))
canvas.save(${JSON.stringify(side)})
`;
  const result = spawnSync("python3", ["-c", py], { encoding: "utf8" });
  if (result.status !== 0) {
    console.error(result.stderr);
  }
}

await browser.close();
console.log("captured", shots.length, "comparisons", stats);
