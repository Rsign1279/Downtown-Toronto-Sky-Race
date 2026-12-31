import { expect, test } from "@playwright/test";

test("dressing module mounts, toggles, and keeps frames finite", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await expect(page.getByTestId("fx-dressing-panel")).toBeVisible();
  await expect(page.getByTestId("fx-dressing-body")).toBeHidden();
  await page.getByTestId("fx-dressing-toggle").click();
  await expect(page.getByTestId("fx-dressing-body")).toBeVisible();

  const boot = await page.evaluate(() => {
    const fx = (window as unknown as { __fx?: { dressing?: { stats: () => { instances: number; hash: string } } } }).__fx;
    return fx?.dressing?.stats() ?? null;
  });
  expect(boot?.instances ?? 0).toBeGreaterThan(200);

  await page.getByRole("button", { name: "Free roam" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.locator(".street")).toBeVisible();

  for (const time of ["day", "dusk", "night"] as const) {
    await page.evaluate((value) => window.__RACE_TEST__!.setTimeOfDay(value), time);
    await page.waitForFunction((value) => window.__RACE_TEST__!.atmosphere()?.timeOfDay === value, time);
  }
  await page.evaluate(() => window.__RACE_TEST__!.setWeather("rain"));
  await page.waitForFunction(() => window.__RACE_TEST__!.getRace()?.weather === "rain");

  await page.getByTestId("fx-dressing-toggle").click();
  await expect(page.getByTestId("fx-dressing-body")).toBeVisible();
  await page.locator("#fx-dressing-panel input[data-feature='vegetation']").uncheck();
  await page.locator("#fx-dressing-panel input[data-feature='vegetation']").check();
  await page.evaluate(() => window.__RACE_TEST__!.setGraphics("low"));
  await page.waitForFunction(() => window.__RACE_TEST__!.graphics().quality === "low");
  await page.evaluate(() => window.__RACE_TEST__!.setGraphics("high"));
  await page.waitForFunction(() => window.__RACE_TEST__!.graphics().quality === "high");

  const shot = await page.screenshot({ type: "png" });
  expect(shot.byteLength).toBeGreaterThan(8000);
  const state = await page.evaluate(() => window.__RACE_TEST__!.getState());
  expect(state.finite).toBe(true);
  expect(errors, errors.join("\n")).toEqual([]);
});
