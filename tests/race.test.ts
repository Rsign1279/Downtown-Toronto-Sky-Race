import { describe, expect, it } from "vitest";
import { RaceSession } from "../src/game/race";
import { rankStandings } from "../src/game/standings";
import { parseSave, defaultSave, bestLapKey, type SaveData } from "../src/game/storage";
import { circuitById, CITY } from "../src/world/cityData";
import { SIM_DT } from "../src/sim/world";

function startedRace(overrides: Partial<ConstructorParameters<typeof RaceSession>[0]> = {}): RaceSession {
  const session = new RaceSession({
    mode: "time-trial",
    circuitId: "old-town-loop",
    carId: "harbor-gt",
    laps: 1,
    difficulty: "medium",
    playerDriver: "human",
    seed: 2,
    ...overrides,
  });
  while (session.phase === "countdown") session.step(SIM_DT);
  return session;
}

describe("race rules", () => {
  it("invalidates a lap when a checkpoint is skipped", () => {
    const session = startedRace();
    const circuit = circuitById("old-town-loop");
    const skipped = circuit.checkpoints[3]!;
    session.teleport("player", skipped.x, skipped.z, skipped.heading);
    session.step(SIM_DT);
    const player = session.snapshot().player;
    expect(player.skipped || player.lapInvalid).toBe(true);
    expect(player.nextCheckpoint).toBe(1);
  });

  it("warns when the player drives backwards", () => {
    const session = startedRace();
    const circuit = circuitById("old-town-loop");
    session.teleport("player", circuit.start.x, circuit.start.z, circuit.start.heading + Math.PI);
    session.setPlayerInput({ throttle: 1, brake: 0, steer: 0 });
    let warned = false;
    for (let i = 0; i < 120 * 2; i++) {
      session.step(SIM_DT);
      const snapshot = session.snapshot();
      if (snapshot.player.wrongWay && snapshot.warning === "Wrong way") warned = true;
    }
    expect(warned).toBe(true);
  });

  it("resets the player to the track and adds a penalty", () => {
    const session = startedRace();
    const circuit = circuitById("old-town-loop");
    session.teleport("player", circuit.start.x + 40, circuit.start.z + 40, 0);
    session.resetToTrack();
    const player = session.snapshot().player;
    const last = circuit.checkpoints[0]!;
    expect(Math.hypot(player.x - last.x, player.z - last.z)).toBeLessThan(8);
    expect(player.penalty).toBeGreaterThanOrEqual(3);
    expect(player.resets).toBe(1);
  });

  it("orders a photo finish by the exact finish time", () => {
    const standings = rankStandings([
      { id: "a", name: "A", finished: true, finishTime: 60.02, progress: 100, penalty: 0 },
      { id: "b", name: "B", finished: true, finishTime: 60.0, progress: 100, penalty: 0 },
      { id: "c", name: "C", finished: false, finishTime: null, progress: 80, penalty: 0 },
    ]);
    expect(standings.map((row) => row.id)).toEqual(["b", "a", "c"]);
    expect(standings[1]!.photoFinish).toBe(true);
    expect(standings[0]!.finishTime).toBe(60);
  });

  it("adds a 2 s penalty and invalidates the lap after leaving the track", () => {
    const session = startedRace();
    const circuit = circuitById("old-town-loop");
    session.teleport("player", circuit.start.x + 40, circuit.start.z + 40, circuit.start.heading);
    for (let i = 0; i < 70; i++) session.step(SIM_DT);
    const player = session.snapshot().player;
    expect(player.lapInvalid).toBe(true);
    expect(player.penalty).toBeGreaterThanOrEqual(2);
    expect(session.snapshot().warning).toContain("2 s penalty");
  });

  it("keeps grid order after the field crosses the start line", () => {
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
    session.step(SIM_DT);
    const grid = session.snapshot();
    expect(grid.player.progress).toBeLessThan(0);
    expect(grid.standings.find((row) => row.id === "player")?.position).toBeLessThanOrEqual(2);
    expect(grid.standings[5]!.gap).toBeLessThan(80);
    while (session.snapshot().player.checkpointsHit < 1 && session.raceTime < 30) session.step(SIM_DT);
    const crossed = session.snapshot();
    const player = crossed.standings.find((row) => row.id === "player");
    expect(crossed.player.checkpointsHit).toBeGreaterThanOrEqual(1);
    expect(crossed.player.progress).toBeGreaterThan(0);
    expect(player?.position).toBeLessThan(6);
    expect(player?.gap ?? 0).toBeLessThan(80);
  });

  it("restarts a race from the grid and countdown", () => {
    const session = startedRace({ mode: "quick", laps: 2 });
    session.setPlayerInput({ throttle: 1, brake: 0, steer: 0 });
    for (let i = 0; i < 120 * 2; i++) session.step(SIM_DT);
    expect(session.raceTime).toBeGreaterThan(1);
    session.restart();
    const snapshot = session.snapshot();
    expect(snapshot.phase).toBe("countdown");
    expect(snapshot.raceTime).toBe(0);
    expect(snapshot.player.lap).toBe(1);
    expect(snapshot.player.checkpointsHit).toBe(0);
    expect(snapshot.racers).toHaveLength(6);
  });
});

describe("time trial ghost", () => {
  it("records a best lap and replays it as a ghost", () => {
    const save: SaveData = defaultSave();
    const session = new RaceSession({
      mode: "time-trial",
      circuitId: "old-town-loop",
      carId: "harbor-gt",
      laps: 1,
      difficulty: "medium",
      playerDriver: "ai",
      seed: 3,
      save,
    });
    while (session.raceTime < 120 && !session.snapshot().player.finished) session.step(SIM_DT);
    const best = session.recordedBest();
    expect(session.snapshot().player.finished).toBe(true);
    expect(best?.time).toBeGreaterThan(20);
    expect(best?.ghost.length).toBeGreaterThan(20);
    expect(save.bestLaps[bestLapKey("old-town-loop", "harbor-gt")]?.time).toBe(best?.time);

    const replay = new RaceSession({
      mode: "time-trial",
      circuitId: "old-town-loop",
      carId: "harbor-gt",
      laps: 1,
      difficulty: "medium",
      playerDriver: "human",
      seed: 3,
      save,
    });
    while (replay.phase === "countdown") replay.step(SIM_DT);
    replay.step(SIM_DT);
    const ghost = replay.snapshot().ghost;
    expect(ghost).not.toBeNull();
    expect(Number.isFinite(ghost!.x + ghost!.z)).toBe(true);
  }, 180000);
});

describe("saved data", () => {
  it("falls back to defaults when saved data is corrupted", () => {
    expect(parseSave("{nope")).toEqual(defaultSave());
    expect(parseSave("{\"version\":1,\"settings\":{\"laps\":\"many\"},\"bestLaps\":{\"x\":{\"time\":-4}}}")).toEqual(defaultSave());
    const repaired = parseSave(
      JSON.stringify({
        version: 1,
        settings: { graphics: "ultra", laps: 9, carId: "harbor-gt", controls: { steerSensitivity: 9 } },
        bestLaps: { [bestLapKey("old-town-loop", "harbor-gt")]: { time: 44.2, carId: "harbor-gt", ghost: [{ t: 0, x: 1, z: 2, yaw: 0 }] } },
      }),
    );
    expect(repaired.settings.graphics).toBe("high");
    expect(repaired.settings.laps).toBe(5);
    expect(repaired.settings.carId).toBe("harbor-gt");
    expect(repaired.settings.controls.steerSensitivity).toBe(1.6);
    expect(repaired.bestLaps[bestLapKey("old-town-loop", "harbor-gt")]?.time).toBe(44.2);
  });
});

describe("full grid races", () => {
  for (const circuit of CITY.circuits) {
    for (const difficulty of ["easy", "medium", "hard"] as const) {
      it(`finishes a full grid on ${circuit.id} at ${difficulty}`, () => {
        const session = new RaceSession({
          mode: "quick",
          circuitId: circuit.id,
          carId: "harbor-gt",
          laps: 1,
          difficulty,
          playerDriver: "ai",
          seed: 4,
        });
        const limit = 180;
        while (session.raceTime < limit && !session.allFinished()) session.step(SIM_DT);
        const snapshot = session.snapshot();
        expect(snapshot.racers.every((racer) => racer.finished)).toBe(true);
        expect(snapshot.racers.every((racer) => (racer.lastLap ?? 0) > 20)).toBe(true);
        expect(snapshot.standings).toHaveLength(6);
      }, 180000);
    }
  }

  it("makes hard opponents faster than easy opponents", () => {
    const times = (difficulty: "easy" | "hard") => {
      const session = new RaceSession({
        mode: "quick",
        circuitId: "old-town-loop",
        carId: "harbor-gt",
        laps: 1,
        difficulty,
        playerDriver: "ai",
        seed: 4,
      });
      while (session.raceTime < 180 && !session.allFinished()) session.step(SIM_DT);
      const laps = session.snapshot().racers.filter((racer) => !racer.isPlayer).map((racer) => racer.lastLap ?? 999);
      return laps.reduce((sum, lap) => sum + lap, 0) / laps.length;
    };
    expect(times("hard")).toBeLessThan(times("easy") - 4);
  }, 180000);
});
