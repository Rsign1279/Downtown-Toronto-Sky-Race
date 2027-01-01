// Shared helpers for the car and street lamp specs: start a race, hold the camera, compare pixels region by region.
import { expect, type Page } from "@playwright/test";
import type { CarsApi } from "../../src/fx/cars/index";
import type { FixtureInfo, StreetlampsModule } from "../../src/fx/streetlamps/index";

export type Quality = "low" | "medium" | "high";
export type Time = "day" | "dusk" | "night";
export type Weather = "dry" | "rain" | "snow";
export type Vec = [number, number, number];
export type Point = [number, number];
/** Corner points in canvas fractions, 0 to 1, going round the edge. */
export type Region = Point[];

export interface FxWindow {
  __fx: {
    cars: CarsApi;
    streetlamps: Pick<StreetlampsModule, "setEnabled" | "setQuality" | "stats" | "toggles" | "nearest">;
    lighting: {
      setEnabled(id: string, on: boolean): void;
      stats(): { shadows: { memoryTextures: number; memoryGeometries: number; programs: number } };
    };
  };
  __shots?: Record<string, ImageData>;
}

export const CARS = ["harbor-gt", "lakeshore-rs", "queen-compact", "don-valley-v8"] as const;

export interface Setup {
  mode?: "free-roam" | "time-trial" | "quick";
  car?: string;
  circuit?: string;
  quality?: Quality;
  time?: Time;
  weather?: Weather;
}

export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  return errors;
}

export async function open(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
}

/** Starts a session and lets the car settle on its springs. Everything happens in one task, so no frame is drawn in between. */
export async function start(page: Page, setup: Setup = {}): Promise<void> {
  await page.evaluate(({ mode = "free-roam", car, circuit, quality, time = "day", weather = "dry" }) => {
    const hook = window.__RACE_TEST__!;
    if (hook.getRace()) hook.quit();
    hook.setTimeOfDay(time);
    hook.setWeather(weather);
    const pick = (field: string, value: string): void => {
      const node = document.querySelector<HTMLSelectElement>(`select[data-field='${field}']`)!;
      node.value = value;
      node.dispatchEvent(new Event("change", { bubbles: true }));
    };
    if (car) pick("carId", car);
    if (circuit) pick("circuitId", circuit);
    hook.start(mode);
    if (quality && hook.graphics().quality !== quality) hook.setGraphics(quality);
    hook.step(120);
  }, setup);
}

export async function setScene(page: Page, scene: { quality?: Quality; time?: Time; weather?: Weather }): Promise<void> {
  await page.evaluate(({ quality, time, weather }) => {
    const hook = window.__RACE_TEST__!;
    if (time) hook.setTimeOfDay(time);
    if (weather) hook.setWeather(weather);
    if (quality && hook.graphics().quality !== quality) hook.setGraphics(quality);
  }, scene);
}

/** CPU renderers leave every other animation frame free, so this waits for two callbacks per drawn frame. */
export async function frames(page: Page, drawn = 2): Promise<void> {
  await page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  }, drawn * 2);
}

export interface Pose {
  eye: Vec;
  target: Vec;
}

/** Fixes the camera. Chase comes first, because a cockpit or hood mode opens the cabin when the camera is near the car. */
export async function look(page: Page, pose: Pose): Promise<void> {
  await page.evaluate(({ eye, target }) => {
    const hook = window.__RACE_TEST__!;
    hook.setCamera("chase");
    hook.lookAt(...eye, ...target);
  }, pose);
}

export interface CarPose {
  x: number;
  z: number;
  yaw: number;
}

export async function carPose(page: Page): Promise<CarPose> {
  return page.evaluate(() => {
    const { position: p, orientation: q } = window.__RACE_TEST__!.getState();
    return { x: p.x, z: p.z, yaw: Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x)) };
  });
}

/** Point in metres from the middle of the car: to its left, up from the road, towards its nose. */
export function byCar(car: CarPose, left: number, up: number, ahead: number): Vec {
  const [s, c] = [Math.sin(car.yaw), Math.cos(car.yaw)];
  return [car.x + c * left + s * ahead, up, car.z - s * left + c * ahead];
}

/** Camera on a circle round the car. The angle is in degrees from its nose. */
export function orbit(car: CarPose, angle: number, distance: number, height: number, targetY = 0.55): Pose {
  const a = car.yaw + (angle * Math.PI) / 180;
  return {
    eye: [car.x + Math.sin(a) * distance, height, car.z + Math.cos(a) * distance],
    target: [car.x, targetY, car.z],
  };
}

const FOV = 62;

/** Same projection as the game camera, written out so the specs do not depend on the code they check. */
export function project(pose: Pose, points: Vec[], aspect: number): Point[] {
  const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a: Vec): Vec => a.map((v) => v / Math.hypot(...a)) as Vec;
  const forward = unit(sub(pose.target, pose.eye));
  const right = unit(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const t = Math.tan((FOV * Math.PI) / 360);
  return points.map((point) => {
    const d = sub(point, pose.eye);
    const depth = dot(d, forward);
    expect(depth, "projected point is in front of the camera").toBeGreaterThan(0.05);
    return [0.5 + dot(d, right) / (depth * t * aspect * 2), 0.5 - dot(d, up) / (depth * t * 2)];
  });
}

export function aspect(page: Page): number {
  const size = page.viewportSize()!;
  return size.width / size.height;
}

export function box(points: Point[], grow = 0): Region {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs) - grow, Math.max(...xs) + grow, Math.min(...ys) - grow, Math.max(...ys) + grow];
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

/** Draws fresh frames, then keeps a copy of the canvas in the page under a name. */
export async function grab(page: Page, name: string, drawn = 3): Promise<void> {
  await page.evaluate(
    async ({ name, callbacks }) => {
      for (let i = 0; i < callbacks; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
      const source = document.querySelector<HTMLCanvasElement>("#view")!;
      const copy = document.createElement("canvas");
      copy.width = source.width;
      copy.height = source.height;
      const ctx = copy.getContext("2d")!;
      ctx.drawImage(source, 0, 0);
      const host = window as unknown as FxWindow;
      (host.__shots ??= {})[name] = ctx.getImageData(0, 0, copy.width, copy.height);
    },
    { name, callbacks: drawn * 2 },
  );
}

export interface Measure {
  pixels: number;
  /** Mean luma of the second shot minus the first. */
  shift: number;
  /** Mean absolute difference per channel, 0 to 255. */
  delta: number;
  /** Share of pixels where a channel moved by more than 12. */
  changed: number;
}

export async function compare(page: Page, a: string, b: string, region: Region): Promise<Measure> {
  return page.evaluate(
    ({ a, b, region }) => {
      const shots = (window as unknown as FxWindow).__shots!;
      const [one, two] = [shots[a]!, shots[b]!];
      if (one.width !== two.width || one.height !== two.height) throw new Error("The canvas changed size between shots");
      const inside = (x: number, y: number): boolean => {
        let odd = false;
        for (let i = 0, j = region.length - 1; i < region.length; j = i++) {
          const [p, q] = [region[i]!, region[j]!];
          if (p[1] > y !== q[1] > y && x < ((q[0] - p[0]) * (y - p[1])) / (q[1] - p[1]) + p[0]) odd = !odd;
        }
        return odd;
      };
      let [pixels, shift, delta, changed] = [0, 0, 0, 0];
      for (let y = 0; y < one.height; y++) {
        for (let x = 0; x < one.width; x++) {
          if (!inside((x + 0.5) / one.width, (y + 0.5) / one.height)) continue;
          const o = (y * one.width + x) * 4;
          const d = [0, 1, 2].map((k) => two.data[o + k]! - one.data[o + k]!);
          pixels += 1;
          shift += 0.2126 * d[0]! + 0.7152 * d[1]! + 0.0722 * d[2]!;
          delta += (Math.abs(d[0]!) + Math.abs(d[1]!) + Math.abs(d[2]!)) / 3;
          if (Math.max(...d.map(Math.abs)) > 12) changed += 1;
        }
      }
      return { pixels, shift: shift / pixels, delta: delta / pixels, changed: changed / pixels };
    },
    { a, b, region },
  );
}

export interface Tone {
  mean: number;
  /** Luma that one pixel in ten is brighter than. */
  p90: number;
  black: number;
  blown: number;
  deviation: number;
}

export async function tone(page: Page, name: string, region: Region = [[0, 0], [1, 0], [1, 1], [0, 1]]): Promise<Tone> {
  return page.evaluate(
    ({ name, region }) => {
      const shot = (window as unknown as FxWindow).__shots![name]!;
      const xs = region.map((p) => p[0] * shot.width);
      const ys = region.map((p) => p[1] * shot.height);
      const [x0, x1] = [Math.max(0, Math.round(Math.min(...xs))), Math.min(shot.width, Math.round(Math.max(...xs)))];
      const [y0, y1] = [Math.max(0, Math.round(Math.min(...ys))), Math.min(shot.height, Math.round(Math.max(...ys)))];
      const luma: number[] = [];
      let black = 0;
      let blown = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const o = (y * shot.width + x) * 4;
          const [r, g, b] = [shot.data[o]!, shot.data[o + 1]!, shot.data[o + 2]!];
          luma.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
          if (Math.max(r, g, b) < 2) black += 1;
          if (Math.min(r, g, b) > 252) blown += 1;
        }
      }
      luma.sort((a, b) => a - b);
      const n = luma.length;
      const mean = luma.reduce((a, b) => a + b, 0) / n;
      return {
        mean,
        p90: luma[Math.floor(n * 0.9)] ?? 0,
        black: black / n,
        blown: blown / n,
        deviation: Math.sqrt(luma.reduce((sum, v) => sum + (v - mean) ** 2, 0) / n),
      };
    },
    { name, region },
  );
}

export type CarFeature = "bodies" | "reflections" | "contactShadow" | "layeredPaint";

export async function setCars(page: Page, feature: CarFeature, on: boolean): Promise<void> {
  await page.evaluate(({ feature, on }) => (window as unknown as FxWindow).__fx.cars.setEnabled(feature, on), { feature, on });
}

export async function setLamps(page: Page, feature: "fixtures" | "glow", on: boolean): Promise<void> {
  await page.evaluate(({ feature, on }) => (window as unknown as FxWindow).__fx.streetlamps.setEnabled(feature, on), { feature, on });
}

export const carStats = (page: Page) => page.evaluate(() => (window as unknown as FxWindow).__fx.cars.stats());
export const lampStats = (page: Page) => page.evaluate(() => (window as unknown as FxWindow).__fx.streetlamps.stats());

export async function memory(page: Page): Promise<{ textures: number; geometries: number; programs: number }> {
  return page.evaluate(() => {
    const { memoryTextures, memoryGeometries, programs } = (window as unknown as FxWindow).__fx.lighting.stats().shadows;
    return { textures: memoryTextures, geometries: memoryGeometries, programs };
  });
}

/** Props and wear maps arrive a few seconds into a session. Waits for the count to stop moving before it is used as a baseline. */
export async function steadyMemory(page: Page): Promise<{ textures: number; geometries: number; programs: number }> {
  let last = await memory(page);
  for (let same = 0, tries = 0; same < 2 && tries < 15; tries++) {
    await page.waitForTimeout(1500);
    await frames(page, 2);
    const now = await memory(page);
    same = JSON.stringify(now) === JSON.stringify(last) ? same + 1 : 0;
    last = now;
  }
  return last;
}

/**
 * Repeats a round of toggling until the GPU counts stand still for three rounds in a row. First uses and late props
 * add a few buffers, then stop. A leak adds some every round and never gets there, however small it is.
 */
export async function expectPlateau(page: Page, round: () => Promise<void>, most = 9): Promise<void> {
  const seen: { textures: number; geometries: number; programs: number }[] = [];
  const grown = (key: "textures" | "geometries" | "programs"): number => seen.at(-1)![key] - seen.at(-4)![key];
  while (seen.length < most) {
    await round();
    seen.push(await memory(page));
    if (seen.length > 3 && grown("geometries") <= 1 && grown("textures") <= 0 && grown("programs") <= 0) return;
  }
  expect(seen, "GPU memory never settled").toEqual([]);
}

/** Grabs until two shots in a row agree inside the region, so props that are still loading do not count as a change. */
export async function settle(page: Page, region: Region, limit = 0.25): Promise<void> {
  await grab(page, "settling", 3);
  for (let i = 0; i < 12; i++) {
    await grab(page, "settled", 3);
    if ((await compare(page, "settling", "settled", region)).delta < limit) return;
    await grab(page, "settling", 3);
  }
}

/** Nearest fixture to a point, or to the car. */
export async function findLamp(page: Page, want: { type?: string; street?: string; x?: number; z?: number } = {}): Promise<FixtureInfo> {
  const lamp = await page.evaluate(({ type, street, x, z }) => {
    const p = window.__RACE_TEST__!.getState().position;
    return (window as unknown as FxWindow).__fx.streetlamps
      .nearest(5000, x ?? p.x, z ?? p.z)
      .find((l) => (!type || l.type === type) && (!street || l.street === street));
  }, want);
  expect(lamp, `a lamp matching ${JSON.stringify(want)}`).toBeTruthy();
  return lamp!;
}

/** Point in metres from the foot of a pole: along the street, towards the road, up. */
export function byLamp(lamp: FixtureInfo, along: number, out: number, y: number): Vec {
  const [s, c] = [Math.sin(lamp.yaw), Math.cos(lamp.yaw)];
  return [lamp.x + c * along + s * out, y, lamp.z - s * along + c * out];
}

export const WHOLE: Region = [[0, 0], [1, 0], [1, 1], [0, 1]];

/**
 * Cheapest of the next few whole frames, every stream included. Shadow maps are redrawn on some frames and not on
 * others, so a single frame says little.
 */
export async function frameCost(page: Page, drawn = 6): Promise<{ calls: number; triangles: number }> {
  return page.evaluate(async (callbacks) => {
    const seen: { calls: number; triangles: number }[] = [];
    for (let i = 0; i < callbacks; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      seen.push(window.__RACE_TEST__!.renderStats());
    }
    return seen.reduce((a, b) => (b.calls < a.calls ? b : a));
  }, drawn * 2);
}

/** Stops the race clock. The view keeps drawing, so toggles still show. */
export async function pause(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => window.__RACE_TEST__!.getRace()?.phase === "paused");
}

/** No black or white holes, which is how NaN and runaway light show up on a canvas, and not a flat fill. */
export async function expectHealthy(page: Page, name: string, label: string): Promise<Tone> {
  const seen = await tone(page, name);
  expect(seen.black, `${label}: black pixels`).toBeLessThan(0.03);
  expect(seen.blown, `${label}: blown pixels`).toBeLessThan(0.06);
  expect(seen.mean, `${label}: mean brightness`).toBeGreaterThan(15);
  expect(seen.mean, `${label}: mean brightness`).toBeLessThan(215);
  expect(seen.deviation, `${label}: contrast`).toBeGreaterThan(10);
  return seen;
}
