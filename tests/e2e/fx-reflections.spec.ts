import { expect, test, type Page } from "@playwright/test";
import * as THREE from "three";
import {
  geometricReflectionPixel,
  projectPixel,
} from "../../src/fx/lighting/reflections";

type TimeOfDay = "day" | "dusk" | "night";
type Weather = "dry" | "rain" | "snow";
type Quality = "low" | "medium" | "high";
type CameraMode = "chase" | "hood" | "cockpit" | "bumper" | "overhead";

interface ReflectionStats {
  enabled: boolean;
  resolution: number;
  skipped: boolean;
  wetness: number;
}

interface ShadowMemory {
  memoryTextures?: number;
  memoryGeometries?: number;
}

interface LightingStats {
  quality: string;
  reflections: ReflectionStats;
  shadows: ShadowMemory;
}

interface FrameSample {
  mean: number;
  nan: boolean;
  black: boolean;
}

interface RegionDelta {
  meanAbs: number;
  changed: number;
  samples: number;
  max: number;
}

const CN_TOWER = { x: -525.21, z: -304.45 };
// Aim across open water north of the islands added by the skyline stream.
const LAKE_POSE = { x: -420, y: 14, z: -1280, tx: -480, ty: 40, tz: -280 };
const GRAZING_POSE = { x: -420, y: 2.4, z: -1280, tx: -500, ty: 1.2, tz: -980 };
const STEEP_POSE = { x: -420, y: 70, z: -1300, tx: -420, ty: 0.2, tz: -1180 };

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

async function setReflections(page: Page, on: boolean): Promise<void> {
  await page.evaluate((enabled) => {
    (window as unknown as { __fx: { lighting: { setEnabled: (id: string, on: boolean) => void } } }).__fx.lighting.setEnabled(
      "reflections",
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
  await setReflections(page, true);
  await page.waitForFunction(() => Boolean((window as unknown as { __fx?: { lighting?: unknown } }).__fx?.lighting), null, {
    timeout: 15000,
  });
  await page.waitForFunction((value) => window.__RACE_TEST__!.getRace()?.weather === value, weather, { timeout: 8000 });
  if (weather === "dry") {
    await page.waitForFunction(() => (window as unknown as { __fx: { lighting: { stats: () => LightingStats } } }).__fx.lighting.stats().reflections.wetness < 0.12, null, {
      timeout: 15000,
    });
  } else {
    await page.waitForFunction(() => (window as unknown as { __fx: { lighting: { stats: () => LightingStats } } }).__fx.lighting.stats().reflections.wetness >= 0.12, null, {
      timeout: 15000,
    });
  }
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
      return Math.hypot(poseNow.x - value.x, poseNow.y - value.y, poseNow.z - value.z) < 0.2;
    },
    pose,
  );
  await expect
    .poll(async () => (await lightingStats(page)).reflections.skipped, { timeout: 8000 })
    .toBe(false);
  await page.waitForTimeout(350);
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
    probe.width = 64;
    probe.height = 36;
    const ctx = probe.getContext("2d");
    if (!ctx) throw new Error("Missing 2d context");
    ctx.drawImage(image, 0, 0, probe.width, probe.height);
    const pixels = ctx.getImageData(0, 0, probe.width, probe.height).data;
    let sum = 0;
    let nan = false;
    let lit = 0;
    const count = pixels.length / 4;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i] ?? 0;
      const g = pixels[i + 1] ?? 0;
      const b = pixels[i + 2] ?? 0;
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) nan = true;
      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sum += y;
      if (y > 8) lit += 1;
    }
    return {
      mean: sum / count,
      nan,
      black: lit < count * 0.02,
    };
  }, dataUrl);
}

async function sampleCanvas(page: Page): Promise<FrameSample> {
  return sampleEncoded(page, await captureCanvas(page));
}

async function regionDelta(
  page: Page,
  onShot: string,
  offShot: string,
  box: [number, number, number, number],
): Promise<RegionDelta> {
  return page.evaluate(
    async ({ on, off, box: region }) => {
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
      const [x0, y0, x1, y1] = region;
      let sumAbs = 0;
      let changed = 0;
      let max = 0;
      let samples = 0;
      for (let y = Math.floor(onImg.height * y0); y < Math.floor(onImg.height * y1); y += 4) {
        for (let x = Math.floor(onImg.width * x0); x < Math.floor(onImg.width * x1); x += 4) {
          const delta = Math.abs(lumaAt(onImg, x, y) - lumaAt(offImg, x, y));
          sumAbs += delta;
          samples += 1;
          if (delta > max) max = delta;
          if (delta > 2.5) changed += 1;
        }
      }
      return { meanAbs: sumAbs / Math.max(1, samples), changed, samples, max };
    },
    { on: onShot, off: offShot, box },
  );
}

async function captureToggle(page: Page): Promise<{
  on: FrameSample;
  off: FrameSample;
  onShot: string;
  offShot: string;
  onStats: LightingStats;
  offStats: LightingStats;
}> {
  await setReflections(page, true);
  await page.waitForTimeout(1200);
  const onStats = await lightingStats(page);
  const onShot = await captureCanvas(page);
  const on = await sampleEncoded(page, onShot);
  await setReflections(page, false);
  await page.waitForTimeout(800);
  const offStats = await lightingStats(page);
  const offShot = await captureCanvas(page);
  const off = await sampleEncoded(page, offShot);
  await setReflections(page, true);
  await page.waitForTimeout(220);
  return { on, off, onShot, offShot, onStats, offStats };
}

function lakeCamera(width: number, height: number): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(62, width / height, 0.1, 16000);
  camera.position.set(LAKE_POSE.x, LAKE_POSE.y, LAKE_POSE.z);
  camera.lookAt(LAKE_POSE.tx, LAKE_POSE.ty, LAKE_POSE.tz);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  return camera;
}

test("a marker reflects at the geometrically mirrored pixel", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await startFreeRoam(page);
  await applyScene(page, "high", "day", "dry");
  await lookAtPose(page, LAKE_POSE);
  await setReflections(page, true);
  await expect
    .poll(async () => (await lightingStats(page)).reflections.skipped, { timeout: 8000 })
    .toBe(false);

  const canvas = await page.evaluate(() => {
    const source = document.querySelector("#view") as HTMLCanvasElement | null;
    return { width: source?.width ?? 0, height: source?.height ?? 0 };
  });
  expect(canvas.width).toBeGreaterThan(0);
  const camera = lakeCamera(canvas.width, canvas.height);
  const marker = new THREE.Vector3(CN_TOWER.x, 90, CN_TOWER.z);
  const markerPix = projectPixel(marker, camera, canvas.width, canvas.height);
  const reflectedPix = geometricReflectionPixel(marker, 0.04, camera, canvas.width, canvas.height);
  expect(reflectedPix.y).toBeGreaterThan(markerPix.y);
  expect(Math.abs(reflectedPix.x - markerPix.x)).toBeLessThan(3);

  const toggle = await captureToggle(page);
  expect(toggle.on.nan).toBe(false);
  expect(toggle.off.nan).toBe(false);
  expect(toggle.on.black).toBe(false);
  expect(toggle.off.black).toBe(false);

  const measured = await page.evaluate(
    async ({ on, off, markerPix: markerPixel, reflectedPix: reflectedPixel }) => {
      const load = async (dataUrl: string) => {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        const canvasEl = document.createElement("canvas");
        canvasEl.width = image.width;
        canvasEl.height = image.height;
        const ctx = canvasEl.getContext("2d");
        if (!ctx) throw new Error("Missing 2d context");
        ctx.drawImage(image, 0, 0);
        return ctx.getImageData(0, 0, canvasEl.width, canvasEl.height);
      };
      const onImg = await load(on);
      const offImg = await load(off);
      const luma = (img: ImageData, x: number, y: number) => {
        const cx = Math.max(0, Math.min(img.width - 1, Math.round(x)));
        const cy = Math.max(0, Math.min(img.height - 1, Math.round(y)));
        const i = (cy * img.width + cx) * 4;
        return 0.2126 * img.data[i]! + 0.7152 * img.data[i + 1]! + 0.0722 * img.data[i + 2]!;
      };
      const patch = (img: ImageData, cx: number, cy: number, radius = 6) => {
        let sum = 0;
        let n = 0;
        for (let y = Math.round(cy) - radius; y <= Math.round(cy) + radius; y++) {
          for (let x = Math.round(cx) - radius; x <= Math.round(cx) + radius; x++) {
            sum += luma(img, x, y);
            n += 1;
          }
        }
        return sum / Math.max(1, n);
      };
      const y0 = Math.round(reflectedPixel.y) - 40;
      const y1 = Math.round(reflectedPixel.y) + 80;
      let bestX = Math.round(reflectedPixel.x);
      let best = -1;
      for (let x = Math.round(reflectedPixel.x) - 90; x <= Math.round(reflectedPixel.x) + 90; x++) {
        let score = 0;
        for (let y = y0; y <= y1; y++) {
          score += Math.abs(luma(onImg, x, y) - (luma(onImg, x - 7, y) + luma(onImg, x + 7, y)) / 2);
        }
        if (score > best) {
          best = score;
          bestX = x;
        }
      }
      return {
        markerDelta: Math.abs(patch(onImg, markerPixel.x, markerPixel.y) - patch(offImg, markerPixel.x, markerPixel.y)),
        reflectedDelta: Math.abs(patch(onImg, reflectedPixel.x, reflectedPixel.y) - patch(offImg, reflectedPixel.x, reflectedPixel.y)),
        bestX,
        dx: Math.abs(bestX - reflectedPixel.x),
      };
    },
    { on: toggle.onShot, off: toggle.offShot, markerPix, reflectedPix },
  );

  expect(measured.reflectedDelta, "mirrored marker neighborhood must change when reflections toggle").toBeGreaterThan(8);
  expect(measured.markerDelta, "unmirrored marker itself should stay put").toBeLessThan(measured.reflectedDelta);
  expect(measured.dx, `reflection column x ${measured.bestX} vs mirrored pixel ${reflectedPix.x}`).toBeLessThan(16);
  expect(errors).toEqual([]);
});

test("Fresnel reflection is stronger at grazing lake angles", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await startFreeRoam(page);
  await applyScene(page, "high", "day", "dry");

  await lookAtPose(page, GRAZING_POSE);
  const grazing = await captureToggle(page);
  const grazingDelta = await regionDelta(page, grazing.onShot, grazing.offShot, [0.15, 0.55, 0.85, 0.92]);
  expect(grazing.on.nan).toBe(false);
  expect(grazing.off.black).toBe(false);
  expect(grazingDelta.meanAbs, "grazing lake toggle must change water pixels").toBeGreaterThan(8);

  await lookAtPose(page, STEEP_POSE);
  const steep = await captureToggle(page);
  const steepDelta = await regionDelta(page, steep.onShot, steep.offShot, [0.15, 0.55, 0.85, 0.92]);
  expect(steep.on.nan).toBe(false);
  expect(steep.off.black).toBe(false);
  expect(steepDelta.meanAbs, "steep lake toggle must still change water pixels").toBeGreaterThan(4);
  expect(
    grazingDelta.meanAbs,
    `grazing water delta ${grazingDelta.meanAbs} vs steep ${steepDelta.meanAbs}`,
  ).toBeGreaterThan(steepDelta.meanAbs);
  expect(errors).toEqual([]);
});

test("wet road and lake reflections change pixels while dry chase stays close", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await startFreeRoam(page);
  await applyScene(page, "high", "day", "dry", "chase");
  const dry = await captureToggle(page);
  const dryRoad = await regionDelta(page, dry.onShot, dry.offShot, [0.28, 0.55, 0.78, 0.88]);
  expect(dry.onStats.reflections.enabled).toBe(true);
  expect(dry.offStats.reflections.enabled).toBe(false);
  expect(dry.onStats.reflections.skipped).toBe(true);
  expect(dry.on.nan).toBe(false);
  expect(dry.off.black).toBe(false);
  expect(dryRoad.meanAbs, "dry chase with reflections on may stay close to off").toBeLessThan(2);

  await applyScene(page, "high", "day", "rain", "chase");
  const rain = await captureToggle(page);
  const rainRoad = await regionDelta(page, rain.onShot, rain.offShot, [0.28, 0.55, 0.78, 0.88]);
  expect(rain.onStats.reflections.skipped).toBe(false);
  expect(rain.onStats.reflections.wetness).toBeGreaterThan(0.12);
  expect(rain.on.nan).toBe(false);
  expect(rain.off.nan).toBe(false);
  expect(rain.on.black).toBe(false);
  expect(rainRoad.meanAbs, "wet-road reflections on versus off must change pixels").toBeGreaterThan(4);
  expect(rainRoad.changed).toBeGreaterThan(40);

  await applyScene(page, "high", "day", "dry");
  await lookAtPose(page, LAKE_POSE);
  await expect
    .poll(async () => (await lightingStats(page)).reflections.skipped, { timeout: 8000 })
    .toBe(false);
  const lake = await captureToggle(page);
  const lakeWater = await regionDelta(page, lake.onShot, lake.offShot, [0.12, 0.52, 0.88, 0.92]);
  expect(lake.onStats.reflections.skipped).toBe(false);
  expect(lake.on.black).toBe(false);
  expect(lakeWater.meanAbs, "lake reflections on versus off must change pixels").toBeGreaterThan(8);
  expect(lakeWater.changed).toBeGreaterThan(80);
  expect(errors).toEqual([]);
});

test("reflection stats expose skipped, resolution, and wetness", async ({ page }) => {
  await startFreeRoam(page);
  await applyScene(page, "high", "day", "dry", "chase");
  const dry = await lightingStats(page);
  expect(dry.reflections).toEqual(expect.objectContaining({
    skipped: expect.any(Boolean),
    resolution: expect.any(Number),
    wetness: expect.any(Number),
  }));
  expect(Number.isFinite(dry.reflections.resolution)).toBe(true);
  expect(Number.isFinite(dry.reflections.wetness)).toBe(true);
  expect(dry.reflections.resolution).toBeGreaterThan(0);
  expect(dry.reflections.skipped).toBe(true);
  expect(dry.reflections.wetness).toBe(0);

  await applyScene(page, "high", "day", "rain", "chase");
  const rain = await lightingStats(page);
  expect(rain.reflections.skipped).toBe(false);
  expect(rain.reflections.wetness).toBeGreaterThan(0.12);
  expect(rain.reflections.resolution).toBeGreaterThan(0);

  await applyScene(page, "low", "day", "rain", "chase");
  const low = await lightingStats(page);
  await applyScene(page, "high", "day", "rain", "chase");
  const high = await lightingStats(page);
  expect(low.reflections.resolution).toBeLessThan(high.reflections.resolution);

  await applyScene(page, "high", "night", "snow", "hood");
  const snow = await lightingStats(page);
  expect(snow.reflections.wetness).toBeGreaterThan(0.12);
  expect(snow.reflections.skipped).toBe(false);
  expect(await page.evaluate(() => window.__RACE_TEST__!.camera())).toBe("hood");
});

async function assertFiniteReflectionScenes(
  page: Page,
  quality: Quality,
  scenes: Array<{ time: TimeOfDay; weather: Weather; camera: CameraMode }>,
): Promise<void> {
  for (const scene of scenes) {
    await applyScene(page, quality, scene.time, scene.weather, scene.camera);
    const stats = await lightingStats(page);
    expect(stats.quality).toBe(quality);
    expect(stats.reflections.enabled).toBe(true);
    expect(typeof stats.reflections.skipped).toBe("boolean");
    expect(Number.isFinite(stats.reflections.resolution)).toBe(true);
    expect(Number.isFinite(stats.reflections.wetness)).toBe(true);
    if (scene.weather === "dry" && scene.camera === "chase") {
      expect(stats.reflections.wetness).toBeLessThan(0.12);
    }
    if (scene.weather !== "dry") {
      expect(stats.reflections.wetness).toBeGreaterThan(0.12);
      expect(stats.reflections.skipped).toBe(false);
    }
    const frame = await sampleCanvas(page);
    expect(frame.nan, `${quality} ${scene.time} ${scene.weather} ${scene.camera} nan`).toBe(false);
    expect(frame.black, `${quality} ${scene.time} ${scene.weather} ${scene.camera} black`).toBe(false);
    expect(Number.isFinite(frame.mean)).toBe(true);
  }
}

test("reflections stay finite across day dusk night, dry rain snow, chase and hood", async ({ page }) => {
  test.setTimeout(360000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await startFreeRoam(page);
  const times: TimeOfDay[] = ["day", "dusk", "night"];
  const weathers: Weather[] = ["dry", "rain", "snow"];
  const highScenes: Array<{ time: TimeOfDay; weather: Weather; camera: CameraMode }> = [];
  for (const time of times) {
    for (const weather of weathers) {
      highScenes.push({ time, weather, camera: "chase" });
    }
  }
  highScenes.push({ time: "day", weather: "rain", camera: "hood" });
  highScenes.push({ time: "night", weather: "snow", camera: "hood" });
  await assertFiniteReflectionScenes(page, "high", highScenes);

  await applyScene(page, "high", "day", "dry");
  await lookAtPose(page, LAKE_POSE);
  const lake = await sampleCanvas(page);
  expect(lake.nan).toBe(false);
  expect(lake.black).toBe(false);

  await assertFiniteReflectionScenes(page, "medium", [
    { time: "day", weather: "rain", camera: "chase" },
    { time: "dusk", weather: "dry", camera: "chase" },
    { time: "night", weather: "snow", camera: "hood" },
  ]);
  await assertFiniteReflectionScenes(page, "low", [
    { time: "day", weather: "rain", camera: "chase" },
    { time: "dusk", weather: "snow", camera: "hood" },
    { time: "night", weather: "dry", camera: "chase" },
  ]);
  expect(errors).toEqual([]);
});

test("repeated reflection toggles do not throw or leak textures and geometries", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await startFreeRoam(page);
  await applyScene(page, "high", "day", "rain", "chase");
  await applyScene(page, "high", "night", "rain", "hood");
  await applyScene(page, "high", "day", "rain", "chase");

  const samples: Array<{ textures: number; geometries: number }> = [];
  for (let i = 0; i < 10; i++) {
    await setReflections(page, false);
    await page.waitForTimeout(70);
    const off = await lightingStats(page);
    expect(off.reflections.enabled).toBe(false);
    await setReflections(page, true);
    await expect
      .poll(async () => (await lightingStats(page)).reflections.enabled, { timeout: 2000 })
      .toBe(true);
    const stats = await lightingStats(page);
    expect(stats.shadows.memoryTextures, "stats expose renderer.info.memory.textures").toEqual(expect.any(Number));
    expect(stats.shadows.memoryGeometries, "stats expose renderer.info.memory.geometries").toEqual(expect.any(Number));
    samples.push({
      textures: stats.shadows.memoryTextures ?? -1,
      geometries: stats.shadows.memoryGeometries ?? -1,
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
