import { expect, test } from "@playwright/test";

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

test("materials module upgrades the scene and survives toggles", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await page.waitForFunction(() => Boolean((window as unknown as { __fx?: { materials?: unknown } }).__fx?.materials));

  const boot = await page.evaluate(() => {
    const fx = (window as unknown as { __fx: { materials: { stats: () => Record<string, number> } } }).__fx.materials;
    return fx.stats();
  });
  expect(boot.upgraded ?? 0).toBeGreaterThan(8);
  expect(boot.skippedWater ?? 0).toBeGreaterThan(0);

  await page.getByRole("button", { name: "Free roam" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.locator(".street")).toBeVisible();

  const before = await page.evaluate(() => window.__RACE_TEST__!.renderStats());
  for (const feature of ["pbr", "imperfections", "sss", "bevels"] as const) {
    await page.evaluate((id) => {
      const fx = (window as unknown as { __fx: { materials: { setEnabled: (id: string, on: boolean) => void } } }).__fx.materials;
      fx.setEnabled(id, false);
      fx.setEnabled(id, true);
    }, feature);
  }
  await page.evaluate(() => window.__RACE_TEST__!.setWeather("rain"));
  await page.evaluate(() => window.__RACE_TEST__!.setTimeOfDay("dusk"));
  await page.evaluate(() => window.__RACE_TEST__!.setGraphics("low"));
  await page.evaluate(() => window.__RACE_TEST__!.setGraphics("high"));
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.waitForTimeout(400);

  const after = await page.evaluate(() => {
    const fx = (window as unknown as { __fx: { materials: { stats: () => Record<string, number> } } }).__fx.materials;
    return { stats: fx.stats(), render: window.__RACE_TEST__!.renderStats() };
  });
  expect(after.stats.upgraded ?? 0).toBeGreaterThan(8);
  expect(after.render.calls).toBeGreaterThan(0);
  expect(after.render.triangles).toBeGreaterThan(before.triangles * 0.5);
  expect(errors).toEqual([]);
});

test("wet pavement and snow change material wetness without black frames", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await page.getByRole("button", { name: "Free roam" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await page.evaluate(() => window.__RACE_TEST__!.setWeather("rain"));
  await page.waitForFunction(() => (window.__RACE_TEST__!.getRace()?.wetness ?? 0) > 0.2);
  await page.waitForFunction(() => {
    const fx = (window as unknown as { __fx?: { materials?: { stats: () => { wetness: number } } } }).__fx?.materials;
    return (fx?.stats().wetness ?? 0) > 0.2;
  });
  const rain = await page.evaluate(() => {
    const fx = (window as unknown as { __fx: { materials: { stats: () => { wetness: number } } } }).__fx.materials;
    return fx.stats().wetness;
  });
  expect(rain).toBeGreaterThan(0.2);

  const shot = await page.screenshot();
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
    let sum = 0;
    let nan = 0;
    for (let i = 0; i < pixels.length; i += 16) {
      const r = pixels[i] ?? 0;
      const g = pixels[i + 1] ?? 0;
      const b = pixels[i + 2] ?? 0;
      if (!Number.isFinite(r + g + b)) nan += 1;
      sum += r + g + b;
    }
    return { sum, nan };
  }, toBase64(shot));
  expect(lit.nan).toBe(0);
  expect(lit.sum).toBeGreaterThan(1000);

  await page.evaluate(() => window.__RACE_TEST__!.setWeather("snow"));
  await page.waitForTimeout(300);
  const snow = await page.evaluate(() => {
    const fx = (window as unknown as { __fx: { materials: { stats: () => { snow: number } } } }).__fx.materials;
    return fx.stats().snow;
  });
  expect(snow).toBeGreaterThan(0.2);
});
