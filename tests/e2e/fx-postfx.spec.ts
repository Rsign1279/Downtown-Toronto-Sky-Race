import { expect, test, type Page } from "@playwright/test";

async function canvasStats(page: Page): Promise<{
  mean: number;
  variance: number;
  black: number;
  blown: number;
  samples: number;
}> {
  const shot = await page.locator("#view").screenshot();
  return page.evaluate(async (encoded) => {
    const image = new Image();
    image.src = `data:image/png;base64,${encoded}`;
    await image.decode();
    const copy = document.createElement("canvas");
    copy.width = 160;
    copy.height = 90;
    const ctx = copy.getContext("2d");
    if (!ctx) throw new Error("Missing 2d context");
    ctx.drawImage(image, 0, 0, copy.width, copy.height);
    const pixels = ctx.getImageData(0, 0, copy.width, copy.height).data;
    let sum = 0;
    let sumSq = 0;
    let black = 0;
    let blown = 0;
    const samples = pixels.length / 4;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i] ?? 0;
      const g = pixels[i + 1] ?? 0;
      const b = pixels[i + 2] ?? 0;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sum += luma;
      sumSq += luma * luma;
      if (luma < 3) black += 1;
      if (r > 252 && g > 252 && b > 252) blown += 1;
    }
    const mean = sum / samples;
    return { mean, variance: sumSq / samples - mean * mean, black, blown, samples };
  }, shot.toString("base64"));
}

test("postfx pipeline stays finite across time, weather, cameras, and toggles", async ({ page }) => {
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await page.waitForFunction(() => Boolean((window as unknown as { __fx?: { postfx?: unknown } }).__fx?.postfx));
  await page.getByRole("button", { name: "Free roam" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.locator(".street")).toBeVisible();
  await page.waitForTimeout(400);

  const first = await canvasStats(page);
  expect(first.mean).toBeGreaterThan(8);
  expect(first.black / first.samples).toBeLessThan(0.92);
  expect(first.blown / first.samples).toBeLessThan(0.35);

  for (const time of ["day", "dusk", "night"] as const) {
    await page.evaluate((value) => window.__RACE_TEST__!.setTimeOfDay(value), time);
    await page.waitForFunction((value) => window.__RACE_TEST__!.atmosphere()?.timeOfDay === value, time);
    await page.waitForTimeout(200);
    const stats = await canvasStats(page);
    expect(stats.mean).toBeGreaterThan(4);
    expect(stats.variance).toBeGreaterThan(4);
  }

  for (const weather of ["dry", "rain", "snow"] as const) {
    await page.evaluate((value) => window.__RACE_TEST__!.setWeather(value), weather);
    await page.waitForFunction((value) => window.__RACE_TEST__!.getRace()?.weather === value, weather);
    await page.waitForTimeout(160);
    const stats = await canvasStats(page);
    expect(stats.mean).toBeGreaterThan(4);
  }

  await page.evaluate(() => window.__RACE_TEST__!.setCamera("hood"));
  await page.waitForTimeout(120);
  expect((await canvasStats(page)).mean).toBeGreaterThan(4);
  await page.evaluate(() => window.__RACE_TEST__!.setCamera("chase"));

  await page.evaluate(() => window.__RACE_TEST__!.setTimeOfDay("night"));
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    (window as unknown as { __fx: { postfx: { setEnabled(id: string, on: boolean): void } } }).__fx.postfx.setEnabled("bloom", true);
  });
  await page.waitForTimeout(200);
  const bloomOn = await canvasStats(page);
  await page.evaluate(() => {
    (window as unknown as { __fx: { postfx: { setEnabled(id: string, on: boolean): void } } }).__fx.postfx.setEnabled("bloom", false);
  });
  await page.waitForTimeout(200);
  const bloomOff = await canvasStats(page);
  expect(Math.abs(bloomOn.mean - bloomOff.mean) + Math.abs(bloomOn.variance - bloomOff.variance)).toBeGreaterThan(0.4);

  await page.evaluate(() => {
    const fx = (window as unknown as { __fx: { postfx: { setEnabled(id: string, on: boolean): void; setLook(look: string): void; setDofMode(mode: string): void } } }).__fx.postfx;
    fx.setEnabled("bloom", true);
    fx.setLook("vivid");
    fx.setDofMode("cinematic");
    fx.setEnabled("volumetrics", false);
    fx.setEnabled("volumetrics", true);
    fx.setEnabled("grading", false);
    fx.setEnabled("grading", true);
    fx.setEnabled("dof", false);
    fx.setEnabled("dof", true);
  });

  await page.evaluate(() => window.__RACE_TEST__!.setGraphics("medium"));
  await page.waitForFunction(() => window.__RACE_TEST__!.graphics().quality === "medium");
  await page.waitForTimeout(250);
  expect((await canvasStats(page)).mean).toBeGreaterThan(4);
  await page.evaluate(() => window.__RACE_TEST__!.setGraphics("high"));
  await page.waitForFunction(() => window.__RACE_TEST__!.graphics().quality === "high");
  await page.waitForTimeout(400);
  expect((await canvasStats(page)).mean).toBeGreaterThan(4);

  await page.setViewportSize({ width: 1100, height: 720 });
  await page.waitForTimeout(250);
  expect((await canvasStats(page)).mean).toBeGreaterThan(4);

  await page.waitForTimeout(300);
  const fxStats = await page.evaluate(() => {
    return (window as unknown as { __fx: { postfx: { stats(): { hdr: boolean; lastFrameMs: number; bloomMips: number; exposure: number } } } }).__fx.postfx.stats();
  });
  expect(fxStats.hdr).toBe(true);
  expect(fxStats.bloomMips).toBeGreaterThan(2);
  expect(fxStats.exposure).toBeGreaterThan(0.4);
  expect(fxStats.exposure).toBeLessThan(2);
  expect(fxStats.lastFrameMs).toBeGreaterThan(0);
  expect(fxStats.lastFrameMs).toBeLessThan(80);

  await expect(page.getByTestId("postfx-panel")).toBeVisible();
  await expect(page.locator(".street")).toBeVisible();
  expect(errors).toEqual([]);
});

test("replay and menu keep the HUD readable with depth of field available", async ({ page }) => {
  test.setTimeout(180000);
  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await expect(page.getByTestId("main-menu")).toBeVisible();
  const menu = await canvasStats(page);
  expect(menu.mean).toBeGreaterThan(6);

  await page.getByRole("button", { name: "Time trial" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await page.evaluate(() => window.__RACE_TEST__!.drivePlayer(true));
  await page.evaluate(() => window.__RACE_TEST__!.advanceRace(8));
  await page.evaluate(() => window.__RACE_TEST__!.startReplay());
  await page.waitForTimeout(300);
  await expect(page.getByTestId("replay-screen")).toBeVisible();
  const replay = await canvasStats(page);
  expect(replay.mean).toBeGreaterThan(4);
  const focus = await page.evaluate(() => {
    return (window as unknown as { __fx: { postfx: { stats(): { focusDistance: number; dof: boolean } } } }).__fx.postfx.stats();
  });
  expect(focus.dof).toBe(true);
  expect(focus.focusDistance).toBeGreaterThan(1);
  expect(focus.focusDistance).toBeLessThan(80);
});
