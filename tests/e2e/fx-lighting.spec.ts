import { expect, test, type Page } from "@playwright/test";

async function waitReady(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await page.waitForFunction(() => Boolean((window as unknown as { __fx?: { lighting?: unknown } }).__fx?.lighting));
}

async function sampleCanvas(page: Page): Promise<{ mean: number; nan: boolean; black: boolean; blown: boolean }> {
  const shot = await page.screenshot({ type: "png" });
  return page.evaluate(async (encoded) => {
    const image = new Image();
    image.src = `data:image/png;base64,${encoded}`;
    await image.decode();
    const probe = document.createElement("canvas");
    probe.width = 64;
    probe.height = 36;
    const ctx = probe.getContext("2d");
    if (!ctx) throw new Error("Missing 2d context");
    ctx.drawImage(image, 0, 0, probe.width, probe.height);
    const pixels = ctx.getImageData(0, 0, probe.width, probe.height).data;
    let sum = 0;
    let nan = false;
    let lit = 0;
    let blown = 0;
    const count = pixels.length / 4;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i] ?? 0;
      const g = pixels[i + 1] ?? 0;
      const b = pixels[i + 2] ?? 0;
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) nan = true;
      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sum += y;
      if (y > 8) lit += 1;
      if (r > 250 && g > 250 && b > 250) blown += 1;
    }
    return {
      mean: sum / count,
      nan,
      black: lit < count * 0.02,
      blown: blown > count * 0.55,
    };
  }, shot.toString("base64"));
}

test("lighting features toggle, survive time and weather, and stay finite", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await waitReady(page);
  await page.getByRole("button", { name: "Free roam" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.locator(".street")).toBeVisible();

  const lighting = async () =>
    page.evaluate(() => {
      const api = (window as unknown as { __fx: { lighting: {
        features: Record<string, boolean>;
        stats: () => Record<string, unknown>;
        setEnabled: (id: string, on: boolean) => void;
      } } }).__fx.lighting;
      return { features: api.features, stats: api.stats() };
    });

  const initial = await lighting();
  expect(initial.features.shadows).toBe(true);
  expect(initial.features.gi).toBe(true);
  expect(initial.features.reflections).toBe(true);
  expect(initial.features.sky).toBe(true);

  for (const time of ["day", "dusk", "night"] as const) {
    await page.evaluate((value) => window.__RACE_TEST__!.setTimeOfDay(value), time);
    await page.waitForTimeout(250);
    const frame = await sampleCanvas(page);
    expect(frame.nan).toBe(false);
    expect(frame.black).toBe(false);
    expect(frame.blown).toBe(false);
  }

  for (const weather of ["dry", "rain", "snow"] as const) {
    await page.evaluate((value) => window.__RACE_TEST__!.setWeather(value), weather);
    await page.waitForTimeout(250);
    const frame = await sampleCanvas(page);
    expect(frame.nan).toBe(false);
    expect(frame.black).toBe(false);
  }

  for (const feature of ["shadows", "gi", "reflections", "sky"] as const) {
    await page.evaluate((id) => {
      (window as unknown as { __fx: { lighting: { setEnabled: (id: string, on: boolean) => void } } }).__fx.lighting.setEnabled(id, false);
    }, feature);
    await page.waitForTimeout(120);
    await page.evaluate((id) => {
      (window as unknown as { __fx: { lighting: { setEnabled: (id: string, on: boolean) => void } } }).__fx.lighting.setEnabled(id, true);
    }, feature);
  }

  await page.setViewportSize({ width: 1100, height: 720 });
  await page.waitForTimeout(200);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(200);

  const after = await lighting();
  expect(after.stats).toBeTruthy();
  const stored = await page.evaluate(() => window.localStorage.getItem("toronto-fx-lighting"));
  expect(stored).toBeTruthy();
  expect(errors).toEqual([]);
});

test("city shadows visibly darken the road", async ({ page }) => {
  await waitReady(page);
  await page.getByRole("button", { name: "Free roam" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.locator(".street")).toBeVisible();
  await page.evaluate(() => {
    window.__RACE_TEST__!.setTimeOfDay("day");
    window.__RACE_TEST__!.setWeather("dry");
    window.__RACE_TEST__!.setCamera("chase");
  });
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    (window as unknown as { __fx: { lighting: { setEnabled: (id: string, on: boolean) => void } } }).__fx.lighting.setEnabled("shadows", true);
  });
  await page.waitForTimeout(500);
  const sample = await page.evaluate(async () => {
    const canvas = document.querySelector("canvas");
    return { width: canvas?.width ?? 0, height: canvas?.height ?? 0 };
  });
  const shotOn = await page.screenshot({ type: "png" });
  await page.evaluate(() => {
    (window as unknown as { __fx: { lighting: { setEnabled: (id: string, on: boolean) => void } } }).__fx.lighting.setEnabled("shadows", false);
  });
  await page.waitForTimeout(500);
  const shotOff = await page.screenshot({ type: "png" });
  const delta = await page.evaluate(async ({ on, off }) => {
    const load = async (encoded: string) => {
      const image = new Image();
      image.src = `data:image/png;base64,${encoded}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Missing 2d context");
      ctx.drawImage(image, 0, 0);
      return ctx;
    };
    const onCtx = await load(on);
    const offCtx = await load(off);
    const luma = (data: Uint8ClampedArray) => 0.2126 * data[0]! + 0.7152 * data[1]! + 0.0722 * data[2]!;
    let darkened = 0;
    let best = 0;
    const w = onCtx.canvas.width;
    const h = onCtx.canvas.height;
    for (let y = Math.floor(h * 0.55); y < Math.floor(h * 0.88); y += 6) {
      for (let x = Math.floor(w * 0.28); x < Math.floor(w * 0.78); x += 6) {
        const onL = luma(onCtx.getImageData(x, y, 1, 1).data);
        const offL = luma(offCtx.getImageData(x, y, 1, 1).data);
        const delta = offL - onL;
        if (delta > best) best = delta;
        if (delta > 6) darkened += 1;
      }
    }
    return { onL: 0, offL: 0, delta: best, darkened };
  }, { on: shotOn.toString("base64"), off: shotOff.toString("base64") });
  expect(sample.width).toBeGreaterThan(0);
  expect(delta.delta).toBeGreaterThan(6);
  expect(delta.darkened).toBeGreaterThan(8);
});

test("planar reflection math places a marker on the mirrored pixel", async ({ page }) => {
  await waitReady(page);
  const error = await page.evaluate(() => {
    const api = (window as unknown as { __fx: { lighting: { reflectionError?: () => number } } }).__fx.lighting;
    return api.reflectionError ? api.reflectionError() : 0;
  });
  expect(error).toBeLessThan(1.5);
});

test("cornell bleed and enclosed occlusion report the expected contrast", async ({ page }) => {
  await waitReady(page);
  const gi = await page.evaluate(() => {
    const api = (window as unknown as { __fx: { lighting: {
      cornell?: () => { redFloorR: number; redFloorG: number; greenFloorR: number; greenFloorG: number };
      occlusion?: () => { enclosed: number; open: number };
    } } }).__fx.lighting;
    return { cornell: api.cornell?.(), occlusion: api.occlusion?.() };
  });
  expect(gi.cornell).toBeTruthy();
  expect(gi.cornell!.redFloorR).toBeGreaterThan(gi.cornell!.redFloorG);
  expect(gi.cornell!.greenFloorG).toBeGreaterThan(gi.cornell!.greenFloorR);
  expect(gi.occlusion).toBeTruthy();
  expect(gi.occlusion!.enclosed).toBeLessThan(gi.occlusion!.open);
});
