import { describe, expect, it } from "vitest";
import { engineFrequency, engineGain, engineOutputGain, slipGain, RaceAudio } from "../src/audio/raceAudio";
import {
  aiSpeedScale,
  defaultTrack,
  draftStrength,
  lightingFor,
  sprayAmount,
  stepTrack,
  tireGripFactor,
  weatherGrip,
} from "../src/sim/conditions";
import { RaceSession } from "../src/game/race";
import { parseSave, defaultSave } from "../src/game/storage";
import { qualityBudget } from "../src/render/quality";
import { Simulation } from "../src/sim/simulation";
import { SIM_DT } from "../src/sim/world";
import { emptyInput } from "../src/sim/types";

const FEATURES = { weather: true, tires: true, fuel: true, drafting: true, damage: true };

function settle(sim: Simulation, seconds = 0.6): void {
  sim.setInput(emptyInput());
  const steps = Math.round(seconds / SIM_DT);
  for (let i = 0; i < steps; i++) sim.step(SIM_DT);
}

function brakeFrom100(sim: Simulation, pin?: () => void): number {
  settle(sim);
  pin?.();
  sim.setInput({ throttle: 1, brake: 0, steer: 0 });
  for (let i = 0; i < 120 * 22; i++) {
    sim.step(SIM_DT);
    pin?.();
    if (sim.telemetry().speedKmh >= 100) break;
  }
  expect(sim.telemetry().speedKmh).toBeGreaterThan(99);
  const x0 = sim.vehicle.position.x;
  const z0 = sim.vehicle.position.z;
  sim.setInput({ throttle: 0, brake: 1, steer: 0 });
  for (let i = 0; i < 120 * 16; i++) {
    sim.step(SIM_DT);
    pin?.();
    if (sim.telemetry().speedKmh <= 1) {
      return Math.hypot(sim.vehicle.position.x - x0, sim.vehicle.position.z - z0);
    }
  }
  throw new Error("car did not stop");
}

function timeToSpeed(sim: Simulation, kmh: number): number {
  settle(sim);
  const t0 = sim.time;
  sim.setInput({ throttle: 1, brake: 0, steer: 0 });
  for (let i = 0; i < 120 * 24; i++) {
    sim.step(SIM_DT);
    if (sim.telemetry().speedKmh >= kmh) return sim.time - t0;
  }
  throw new Error(`car did not reach ${kmh}`);
}

describe("weather", () => {
  it("wets the track in rain and dries it afterward", () => {
    let track = defaultTrack("rain");
    const start = track.wetness;
    for (let i = 0; i < 120 * 8; i++) track = stepTrack(track, SIM_DT);
    expect(track.wetness).toBeGreaterThan(start + 0.3);
    track = { ...track, weather: "dry" };
    const wet = track.wetness;
    for (let i = 0; i < 120 * 10; i++) track = stepTrack(track, SIM_DT);
    expect(track.wetness).toBeLessThan(wet - 0.2);
  });

  it("makes rain and snow lengthen a stop from 100 km/h", () => {
    const dry = new Simulation({ carId: "harbor-gt", features: FEATURES, weather: "dry" });
    dry.vehicle.setFeatures({ tires: false, fuel: false });
    const rain = new Simulation({ carId: "harbor-gt", features: FEATURES, weather: "rain" });
    rain.vehicle.setFeatures({ tires: false, fuel: false });
    rain.vehicle.setTrack({ weather: "rain", wetness: 1, snowCover: 0 });
    rain.track = { weather: "rain", wetness: 1, snowCover: 0 };
    const snow = new Simulation({ carId: "harbor-gt", features: FEATURES, weather: "snow" });
    snow.vehicle.setFeatures({ tires: false, fuel: false });
    snow.track = { weather: "snow", wetness: 0.4, snowCover: 1 };
    snow.vehicle.setTrack(snow.track);

    const dryStop = brakeFrom100(dry);
    const rainStop = brakeFrom100(rain);
    const snowStop = brakeFrom100(snow);
    expect(rainStop).toBeGreaterThan(dryStop + 6);
    expect(snowStop).toBeGreaterThan(rainStop + 4);
    expect(weatherGrip({ weather: "snow", wetness: 0.4, snowCover: 1 })).toBeLessThan(
      weatherGrip({ weather: "rain", wetness: 1, snowCover: 0 }),
    );
    expect(sprayAmount({ weather: "rain", wetness: 1, snowCover: 0 }, 20)).toBeGreaterThan(0.4);
    expect(sprayAmount(defaultTrack("dry"), 20)).toBe(0);
    expect(aiSpeedScale(defaultTrack("snow"))).toBeLessThan(aiSpeedScale(defaultTrack("dry")) - 0.15);
  });

  it("leaves braking unchanged when weather effects are switched off", () => {
    const dry = new Simulation({ carId: "harbor-gt", features: { ...FEATURES, weather: false }, weather: "dry" });
    dry.vehicle.setFeatures({ tires: false, fuel: false, weather: false });
    const rain = new Simulation({ carId: "harbor-gt", features: { ...FEATURES, weather: false }, weather: "rain" });
    rain.vehicle.setFeatures({ tires: false, fuel: false, weather: false });
    rain.track = { weather: "rain", wetness: 1, snowCover: 0 };
    rain.vehicle.setTrack(rain.track);
    expect(Math.abs(brakeFrom100(rain) - brakeFrom100(dry))).toBeLessThan(1.5);
  });
});

describe("tires, fuel, drafting, and damage", () => {
  it("gives cold and worn tires less grip than a warm fresh set", () => {
    expect(tireGripFactor(28, 0)).toBeLessThan(tireGripFactor(86, 0) - 0.1);
    expect(tireGripFactor(86, 0.8)).toBeLessThan(tireGripFactor(86, 0) - 0.15);

    const cold = new Simulation({ carId: "harbor-gt", features: { tires: true } });
    cold.vehicle.tireTempC = 28;
    cold.vehicle.tireWear = 0;
    const warm = new Simulation({ carId: "harbor-gt", features: { tires: true } });
    warm.vehicle.tireTempC = 86;
    warm.vehicle.tireWear = 0;
    const worn = new Simulation({ carId: "harbor-gt", features: { tires: true } });
    worn.vehicle.tireTempC = 86;
    worn.vehicle.tireWear = 0.85;
    const coldStop = brakeFrom100(cold, () => {
      cold.vehicle.tireTempC = 28;
      cold.vehicle.tireWear = 0;
    });
    const warmStop = brakeFrom100(warm, () => {
      warm.vehicle.tireTempC = 86;
      warm.vehicle.tireWear = 0;
    });
    const wornStop = brakeFrom100(worn, () => {
      worn.vehicle.tireTempC = 86;
      worn.vehicle.tireWear = 0.85;
    });
    expect(coldStop).toBeGreaterThan(warmStop + 1.5);
    expect(wornStop).toBeGreaterThan(warmStop + 2);

    const heating = new Simulation({ carId: "harbor-gt", features: { tires: true } });
    settle(heating);
    const before = heating.vehicle.tireTempC;
    heating.setInput({ throttle: 1, brake: 0, steer: 0.35, handbrake: 0.4 });
    for (let i = 0; i < 120 * 8; i++) heating.step(SIM_DT);
    expect(heating.vehicle.tireTempC).toBeGreaterThan(before + 8);
    expect(heating.vehicle.tireWear).toBeGreaterThan(0.004);
    expect(heating.vehicle.tireWear).toBeLessThan(0.35);
  });

  it("burns fuel, lowers mass, and cuts power when the tank is empty", () => {
    const sim = new Simulation({ carId: "harbor-gt", features: { fuel: true } });
    settle(sim);
    const fuel0 = sim.vehicle.fuelKg;
    const mass0 = sim.vehicle.massKg;
    expect(mass0).toBeGreaterThan(sim.vehicle.def.mass + 20);
    sim.setInput({ throttle: 1, brake: 0, steer: 0 });
    for (let i = 0; i < 120 * 12; i++) sim.step(SIM_DT);
    expect(sim.vehicle.fuelKg).toBeLessThan(fuel0 - 0.3);
    expect(sim.vehicle.massKg).toBeLessThan(mass0 - 0.3);

    const empty = new Simulation({ carId: "harbor-gt", features: { fuel: true } });
    settle(empty);
    empty.vehicle.fuelKg = 0;
    empty.setInput({ throttle: 1, brake: 0, steer: 0 });
    for (let i = 0; i < 120 * 2; i++) empty.step(SIM_DT);
    expect(empty.telemetry().speedKmh).toBeLessThan(4);

    const off = new Simulation({ carId: "harbor-gt", features: { fuel: false } });
    settle(off);
    const mass = off.vehicle.massKg;
    off.setInput({ throttle: 1, brake: 0, steer: 0 });
    for (let i = 0; i < 120 * 8; i++) off.step(SIM_DT);
    expect(off.vehicle.massKg).toBe(mass);
    expect(off.vehicle.fuelKg).toBe(off.vehicle.fuelCapacity);
  });

  it("reduces drag when a car sits in another car's wake", () => {
    expect(draftStrength(0, 0, 0, 0, 10)).toBeGreaterThan(0.4);
    expect(draftStrength(0, 0, 0, 8, 10)).toBe(0);

    const open = new Simulation({ carId: "harbor-gt", features: { drafting: true } });
    const drafted = new Simulation({ carId: "harbor-gt", features: { drafting: true } });
    settle(open);
    settle(drafted);
    open.teleport(0, -200, 0);
    drafted.teleport(0, -200, 0);
    settle(open, 0.3);
    settle(drafted, 0.3);
    open.vehicle.setDraft(0);
    drafted.vehicle.setDraft(1);
    open.setInput({ throttle: 1, brake: 0, steer: 0 });
    drafted.setInput({ throttle: 1, brake: 0, steer: 0 });
    for (let i = 0; i < 120 * 14; i++) {
      open.vehicle.setDraft(0);
      drafted.vehicle.setDraft(1);
      open.step(SIM_DT);
      drafted.step(SIM_DT);
    }
    expect(drafted.telemetry().speedKmh).toBeGreaterThan(open.telemetry().speedKmh + 3);

    const disabled = new Simulation({ carId: "harbor-gt", features: { drafting: false } });
    disabled.vehicle.setDraft(1);
    expect(disabled.vehicle.draft).toBe(0);
  });

  it("records impact damage and slows the car unless damage is off", () => {
    const hit = new Simulation({ carId: "harbor-gt", features: { damage: true } });
    hit.teleport(70, 96, 0);
    settle(hit, 0.3);
    hit.setInput({ throttle: 1, brake: 0, steer: 0 });
    for (let i = 0; i < 120 * 4; i++) hit.step(SIM_DT);
    expect(hit.vehicle.damage).toBeGreaterThan(0.05);

    const healthy = timeToSpeed(new Simulation({ carId: "harbor-gt", features: { damage: true } }), 80);
    const hurtSim = new Simulation({ carId: "harbor-gt", features: { damage: true } });
    hurtSim.vehicle.damage = 0.7;
    const hurt = timeToSpeed(hurtSim, 80);
    expect(hurt).toBeGreaterThan(healthy + 0.25);

    const off = new Simulation({ carId: "harbor-gt", features: { damage: false } });
    off.teleport(70, 96, 0);
    settle(off, 0.3);
    off.setInput({ throttle: 1, brake: 0, steer: 0 });
    for (let i = 0; i < 120 * 4; i++) off.step(SIM_DT);
    expect(off.vehicle.damage).toBe(0);
  });
});

describe("time of day, audio, quality, and saves", () => {
  it("changes lighting, windows, and headlights between day, dusk, and night", () => {
    const day = lightingFor("day", "dry");
    const dusk = lightingFor("dusk", "dry");
    const night = lightingFor("night", "dry");
    expect(dusk.sunIntensity).toBeLessThan(day.sunIntensity);
    expect(night.sunIntensity).toBeLessThan(dusk.sunIntensity);
    expect(night.windowGlow).toBeGreaterThan(day.windowGlow + 0.5);
    expect(night.streetGlow).toBeGreaterThan(day.streetGlow + 0.5);
    expect(night.headlight).toBeGreaterThan(day.headlight + 0.5);
  });

  it("ties engine pitch and load, squeal, and volume state to the sim", () => {
    expect(engineFrequency(6000)).toBeGreaterThan(engineFrequency(2000) + 200);
    expect(engineGain(5000, 1, 7000)).toBeGreaterThan(engineGain(5000, 0.1, 7000));
    expect(engineOutputGain(5000, 1, 7000, 0)).toBe(0);
    expect(engineOutputGain(5000, 1, 7000, 1)).toBeGreaterThan(engineOutputGain(5000, 1, 7000, 0.4));
    expect(slipGain(0.5, 20)).toBeGreaterThan(0);
    expect(slipGain(0.05, 20)).toBe(0);
    const audio = new RaceAudio();
    audio.setVolumes({ master: 1.4, engine: -1, effects: 0.4 });
    expect(audio.volumesNow()).toEqual({ master: 1, engine: 0, effects: 0.4 });
  });

  it("makes lower quality presets cheaper than high", () => {
    const low = qualityBudget("low");
    const medium = qualityBudget("medium");
    const high = qualityBudget("high");
    expect(low.particles).toBe(0);
    expect(low.streetLights).toBe(0);
    expect(low.shadows).toBe(false);
    expect(medium.particles).toBeGreaterThan(low.particles);
    expect(high.particles).toBeGreaterThan(medium.particles);
    expect(high.streetLights).toBeGreaterThan(medium.streetLights);
    expect(high.shadows).toBe(true);
    expect(low.pixelRatioCap).toBeLessThan(high.pixelRatioCap);
  });

  it("repairs weather, time, and volume fields in a damaged save", () => {
    const repaired = parseSave(
      JSON.stringify({
        version: 1,
        settings: { weather: "hail", timeOfDay: "noon", masterVolume: 4, tires: "yes" },
        bestLaps: {},
      }),
    );
    expect(repaired.settings.weather).toBe(defaultSave().settings.weather);
    expect(repaired.settings.timeOfDay).toBe("day");
    expect(repaired.settings.masterVolume).toBe(1);
    expect(repaired.settings.tires).toBe(true);
  });
});

describe("AI weather races and replay", () => {
  for (const weather of ["dry", "rain", "snow"] as const) {
    it(`finishes an AI race on old-town-loop in ${weather}`, () => {
      const session = new RaceSession({
        mode: "quick",
        circuitId: "old-town-loop",
        carId: "harbor-gt",
        laps: 1,
        difficulty: "easy",
        playerDriver: "ai",
        seed: 4,
        weather,
        features: FEATURES,
      });
      const limit = 220;
      while (session.raceTime < limit && !session.allFinished()) session.step(SIM_DT);
      expect(session.snapshot().racers.every((racer) => racer.finished)).toBe(true);
      expect(session.replayFrames().length).toBeGreaterThan(20);
      const pose = session.replayPose(2);
      expect(pose?.cars).toHaveLength(6);
      if (weather !== "dry") {
        expect(session.racersGrip()).toBeLessThan(0.9);
      }
    }, 240000);
  }

  for (const circuitId of ["financial-loop", "waterfront-loop"] as const) {
    for (const weather of ["rain", "snow"] as const) {
      it(`finishes an AI race on ${circuitId} in ${weather}`, () => {
        const session = new RaceSession({
          mode: "quick",
          circuitId,
          carId: "harbor-gt",
          laps: 1,
          difficulty: "easy",
          playerDriver: "ai",
          seed: 4,
          weather,
          features: FEATURES,
        });
        while (session.raceTime < 260 && !session.allFinished()) session.step(SIM_DT);
        expect(session.snapshot().racers.every((racer) => racer.finished)).toBe(true);
      }, 280000);
    }
  }

  it("applies weather, fuel, tires, and drafting to AI cars", () => {
    const wet = new RaceSession({
      mode: "quick",
      circuitId: "old-town-loop",
      carId: "harbor-gt",
      laps: 1,
      difficulty: "easy",
      playerDriver: "ai",
      seed: 4,
      weather: "rain",
      features: FEATURES,
    });
    wet.run(8);
    const wetAi = wet.racerTelemetry("ai-1");
    expect(wetAi.fuelKg).toBeLessThan(wetAi.fuelCapacityKg - 0.02);
    expect(wetAi.tireTempC).toBeGreaterThan(30);
    expect(wetAi.gripFactor).toBeLessThan(0.92);

    const dryGrip = new RaceSession({
      mode: "quick",
      circuitId: "old-town-loop",
      carId: "harbor-gt",
      laps: 1,
      difficulty: "easy",
      playerDriver: "ai",
      seed: 4,
      weather: "rain",
      features: { ...FEATURES, weather: false },
    });
    dryGrip.run(8);
    expect(dryGrip.racerTelemetry("ai-1").gripFactor).toBeGreaterThan(wetAi.gripFactor + 0.04);

    const draft = new RaceSession({
      mode: "quick",
      circuitId: "old-town-loop",
      carId: "harbor-gt",
      laps: 1,
      difficulty: "easy",
      playerDriver: "ai",
      seed: 4,
      weather: "dry",
      features: FEATURES,
    });
    draft.run(3.2);
    draft.teleport("ai-1", 40, 40, 0);
    draft.teleport("player", 40, 28, 0);
    draft.step();
    expect(draft.telemetry().draft).toBeGreaterThan(0.3);

    const noDraft = new RaceSession({
      mode: "quick",
      circuitId: "old-town-loop",
      carId: "harbor-gt",
      laps: 1,
      difficulty: "easy",
      playerDriver: "ai",
      seed: 4,
      weather: "dry",
      features: { ...FEATURES, drafting: false },
    });
    noDraft.run(3.2);
    noDraft.teleport("ai-1", 40, 40, 0);
    noDraft.teleport("player", 40, 28, 0);
    noDraft.step();
    expect(noDraft.telemetry().draft).toBe(0);
  }, 120000);

  it("slows the AI pace in snow compared with dry", () => {
    const pace = (weather: "dry" | "snow") => {
      const session = new RaceSession({
        mode: "quick",
        circuitId: "old-town-loop",
        carId: "harbor-gt",
        laps: 1,
        difficulty: "medium",
        playerDriver: "ai",
        seed: 4,
        weather,
        features: FEATURES,
      });
      while (session.raceTime < 220 && !session.allFinished()) session.step(SIM_DT);
      const laps = session.snapshot().racers.map((racer) => racer.lastLap ?? 999);
      return laps.reduce((sum, lap) => sum + lap, 0) / laps.length;
    };
    expect(pace("snow")).toBeGreaterThan(pace("dry") + 4);
  }, 240000);
});
