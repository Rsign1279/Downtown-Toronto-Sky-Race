import { describe, expect, it } from "vitest";
import { CARS, braking100, skidpadG, topSpeed, zeroTo100 } from "./helpers";

describe("car performance", () => {
  for (const car of CARS) {
    it(`${car.name} stays inside its class ranges`, () => {
      const zero = zeroTo100(car.id);
      const brake = braking100(car.id);
      const top = topSpeed(car.id);
      const grip = skidpadG(car.id);
      expect(zero).not.toBeNull();
      expect(brake).not.toBeNull();
      expect(zero!).toBeGreaterThanOrEqual(car.expected.zeroTo100[0]);
      expect(zero!).toBeLessThanOrEqual(car.expected.zeroTo100[1]);
      expect(brake!).toBeGreaterThanOrEqual(car.expected.braking100[0]);
      expect(brake!).toBeLessThanOrEqual(car.expected.braking100[1]);
      expect(top).toBeGreaterThanOrEqual(car.expected.topSpeed[0]);
      expect(top).toBeLessThanOrEqual(car.expected.topSpeed[1]);
      expect(grip).toBeGreaterThanOrEqual(car.expected.skidpadG[0]);
      expect(grip).toBeLessThanOrEqual(car.expected.skidpadG[1]);
    });
  }
});
