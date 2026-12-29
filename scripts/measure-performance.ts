import { CARS } from "../src/sim/cars.ts";
import { Simulation } from "../src/sim/simulation.ts";
import { SIM_DT } from "../src/sim/world.ts";
import { emptyInput } from "../src/sim/types.ts";

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function settle(sim: Simulation, seconds = 0.8) {
  sim.setInput(emptyInput());
  const steps = Math.round(seconds / SIM_DT);
  for (let i = 0; i < steps; i++) sim.step(SIM_DT);
}

function zeroTo100(sim: Simulation): number | null {
  settle(sim);
  sim.setInput({ throttle: 1, brake: 0, steer: 0, handbrake: 0 });
  const t0 = sim.time;
  for (let i = 0; i < 120 * 20; i++) {
    sim.step(SIM_DT);
    if (!sim.telemetry().finite) return null;
    if (sim.telemetry().speedKmh >= 100) return sim.time - t0;
  }
  return null;
}

function braking100(sim: Simulation): number | null {
  settle(sim);
  sim.setInput({ throttle: 1, brake: 0, steer: 0 });
  for (let i = 0; i < 120 * 20; i++) {
    sim.step(SIM_DT);
    if (sim.telemetry().speedKmh >= 100) break;
  }
  if (sim.telemetry().speedKmh < 99) return null;
  const z0 = sim.vehicle.position.z;
  const x0 = sim.vehicle.position.x;
  sim.setInput({ throttle: 0, brake: 1, steer: 0 });
  for (let i = 0; i < 120 * 12; i++) {
    sim.step(SIM_DT);
    if (sim.telemetry().speedKmh <= 1) {
      const dx = sim.vehicle.position.x - x0;
      const dz = sim.vehicle.position.z - z0;
      return Math.hypot(dx, dz);
    }
  }
  return null;
}

function topSpeed(sim: Simulation): number {
  settle(sim);
  sim.teleport(0, -800, 0);
  settle(sim, 0.4);
  sim.setInput({ throttle: 1, brake: 0, steer: 0 });
  let max = 0;
  for (let i = 0; i < 120 * 55; i++) {
    if (sim.vehicle.position.z > 700) sim.vehicle.position.z = -800;
    sim.step(SIM_DT);
    max = Math.max(max, sim.telemetry().speedKmh);
  }
  return max;
}

function skidpad(sim: Simulation): number {
  sim.vehicle.setAssists({ stabilityControl: false });
  sim.teleport(-280, 280, 0);
  settle(sim, 0.5);
  const samples: number[] = [];
  for (let i = 0; i < 120 * 16; i++) {
    const t = sim.telemetry();
    const target = 46 + Math.min(28, i / 40);
    const throttle = clamp(0.22 + (target - t.speedKmh) * 0.035, 0.08, 0.55);
    const steer = 0.22 + Math.min(0.42, i / 2200);
    sim.setInput({ throttle, brake: 0, steer, handbrake: 0 });
    sim.step(SIM_DT);
    const now = sim.telemetry();
    if (!now.finite || now.flipped) break;
    const upright = now.wheels.filter((w) => w.contact).length >= 3;
    if (i > 120 * 6 && upright && now.speedKmh > 36 && Math.abs(now.lateralG) < 1.8) {
      samples.push(Math.abs(now.lateralG));
    }
  }
  if (samples.length < 30) return 0;
  samples.sort((a, b) => a - b);
  const start = Math.floor(samples.length * 0.7);
  const top = samples.slice(start);
  return top.reduce((sum, value) => sum + value, 0) / top.length;
}

const rows = [];
for (const car of CARS) {
  const mk = () => new Simulation({ carId: car.id, assists: { abs: true, tractionControl: true, stabilityControl: true } });
  const z = zeroTo100(mk());
  const b = braking100(mk());
  const top = topSpeed(mk());
  const g = skidpad(mk());
  const row = {
    id: car.id,
    zeroTo100: z,
    braking100: b,
    topSpeed: top,
    skidpadG: g,
    expected: car.expected,
  };
  rows.push(row);
  console.log(JSON.stringify(row));
}
