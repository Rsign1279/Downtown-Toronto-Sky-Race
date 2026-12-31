import { expect, test } from "@playwright/test";

test("plays from the menu through each mode and back", async ({ page }) => {
  // This test loads three race modes and changes graphics quality on software WebGL.
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await expect(page.getByTestId("main-menu")).toBeVisible();
  await expect(page.locator("body")).toContainText("OpenStreetMap");
  await expect(page.locator("body")).toContainText("Quick race");
  await expect(page.locator("body")).toContainText("Time trial");
  await expect(page.locator("body")).toContainText("Free roam");

  await page.getByRole("button", { name: "Free roam" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.locator(".street")).toContainText("Front Street");
  await expect(page.locator("body")).toContainText("km/h");
  const before = await page.evaluate(() => window.__RACE_TEST__!.getState().speedKmh);
  await page.keyboard.down("KeyW");
  // Compiling the first chase shaders can stall the simulation between key events.
  await page.waitForFunction((start) => window.__RACE_TEST__!.getState().speedKmh > start + 8, before, { polling: 50 });
  await page.keyboard.up("KeyW");
  const driven = await page.evaluate(() => window.__RACE_TEST__!.getState());
  expect(driven.speedKmh).toBeGreaterThan(before + 8);
  expect(driven.finite).toBe(true);
  await page.keyboard.down("KeyA");
  await page.waitForFunction(() => Math.abs(window.__RACE_TEST__!.getState().steerAngle) > 0.02, null, { polling: 50 });
  // Sample on keyup, before a delayed Playwright round trip lets steering self-center.
  const steering = await page.evaluateHandle(() => {
    const result = { steerAngle: 0 };
    window.addEventListener("keyup", () => {
      result.steerAngle = window.__RACE_TEST__!.getState().steerAngle;
    }, { once: true });
    return result;
  });
  await page.keyboard.up("KeyA");
  const turned = await steering.jsonValue();
  await steering.dispose();
  expect(Math.abs(turned.steerAngle)).toBeGreaterThan(0.02);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("pause-menu")).toBeVisible();
  await page.getByRole("button", { name: "Quit to menu" }).click();
  await expect(page.getByTestId("main-menu")).toBeVisible();

  await page.getByRole("button", { name: "Time trial" }).click();
  await page.locator("select[data-field='circuitId']").selectOption("old-town-loop");
  await page.locator("select[data-field='laps']").selectOption("1");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByTestId("countdown")).toBeVisible();
  await page.waitForFunction(() => window.__RACE_TEST__?.getRace()?.phase === "racing");
  await expect(page.locator("#minimap")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Quit to menu" }).click();
  await expect(page.getByTestId("main-menu")).toBeVisible();

  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByTestId("settings-menu")).toBeVisible();
  await page.locator("select[data-setting='graphics']").selectOption("low");
  const graphics = await page.evaluate(() => window.__RACE_TEST__!.graphics());
  expect(graphics.quality).toBe("low");
  expect(graphics.pixelRatio).toBe(1);
  await page.getByRole("button", { name: "Back" }).click();

  await page.getByRole("button", { name: "Quick race" }).click();
  await page.locator("select[data-field='circuitId']").selectOption("old-town-loop");
  await page.locator("select[data-field='laps']").selectOption("1");
  await page.locator("select[data-field='difficulty']").selectOption("easy");
  await page.getByRole("button", { name: "Start" }).click();
  await page.waitForFunction(() => window.__RACE_TEST__?.getRace()?.phase === "racing");
  await page.evaluate(() => {
    window.__RACE_TEST__!.drivePlayer(true);
    window.__RACE_TEST__!.advanceRace(180);
  });
  await expect(page.getByTestId("results-screen")).toBeVisible();
  const finished = await page.evaluate(() => window.__RACE_TEST__!.getRace()?.racers.every((racer) => racer.finished) ?? false);
  expect(finished).toBe(true);
  await expect(page.locator("body")).toContainText("Results");
  await page.getByRole("button", { name: "Back to menu" }).click();
  await expect(page.getByTestId("main-menu")).toBeVisible();
  expect(errors).toEqual([]);
});
