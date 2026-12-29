import { expect, test } from "@playwright/test";

test("cycles cameras, weather, time of day, and quality without errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await page.getByRole("button", { name: "Free roam" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.locator(".street")).toBeVisible();
  await page.waitForFunction(() => window.__RACE_TEST__!.audio().started === true);

  for (const camera of ["chase", "hood", "cockpit", "bumper"] as const) {
    await page.evaluate((mode) => window.__RACE_TEST__!.setCamera(mode), camera);
    await page.waitForFunction((mode) => window.__RACE_TEST__!.camera() === mode, camera);
    const current = await page.evaluate(() => window.__RACE_TEST__!.camera());
    expect(current).toBe(camera);
    if (camera === "cockpit") await expect(page.getByTestId("dashboard")).toBeVisible();
  }

  for (const weather of ["dry", "rain", "snow"] as const) {
    await page.evaluate((value) => window.__RACE_TEST__!.setWeather(value), weather);
    await page.waitForFunction((value) => window.__RACE_TEST__!.getRace()?.weather === value, weather);
    const race = await page.evaluate(() => window.__RACE_TEST__!.getRace());
    expect(race?.weather).toBe(weather);
    if (weather !== "dry") {
      await page.waitForFunction(() => (window.__RACE_TEST__!.effects()?.particles ?? 0) > 20);
    }
  }

  for (const time of ["day", "dusk", "night"] as const) {
    await page.evaluate((value) => window.__RACE_TEST__!.setTimeOfDay(value), time);
    await page.waitForFunction((value) => window.__RACE_TEST__!.atmosphere()?.timeOfDay === value, time);
    const atmosphere = await page.evaluate(() => window.__RACE_TEST__!.atmosphere());
    expect(atmosphere?.timeOfDay).toBe(time);
    if (time === "night") {
      expect(atmosphere?.windowGlow ?? 0).toBeGreaterThan(0.5);
      expect(atmosphere?.headlight ?? 0).toBeGreaterThan(0.5);
      const lights = await page.evaluate(() => window.__RACE_TEST__!.lights());
      const player = await page.evaluate(() => window.__RACE_TEST__!.getState().position);
      expect(lights.beams.some((beam) => beam.intensity > 20)).toBe(true);
      expect(lights.street.length).toBeGreaterThan(0);
      expect(lights.street.every((light) => Math.hypot(light.x - player.x, light.z - player.z) < 40)).toBe(true);
    }
  }

  const costs: number[] = [];
  for (const quality of ["low", "medium", "high"] as const) {
    await page.evaluate((value) => window.__RACE_TEST__!.setGraphics(value), quality);
    await page.waitForFunction((value) => window.__RACE_TEST__!.graphics().quality === value, quality);
    const graphics = await page.evaluate(() => window.__RACE_TEST__!.graphics());
    expect(graphics.quality).toBe(quality);
    costs.push(graphics.pixelRatio + graphics.particles + graphics.streetLights);
    if (quality === "low") {
      expect(graphics.pixelRatio).toBe(1);
      expect(graphics.particles).toBe(0);
      expect(graphics.shadows).toBe(false);
    }
    if (quality === "high") {
      expect(graphics.shadows).toBe(true);
      expect(graphics.particles).toBeGreaterThan(0);
    }
  }
  await page.evaluate(() => window.__RACE_TEST__!.setWeather("rain"));
  await page.evaluate(() => window.__RACE_TEST__!.setGraphics("low"));
  await page.evaluate(() => window.__RACE_TEST__!.setGraphics("high"));
  await page.waitForFunction(() => (window.__RACE_TEST__!.effects()?.particles ?? 0) > 20);
  expect(costs[2]!).toBeGreaterThan(costs[0]!);

  await page.evaluate(() => window.__RACE_TEST__!.startReplay());
  await expect(page.getByTestId("replay-screen")).toBeVisible();
  expect(errors).toEqual([]);
});
