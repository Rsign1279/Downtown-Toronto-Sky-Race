import { expect, test } from "@playwright/test";

test("loads downtown Toronto and drives with real key presses", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await expect(page.locator("h1")).toHaveText("Harbor GT");
  await expect(page.locator("body")).toContainText("OpenStreetMap");
  await expect(page.locator("body")).toContainText("Free roam");
  await expect(page.locator(".street")).toContainText("Front Street");

  const before = await page.evaluate(() => window.__RACE_TEST__!.getState().speedKmh);
  await page.keyboard.down("KeyW");
  await page.waitForTimeout(1600);
  await page.keyboard.up("KeyW");
  const driven = await page.evaluate(() => window.__RACE_TEST__!.getState());
  expect(driven.speedKmh).toBeGreaterThan(before + 8);
  expect(driven.finite).toBe(true);

  const yawBefore = driven.orientation;
  await page.keyboard.down("KeyA");
  await page.waitForTimeout(700);
  await page.keyboard.up("KeyA");
  const turned = await page.evaluate(() => window.__RACE_TEST__!.getState());
  expect(turned.finite).toBe(true);
  expect(Math.abs(turned.steerAngle)).toBeGreaterThan(0.02);
  expect(turned.orientation.y).not.toBe(yawBefore.y);
  expect(errors).toEqual([]);
});
