import { describe, expect, it } from "vitest";
import { Rng } from "../src/sim/rng";
import { Simulation } from "../src/sim/simulation";
import { SIM_DT } from "../src/sim/world";
import { settle } from "./helpers";

describe("determinism, timing, and abuse", () => {
  it("repeats the same state for the same inputs", () => {
    const run = () => {
      const sim = new Simulation({ carId: "lakeshore-rs", seed: 7 });
      settle(sim, 0.2);
      for (let i = 0; i < 600; i++) {
        sim.setInput({
          throttle: 0.55,
          brake: i > 400 ? 0.4 : 0,
          steer: Math.sin(i / 40) * 0.35,
          handbrake: 0,
        });
        sim.step(SIM_DT);
      }
      const t = sim.telemetry();
      return [t.position.x, t.position.y, t.position.z, t.speedKmh, t.yawRate, t.rpm];
    };
    expect(run()).toEqual(run());
  });

  it("stays close when the same drive is advanced at 30 Hz and 60 Hz", () => {
    const run = (frameDt: number) => {
      const sim = new Simulation({ carId: "harbor-gt", seed: 3 });
      settle(sim, 0.2);
      sim.setInput({ throttle: 0.6, brake: 0, steer: 0.12, handbrake: 0 });
      const frames = Math.round(2 / frameDt);
      for (let i = 0; i < frames; i++) sim.advance(frameDt);
      return sim.telemetry();
    };
    const a = run(1 / 30);
    const b = run(1 / 60);
    expect(a.finite).toBe(true);
    expect(b.finite).toBe(true);
    expect(Math.abs(a.speedKmh - b.speedKmh)).toBeLessThan(1.5);
    expect(Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z)).toBeLessThan(1.2);
  });

  it("stays finite through random inputs, low frame rates, and uneven frames", () => {
    const sim = new Simulation({ carId: "queen-compact", seed: 99 });
    const rng = new Rng(99);
    settle(sim, 0.2);
    const frames = [1 / 20, 1 / 30, 1 / 60, 1 / 15, 0.05, 0.008, 0.033];
    for (let i = 0; i < 480; i++) {
      sim.setInput({
        throttle: rng.next(),
        brake: rng.next() > 0.72 ? rng.next() : 0,
        steer: rng.next() * 2 - 1,
        handbrake: rng.next() > 0.9 ? 1 : 0,
      });
      sim.advance(frames[i % frames.length]!);
      const t = sim.telemetry();
      expect(t.finite).toBe(true);
      expect(Number.isFinite(t.speedKmh)).toBe(true);
      expect(t.speedKmh).toBeLessThan(420);
    }
  });

  it("does not tunnel through a wall at high speed", () => {
    const sim = new Simulation({ carId: "lakeshore-rs" });
    sim.teleport(70, 40, 0);
    settle(sim, 0.2);
    sim.setInput({ throttle: 1, brake: 0, steer: 0 });
    for (let i = 0; i < 120 * 8; i++) {
      sim.step(SIM_DT);
      if (sim.vehicle.position.z > 100) break;
    }
    for (let i = 0; i < 120 * 3; i++) sim.step(SIM_DT);
    expect(sim.telemetry().finite).toBe(true);
    expect(sim.vehicle.position.z).toBeLessThan(112);
    expect(sim.vehicle.colliding || sim.telemetry().speedKmh < 40).toBe(true);
  });

  it("survives a flip without NaNs or an explosion", () => {
    const sim = new Simulation({ carId: "don-valley-v8" });
    settle(sim, 0.2);
    sim.vehicle.angularVelocity.z = 9;
    sim.vehicle.angularVelocity.x = 4;
    sim.vehicle.velocity.y = 6;
    for (let i = 0; i < 120 * 4; i++) {
      sim.setInput({ throttle: 0.2, brake: 0, steer: 0.2 });
      sim.step(SIM_DT);
      const t = sim.telemetry();
      expect(t.finite).toBe(true);
      expect(Math.abs(t.position.y)).toBeLessThan(40);
      expect(t.speedKmh).toBeLessThan(420);
    }
  });
});
