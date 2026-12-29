import { chromium } from "playwright";
import { copyFile, mkdir, readdir } from "node:fs/promises";

const out = "/opt/cursor/artifacts";
await mkdir(out, { recursive: true });

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
});

async function openPage(record) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    recordVideo: record ? { dir: "/tmp/stage4-video", size: { width: 1440, height: 900 } } : undefined,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await page.goto("http://127.0.0.1:4173/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  return { context, page, errors };
}

async function shot(page, name) {
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/${name}.png` });
}

async function startFreeRoam(page) {
  await page.getByTestId("main-menu").waitFor();
  await page.getByRole("button", { name: "Free roam" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await page.locator(".street").waitFor();
}

async function driveBriefly(page, seconds = 1.6) {
  await page.keyboard.down("KeyW");
  await page.evaluate((value) => window.__RACE_TEST__.advanceRace(value), seconds);
  await page.waitForFunction(() => (window.__RACE_TEST__?.getState().speedKmh ?? 0) > 12, null, { timeout: 15000 });
  await page.keyboard.up("KeyW");
}

async function waitAtmosphere(page, timeOfDay, weather) {
  await page.waitForFunction(
    ({ timeOfDay, weather }) => {
      const atmosphere = window.__RACE_TEST__?.atmosphere();
      return atmosphere?.timeOfDay === timeOfDay && atmosphere?.weather === weather;
    },
    { timeOfDay, weather },
    { timeout: 20000 },
  );
}

const shots = await openPage(false);
await shots.page.getByTestId("main-menu").waitFor();
await shot(shots.page, "stage4_menu");
await shots.page.getByRole("button", { name: "Settings" }).click();
await shots.page.getByTestId("settings-menu").waitFor();
await shot(shots.page, "stage4_settings");
await shots.page.getByRole("button", { name: "Back" }).click();

await startFreeRoam(shots.page);
await shots.page.evaluate(() => {
  window.__RACE_TEST__.setWeather("dry");
  window.__RACE_TEST__.setTimeOfDay("day");
  window.__RACE_TEST__.setGraphics("high");
  window.__RACE_TEST__.setCamera("chase");
});
await driveBriefly(shots.page, 1.8);
await shot(shots.page, "stage4_day_dry_chase");

await shots.page.evaluate(() => window.__RACE_TEST__.setCamera("hood"));
await shot(shots.page, "stage4_hood");
await shots.page.evaluate(() => window.__RACE_TEST__.setCamera("cockpit"));
await shots.page.getByTestId("dashboard").waitFor();
await shot(shots.page, "stage4_cockpit_dashboard");
await shots.page.evaluate(() => window.__RACE_TEST__.setCamera("bumper"));
await shot(shots.page, "stage4_bumper");

async function conditionShot(weather, timeOfDay, name, graphics = "high") {
  await shots.page.evaluate(() => window.__RACE_TEST__.quit());
  await startFreeRoam(shots.page);
  await shots.page.evaluate(
    ({ weather, timeOfDay, graphics }) => {
      window.__RACE_TEST__.setWeather(weather);
      window.__RACE_TEST__.setTimeOfDay(timeOfDay);
      window.__RACE_TEST__.setGraphics(graphics);
      window.__RACE_TEST__.setCamera("chase");
    },
    { weather, timeOfDay, graphics },
  );
  await waitAtmosphere(shots.page, timeOfDay, weather);
  if (weather !== "dry") {
    await shots.page.waitForFunction(() => (window.__RACE_TEST__.effects()?.particles ?? 0) > 0, null, { timeout: 15000 });
  }
  await driveBriefly(shots.page, 1.5);
  await shot(shots.page, name);
}

await conditionShot("rain", "day", "stage4_rain");
await conditionShot("snow", "day", "stage4_snow");
await conditionShot("dry", "dusk", "stage4_dusk");
await conditionShot("dry", "night", "stage4_night");
await conditionShot("dry", "night", "stage4_night_low", "low");
await conditionShot("rain", "night", "stage4_rain_night_drive");

await shots.context.close();
if (shots.errors.length) {
  console.error(shots.errors);
  process.exit(1);
}

await mkdir("/tmp/stage4-video", { recursive: true });
const clip = await openPage(true);
await clip.page.getByRole("button", { name: "Quick race" }).click();
await clip.page.locator("select[data-field='circuitId']").selectOption("old-town-loop");
await clip.page.locator("select[data-field='laps']").selectOption("1");
await clip.page.locator("select[data-field='difficulty']").selectOption("easy");
await clip.page.locator("select[data-setting='weather']").selectOption("dry");
await clip.page.locator("select[data-setting='timeOfDay']").selectOption("day");
await clip.page.getByRole("button", { name: "Start" }).click();
await clip.page.waitForFunction(() => window.__RACE_TEST__?.getRace()?.phase === "racing", null, { timeout: 20000 });
await clip.page.evaluate(() => {
  window.__RACE_TEST__.drivePlayer(true);
  window.__RACE_TEST__.setCamera("chase");
});
await clip.page.waitForTimeout(8000);
await clip.page.evaluate(() => window.__RACE_TEST__.advanceRace(6));
await shot(clip.page, "stage4_race_pack");
await clip.page.evaluate(() => window.__RACE_TEST__.advanceRace(5));
await clip.page.evaluate(() => window.__RACE_TEST__.startReplay());
await clip.page.getByTestId("replay-screen").waitFor();
await clip.page.waitForTimeout(1500);
await shot(clip.page, "stage4_replay");

const video = clip.page.video();
await clip.context.close();
await browser.close();
if (video) {
  await copyFile(await video.path(), `${out}/stage4_gameplay.webm`);
} else {
  const files = await readdir("/tmp/stage4-video");
  const webm = files.find((name) => name.endsWith(".webm"));
  if (!webm) throw new Error("gameplay video was not recorded");
  await copyFile(`/tmp/stage4-video/${webm}`, `${out}/stage4_gameplay.webm`);
}
if (clip.errors.length) {
  console.error(clip.errors);
  process.exit(1);
}
console.log("captured stage 4 artifacts");
