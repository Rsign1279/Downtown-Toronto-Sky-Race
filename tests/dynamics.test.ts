import { describe, expect, it } from "vitest";
import { Simulation } from "../src/sim/simulation";
import { SIM_DT } from "../src/sim/world";
import { drive, settle } from "./helpers";

function axleLoad(sim: Simulation, front: boolean): number {
  const wheels = sim.vehicle.wheels;
  return front ? wheels[0]!.load + wheels[1]!.load : wheels[2]!.load + wheels[3]!.load;
}

describe("assists, surfaces, and load transfer", () => {
  it("ABS shortens a stop and keeps the wheels from locking", () => {
    const measure = (abs: boolean) => {
      const sim = new Simulation({ carId: "harbor-gt", assists: { abs, stabilityControl: false } });
      sim.teleport(0, -400, 0);
      settle(sim, 0.4);
      drive(sim, { throttle: 1, brake: 0, steer: 0 }, 120 * 12);
      const x0 = sim.vehicle.position.x;
      const z0 = sim.vehicle.position.z;
      let locked = 0;
      sim.setInput({ throttle: 0, brake: 1, steer: 0 });
      for (let i = 0; i < 120 * 8; i++) {
        sim.step(SIM_DT);
        if (sim.vehicle.wheels.some((w) => w.locked || w.slipRatio < -0.85)) locked += 1;
        if (sim.telemetry().speedKmh < 2) break;
      }
      return {
        dist: Math.hypot(sim.vehicle.position.x - x0, sim.vehicle.position.z - z0),
        locked,
      };
    };
    const on = measure(true);
    const off = measure(false);
    expect(on.dist).toBeLessThan(off.dist - 4);
    expect(on.locked).toBeLessThan(off.locked * 0.35);
  });

  it("traction control cuts driven-wheel spin on a hard launch", () => {
    const measure = (tractionControl: boolean) => {
      const sim = new Simulation({ carId: "harbor-gt", assists: { tractionControl, stabilityControl: false } });
      settle(sim, 0.4);
      let sum = 0;
      let n = 0;
      sim.setInput({ throttle: 1, brake: 0, steer: 0 });
      for (let i = 0; i < 120; i++) {
        sim.step(SIM_DT);
        if (i > 24) {
          sum += Math.max(sim.vehicle.wheels[2]!.slipRatio, sim.vehicle.wheels[3]!.slipRatio);
          n += 1;
        }
      }
      return sum / n;
    };
    expect(measure(true)).toBeLessThan(measure(false) - 0.25);
  });

  it("stability control reduces yaw rate in a sudden high-speed steer", () => {
    const measure = (stabilityControl: boolean) => {
      const sim = new Simulation({
        carId: "don-valley-v8",
        assists: { stabilityControl, tractionControl: false },
      });
      sim.teleport(0, -500, 0);
      settle(sim, 0.3);
      drive(sim, { throttle: 0.7, brake: 0, steer: 0 }, 120 * 10);
      let maxYaw = 0;
      for (let i = 0; i < 120 * 2.5; i++) {
        sim.setInput({ throttle: 0.15, brake: 0, steer: i < 50 ? 1 : 0 });
        sim.step(SIM_DT);
        maxYaw = Math.max(maxYaw, Math.abs(sim.telemetry().yawRate));
      }
      return maxYaw;
    };
    expect(measure(true)).toBeLessThan(measure(false) * 0.75);
  });

  it("ice gives much less braking force than dry asphalt", () => {
    const sample = (x: number, z: number) => {
      const sim = new Simulation({
        carId: "queen-compact",
        assists: { abs: false, tractionControl: false, stabilityControl: false },
      });
      sim.teleport(x, z, 0);
      settle(sim, 0.3);
      drive(sim, { throttle: 0.35, brake: 0, steer: 0 }, 120 * 4);
      sim.setInput({ throttle: 0, brake: 1, steer: 0 });
      let force = 0;
      let n = 0;
      for (let i = 0; i < 40; i++) {
        sim.step(SIM_DT);
        if (i > 8) {
          force += sim.vehicle.wheels.reduce((sum, w) => sum + Math.abs(w.fx), 0);
          n += 1;
        }
      }
      return { force: force / n, surface: sim.telemetry().surface };
    };
    const dry = sample(0, -250);
    const ice = sample(-66, -62);
    expect(dry.surface).toBe("asphalt");
    expect(ice.surface).toBe("ice");
    expect(ice.force).toBeLessThan(dry.force * 0.45);
  });

  it("braking loads the front axle and acceleration loads the rear axle", () => {
    const sim = new Simulation({ carId: "harbor-gt" });
    settle(sim, 0.5);
    const coastFront = axleLoad(sim, true);
    drive(sim, { throttle: 1, brake: 0, steer: 0 }, 90);
    const accelFront = axleLoad(sim, true);
    const accelRear = axleLoad(sim, false);
    drive(sim, { throttle: 0, brake: 1, steer: 0 }, 36);
    const brakeFront = axleLoad(sim, true);
    const brakeRear = axleLoad(sim, false);
    expect(accelFront).toBeLessThan(coastFront - 200);
    expect(accelRear).toBeGreaterThan(accelFront);
    expect(brakeFront).toBeGreaterThan(brakeRear + 800);
  });

  it("lifting off the throttle slows the car", () => {
    const sim = new Simulation({ carId: "harbor-gt" });
    settle(sim, 0.4);
    drive(sim, { throttle: 1, brake: 0, steer: 0 }, 120 * 4);
    const start = sim.telemetry().speedKmh;
    expect(start).toBeGreaterThan(60);
    drive(sim, { throttle: 0, brake: 0, steer: 0 }, 120 * 6);
    const end = sim.telemetry().speedKmh;
    expect(sim.telemetry().finite).toBe(true);
    expect(start - end).toBeGreaterThan(12);
  });

  it("manual shifts and reverse change the driven direction", () => {
    const sim = new Simulation({ carId: "queen-compact", gearboxMode: "manual" });
    settle(sim, 0.3);
    expect(sim.vehicle.gearboxMode).toBe("manual");
    expect(sim.vehicle.gear).toBe(1);
    drive(sim, { clutch: 0, throttle: 0.7, brake: 0, steer: 0 }, 180);
    expect(sim.telemetry().speedKmh).toBeGreaterThan(8);
    expect(sim.vehicle.gear).toBe(1);
    sim.setInput({ clutch: 1, throttle: 0, brake: 0, steer: 0, shiftUp: true });
    sim.step(SIM_DT);
    drive(sim, { clutch: 1, throttle: 0, brake: 0, steer: 0 }, 40);
    expect(sim.vehicle.gear).toBe(2);
    drive(sim, { throttle: 0, brake: 1, steer: 0, clutch: 0 }, 240);
    expect(sim.telemetry().speedKmh).toBeLessThan(2);
    sim.setInput({ requestReverse: true, brake: 0, throttle: 0 });
    sim.step(SIM_DT);
    expect(sim.vehicle.gear).toBe(-1);
    drive(sim, { throttle: 0.6, brake: 0, steer: 0, clutch: 0 }, 180);
    const forward = sim.vehicle.bodyAxes().forward;
    const along = sim.vehicle.velocity.x * forward.x + sim.vehicle.velocity.z * forward.z;
    expect(along).toBeLessThan(-1);
  });
});
