import {
  aiSpeedScale,
  defaultTrack,
  lightingFor,
  sprayAmount,
  weatherGrip,
} from "../src/sim/conditions";
import { RaceSession } from "../src/game/race";
import { qualityBudget } from "../src/render/quality";
import { Simulation } from "../src/sim/simulation";
import { SIM_DT } from "../src/sim/world";
import { emptyInput } from "../src/sim/types";

const FEATURES = { weather: true, tires: true, fuel: true, drafting: true, damage: true };

function settle(sim: Simulation): void {
  sim.setInput(emptyInput());
  for (let i = 0; i < 72; i++) sim.step(SIM_DT);
}

function brake(sim: Simulation, pin?: () => void): number {
  settle(sim);
  pin?.();
  sim.setInput({ throttle: 1, brake: 0, steer: 0 });
  for (let i = 0; i < 120 * 22; i++) {
    sim.step(SIM_DT);
    pin?.();
    if (sim.telemetry().speedKmh >= 100) break;
  }
  const x0 = sim.vehicle.position.x;
  const z0 = sim.vehicle.position.z;
  sim.setInput({ throttle: 0, brake: 1, steer: 0 });
  for (let i = 0; i < 120 * 16; i++) {
    sim.step(SIM_DT);
    pin?.();
    if (sim.telemetry().speedKmh <= 1) return Math.hypot(sim.vehicle.position.x - x0, sim.vehicle.position.z - z0);
  }
  return Number.NaN;
}

function weatherSim(weather: "dry" | "rain" | "snow", wetness: number, snowCover: number): Simulation {
  const sim = new Simulation({ carId: "harbor-gt", features: FEATURES, weather });
  sim.vehicle.setFeatures({ tires: false, fuel: false });
  sim.track = { weather, wetness, snowCover };
  sim.vehicle.setTrack(sim.track);
  return sim;
}

const dryStop = brake(weatherSim("dry", 0, 0));
const rainStop = brake(weatherSim("rain", 1, 0));
const snowStop = brake(weatherSim("snow", 0.4, 1));

const cold = new Simulation({ carId: "harbor-gt", features: { tires: true } });
const warm = new Simulation({ carId: "harbor-gt", features: { tires: true } });
const worn = new Simulation({ carId: "harbor-gt", features: { tires: true } });
const coldStop = brake(cold, () => {
  cold.vehicle.tireTempC = 28;
  cold.vehicle.tireWear = 0;
});
const warmStop = brake(warm, () => {
  warm.vehicle.tireTempC = 86;
  warm.vehicle.tireWear = 0;
});
const wornStop = brake(worn, () => {
  worn.vehicle.tireTempC = 86;
  worn.vehicle.tireWear = 0.85;
});

const fuel = new Simulation({ carId: "harbor-gt", features: { fuel: true } });
settle(fuel);
const fuel0 = fuel.vehicle.fuelKg;
const mass0 = fuel.vehicle.massKg;
fuel.setInput({ throttle: 1, brake: 0, steer: 0 });
for (let i = 0; i < 120 * 12; i++) fuel.step(SIM_DT);

const open = new Simulation({ carId: "harbor-gt", features: { drafting: true } });
const drafted = new Simulation({ carId: "harbor-gt", features: { drafting: true } });
settle(open);
settle(drafted);
open.teleport(0, -200, 0);
drafted.teleport(0, -200, 0);
for (let i = 0; i < 120 * 14; i++) {
  open.vehicle.setDraft(0);
  drafted.vehicle.setDraft(1);
  open.setInput({ throttle: 1, brake: 0, steer: 0 });
  drafted.setInput({ throttle: 1, brake: 0, steer: 0 });
  open.step(SIM_DT);
  drafted.step(SIM_DT);
}

function pace(weather: "dry" | "rain" | "snow"): { finished: boolean; avg: number; time: number } {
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
  return {
    finished: session.snapshot().racers.every((racer) => racer.finished),
    avg: laps.reduce((sum, lap) => sum + lap, 0) / laps.length,
    time: session.raceTime,
  };
}

const report = {
  dryStop,
  rainStop,
  snowStop,
  rainGrip: weatherGrip({ weather: "rain", wetness: 1, snowCover: 0 }),
  snowGrip: weatherGrip({ weather: "snow", wetness: 0.4, snowCover: 1 }),
  rainSpray: sprayAmount({ weather: "rain", wetness: 1, snowCover: 0 }, 20),
  snowAiScale: aiSpeedScale(defaultTrack("snow")),
  coldStop,
  warmStop,
  wornStop,
  fuelBurnKg: fuel0 - fuel.vehicle.fuelKg,
  massDropKg: mass0 - fuel.vehicle.massKg,
  openSpeed: open.telemetry().speedKmh,
  draftSpeed: drafted.telemetry().speedKmh,
  nightWindows: lightingFor("night", "dry").windowGlow,
  dayWindows: lightingFor("day", "dry").windowGlow,
  quality: {
    low: qualityBudget("low"),
    medium: qualityBudget("medium"),
    high: qualityBudget("high"),
  },
  pace: {
    dry: pace("dry"),
    rain: pace("rain"),
    snow: pace("snow"),
  },
};

console.log(JSON.stringify(report, null, 2));
