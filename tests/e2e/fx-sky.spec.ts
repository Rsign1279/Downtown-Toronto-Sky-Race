import { expect, test, type Page } from "@playwright/test";

type TimeOfDay = "day" | "dusk" | "night";
type Weather = "dry" | "rain" | "snow";
type Quality = "low" | "medium" | "high";
type CameraMode = "chase" | "hood" | "overhead";

interface SkyStats {
  enabled: boolean;
  cloudCoverage: number;
  envReady: boolean;
  sunElevation: number;
}

interface WaterStats {
  enabled: boolean;
  ripples: boolean;
}

interface FogStats {
  enabled: boolean;
  fogFar: number;
  cameraFar: number;
}

interface ShadowMemory {
  memoryTextures?: number;
  memoryGeometries?: number;
  programs?: number;
}

interface LightingStats {
  quality: string;
  sky: SkyStats;
  water: WaterStats;
  fog: FogStats;
  shadows: ShadowMemory;
}

interface FrameSample {
  mean: number;
  nan: boolean;
  black: boolean;
  blown: boolean;
  skyMean: number;
  skyStdev: number;
  skyBlown: number;
  skyBlack: number;
}

interface RegionDelta {
  meanAbs: number;
  changed: number;
  samples: number;
  max: number;
  stdev: number;
}

const ALL_SCENES: Array<{ time: TimeOfDay; weather: Weather }> = [
  { time: "day", weather: "dry" },
  { time: "day", weather: "rain" },
  { time: "day", weather: "snow" },
  { time: "dusk", weather: "dry" },
  { time: "dusk", weather: "rain" },
  { time: "dusk", weather: "snow" },
  { time: "night", weather: "dry" },
  { time: "night", weather: "rain" },
  { time: "night", weather: "snow" },
];

const AERIAL_POSE = { x: -480, y: 86, z: -220, tx: -520, ty: 42, tz: -340 };
const HARBOUR_POSE = { x: -420, y: 18, z: -1480, tx: -500, ty: 36, tz: -420 };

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

async function lightingStats(page: Page): Promise<LightingStats> {
  return page.evaluate(() => {
    const api = (window as unknown as { __fx: { lighting: { stats: () => LightingStats } } }).__fx.lighting;
    return api.stats();
  });
}

async function setSky(page: Page, on: boolean): Promise<void> {
  await page.evaluate((enabled) => {
    (window as unknown as { __fx: { lighting: { setEnabled: (id: string, on: boolean) => void } } }).__fx.lighting.setEnabled(
      "sky",
      enabled,
    );
  }, on);
}

async function applyQuality(page: Page, quality: Quality): Promise<void> {
  const current = await page.evaluate(() => window.__RACE_TEST__!.graphics().quality);
  if (current !== quality) {
    await page.evaluate((value) => window.__RACE_TEST__!.setGraphics(value), quality);
    await page.waitForFunction((value) => window.__RACE_TEST__!.graphics().quality === value, quality);
    await page.waitForFunction(() => Boolean((window as unknown as { __fx?: { lighting?: unknown } }).__fx?.lighting), null, {
      timeout: 20000,
    });
    await page.waitForTimeout(700);
  }
}

async function applyScene(
  page: Page,
  quality: Quality,
  time: TimeOfDay,
  weather: Weather,
  camera: CameraMode = "chase",
): Promise<void> {
  await applyQuality(page, quality);
  await page.evaluate(
    ({ timeOfDay, weatherValue, cameraMode }) => {
      window.__RACE_TEST__!.setTimeOfDay(timeOfDay);
      window.__RACE_TEST__!.setWeather(weatherValue);
      window.__RACE_TEST__!.setCamera(cameraMode);
    },
    { timeOfDay: time, weatherValue: weather, cameraMode: camera },
  );
  await setSky(page, true);
  await page.waitForFunction((value) => window.__RACE_TEST__!.atmosphere()?.timeOfDay === value, time, { timeout: 8000 });
  await page.waitForFunction((value) => window.__RACE_TEST__!.getRace()?.weather === value, weather, { timeout: 8000 });
  await page.waitForFunction(
    ({ timeOfDay, weatherValue }) => document.body.innerText.includes(`${weatherValue} · ${timeOfDay}`),
    { timeOfDay: time, weatherValue: weather },
    { timeout: 8000 },
  );
  await expect
    .poll(async () => (await lightingStats(page)).sky.envReady, { timeout: 8000 })
    .toBe(true);
  await expect
    .poll(async () => {
      const elevation = (await lightingStats(page)).sky.sunElevation;
      if (time === "night") return elevation < 0;
      if (time === "dusk") return elevation > 0 && elevation < 2000;
      return elevation > 2000;
    }, { timeout: 8000 })
    .toBe(true);
  await page.waitForTimeout(280);
}

async function lookAtPose(
  page: Page,
  pose: { x: number; y: number; z: number; tx: number; ty: number; tz: number },
): Promise<void> {
  await page.evaluate((value) => {
    window.__RACE_TEST__!.lookAt(value.x, value.y, value.z, value.tx, value.ty, value.tz);
  }, pose);
  await page.waitForFunction(
    (value) => {
      const poseNow = window.__RACE_TEST__!.cameraPose();
      return Math.hypot(poseNow.x - value.x, poseNow.y - value.y, poseNow.z - value.z) < 0.4;
    },
    pose,
  );
  await page.waitForTimeout(320);
}

async function captureCanvas(page: Page): Promise<string> {
  return page.evaluate(async () => {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    const source = document.querySelector("#view") as HTMLCanvasElement | null;
    if (!source) throw new Error("Missing view canvas");
    return source.toDataURL("image/png");
  });
}

async function sampleEncoded(page: Page, dataUrl: string): Promise<FrameSample> {
  return page.evaluate(async (payload) => {
    const image = new Image();
    image.src = payload;
    await image.decode();
    const probe = document.createElement("canvas");
    probe.width = image.width;
    probe.height = image.height;
    const ctx = probe.getContext("2d");
    if (!ctx) throw new Error("Missing 2d context");
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, probe.width, probe.height).data;
    let sum = 0;
    let nan = false;
    let lit = 0;
    let blown = 0;
    const skyValues: number[] = [];
    let skyBlown = 0;
    let skyBlack = 0;
    const w = probe.width;
    const h = probe.height;
    for (let y = 0; y < h; y += 3) {
      for (let x = 0; x < w; x += 3) {
        const i = (y * w + x) * 4;
        const r = pixels[i] ?? 0;
        const g = pixels[i + 1] ?? 0;
        const b = pixels[i + 2] ?? 0;
        if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) nan = true;
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        sum += luma;
        if (luma > 8) lit += 1;
        if (r > 250 && g > 250 && b > 250) blown += 1;
        if (y < h * 0.28 && x > w * 0.18 && x < w * 0.82) {
          skyValues.push(luma);
          if (r > 248 && g > 248 && b > 248) skyBlown += 1;
          if (luma < 6) skyBlack += 1;
        }
      }
    }
    const sampled = Math.ceil(h / 3) * Math.ceil(w / 3);
    const skyMean = skyValues.reduce((acc, value) => acc + value, 0) / Math.max(1, skyValues.length);
    let variance = 0;
    for (const value of skyValues) variance += (value - skyMean) ** 2;
    return {
      mean: sum / Math.max(1, sampled),
      nan,
      black: lit < sampled * 0.02,
      blown: blown > sampled * 0.55,
      skyMean,
      skyStdev: Math.sqrt(variance / Math.max(1, skyValues.length)),
      skyBlown: skyBlown / Math.max(1, skyValues.length),
      skyBlack: skyBlack / Math.max(1, skyValues.length),
    };
  }, dataUrl);
}

async function sampleCanvas(page: Page): Promise<FrameSample> {
  return sampleEncoded(page, await captureCanvas(page));
}

async function skyRegionDelta(page: Page, onShot: string, offShot: string): Promise<RegionDelta> {
  return page.evaluate(
    async ({ on, off }) => {
      const load = async (dataUrl: string) => {
        const image = new Image();
        image.src = dataUrl;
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
      const values: number[] = [];
      let sumAbs = 0;
      let changed = 0;
      let max = 0;
      for (let y = Math.floor(h * 0.03); y < Math.floor(h * 0.3); y += 4) {
        for (let x = Math.floor(w * 0.18); x < Math.floor(w * 0.82); x += 4) {
          const delta = Math.abs(lumaAt(onImg, x, y) - lumaAt(offImg, x, y));
          values.push(delta);
          sumAbs += delta;
          if (delta > max) max = delta;
          if (delta > 2.5) changed += 1;
        }
      }
      const meanAbs = sumAbs / Math.max(1, values.length);
      let variance = 0;
      for (const value of values) variance += (value - meanAbs) ** 2;
      return {
        meanAbs,
        changed,
        samples: values.length,
        max,
        stdev: Math.sqrt(variance / Math.max(1, values.length)),
      };
    },
    { on: onShot, off: offShot },
  );
}

async function captureSkyToggle(page: Page): Promise<{
  on: FrameSample;
  off: FrameSample;
  delta: RegionDelta;
  onStats: LightingStats;
  offStats: LightingStats;
}> {
  await setSky(page, true);
  await expect
    .poll(async () => (await lightingStats(page)).sky.enabled, { timeout: 4000 })
    .toBe(true);
  await page.waitForTimeout(360);
  const onStats = await lightingStats(page);
  const onShot = await captureCanvas(page);
  const on = await sampleEncoded(page, onShot);
  await setSky(page, false);
  await expect
    .poll(async () => (await lightingStats(page)).sky.enabled, { timeout: 4000 })
    .toBe(false);
  await page.waitForTimeout(360);
  const offStats = await lightingStats(page);
  const offShot = await captureCanvas(page);
  const off = await sampleEncoded(page, offShot);
  const delta = await skyRegionDelta(page, onShot, offShot);
  await setSky(page, true);
  await page.waitForTimeout(240);
  return { on, off, delta, onStats, offStats };
}

function assertSkyStats(stats: LightingStats, label: string): void {
  expect(stats.sky.enabled, `${label} sky enabled`).toBe(true);
  expect(stats.sky.envReady, `${label} envReady`).toBe(true);
  expect(Number.isFinite(stats.sky.cloudCoverage), `${label} cloudCoverage finite`).toBe(true);
  expect(Number.isFinite(stats.sky.sunElevation), `${label} sunElevation finite`).toBe(true);
  expect(stats.water.enabled, `${label} water enabled`).toBe(true);
  expect(stats.water.ripples, `${label} water ripples`).toBe(true);
  expect(stats.fog.enabled, `${label} fog enabled`).toBe(true);
  expect(Number.isFinite(stats.fog.fogFar), `${label} fogFar finite`).toBe(true);
  expect(stats.fog.cameraFar, `${label} cameraFar beyond fog`).toBeGreaterThan(stats.fog.fogFar);
}

function assertFrameHealth(frame: FrameSample, label: string): void {
  expect(frame.nan, `${label} nan`).toBe(false);
  expect(frame.black, `${label} black`).toBe(false);
  expect(frame.blown, `${label} blown`).toBe(false);
  expect(Number.isFinite(frame.mean), `${label} mean finite`).toBe(true);
}

test("sky stats expose envReady cloudCoverage sunElevation and water ripples", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await startFreeRoam(page);
  await applyScene(page, "high", "day", "dry");
  const stats = await lightingStats(page);
  expect(stats.sky).toEqual(
    expect.objectContaining({
      enabled: true,
      envReady: true,
      cloudCoverage: expect.any(Number),
      sunElevation: expect.any(Number),
    }),
  );
  expect(stats.water).toEqual(expect.objectContaining({ enabled: true, ripples: true }));
  assertSkyStats(stats, "day dry chase");
  expect(errors).toEqual([]);
});

test("live sun elevations stay ordered day > dusk > 0 > night", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await startFreeRoam(page);

  const elevations: Record<TimeOfDay, number> = { day: 0, dusk: 0, night: 0 };
  for (const time of ["day", "dusk", "night"] as const) {
    await applyScene(page, "high", time, "dry");
    const stats = await lightingStats(page);
    assertSkyStats(stats, `${time} dry`);
    elevations[time] = stats.sky.sunElevation;
  }

  expect(elevations.day, `day ${elevations.day} vs dusk ${elevations.dusk}`).toBeGreaterThan(elevations.dusk);
  expect(elevations.dusk, `dusk ${elevations.dusk} must sit above the horizon`).toBeGreaterThan(0);
  expect(elevations.night, `night ${elevations.night} must sit below the horizon`).toBeLessThan(0);
  expect(errors).toEqual([]);
});

test("rain cloud coverage exceeds dry coverage at day dusk and night", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await startFreeRoam(page);

  for (const time of ["day", "dusk", "night"] as const) {
    await applyScene(page, "high", time, "dry");
    const dry = await lightingStats(page);
    await applyScene(page, "high", time, "rain");
    await expect
      .poll(async () => (await lightingStats(page)).sky.cloudCoverage, { timeout: 8000 })
      .toBeGreaterThan(dry.sky.cloudCoverage);
    const rain = await lightingStats(page);
    expect(rain.sky.cloudCoverage, `${time} rain coverage ${rain.sky.cloudCoverage} vs dry ${dry.sky.cloudCoverage}`).toBeGreaterThan(
      dry.sky.cloudCoverage,
    );
  }
  expect(errors).toEqual([]);
});

test("sky on versus off changes sky pixels on a day chase and aerial view", async ({ page }) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await startFreeRoam(page);
  await applyScene(page, "high", "day", "dry", "chase");
  const chase = await captureSkyToggle(page);
  expect(chase.onStats.sky.enabled).toBe(true);
  expect(chase.offStats.sky.enabled).toBe(false);
  assertFrameHealth(chase.on, "chase sky on");
  assertFrameHealth(chase.off, "chase sky off");
  expect(chase.delta.meanAbs, "chase sky toggle must change sky pixels").toBeGreaterThan(1.2);
  expect(chase.delta.changed, "chase sky toggle changed sample count").toBeGreaterThan(18);
  expect(chase.delta.max, "chase sky toggle max delta").toBeGreaterThan(4);

  await applyScene(page, "high", "day", "dry", "chase");
  await lookAtPose(page, AERIAL_POSE);
  const aerial = await captureSkyToggle(page);
  assertFrameHealth(aerial.on, "aerial sky on");
  assertFrameHealth(aerial.off, "aerial sky off");
  expect(aerial.delta.meanAbs, "aerial sky toggle must change sky pixels").toBeGreaterThan(1.2);
  expect(aerial.delta.changed, "aerial sky toggle changed sample count").toBeGreaterThan(18);

  await page.evaluate(() => window.__RACE_TEST__!.setCamera("overhead"));
  await page.waitForFunction(() => window.__RACE_TEST__!.camera() === "overhead");
  await page.waitForTimeout(400);
  const overhead = await captureSkyToggle(page);
  assertFrameHealth(overhead.on, "overhead sky on");
  expect(overhead.delta.meanAbs + overhead.delta.max, "overhead or chase-adjacent camera still sees sky").toBeGreaterThan(0.4);

  expect(errors).toEqual([]);
});

test("day dusk night and dry rain snow stay free of black NaN and blown-white frames", async ({ page }) => {
  test.setTimeout(360000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await startFreeRoam(page);
  const means: Record<string, number> = {};
  for (const scene of ALL_SCENES) {
    await applyScene(page, "high", scene.time, scene.weather, "chase");
    const stats = await lightingStats(page);
    assertSkyStats(stats, `high chase ${scene.time} ${scene.weather}`);
    const frame = await sampleCanvas(page);
    assertFrameHealth(frame, `high chase ${scene.time} ${scene.weather}`);
    if (scene.time !== "night") {
      expect(frame.skyBlack, `high chase ${scene.time} ${scene.weather} black sky fraction`).toBeLessThan(0.72);
    }
    means[`${scene.time}|${scene.weather}`] = frame.mean;
  }

  await applyScene(page, "high", "day", "dry", "chase");
  const dayDry = await sampleCanvas(page);
  expect(dayDry.skyBlown, "day dry sky blown-white fraction").toBeLessThan(0.88);
  expect(
    dayDry.skyMean > 246 && dayDry.skyStdev < 3.2,
    `day dry sky must keep structure, mean ${dayDry.skyMean} stdev ${dayDry.skyStdev}`,
  ).toBe(false);
  expect(dayDry.skyStdev, "day dry sky luma variation").toBeGreaterThan(2.4);

  for (const weather of ["dry", "rain", "snow"] as const) {
    const day = means[`day|${weather}`] ?? -1;
    const night = means[`night|${weather}`] ?? 999;
    expect(night, `night ${weather} mean luma ${night} vs day ${day}`).toBeLessThanOrEqual(day + 8);
  }

  await applyScene(page, "high", "day", "dry", "hood");
  const hood = await sampleCanvas(page);
  assertFrameHealth(hood, "high hood day dry");

  await lookAtPose(page, HARBOUR_POSE);
  const harbour = await sampleCanvas(page);
  assertFrameHealth(harbour, "high harbour day dry");
  expect((await lightingStats(page)).water.ripples).toBe(true);

  expect(errors).toEqual([]);
});

test("medium and low quality sky stay finite on chase and overhead", async ({ page }) => {
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await startFreeRoam(page);

  for (const quality of ["medium", "low"] as const) {
    for (const scene of [
      { time: "day" as const, weather: "dry" as const },
      { time: "dusk" as const, weather: "rain" as const },
      { time: "night" as const, weather: "snow" as const },
    ]) {
      await applyScene(page, quality, scene.time, scene.weather, "chase");
      const stats = await lightingStats(page);
      expect(stats.quality).toBe(quality);
      assertSkyStats(stats, `${quality} chase ${scene.time} ${scene.weather}`);
      const chase = await sampleCanvas(page);
      assertFrameHealth(chase, `${quality} chase ${scene.time} ${scene.weather}`);
    }

    await applyScene(page, quality, "day", "dry", "overhead");
    const overhead = await sampleCanvas(page);
    assertFrameHealth(overhead, `${quality} overhead day dry`);
    expect((await lightingStats(page)).sky.envReady).toBe(true);
  }

  expect(errors).toEqual([]);
});

test("repeated sky toggles do not throw or leak textures and geometries", async ({ page }) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await startFreeRoam(page);
  await applyScene(page, "high", "day", "dry");
  await applyScene(page, "high", "night", "rain");
  await applyScene(page, "high", "day", "dry");

  await setSky(page, false);
  await page.waitForTimeout(80);
  await setSky(page, true);
  await page.waitForTimeout(120);

  const samples: Array<{ textures: number; geometries: number; programs: number }> = [];
  for (let i = 0; i < 10; i++) {
    await setSky(page, false);
    await page.waitForTimeout(70);
    const off = await lightingStats(page);
    expect(off.sky.enabled).toBe(false);
    expect(off.water.enabled).toBe(false);
    expect(off.water.ripples).toBe(false);
    await setSky(page, true);
    await expect
      .poll(async () => {
        const stats = await lightingStats(page);
        return stats.sky.enabled && stats.sky.envReady && stats.water.ripples;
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

  expect(errors).toEqual([]);
});
