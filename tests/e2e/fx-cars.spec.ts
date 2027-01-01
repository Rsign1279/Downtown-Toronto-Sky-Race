import { expect, test, type Page } from "@playwright/test";
import {
  aspect, box, byCar, CARS, carPose, carStats, compare, expectHealthy, expectPlateau, frameCost, frames, grab, look, open, orbit, pause, project, setCars,
  setScene, start, tone, watchErrors, type CarPose, type FxWindow, type Pose, type Quality, type Region, type Time, type Weather,
} from "./fx-probe";

// One page for the whole file, because loading the city takes longer than most of these tests. Each test starts its own race.
let page: Page;
let errors: string[];

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
});

test.beforeEach(async () => {
  for (const feature of ["bodies", "reflections", "contactShadow"] as const) await setCars(page, feature, true);
  await page.evaluate(() => {
    const fx = (window as unknown as FxWindow & { __fx: { herocar?: { setEnabled(on: boolean): void } } }).__fx;
    fx.lighting.setEnabled("shadows", true);
    fx.herocar?.setEnabled(false);
  });
});

test.afterEach(() => {
  expect(errors.splice(0)).toEqual([]);
});

test.afterAll(() => page.close());

/** Rooftops and sky at the top of the frame, clear of every car. */
const CONTROL: Region = [[0, 0], [1, 0], [1, 0.14], [0, 0.14]];

function bodyRegion(page: Page, pose: Pose, car: CarPose): Region {
  const corners = [-1, 1].flatMap((x) => [0, 1.3].flatMap((y) => [-2.25, 2.25].map((z) => byCar(car, x, y, z))));
  return box(project(pose, corners, aspect(page)));
}

/** Strip of road along one side of the car, from just under the sill to 10 cm outside the body. */
function roadBeside(page: Page, pose: Pose, car: CarPose, side: 1 | -1): Region {
  return project(
    pose,
    [[0.8, -1.9], [0.8, 1.9], [1.05, 1.9], [1.05, -1.9]].map(([x, z]) => byCar(car, side * x!, 0, z!)),
    aspect(page),
  );
}

async function frameCar(page: Page, angle: number, distance = 5.6, height = 1.45): Promise<{ car: CarPose; pose: Pose }> {
  const car = await carPose(page);
  const pose = orbit(car, angle, distance, height);
  await look(page, pose);
  return { car, pose };
}

/** Triangles for one car with four wheels, as listed in docs/fx/cars.md, and the mesh limit. Neither counts shadow or glow. */
const COST: Record<Quality, { meshes: number; triangles: Record<string, number> }> = {
  high: { meshes: 10, triangles: { "harbor-gt": 45200, "lakeshore-rs": 48700, "queen-compact": 43900, "don-valley-v8": 44400 } },
  medium: { meshes: 9, triangles: { "harbor-gt": 16200, "lakeshore-rs": 19000, "queen-compact": 15600, "don-valley-v8": 16500 } },
  low: { meshes: 8, triangles: { "harbor-gt": 5100, "lakeshore-rs": 5900, "queen-compact": 4900, "don-valley-v8": 4900 } },
};
const HEADROOM = 1.15;

test("bodies and reflections toggles each repaint the car and nothing else", async () => {
  await start(page, { car: "harbor-gt", quality: "high" });
  const { car, pose } = await frameCar(page, 35);
  const body = bodyRegion(page, pose, car);
  await grab(page, "settle", 6);
  await grab(page, "still");
  await grab(page, "on");
  const noise = await compare(page, "still", "on", body);
  const controlNoise = await compare(page, "still", "on", CONTROL);
  expect(noise.delta, "the scene holds still").toBeLessThan(0.5);

  for (const [feature, least] of [["bodies", 12], ["reflections", 2.5]] as const) {
    await setCars(page, feature, false);
    await grab(page, "off");
    const moved = await compare(page, "on", "off", body);
    const elsewhere = await compare(page, "on", "off", CONTROL);
    expect(moved.delta, `${feature} changes the car`).toBeGreaterThan(Math.max(least, noise.delta * 8));
    expect(elsewhere.delta, `${feature} leaves the skyline alone`).toBeLessThan(0.6 + controlNoise.delta * 2);
    await setCars(page, feature, true);
    await grab(page, "back");
    expect((await compare(page, "on", "back", body)).delta, `${feature} comes back the same`).toBeLessThan(0.5 + noise.delta * 2);
  }
});

test("the contact shadow toggle lightens the road beside the car, whoever draws the shadow", async () => {
  // Dry, because falling snow and rain would drown the shadow in noise. The sun is on the far side here.
  await start(page, { car: "harbor-gt", quality: "high" });
  const { car, pose } = await frameCar(page, 90, 5.2, 2.2);
  const road = roadBeside(page, pose, car, 1);

  // Dark asphalt leaves little room to darken it further. The module's own shadow is the softer of the two.
  for (const [owner, least] of [["lighting", 4], ["cars", 1.5]] as const) {
    await page.evaluate((on) => (window as unknown as FxWindow).__fx.lighting.setEnabled("shadows", on), owner === "lighting");
    await grab(page, "settle", 5);
    await grab(page, "on");
    expect((await carStats(page)).contact).toBe(owner);
    const noise = await compare(page, "settle", "on", road);
    const controlNoise = await compare(page, "settle", "on", CONTROL);
    await setCars(page, "contactShadow", false);
    await grab(page, "off");
    expect((await carStats(page)).contact).toBe("off");
    const moved = await compare(page, "on", "off", road);
    expect(moved.shift, `road gets lighter without the ${owner} shadow`).toBeGreaterThan(Math.max(least, Math.abs(noise.shift) * 6));
    expect((await compare(page, "on", "off", CONTROL)).delta).toBeLessThan(0.6 + controlNoise.delta * 2);
    await setCars(page, "contactShadow", true);
  }
});

test("brake lights light up on the detailed body", async () => {
  await start(page, { car: "harbor-gt", quality: "high" });
  const { car, pose } = await frameCar(page, 180, 4.6, 1.1);
  // The lamp band across the tail, without the road or the glass.
  const tail = box(project(pose, [-0.95, 0.95].flatMap((x) => [0.45, 1].map((y) => byCar(car, x, y, -2.26))), aspect(page)));
  await grab(page, "settle", 5);
  await grab(page, "released");
  expect((await carStats(page)).cars[0]!.braking).toBe(false);
  await page.keyboard.down("KeyS");
  await page.waitForFunction(() => (window as unknown as FxWindow).__fx.cars.stats().cars[0]!.braking);
  await grab(page, "braking", 1);
  await page.keyboard.up("KeyS");
  const lit = await compare(page, "released", "braking", tail);
  const noise = await compare(page, "settle", "released", tail);
  expect(lit.shift, "tail lamps get brighter").toBeGreaterThan(Math.max(2, Math.abs(noise.shift) * 6));
});

test("all four body styles render at three levels of detail within their budgets", async () => {
  const styles = new Set<string>();
  for (const id of CARS) {
    await start(page, { car: id, quality: "high" });
    const { car, pose } = await frameCar(page, 35);
    await grab(page, `${id}-near`, 5);
    const near = (await carStats(page)).cars[0]!;
    styles.add(near.style);
    expect(near.carId).toBe(id);
    await setCars(page, "bodies", false);
    await grab(page, "base");
    await setCars(page, "bodies", true);
    const body = bodyRegion(page, pose, car);
    expect((await compare(page, "base", `${id}-near`, body)).delta, `${id} replaces the base car`).toBeGreaterThan(12);
    for (const other of CARS.slice(0, CARS.indexOf(id))) {
      const apart = await compare(page, `${other}-near`, `${id}-near`, body);
      expect(apart.delta, `${id} looks different from ${other}`).toBeGreaterThan(10);
    }

    const seen = [near];
    for (const distance of [45, 130]) {
      await frameCar(page, 35, distance, 6);
      await frames(page, 2);
      seen.push((await carStats(page)).cars[0]!);
    }
    expect(seen.map((s) => s.lod)).toEqual(["high", "medium", "low"]);
    for (const level of seen) {
      const cost = COST[level.lod];
      expect(level.meshes, `${id} ${level.lod} meshes`).toBeLessThanOrEqual(cost.meshes);
      expect(level.triangles, `${id} ${level.lod} triangles`).toBeLessThan(cost.triangles[id]! * HEADROOM);
      expect(level.triangles, `${id} ${level.lod} triangles`).toBeGreaterThan(cost.triangles[id]! * 0.7);
      for (const part of ["body", "headlights", "taillights", "windshield", "sideGlass", "rearGlass", "mirrors", "tires", "rims", "arches"]) {
        expect(level.parts, `${id} ${level.lod}`).toContain(part);
      }
    }
    expect(near.parts).toEqual(expect.arrayContaining(["brakeDiscs", "calipers", "liners", "grille"]));
    if (id === "lakeshore-rs") expect(near.parts).toEqual(expect.arrayContaining(["splitter", "rearWing", "diffuser"]));
    for (const [more, less] of [[seen[0]!, seen[1]!], [seen[1]!, seen[2]!]]) {
      expect(less!.parts.length).toBeLessThanOrEqual(more!.parts.length);
      expect(less!.triangles).toBeLessThan(more!.triangles * 0.5);
      expect(less!.meshes).toBeLessThan(more!.meshes);
    }
    expect(seen[2]!.parts.length).toBeLessThan(near.parts.length);
  }
  expect(styles.size).toBe(4);
});

test("a six car grid gets cheaper with every preset", async () => {
  await start(page, { mode: "quick", car: "harbor-gt", quality: "high" });
  await pause(page);
  const seen: Record<string, { meshes: number; triangles: number; frame: { calls: number; triangles: number }; lods: string[] }> = {};
  for (const quality of ["high", "medium", "low"] as const) {
    await setScene(page, { quality });
    await frameCar(page, 158, 13, 3.6);
    await frames(page, 4);
    const stats = await carStats(page);
    expect(stats.quality).toBe(quality);
    expect(stats.cars).toHaveLength(6);
    expect(new Set(stats.cars.map((c) => c.style)).size).toBe(4);
    expect(new Set(stats.cars.map((c) => c.paint)).size, "every car has its own colour").toBe(6);
    expect(stats.hiddenBaseMeshes).toBeGreaterThan(100);
    seen[quality] = { meshes: stats.totals.meshes, triangles: stats.totals.triangles, frame: await frameCost(page), lods: stats.cars.map((c) => c.lod) };
  }
  const { high, medium, low } = seen as Record<Quality, (typeof seen)[string]>;
  expect(high.lods).toContain("high");
  expect(medium.lods).not.toContain("high");
  expect(new Set(low.lods)).toEqual(new Set(["low"]));
  expect(medium.triangles).toBeLessThan(high.triangles * 0.75);
  expect(low.triangles).toBeLessThan(medium.triangles * 0.5);
  expect(medium.frame.triangles).toBeLessThan(high.frame.triangles);
  expect(low.frame.triangles).toBeLessThan(medium.frame.triangles);
});

for (const time of ["day", "dusk", "night"] as Time[]) {
  test(`no black, blown or flat frames at ${time} in any weather from any seat`, async () => {
        await start(page, { car: "don-valley-v8", quality: "high", time });
    for (const weather of ["dry", "rain", "snow"] as Weather[]) {
      await setScene(page, { weather });
      for (const camera of ["chase", "cockpit", "hood", "bumper"] as const) {
        await page.evaluate((mode) => window.__RACE_TEST__!.setCamera(mode), camera);
        await grab(page, "frame", 2);
        const label = `${time} ${weather} ${camera}`;
        await expectHealthy(page, "frame", label);
        const road = await tone(page, "frame", [[0.1, 0.5], [0.9, 0.5], [0.9, 1], [0.1, 1]]);
        expect(road.black, `${label}: black pixels round the car`).toBeLessThan(0.05);
        expect((await carStats(page)).cars[0]!.interior, `${label}: cabin opens only for the seats inside`).toBe(camera === "cockpit" || camera === "hood");
      }
    }
  });
}

test("GPU memory holds steady over toggles, resizes, detail changes and race restarts", async () => {
  const size = page.viewportSize()!;
  const round = async (): Promise<void> => {
    await start(page, { mode: "time-trial", car: "harbor-gt", quality: "high" });
    await frames(page, 2);
    // Straight to the module. A preset change in the game rebuilds the city too, and that leaks a few buffers on its own.
    for (const quality of ["low", "medium", "high"] as const) {
      await page.evaluate((q) => (window as unknown as FxWindow).__fx.cars.setQuality(q), quality);
      await frames(page, 2);
    }
    await page.setViewportSize({ width: 1100, height: 700 });
    await frames(page, 2);
    await page.setViewportSize(size);
    // Bodies go last: bevels applied to the base cars while they are on screen are never freed by the materials module.
    for (const on of [false, true]) {
      for (const feature of ["bodies", "reflections", "contactShadow"] as const) await setCars(page, feature, on);
      await frames(page, 2);
    }
  };
  await expectPlateau(page, round);
});

test("toggles survive a reload and a race start", async () => {
  expect((await carStats(page)).enabled).toMatchObject({ bodies: true, reflections: true, contactShadow: true });
  for (const feature of ["bodies", "contactShadow"] as const) await setCars(page, feature, false);
  await page.evaluate(() => window.__RACE_TEST__!.quit());
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("toronto-fx-cars")!));
  expect(saved).toMatchObject({ bodies: false, reflections: true, contactShadow: false });
  await page.reload();
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await start(page, {});
  await frames(page, 2);
  const stats = await carStats(page);
  expect(stats.enabled).toMatchObject({ bodies: false, reflections: true, contactShadow: false });
  expect(stats.totals.meshes).toBe(0);
  expect(stats.hiddenBaseMeshes).toBe(0);
});

test("the same inputs drive the same race with bodies on, off and flickering", async () => {
  const drive = (plan: "on" | "off" | "flicker") =>
    page.evaluate((plan) => {
      const hook = window.__RACE_TEST__!;
      const { cars } = (window as unknown as FxWindow).__fx;
      cars.setEnabled("bodies", plan !== "off");
      hook.start("quick");
      const log: unknown[] = [];
      // One task from start to finish, so the real time loop cannot add steps of its own.
      for (let i = 0; i < 40; i++) {
        if (plan === "flicker") (window as unknown as FxWindow).__fx.cars.setEnabled("bodies", i % 2 === 0);
        hook.setInput({ throttle: 0.8, steer: Math.sin(i / 4) * 0.25, brake: i > 34 ? 0.7 : 0, handbrake: 0 });
        hook.step(30);
        const { position, orientation, speedKmh, rpm, gear } = hook.getState();
        log.push({ position, orientation, speedKmh, rpm, gear, rivals: hook.getRace()!.racers.map((r) => [r.x, r.z, r.yaw, r.speedKmh]) });
      }
      cars.setEnabled("bodies", true);
      return { log: JSON.stringify(log), top: Math.max(...log.map((entry) => (entry as { speedKmh: number }).speedKmh)) };
    }, plan);
  const on = await drive("on");
  const off = await drive("off");
  const flicker = await drive("flicker");
  expect(on.top, "the car drives off").toBeGreaterThan(25);
  expect(off.log === on.log, "bodies off").toBe(true);
  expect(flicker.log === on.log, "bodies flickering").toBe(true);
});

test("toggles, presets, replays, menus and restarts in any order end in the same picture", async () => {
  await start(page, { car: "queen-compact", quality: "medium" });
  const first = await frameCar(page, 35);
  await grab(page, "first", 7);
  const body = bodyRegion(page, first.pose, first.car);

  // Off in one preset, on in another, with the order of the three toggles mixed up.
  await setCars(page, "contactShadow", false);
  await setCars(page, "bodies", false);
  await setScene(page, { quality: "low", time: "night", weather: "rain" });
  await frames(page, 2);
  await setCars(page, "reflections", false);
  await setCars(page, "bodies", true);
  await setCars(page, "bodies", true);
  await page.evaluate(() => {
    const hook = window.__RACE_TEST__!;
    hook.setCamera("cockpit");
    hook.step(300);
    hook.startReplay();
  });
  await frames(page, 2);
  const replay = (await carStats(page)).cars[0]!;
  expect(replay.meshes, "the body shows in a replay").toBeGreaterThan(3);
  await grab(page, "replay", 1);
  await expectHealthy(page, "replay", "replay from the cockpit");
  await page.evaluate(() => window.__RACE_TEST__!.quit());
  await frames(page, 2);
  expect((await carStats(page)).cars, "one car in the menu").toHaveLength(1);
  await grab(page, "menu", 1);
  await expectHealthy(page, "menu", "menu");
  await setCars(page, "reflections", true);
  await setCars(page, "contactShadow", true);
  for (let i = 0; i < 3; i++) await page.evaluate(() => window.__RACE_TEST__!.start("quick"));
  expect((await carStats(page)).cars).toHaveLength(6);

  await start(page, { car: "queen-compact", quality: "medium" });
  await frameCar(page, 35);
  await grab(page, "last", 7);
  const drift = await compare(page, "first", "last", body);
  expect(drift.delta).toBeLessThan(2);
  expect(drift.changed).toBeLessThan(0.02);
  expect((await carStats(page)).contact).not.toBe("off");
});
