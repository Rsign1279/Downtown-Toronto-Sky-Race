import { describe, expect, it } from "vitest";
import { headlightsNeeded, isTimeOfDay, lightingFor } from "../src/sim/conditions";
import { RaceSession } from "../src/game/race";
import { defaultSave, parseSave, serializeSave } from "../src/game/storage";
import { sunAnglesFor } from "../src/fx/lighting/sun";

describe("early morning as a time of day", () => {
  it("is accepted by the save file and rejected when misspelled", () => {
    expect(isTimeOfDay("morning")).toBe(true);
    expect(isTimeOfDay("mourning")).toBe(false);
    const save = defaultSave();
    save.settings.timeOfDay = "morning";
    expect(parseSave(serializeSave(save)).settings.timeOfDay).toBe("morning");
  });

  it("puts the 07:31 sun low in the east, between dusk and late morning in height", () => {
    const morning = sunAnglesFor("morning");
    const degrees = (value: number) => (value * 180) / Math.PI;
    expect(degrees(morning.azimuth)).toBeGreaterThan(65);
    expect(degrees(morning.azimuth)).toBeLessThan(95);
    expect(morning.elevation).toBeGreaterThan(sunAnglesFor("dusk").elevation);
    expect(morning.elevation).toBeLessThan(sunAnglesFor("day").elevation);
  });

  it("needs no headlights in dry weather but turns them on in rain", () => {
    expect(headlightsNeeded("morning", "dry")).toBe(false);
    expect(headlightsNeeded("morning", "rain")).toBe(true);
    expect(headlightsNeeded("dusk", "dry")).toBe(true);
    const session = new RaceSession({ mode: "free-roam", circuitId: "financial-loop", carId: "harbor-gt", laps: 1, difficulty: "easy", timeOfDay: "morning" });
    expect(session.timeOfDay).toBe("morning");
  });

  it("lights the street close to full daylight with a warm sun", () => {
    const morning = lightingFor("morning", "dry");
    expect(morning.sunIntensity).toBeGreaterThan(lightingFor("dusk", "dry").sunIntensity * 1.4);
    const red = morning.sunColor >> 16;
    const blue = morning.sunColor & 255;
    expect(red).toBeGreaterThan(blue + 30);
  });
});
