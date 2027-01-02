import { expect, test, type Page } from "@playwright/test";
import type { FixtureInfo } from "../../src/fx/streetlamps/index";
import {
  aspect, box, byLamp, compare, expectHealthy, findLamp, frames, grab, lampStats, look, memory, open, pause, project, setLamps, setScene, settle, start, steadyMemory, tone,
  watchErrors, type FxWindow, type Pose, type Quality, type Region, type Time, type Weather,
} from "./fx-probe";

// One page for the whole file, because loading the city takes longer than most of these tests. Each test starts its own session.
let page: Page;
let errors: string[];

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
});

test.beforeEach(async () => {
  for (const feature of ["fixtures", "glow"] as const) await setLamps(page, feature, true);
});

test.afterEach(() => {
  expect(errors.splice(0)).toEqual([]);
});

test.afterAll(() => page.close());

type LampType = "led" | "cobra" | "heritage";
const TYPES: LampType[] = ["led", "cobra", "heritage"];
/** Sky or walls in the top left corner, clear of the lamp in every view below. */
const CORNER: Region = [[0, 0], [0.22, 0], [0.22, 0.13], [0, 0.13]];

/** Lamps with an open view of the road, one of each type. */
const SAMPLE: Record<LampType, { type: string; street: string; x: number; z: number }> = {
  led: { type: "led", street: "King Street West", x: 0, z: 370 },
  cobra: { type: "cobra", street: "Adelaide Street West", x: -60, z: 495 },
  heritage: { type: "heritage", street: "King Street East", x: 600, z: 550 },
};

/** Close to the head of a lamp, a little below it. */
function headView(lamp: FixtureInfo): Pose {
  if (lamp.type === "heritage") return { eye: byLamp(lamp, 1.5, 1, 4.1), target: byLamp(lamp, 0, 0, 4.05) };
  return { eye: byLamp(lamp, 3.2, 1.2, lamp.headY - 0.2), target: byLamp(lamp, 0, 2, lamp.headY) };
}

/**
 * Looking along the street and down at the road under the lamp. From some spots a software renderer draws the skyline's
 * huge ground plane over the road and everything on it, pools included (see docs/fx/streetlamps.md). This one is clear.
 */
function poolView(lamp: FixtureInfo): Pose {
  return { eye: byLamp(lamp, -16, 5, 7), target: byLamp(lamp, 5, 3.5, 0) };
}

const at = (pose: Pose, lamp: FixtureInfo, grow: number): Region => box(project(pose, [[lamp.headX, lamp.headY, lamp.headZ]], aspect(page)), grow);

/** Patch of road on the kerb side lane, in front of the barriers. */
function roadPatch(pose: Pose, lamp: FixtureInfo): Region {
  const out = lamp.type === "heritage" ? 3.5 : 3;
  return project(pose, [[-2, out], [2, out], [2, out + 3], [-2, out + 3]].map(([along, side]) => byLamp(lamp, along!, side!, 0)), aspect(page));
}

test("heads shine at dusk and at night, in any weather, and are off by day", async () => {
  await start(page, { quality: "high", time: "day" });
  // The lens on its own. Halos have a test below.
  await setLamps(page, "glow", false);
  const lens: Record<string, number> = {};
  const scenes: [Time, Weather][] = [["day", "dry"], ["day", "snow"], ["dusk", "dry"], ["night", "dry"], ["night", "rain"]];
  for (const [time, weather] of scenes) {
    await setScene(page, { time, weather });
    for (const type of TYPES) {
      const label = `${type} ${time} ${weather}`;
      const lamp = await findLamp(page, SAMPLE[type]);
      const pose = headView(lamp);
      await look(page, pose);
      await grab(page, "head", type === "led" ? 5 : 3);
      await expectHealthy(page, "head", label);
      const seen = await tone(page, "head", at(pose, lamp, 0.02));
      const around = await tone(page, "head", CORNER);
      lens[label] = seen.p90;
      const { glow } = await lampStats(page);
      if (time === "day") {
        expect(glow, label).toBe(0);
        expect(seen.p90, `${label}: lens is off`).toBeLessThan(200);
      } else {
        expect(glow, label).toBeGreaterThan(0.4);
        expect(seen.p90, `${label}: lens is lit`).toBeGreaterThan(215);
        expect(seen.p90, `${label}: lens outshines the scene`).toBeGreaterThan(around.mean + 60);
      }
    }
  }
  for (const type of TYPES) expect(lens[`${type} night dry`]!, type).toBeGreaterThan(lens[`${type} day dry`]! + 35);
});

test("the fixtures toggle swaps the lamp in view for the old ones and leaves the rest", async () => {
  await start(page, { quality: "high", time: "day" });
  for (const type of ["led", "heritage"] as const) {
    const lamp = await findLamp(page, SAMPLE[type]);
    const pose = headView(lamp);
    await look(page, pose);
    await grab(page, "settle", 6);
    await grab(page, "on");
    const head = at(pose, lamp, 0.035);
    const noise = await compare(page, "settle", "on", head);
    expect((await lampStats(page)).drawCalls).toBeGreaterThan(0);
    await setLamps(page, "fixtures", false);
    await grab(page, "off");
    const off = await lampStats(page);
    expect([off.enabled, off.drawCalls, off.anchors]).toEqual([false, 0, 0]);
    const moved = await compare(page, "on", "off", head);
    const corner = await compare(page, "on", "off", CORNER);
    expect(moved.delta, `${type} head goes`).toBeGreaterThan(Math.max(10, noise.delta * 10));
    expect(corner.delta, "the corner of the frame stays").toBeLessThan(1.5);
    await setLamps(page, "fixtures", true);
    await grab(page, "back", 6);
    expect((await compare(page, "on", "back", head)).delta, `${type} head comes back`).toBeLessThan(1 + noise.delta * 2);
  }
});

test("the glow toggle removes the pool on the road and the halo, and does nothing by day", async () => {
  await start(page, { quality: "high", time: "night" });
  for (const time of ["night", "day"] as const) {
    await setScene(page, { time });
    for (const type of TYPES) {
      const lamp = await findLamp(page, SAMPLE[type]);
      for (const view of ["pool", "halo"] as const) {
        if (view === "halo" && type === "heritage") continue; // The globe itself is as bright as its halo.
        const pose = view === "pool" ? poolView(lamp) : headView(lamp);
        const region = view === "pool" ? roadPatch(pose, lamp) : at(pose, lamp, 0.045);
        await look(page, pose);
        await settle(page, region);
        await grab(page, "settle", 2);
        await grab(page, "on", 2);
        await setLamps(page, "glow", false);
        await grab(page, "off", 2);
        await setLamps(page, "glow", true);
        const moved = await compare(page, "off", "on", region);
        const corner = await compare(page, "off", "on", CORNER);
        const noise = await compare(page, "settle", "on", region);
        if (time === "day") {
          // Traffic and shadows pass through now and then. A glow would show in every pair of shots, they do not.
          let least = moved.delta;
          for (let i = 0; i < 5 && least >= 0.5; i++) {
            await setLamps(page, "glow", false);
            await grab(page, "off", 2);
            await setLamps(page, "glow", true);
            await grab(page, "on", 2);
            least = Math.min(least, (await compare(page, "off", "on", region)).delta);
          }
          expect(least, `${type} ${view} by day`).toBeLessThan(0.5);
          continue;
        }
        expect(moved.shift, `${type} ${view} adds light`).toBeGreaterThan(Math.max(6, Math.abs(noise.shift) * 6));
        expect(Math.abs(corner.shift), `${type} ${view} stays local`).toBeLessThan(moved.shift * 0.35);
      }
    }
    const stats = await lampStats(page);
    if (time === "day") expect([stats.pools, stats.halos]).toEqual([0, 0]);
    else expect(Math.min(stats.pools, stats.halos)).toBeGreaterThan(10);
  }
});

test("Old Town streets have black posts and the main streets have tall steel lamps", async () => {
  await start(page, { quality: "high", time: "day" });
  const lamps = await page.evaluate(() =>
    (window as unknown as FxWindow).__fx.streetlamps.nearest(9999, 600, 450).map(({ street, type, x, z, headY }) => ({ street, type, x, z, headY })),
  );
  const on = (street: string, inTown = false) => lamps.filter((l) => l.street === street && (!inTown || (l.x > 320 && l.x < 1150 && l.z < 880)));
  for (const street of ["Front Street East", "King Street East", "Church Street"]) {
    const here = on(street, true);
    expect(here.length, street).toBeGreaterThan(15);
    expect(new Set(here.map((l) => l.type)), street).toEqual(new Set(["heritage"]));
  }
  for (const street of ["Bay Street", "King Street West", "Yonge Street", "University Avenue", "Queen Street West", "Adelaide Street West"]) {
    const here = on(street);
    expect(here.length, street).toBeGreaterThan(15);
    expect(here.filter((l) => l.type === "heritage"), street).toEqual([]);
    expect(Math.min(...here.map((l) => l.headY)), street).toBeGreaterThan(6);
  }

  // Posts as drawn, against the tall pole on King Street West.
  const shade: Record<string, number> = {};
  for (const [street, x, z] of [["Front Street East", 600, 390], ["King Street East", 600, 550], ["Church Street", 510, 480], ["King Street West", 0, 370]] as const) {
    const lamp = await findLamp(page, { street, x, z });
    const pose: Pose = { eye: byLamp(lamp, 2.2, 1.6, 2.1), target: byLamp(lamp, 0, 0, 2.1) };
    await look(page, pose);
    await grab(page, "post", 4);
    const post = project(pose, [[lamp.x, 1.7, lamp.z], [lamp.x, 2.6, lamp.z]], aspect(page));
    const seen = await tone(page, "post", box(post, 0.006));
    shade[street] = seen.mean;
    if (lamp.type === "heritage") expect(seen.mean, `${street}: black post`).toBeLessThan(60);
  }
  expect(shade["King Street West"]!, "a pale pole").toBeGreaterThan(90);
});

/** Chase view at night on each circuit, from docs/fx/streetlamps.md. */
const COST: Record<string, Record<Quality, [calls: number, triangles: number]>> = {
  "financial-loop": { high: [11, 49600], medium: [9, 25300], low: [6, 3800] },
  "old-town-loop": { high: [9, 68100], medium: [9, 39500], low: [6, 13500] },
};

test("lamps stay within budget from the chase camera and get cheaper with every preset", async () => {
  for (const circuit of ["financial-loop", "old-town-loop"]) {
    await start(page, { mode: "time-trial", circuit, quality: "high", time: "night" });
    await pause(page);
    const seen = [];
    for (const quality of ["high", "medium", "low"] as const) {
      await setScene(page, { quality });
      await page.evaluate(() => window.__RACE_TEST__!.setCamera("chase"));
      await frames(page, 3);
      const stats = await lampStats(page);
      const [calls, triangles] = COST[circuit]![quality];
      expect(stats.quality).toBe(quality);
      expect(stats.drawCalls, `${circuit} ${quality} draw calls`).toBeLessThanOrEqual(calls + 2);
      expect(stats.triangles, `${circuit} ${quality} triangles`).toBeLessThan(triangles * 1.2);
      expect(stats.instances.high + stats.instances.medium + stats.instances.low, `${circuit} ${quality} lamps in view`).toBeGreaterThan(20);
      expect(stats.pools, `${circuit} ${quality} pools`).toBeGreaterThan(5);
      if (quality === "low") expect(stats.instances.high, "no detailed posts on low").toBe(0);
      if (quality !== "high") expect(stats.shadowDrawCalls, "only high casts lamp shadows").toBe(0);
      seen.push(stats);
    }
    expect(seen[1]!.triangles).toBeLessThan(seen[0]!.triangles * 0.75);
    expect(seen[2]!.triangles).toBeLessThan(seen[1]!.triangles * 0.5);
    expect(seen[2]!.drawCalls).toBeLessThan(seen[0]!.drawCalls);
  }
});

test("GPU memory holds steady over toggles, resizes and detail changes, and city rebuilds add no more than before", async () => {
  await start(page, { mode: "time-trial", circuit: "financial-loop", quality: "high", time: "night" });
  const size = page.viewportSize()!;
  const round = async (): Promise<void> => {
    for (const on of [false, true]) {
      for (const feature of ["fixtures", "glow"] as const) await setLamps(page, feature, on);
      await frames(page, 2);
    }
    for (const quality of ["low", "medium", "high"] as const) {
      await page.evaluate((q) => (window as unknown as FxWindow).__fx.streetlamps.setQuality(q), quality);
      await frames(page, 1);
    }
    await page.setViewportSize({ width: 1100, height: 700 });
    await frames(page, 1);
    await page.setViewportSize(size);
    await frames(page, 2);
  };
  await round();
  const before = await steadyMemory(page);
  for (let i = 0; i < 4; i++) await round();
  const after = await memory(page);
  for (const key of ["geometries", "textures", "programs"] as const) expect(after[key] - before[key], key).toBeLessThanOrEqual(2);

  // Rebuilding the city leaks about 29 geometries and 10 textures without these lamps too. The ceiling leaves no room for
  // the lamps to add their own 17.
  const rebuild = async (): Promise<void> => {
    for (const circuit of ["old-town-loop", "financial-loop"]) {
      await start(page, { mode: "time-trial", circuit });
      await frames(page, 2);
    }
  };
  await rebuild();
  const first = await memory(page);
  await rebuild();
  await rebuild();
  const last = await memory(page);
  expect((last.geometries - first.geometries) / 4, "geometries per rebuild").toBeLessThan(38);
  expect((last.textures - first.textures) / 4, "textures per rebuild").toBeLessThan(13);
});

test("toggles, presets, circuits, replays and restarts in any order end in the same picture", async () => {
  const shoot = async (name: string): Promise<Pose> => {
    await start(page, { quality: "medium", time: "night" });
    const pose = headView(await findLamp(page, SAMPLE.led));
    await look(page, pose);
    await grab(page, name, 9);
    return pose;
  };
  await shoot("first");

  await setLamps(page, "fixtures", false);
  await setLamps(page, "glow", false);
  await setScene(page, { time: "day" });
  await frames(page, 2);
  await setLamps(page, "glow", true);
  expect((await lampStats(page)).drawCalls, "glow alone draws nothing").toBe(0);
  await setScene(page, { quality: "low", time: "dusk", weather: "rain" });
  await setLamps(page, "fixtures", true);
  await frames(page, 2);
  expect((await lampStats(page)).halos).toBeGreaterThan(0);
  await start(page, { mode: "time-trial", circuit: "old-town-loop", time: "night" });
  await page.evaluate(() => {
    window.__RACE_TEST__!.step(700);
    window.__RACE_TEST__!.startReplay();
  });
  await setLamps(page, "fixtures", false);
  await frames(page, 2);
  await setLamps(page, "fixtures", true);
  await grab(page, "replay", 2);
  await expectHealthy(page, "replay", "replay");
  expect((await lampStats(page)).drawCalls).toBeGreaterThan(0);
  await page.evaluate(() => window.__RACE_TEST__!.quit());
  await grab(page, "menu", 2);
  await expectHealthy(page, "menu", "menu");
  for (let i = 0; i < 3; i++) await page.evaluate(() => window.__RACE_TEST__!.start("quick"));

  await shoot("last");
  // Heads, halos and lit walls. The near road is left out, because the ground plane mentioned above flickers over it.
  const drift = await compare(page, "first", "last", [[0, 0], [1, 0], [1, 0.55], [0, 0.55]]);
  expect(drift.delta).toBeLessThan(2);
  expect(drift.changed).toBeLessThan(0.03);
});

test("toggles survive a reload, and a damaged entry falls back to on", async () => {
  await setLamps(page, "fixtures", false);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("toronto-fx-streetlamps")!));
  expect(saved).toEqual({ fixtures: false, glow: true });
  await open(page);
  await start(page);
  await frames(page, 2);
  const off = await lampStats(page);
  expect([off.enabled, off.glowEnabled, off.drawCalls]).toEqual([false, true, 0]);
  await page.evaluate(() => {
    localStorage.setItem("toronto-fx-streetlamps", "{broken");
    localStorage.setItem("toronto-fx-cars", '{"bodies":"no","reflections":null}');
  });
  await open(page);
  expect((await lampStats(page)).enabled).toBe(true);
  expect(await page.evaluate(() => (window as unknown as FxWindow).__fx.cars.toggles())).toMatchObject({ bodies: true, reflections: true, contactShadow: true });
});
