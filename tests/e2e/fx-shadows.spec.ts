import { expect, test, type Page } from "@playwright/test";

type TimeOfDay = "day" | "dusk" | "night";
type Weather = "dry" | "rain" | "snow";
type Quality = "low" | "medium" | "high";

interface ShadowStats {
  enabled: boolean;
  cascades: number;
  mapSize: number;
  pcss: boolean;
  localShadowLights: number;
  overcastSoftness: number;
  fade: boolean;
  casters: number;
  receivers: number;
  mapReady: boolean;
  sunCast: boolean;
  sunIntensity: number;
  shadowEnabled: boolean;
  shadowType: number;
  maxFar?: number;
  memoryTextures?: number;
  memoryGeometries?: number;
  programs?: number;
}

interface FrameSample {
  mean: number;
  nan: boolean;
  black: boolean;
  blown: boolean;
}

interface ContrastSample {
  best: number;
  darkened: number;
  lightened: number;
  unchanged: number;
  samples: number;
  meanAbs: number;
}

interface ArtifactSample {
  roadHf: number;
  roadSalt: number;
  contactDelta: number;
  contactGap: number;
  seamScore: number;
  seamJump: number;
}

async function waitReady(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await page.waitForFunction(() => Boolean((window as unknown as { __fx?: { lighting?: unknown } }).__fx?.lighting));
}

async function startFreeRoam(page: Page): Promise<void> {
  await waitReady(page);
  await page.getByRole("button", { name: "Free roam" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.locator(".street")).toBeVisible();
}

async function lightingStats(page: Page): Promise<{ quality: string; shadows: ShadowStats }> {
  return page.evaluate(() => {
    const api = (window as unknown as {
      __fx: { lighting: { stats: () => { quality: string; shadows: ShadowStats } } };
    }).__fx.lighting;
    return api.stats();
  });
}

async function setShadows(page: Page, on: boolean): Promise<void> {
  await page.evaluate((enabled) => {
    (window as unknown as { __fx: { lighting: { setEnabled: (id: string, on: boolean) => void } } }).__fx.lighting.setEnabled(
      "shadows",
      enabled,
    );
  }, on);
}

async function applyScene(
  page: Page,
  quality: Quality,
  time: TimeOfDay,
  weather: Weather,
): Promise<void> {
  const current = await page.evaluate(() => window.__RACE_TEST__!.graphics().quality);
  if (current !== quality) {
    await page.evaluate((value) => window.__RACE_TEST__!.setGraphics(value), quality);
    await page.waitForFunction((value) => window.__RACE_TEST__!.graphics().quality === value, quality);
    await page.waitForFunction(() => Boolean((window as unknown as { __fx?: { lighting?: unknown } }).__fx?.lighting));
    await page.waitForTimeout(700);
  }
  await page.evaluate(
    ({ timeOfDay, weatherValue }) => {
      window.__RACE_TEST__!.setTimeOfDay(timeOfDay);
      window.__RACE_TEST__!.setWeather(weatherValue);
      window.__RACE_TEST__!.setCamera("chase");
    },
    { timeOfDay: time, weatherValue: weather },
  );
  await setShadows(page, true);
  await page.waitForFunction(
    ({ timeOfDay, weatherValue }) => document.body.innerText.includes(`${weatherValue} · ${timeOfDay}`),
    { timeOfDay: time, weatherValue: weather },
  );
  await page.waitForTimeout(400);
}

async function sampleCanvas(page: Page): Promise<FrameSample> {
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

async function contrastAgainst(
  page: Page,
  onShot: { toString(encoding: string): string },
  offShot: { toString(encoding: string): string },
): Promise<ContrastSample> {
  return page.evaluate(
    async ({ on, off }) => {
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
      const w = onCtx.canvas.width;
      const h = onCtx.canvas.height;
      const regions = [
        [0.28, 0.55, 0.78, 0.88],
        [0.08, 0.58, 0.28, 0.86],
        [0.72, 0.58, 0.92, 0.86],
      ];
      let darkened = 0;
      let lightened = 0;
      let unchanged = 0;
      let samples = 0;
      let best = 0;
      let sumAbs = 0;
      for (const [x0, y0, x1, y1] of regions) {
        for (let y = Math.floor(h * y0!); y < Math.floor(h * y1!); y += 5) {
          for (let x = Math.floor(w * x0!); x < Math.floor(w * x1!); x += 5) {
            const onL = luma(onCtx.getImageData(x, y, 1, 1).data);
            const offL = luma(offCtx.getImageData(x, y, 1, 1).data);
            const delta = offL - onL;
            samples += 1;
            sumAbs += Math.abs(delta);
            if (delta > best) best = delta;
            if (delta > 6) darkened += 1;
            else if (delta < -6) lightened += 1;
            else unchanged += 1;
          }
        }
      }
      return { best, darkened, lightened, unchanged, samples, meanAbs: sumAbs / Math.max(1, samples) };
    },
    { on: onShot.toString("base64"), off: offShot.toString("base64") },
  );
}

async function measureArtifacts(
  page: Page,
  onShot: { toString(encoding: string): string },
  offShot: { toString(encoding: string): string },
): Promise<ArtifactSample> {
  return page.evaluate(
    async ({ on, off }) => {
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
        return ctx.getImageData(0, 0, canvas.width, canvas.height);
      };
      const onImg = await load(on);
      const offImg = await load(off);
      const lumaAt = (img: ImageData, x: number, y: number) => {
        const i = (y * img.width + x) * 4;
        return 0.2126 * img.data[i]! + 0.7152 * img.data[i + 1]! + 0.0722 * img.data[i + 2]!;
      };
      const w = onImg.width;
      const h = onImg.height;
      const roadX0 = Math.floor(w * 0.34);
      const roadX1 = Math.floor(w * 0.66);
      const roadY0 = Math.floor(h * 0.62);
      const roadY1 = Math.floor(h * 0.84);

      let hf = 0;
      let hfN = 0;
      let salt = 0;
      let saltN = 0;
      for (let y = roadY0; y < roadY1 - 2; y += 2) {
        for (let x = roadX0; x < roadX1 - 2; x += 2) {
          const c = lumaAt(onImg, x, y);
          hf += Math.abs(c - lumaAt(onImg, x + 2, y)) + Math.abs(c - lumaAt(onImg, x, y + 2));
          hfN += 2;
          const neighborhood =
            (lumaAt(onImg, x - 2, y) + lumaAt(onImg, x + 2, y) + lumaAt(onImg, x, y - 2) + lumaAt(onImg, x, y + 2)) / 4;
          if (Math.abs(c - neighborhood) > 18) salt += 1;
          saltN += 1;
        }
      }

      const carX0 = Math.floor(w * 0.44);
      const carX1 = Math.floor(w * 0.56);
      const contactY0 = Math.floor(h * 0.74);
      const contactY1 = Math.floor(h * 0.82);
      const gapY0 = Math.floor(h * 0.83);
      const gapY1 = Math.floor(h * 0.88);
      const meanDelta = (y0: number, y1: number) => {
        let sum = 0;
        let n = 0;
        for (let y = y0; y < y1; y += 2) {
          for (let x = carX0; x < carX1; x += 2) {
            sum += lumaAt(offImg, x, y) - lumaAt(onImg, x, y);
            n += 1;
          }
        }
        return sum / Math.max(1, n);
      };

      let seamScore = 0;
      let seamJump = 0;
      const rowMeans: number[] = [];
      for (let y = Math.floor(h * 0.5); y < Math.floor(h * 0.86); y += 3) {
        let sum = 0;
        let n = 0;
        for (let x = Math.floor(w * 0.3); x < Math.floor(w * 0.7); x += 4) {
          sum += lumaAt(offImg, x, y) - lumaAt(onImg, x, y);
          n += 1;
        }
        rowMeans.push(sum / Math.max(1, n));
      }
      for (let i = 1; i < rowMeans.length; i++) {
        const jump = Math.abs(rowMeans[i]! - rowMeans[i - 1]!);
        if (jump > seamJump) seamJump = jump;
        if (jump > 14) seamScore += 1;
      }

      return {
        roadHf: hf / Math.max(1, hfN),
        roadSalt: salt / Math.max(1, saltN),
        contactDelta: meanDelta(contactY0, contactY1),
        contactGap: meanDelta(gapY0, gapY1),
        seamScore,
        seamJump,
      };
    },
    { on: onShot.toString("base64"), off: offShot.toString("base64") },
  );
}

async function frameDelta(
  page: Page,
  a: { toString(encoding: string): string },
  b: { toString(encoding: string): string },
): Promise<{ mean: number; max: number }> {
  return page.evaluate(
    async ({ first, second }) => {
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
        return ctx.getImageData(0, 0, canvas.width, canvas.height);
      };
      const imgA = await load(first);
      const imgB = await load(second);
      const lumaAt = (img: ImageData, x: number, y: number) => {
        const i = (y * img.width + x) * 4;
        return 0.2126 * img.data[i]! + 0.7152 * img.data[i + 1]! + 0.0722 * img.data[i + 2]!;
      };
      let sum = 0;
      let n = 0;
      let max = 0;
      const w = imgA.width;
      const h = imgA.height;
      for (let y = Math.floor(h * 0.55); y < Math.floor(h * 0.86); y += 5) {
        for (let x = Math.floor(w * 0.28); x < Math.floor(w * 0.78); x += 5) {
          const d = Math.abs(lumaAt(imgA, x, y) - lumaAt(imgB, x, y));
          sum += d;
          n += 1;
          if (d > max) max = d;
        }
      }
      return { mean: sum / Math.max(1, n), max };
    },
    { first: a.toString("base64"), second: b.toString("base64") },
  );
}

test("penumbra growth is covered by unit tests; in-city shadows darken road and sidewalk", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await startFreeRoam(page);

  for (const quality of ["medium", "high"] as const) {
    await applyScene(page, quality, "day", "dry");
    const onStats = await lightingStats(page);
    expect(onStats.shadows.enabled).toBe(true);
    expect(onStats.shadows.shadowEnabled).toBe(true);
    expect(onStats.shadows.sunCast).toBe(true);
    expect(onStats.shadows.mapReady).toBe(true);
    expect(onStats.shadows.cascades).toBe(quality === "high" ? 3 : 2);
    expect(onStats.shadows.casters).toBeGreaterThan(20);
    expect(onStats.shadows.receivers).toBeGreaterThan(20);

    const shotOn = await page.screenshot({ type: "png" });
    await setShadows(page, false);
    await page.waitForTimeout(500);
    const offStats = await lightingStats(page);
    expect(offStats.shadows.enabled).toBe(false);
    expect(offStats.shadows.shadowEnabled).toBe(false);
    expect(offStats.shadows.sunCast).toBe(false);
    const shotOff = await page.screenshot({ type: "png" });
    const delta = await contrastAgainst(page, shotOn, shotOff);
    expect(delta.best, `${quality} best road/sidewalk darkening`).toBeGreaterThan(6);
    expect(delta.darkened, `${quality} darkened road/sidewalk samples`).toBeGreaterThan(8);
    expect(delta.unchanged, `${quality} unchanged samples show local shadows`).toBeGreaterThan(delta.darkened * 0.35);
    await setShadows(page, true);
  }

  expect(errors).toEqual([]);
});

async function assertFiniteShadowScenes(page: Page, quality: Quality): Promise<void> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await startFreeRoam(page);
  await page.evaluate(() => window.__RACE_TEST__!.setCamera("chase"));

  for (const time of ["day", "dusk", "night"] as const) {
    for (const weather of ["dry", "rain", "snow"] as const) {
      await applyScene(page, quality, time, weather);
      const stats = await lightingStats(page);
      expect(stats.shadows.enabled).toBe(true);
      expect(Number.isFinite(stats.shadows.sunIntensity)).toBe(true);
      expect(stats.shadows.overcastSoftness).toBeGreaterThan(0);
      if (quality === "low") {
        expect(stats.shadows.cascades).toBe(1);
      } else {
        expect(stats.shadows.cascades).toBe(quality === "high" ? 3 : 2);
        expect(stats.shadows.pcss).toBe(true);
        expect(stats.shadows.fade).toBe(true);
      }
      if (time === "night" && quality !== "low") {
        expect(stats.shadows.localShadowLights).toBeGreaterThan(0);
      }
      const frame = await sampleCanvas(page);
      expect(frame.nan, `${quality} ${time} ${weather} nan`).toBe(false);
      expect(frame.black, `${quality} ${time} ${weather} black`).toBe(false);
      expect(frame.blown, `${quality} ${time} ${weather} blown`).toBe(false);
      expect(Number.isFinite(frame.mean)).toBe(true);
    }
  }

  expect(await page.evaluate(() => window.__RACE_TEST__!.camera())).toBe("chase");
  expect(errors).toEqual([]);
}

test("low quality shadows stay finite across day dusk night and dry rain snow", async ({ page }) => {
  test.setTimeout(360000);
  await assertFiniteShadowScenes(page, "low");
});

test("medium quality shadows stay finite across day dusk night and dry rain snow", async ({ page }) => {
  test.setTimeout(360000);
  await assertFiniteShadowScenes(page, "medium");
});

test("high quality shadows stay finite across day dusk night and dry rain snow", async ({ page }) => {
  test.setTimeout(360000);
  await assertFiniteShadowScenes(page, "high");
});

test("hunts acne, peter-panning, cascade seams, shimmer, and pop-in", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await startFreeRoam(page);
  await applyScene(page, "high", "day", "dry");

  const shotOn = await page.screenshot({ type: "png" });
  await setShadows(page, false);
  await page.waitForTimeout(500);
  const shotOff = await page.screenshot({ type: "png" });
  await setShadows(page, true);
  await page.waitForTimeout(400);

  const artifacts = await measureArtifacts(page, shotOn, shotOff);
  expect(artifacts.roadHf, "shadow acne high-frequency energy on asphalt").toBeLessThan(4.5);
  expect(artifacts.roadSalt, "shadow acne salt-and-pepper fraction").toBeLessThan(0.08);
  expect(artifacts.contactDelta, "peter-panning: contact band under the car should darken").toBeGreaterThan(3);
  expect(
    artifacts.contactDelta + 1,
    "peter-panning: contact darkening should not trail far behind the car",
  ).toBeGreaterThan(artifacts.contactGap - 8);
  expect(artifacts.seamJump, "cascade seam jump across the road").toBeLessThan(22);
  expect(artifacts.seamScore, "cascade seam band count").toBeLessThan(3);

  const stillA = await page.screenshot({ type: "png" });
  await page.waitForTimeout(180);
  const stillB = await page.screenshot({ type: "png" });
  const shimmer = await frameDelta(page, stillA, stillB);
  expect(shimmer.mean, "shadow shimmer mean on a still chase camera").toBeLessThan(1.2);
  expect(shimmer.max, "shadow shimmer max on a still chase camera").toBeLessThan(10);

  await page.evaluate(() => window.__RACE_TEST__!.drivePlayer(true));
  const beforeDrive = await lightingStats(page);
  expect(beforeDrive.shadows.mapReady).toBe(true);
  await page.waitForTimeout(1400);
  const midStats = await lightingStats(page);
  expect(midStats.shadows.mapReady).toBe(true);
  expect(midStats.shadows.shadowEnabled).toBe(true);
  const driveA = await page.screenshot({ type: "png" });
  await page.waitForTimeout(160);
  const driveB = await page.screenshot({ type: "png" });
  const driveFrame = await sampleCanvas(page);
  expect(driveFrame.nan).toBe(false);
  expect(driveFrame.black).toBe(false);
  const pop = await frameDelta(page, driveA, driveB);
  expect(pop.mean, "shadow pop-in mean while driving").toBeLessThan(28);
  await page.evaluate(() => window.__RACE_TEST__!.drivePlayer(false));

  expect(errors).toEqual([]);
});

test("repeated shadow toggles do not throw or leak textures and geometries", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await startFreeRoam(page);
  await applyScene(page, "high", "day", "dry");
  await applyScene(page, "high", "night", "dry");

  const samples: Array<{ textures: number; geometries: number; programs: number }> = [];
  for (let i = 0; i < 10; i++) {
    await setShadows(page, false);
    await page.waitForTimeout(80);
    const off = await lightingStats(page);
    expect(off.shadows.enabled).toBe(false);
    await setShadows(page, true);
    await expect
      .poll(async () => {
        const stats = await lightingStats(page);
        return stats.shadows.enabled && stats.shadows.shadowEnabled && stats.shadows.sunCast && stats.shadows.mapReady;
      }, { timeout: 2500 })
      .toBe(true);
    const stats = await lightingStats(page);
    expect(stats.shadows.memoryTextures, "stats expose renderer.info.memory.textures").toEqual(expect.any(Number));
    expect(stats.shadows.memoryGeometries, "stats expose renderer.info.memory.geometries").toEqual(expect.any(Number));
    samples.push({
      textures: stats.shadows.memoryTextures ?? -1,
      geometries: stats.shadows.memoryGeometries ?? -1,
      programs: stats.shadows.programs ?? -1,
    });
    const frame = await sampleCanvas(page);
    expect(frame.nan).toBe(false);
    expect(frame.black).toBe(false);
  }

  const first = samples[1] ?? samples[0]!;
  const last = samples[samples.length - 1]!;
  expect(last.textures).toBeGreaterThan(0);
  expect(last.geometries).toBeGreaterThan(0);
  expect(last.textures, `textures grew from ${first.textures} to ${last.textures}`).toBeLessThanOrEqual(first.textures + 4);
  expect(last.geometries, `geometries grew from ${first.geometries} to ${last.geometries}`).toBeLessThanOrEqual(
    first.geometries + 2,
  );
  for (let i = 1; i < samples.length; i++) {
    expect(samples[i]!.textures).toBeLessThanOrEqual(samples[0]!.textures + 6);
    expect(samples[i]!.geometries).toBeLessThanOrEqual(samples[0]!.geometries + 3);
  }

  await setShadows(page, false);
  await page.waitForTimeout(200);
  const off = await lightingStats(page);
  expect(off.shadows.shadowEnabled).toBe(false);
  expect(off.shadows.sunCast).toBe(false);
  await setShadows(page, true);
  await expect
    .poll(async () => {
      const stats = await lightingStats(page);
      return stats.shadows.shadowEnabled && stats.shadows.sunCast && stats.shadows.mapReady;
    }, { timeout: 2500 })
    .toBe(true);
  expect(errors).toEqual([]);
});
