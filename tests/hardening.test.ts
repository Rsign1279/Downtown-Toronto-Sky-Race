import { describe, expect, it } from "vitest";
import { formatRaceResult } from "../src/ui/hud";
import { rankStandings } from "../src/game/standings";
import { RaceSession } from "../src/game/race";
import { wrapAngle } from "../src/game/track";
import { SIM_DT } from "../src/sim/world";
import { CHASE_FOLLOW_RATE, followBlend } from "../src/render/cameraFollow";

describe("stage 5 hardening", () => {
  it("shows the classified finish time once, including the penalty", () => {
    expect(formatRaceResult(87.833, 3, true)).toBe("1:30.833 includes 3 s penalty");
    expect(formatRaceResult(87.833, 0, true)).toBe("1:27.833");
    expect(formatRaceResult(null, 0, false)).toBe("DNF");
    expect(formatRaceResult(87.833, 3, true)).not.toContain("+3 s");
  });

  it("orders finishers by classified time even when ids sort the other way", () => {
    const standings = rankStandings([
      { id: "a", name: "A", finished: true, finishTime: 64, progress: 100, penalty: 0 },
      { id: "z", name: "Z", finished: true, finishTime: 60, progress: 100, penalty: 3 },
      { id: "m", name: "M", finished: true, finishTime: 61, progress: 100, penalty: 0 },
    ]);
    expect(standings.map((row) => row.id)).toEqual(["m", "z", "a"]);
    expect(standings[0]!.finishTime).toBe(61);
    expect(standings[1]!.finishTime).toBe(63);
    expect(standings[2]!.finishTime).toBe(64);
  });

  it("moves the chase camera by elapsed time, including a slow frame", () => {
    const slow = followBlend(1, CHASE_FOLLOW_RATE);
    const fast = followBlend(1 / 60, CHASE_FOLLOW_RATE);
    expect(slow).toBeGreaterThan(0.99);
    expect(fast).toBeGreaterThan(0.1);
    expect(fast).toBeLessThan(0.25);
    expect(followBlend(0, CHASE_FOLLOW_RATE)).toBe(0);
  });

  it("interpolates replay yaw along the short turn", () => {
    const session = new RaceSession({
      mode: "quick",
      circuitId: "old-town-loop",
      carId: "harbor-gt",
      laps: 1,
      difficulty: "easy",
      playerDriver: "ai",
      seed: 4,
    });
    while (session.phase === "countdown") session.step(SIM_DT);
    session.run(8);
    const frames = session.replayFrames();
    expect(frames.length).toBeGreaterThan(20);
    let previous = session.replayPose(frames[0]!.t);
    expect(previous).not.toBeNull();
    const end = frames.at(-1)!.t;
    for (let t = frames[0]!.t + 0.05; t <= end; t += 0.05) {
      const pose = session.replayPose(t);
      expect(pose).not.toBeNull();
      pose!.cars.forEach((car, index) => {
        const before = previous!.cars[index]!;
        expect(Math.abs(wrapAngle(car.yaw - before.yaw))).toBeLessThan(1.2);
      });
      previous = pose;
    }
  });
});
