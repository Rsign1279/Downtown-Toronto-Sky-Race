import { expect, test, type Page } from "@playwright/test";
import {
  aspect, byCar, carPose, carStats, compare, expectHealthy, expectPlateau, grab, look, open, project, setCars, setScene, settle, start, watchErrors,
  type CarPose, type FxWindow, type Pose, type Region, type Vec,
} from "./fx-probe";

type WearSet = { dirt?: number; rain?: number; snow?: number };
const setWear = (page: Page, wear: WearSet): Promise<void> =>
  page.evaluate((values) => (window as unknown as FxWindow).__fx.cars.setWear(values), wear);

/** Skyline and sky at the very top, clear of the car. */
const CONTROL: Region = [[0, 0], [1, 0], [1, 0.08], [0, 0.08]];

interface View { car: CarPose; pose: Pose; on(points: Vec[]): Region }
/** Camera and target in metres from the middle of the car: left, up, ahead. */
async function view(page: Page, eye: Vec, target: Vec): Promise<View> {
  await page.evaluate(() => (window as unknown as { __fx?: { herocar?: { setEnabled(on: boolean): void } } }).__fx?.herocar?.setEnabled(false));
  const car = await carPose(page);
  const pose = { eye: byCar(car, ...eye), target: byCar(car, ...target) };
  await look(page, pose);
  return { car, pose, on: (points) => project(pose, points.map((p) => byCar(car, ...p)), aspect(page)) };
}

/** Luma spread over one region of a stored frame. */
async function spread(page: Page, name: string, region: Region): Promise<{ median: number; peak: number; rough: number }> {
  return page.evaluate(({ name, region }) => {
    const shot = (window as unknown as FxWindow).__shots![name]!;
    const inside = (x: number, y: number): boolean => {
      let odd = false;
      for (let i = 0, j = region.length - 1; i < region.length; j = i++) {
        const [p, q] = [region[i]!, region[j]!];
        if (p[1] > y !== q[1] > y && x < ((q[0] - p[0]) * (y - p[1])) / (q[1] - p[1]) + p[0]) odd = !odd;
      }
      return odd;
    };
    const luma = (x: number, y: number): number => {
      const o = (y * shot.width + x) * 4;
      return 0.2126 * shot.data[o]! + 0.7152 * shot.data[o + 1]! + 0.0722 * shot.data[o + 2]!;
    };
    const all: number[] = [];
    let step = 0;
    for (let y = 0; y < shot.height - 1; y++) {
      for (let x = 0; x < shot.width - 1; x++) {
        if (!inside((x + 0.5) / shot.width, (y + 0.5) / shot.height)) continue;
        const v = luma(x, y);
        all.push(v);
        step += Math.abs(v - luma(x + 1, y)) + Math.abs(v - luma(x, y + 1));
      }
    }
    all.sort((a, b) => a - b);
    return { median: all[all.length >> 1]!, peak: all[Math.floor(all.length * 0.995)]!, rough: step / all.length / 2 };
  }, { name, region });
}

const FRONT: [Vec, Vec] = [[1.5, 1.3, 3.3], [0.1, 0.65, 1.2]];
const HOOD: Vec[] = [[0.6, 0.82, 1.9], [-0.6, 0.82, 1.9], [-0.55, 0.95, 0.9], [0.55, 0.95, 0.9]];
// From lower down, the skyline ground plane draws over the car on a CPU renderer.
const SIDE: [Vec, Vec] = [[2.6, 1.5, 0.6], [0.9, 0.5, 0.1]];
const CLOSE: [Vec, Vec] = [[0.5, 1.35, 1.9], [0.15, 0.85, 1.35]];
const LACQUER: Vec[] = [[0.5, 0.85, 1.55], [-0.35, 0.87, 1.55], [-0.35, 0.95, 1.0], [0.5, 0.95, 1.0]];
const SILL: Vec[] = [[0.93, 0.2, 0.7], [0.93, 0.34, 0.7], [0.93, 0.34, -0.8], [0.93, 0.2, -0.8]];
const SHOULDER: Vec[] = [[0.93, 0.66, 0.6], [0.93, 0.76, 0.6], [0.93, 0.76, -0.5], [0.93, 0.66, -0.5]];

test("close paint carries a sharp highlight, scratches and flake, and the toggle takes only those away", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await start(page, { car: "harbor-gt", quality: "high" });
  const near = await view(page, ...FRONT);
  await grab(page, "settle", 6);
  await grab(page, "still");
  await grab(page, "on");
  const front = near.on([[0.95, 0.5, 1.9], [-0.7, 0.55, 2.15], [-0.6, 0.95, 0.9], [0.8, 0.95, 0.9]]);
  const noise = await compare(page, "still", "on", front);
  const lit = await spread(page, "on", front);
  console.log("highlight", lit, noise);
  expect(lit.peak, "highlights stand at least twice as bright as the paint round them").toBeGreaterThan(lit.median * 2);

  const layers = (await carStats(page)).layers;
  expect(layers).toMatchObject({ active: true, meshes: 6 });
  await setCars(page, "layeredPaint", false);
  await grab(page, "far-off");
  expect((await compare(page, "on", "far-off", front)).delta, "the car changes").toBeGreaterThan(1);
  expect((await compare(page, "on", "far-off", CONTROL)).delta, "the city does not").toBeLessThan(0.6);
  await setCars(page, "layeredPaint", true);
  const close = await view(page, ...CLOSE);
  const hood = close.on(LACQUER);
  // The eye adapts for a while after every change, so exact comparisons wait for it to rest.
  await settle(page, hood, 0.03);
  await grab(page, "on");
  await setCars(page, "layeredPaint", false);
  await grab(page, "off");
  const moved = await compare(page, "on", "off", hood);
  const [grainOn, grainOff] = [await spread(page, "on", hood), await spread(page, "off", hood)];
  console.log("layers", moved, grainOn, grainOff);
  expect(moved.delta).toBeGreaterThan(Math.max(1.5, noise.delta * 6));
  expect(grainOn.rough, "flake and scratches in the paint").toBeGreaterThan(grainOff.rough * 1.1);
  expect(grainOn.rough, "without turning to noise").toBeLessThan(grainOff.rough + 9);
  await setCars(page, "layeredPaint", true);
  await settle(page, hood, 0.03);
  await grab(page, "back");
  expect((await compare(page, "on", "back", hood)).delta, "comes back the same").toBeLessThan(0.5);
  expect(errors).toEqual([]);
});

test("panel gaps show as lines and hold still while the car stands", async ({ page }) => {
  await open(page);
  await start(page, { car: "lakeshore-rs", quality: "high" });
  const beside = await view(page, ...SIDE);
  await settle(page, beside.on(SHOULDER), 0.03);
  const moved: number[] = [];
  await grab(page, "gap0", 2);
  for (let i = 1; i <= 8; i++) {
    await grab(page, `gap${i}`, 2);
    moved.push((await compare(page, `gap${i - 1}`, `gap${i}`, beside.on(SILL))).delta);
  }
  console.log("gaps", moved);
  // The springs still work by a tenth of a pixel. Gaps drawn through a texture answered that by twinkling, 2 or more here.
  expect(Math.max(...moved)).toBeLessThan(0.3);
  const door = beside.on([[0.95, 0.24, 0.6], [0.95, 0.34, 0.6], [0.95, 0.34, -0.4], [0.95, 0.24, -0.4]]);
  expect((await spread(page, "gap8", door)).rough, "the gap is there").toBeGreaterThan(0.5);
});

test("road dirt gathers along the sills and leaves the shoulders mostly clean", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await start(page, { car: "lakeshore-rs", quality: "high" });
  const beside = await view(page, ...SIDE);
  await setWear(page, { dirt: 0 });
  await grab(page, "clean", 6);
  await setWear(page, { dirt: 0.8 });
  await grab(page, "dirty");
  const low = await compare(page, "clean", "dirty", beside.on(SILL));
  const high = await compare(page, "clean", "dirty", beside.on(SHOULDER));
  console.log("dirt", low, high);
  expect(low.delta).toBeGreaterThan(20);
  expect(high.delta).toBeLessThan(low.delta * 0.5);
  await setCars(page, "layeredPaint", false);
  await settle(page, beside.on(SILL), 0.03);
  await grab(page, "off");
  await setWear(page, { dirt: 0 });
  await grab(page, "off-clean");
  expect((await compare(page, "off", "off-clean", beside.on(SILL))).delta, "no layers, no dirt").toBeLessThan(0.5);
  expect(errors).toEqual([]);
});

test("rain beads and snow cover show on the body in their own weather", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await start(page, { car: "harbor-gt", quality: "high", weather: "rain" });
  const close = await view(page, ...CLOSE);
  const lacquer = close.on(LACQUER);
  await setWear(page, { rain: 0 });
  await page.evaluate(() => (window as unknown as FxWindow).__fx.cars.setEnabled("layeredPaint", false));
  await grab(page, "rain-off", 5);
  await setCars(page, "layeredPaint", true);
  await setWear(page, { rain: 1 });
  await grab(page, "rain-on");
  const rough = [await spread(page, "rain-off", lacquer), await spread(page, "rain-on", lacquer)];
  console.log("rain", rough);
  expect(rough[1]!.rough, "beads break up the surface").toBeGreaterThan(rough[0]!.rough * 1.3);
  await expectHealthy(page, "rain-on", "rain close-up");

  await setScene(page, { weather: "snow" });
  const near = await view(page, ...FRONT);
  const hood = near.on(HOOD);
  await setWear(page, { rain: 0, snow: 1 });
  await grab(page, "snow-on", 4);
  await setCars(page, "layeredPaint", false);
  await grab(page, "snow-off");
  const white = [await spread(page, "snow-on", hood), await spread(page, "snow-off", hood)];
  const grille = near.on([[0.45, 0.4, 2.2], [-0.45, 0.4, 2.2], [-0.45, 0.55, 2.2], [0.45, 0.55, 2.2]]);
  const upright = await compare(page, "snow-off", "snow-on", grille);
  console.log("snow", white, upright);
  expect(white[0]!.median, "the hood turns white").toBeGreaterThan(white[1]!.median + 25);
  expect(upright.shift, "the nose does not").toBeLessThan(12);
  await expectHealthy(page, "snow-on", "snow close-up");
  expect(errors).toEqual([]);
});

test("layers cost no draw calls, grow no GPU memory and work on every preset", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await start(page, { car: "lakeshore-rs", quality: "high" });
  await view(page, ...FRONT);
  const count = async (): Promise<number> => (await carStats(page)).totals.meshes;
  await grab(page, "warm", 5);
  const withLayers = await count();
  await setCars(page, "layeredPaint", false);
  await grab(page, "warm", 2);
  expect(await count()).toBe(withLayers);
  const round = async (): Promise<void> => {
    for (const quality of ["low", "medium", "high"] as const) {
      await page.evaluate((q) => (window as unknown as FxWindow).__fx.cars.setQuality(q), quality);
      await setCars(page, "layeredPaint", true);
      await setWear(page, { dirt: 0.5, rain: 1, snow: 0.5 });
      await grab(page, `all-${quality}`, 2);
      await expectHealthy(page, `all-${quality}`, `every layer at ${quality}`);
      await setCars(page, "layeredPaint", false);
      await grab(page, "off", 1);
    }
  };
  await expectPlateau(page, round);
  expect(errors).toEqual([]);
});

test("the panel switches the layers and the choice survives a reload", async ({ page }) => {
  await open(page);
  const body = page.locator("#fx-cars-panel input[data-feature='layeredPaint']");
  await page.locator("#fx-cars-panel button").click();
  await expect(body).toBeChecked();
  await body.uncheck();
  expect((await carStats(page)).layers.active).toBe(false);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("toronto-fx-cars")!).layeredPaint)).toBe(false);
  await page.reload();
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  expect((await carStats(page)).layers.active).toBe(false);
  await page.locator("#fx-cars-panel button").click();
  await expect(body).not.toBeChecked();
  // Both open at once, so neither may cover the other.
  await page.locator("#fx-streetlamps-panel button").click();
  await expect(page.locator("#fx-streetlamps-panel input[data-feature='glow']")).toBeChecked();
});
