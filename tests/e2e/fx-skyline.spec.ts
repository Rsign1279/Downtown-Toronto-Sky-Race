import { expect, test } from "@playwright/test";

test("skyline features toggle, cover time of day, and stay finite", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await expect(page.getByTestId("skyline-fx-panel")).toBeVisible();

  const before = await page.evaluate(() => window.__RACE_TEST__!.renderStats());
  expect(before.triangles).toBeGreaterThan(200000);

  await page.evaluate(() => {
    const fx = (window as unknown as { __fx: { skyline: { setEnabled: (id: string, on: boolean) => void } } }).__fx.skyline;
    fx.setEnabled("landmarks", false);
    fx.setEnabled("massing", false);
  });
  await page.waitForFunction((start) => window.__RACE_TEST__!.renderStats().triangles < start, before.triangles);
  const hidden = await page.evaluate(() => window.__RACE_TEST__!.renderStats());
  expect(hidden.triangles).toBeLessThan(before.triangles);

  await page.evaluate(() => {
    const fx = (window as unknown as { __fx: { skyline: { setEnabled: (id: string, on: boolean) => void } } }).__fx.skyline;
    fx.setEnabled("massing", true);
    fx.setEnabled("landmarks", true);
    fx.setEnabled("facades", true);
  });

  for (const time of ["day", "dusk", "night"] as const) {
    await page.evaluate((value) => window.__RACE_TEST__!.setTimeOfDay(value), time);
    await page.waitForFunction((value) => window.__RACE_TEST__!.atmosphere()?.timeOfDay === value, time);
  }
  for (const weather of ["dry", "rain", "snow"] as const) {
    await page.evaluate((value) => window.__RACE_TEST__!.setWeather(value), weather);
  }
  for (const quality of ["low", "medium", "high"] as const) {
    await page.evaluate((value) => window.__RACE_TEST__!.setGraphics(value), quality);
    await page.waitForFunction((value) => window.__RACE_TEST__!.graphics().quality === value, quality);
  }

  await page.evaluate(() => {
    const fx = (window as unknown as { __fx: { skyline: { setViewpoint: (id: string) => void } } }).__fx.skyline;
    fx.setViewpoint("harbour-panorama");
  });
  await page.waitForTimeout(250);
  const pose = await page.evaluate(() => window.__RACE_TEST__!.cameraPose());
  expect(pose.z).toBeLessThan(-1000);
  const graphics = await page.evaluate(() => window.__RACE_TEST__!.graphics());
  expect(graphics.fogFar).toBeGreaterThan(2000);

  const shot = await page.screenshot({ type: "png" });
  const lit = await page.evaluate(async (encoded) => {
    const image = new Image();
    image.src = `data:image/png;base64,${encoded}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Missing 2d context");
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let litCount = 0;
    let blown = 0;
    for (let i = 0; i < pixels.length; i += 16) {
      const r = pixels[i] ?? 0;
      const g = pixels[i + 1] ?? 0;
      const b = pixels[i + 2] ?? 0;
      if (r + g + b > 40) litCount += 1;
      if (r > 250 && g > 250 && b > 250) blown += 1;
    }
    return { litCount, blown, samples: pixels.length / 16 };
  }, (() => {
    let binary = "";
    for (let i = 0; i < shot.length; i += 0x8000) binary += String.fromCharCode(...shot.subarray(i, i + 0x8000));
    return btoa(binary);
  })());
  expect(lit.litCount).toBeGreaterThan(200);
  expect(lit.blown).toBeLessThan(lit.samples * 0.35);
  expect(errors).toEqual([]);
});
