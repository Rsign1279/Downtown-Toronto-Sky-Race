import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { lightingBudget } from "../../../src/fx/lighting/budgets";
import { createFog } from "../../../src/fx/lighting/fog";
import skySource from "../../../src/fx/lighting/sky.ts?raw";
import {
  skyExposureScale,
  skySunDirectionFor,
  sunAnglesFor,
  weatherClouds,
} from "../../../src/fx/lighting/sun";
import type { LightingContext, LightingFrameState, LightingQuality } from "../../../src/fx/lighting/types";
import { createWater } from "../../../src/fx/lighting/water";
import waterSource from "../../../src/fx/lighting/water.ts?raw";
import fogSource from "../../../src/fx/lighting/fog.ts?raw";

const TIMES = ["day", "dusk", "night"] as const;
const WEATHERS = ["dry", "rain", "snow"] as const;
const QUALITIES: LightingQuality[] = ["low", "medium", "high"];

function frame(timeOfDay: LightingFrameState["timeOfDay"], weather: LightingFrameState["weather"]): LightingFrameState {
  return {
    timeOfDay,
    weather,
    wetness: weather === "dry" ? 0 : 0.4,
    cameraMode: "chase",
    speedKmh: 0,
    inReplay: false,
    inMenu: false,
  };
}

function mockContext(quality: LightingQuality = "high"): LightingContext & {
  lake: THREE.Mesh;
  originalMaterial: THREE.Material;
} {
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 4200);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x9ec4de, 200, 4000);
  const city = new THREE.Group();
  const originalMaterial = new THREE.MeshStandardMaterial({ color: 0x1d4f73 });
  const lake = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), originalMaterial);
  lake.name = "lake-ontario";
  city.add(lake);
  return {
    THREE,
    scene,
    camera,
    renderer: {} as THREE.WebGLRenderer,
    sun: new THREE.DirectionalLight(),
    hemi: new THREE.HemisphereLight(),
    city,
    quality,
    lake,
    originalMaterial,
  };
}

describe("sky atmosphere water adversarial stress", () => {
  it("orders sun elevations day > dusk > 0 > night", () => {
    const day = sunAnglesFor("day").elevation;
    const dusk = sunAnglesFor("dusk").elevation;
    const night = sunAnglesFor("night").elevation;
    expect(day).toBeGreaterThan(dusk);
    expect(dusk).toBeGreaterThan(0);
    expect(night).toBeLessThan(0);
    expect(day).toBeGreaterThan(0);

    const dayY = skySunDirectionFor("day").y;
    const duskY = skySunDirectionFor("dusk").y;
    const nightY = skySunDirectionFor("night").y;
    expect(dayY).toBeGreaterThan(duskY);
    expect(duskY).toBeGreaterThan(0);
    expect(nightY).toBeLessThan(0);
    expect(Number.isFinite(dayY) && Number.isFinite(duskY) && Number.isFinite(nightY)).toBe(true);

    for (const time of TIMES) {
      const dir = skySunDirectionFor(time);
      expect(Math.hypot(dir.x, dir.y, dir.z)).toBeCloseTo(1, 5);
    }
  });

  it("covers the sky more in rain than in dry weather", () => {
    expect(weatherClouds("rain").coverage).toBeGreaterThan(weatherClouds("dry").coverage);
    expect(weatherClouds("snow").coverage).toBeGreaterThan(weatherClouds("dry").coverage);
    expect(weatherClouds("rain").density).toBeGreaterThan(weatherClouds("dry").density);
    expect(weatherClouds("rain").overcast).toBeGreaterThan(weatherClouds("dry").overcast);
    for (const weather of WEATHERS) {
      const clouds = weatherClouds(weather);
      expect(Number.isFinite(clouds.coverage)).toBe(true);
      expect(clouds.coverage).toBeGreaterThanOrEqual(0);
      expect(clouds.coverage).toBeLessThanOrEqual(1);
    }
  });

  it("keeps night sky exposure below dusk and day for every weather", () => {
    for (const weather of WEATHERS) {
      expect(skyExposureScale("night", weather)).toBeLessThan(skyExposureScale("dusk", weather));
      expect(skyExposureScale("dusk", weather)).toBeLessThan(skyExposureScale("day", weather));
      expect(Number.isFinite(skyExposureScale("day", weather))).toBe(true);
    }
  });

  it("exposes sky envReady, cloudCoverage, and sunElevation in stats", () => {
    expect(skySource).toContain("envReady");
    expect(skySource).toContain("cloudCoverage");
    expect(skySource).toContain("sunElevation");
    expect(skySource).toMatch(/sunElevation:\s*Number\(uniforms\.sunPosition/);
    expect(skySource).toContain("skySunDirectionFor");
  });

  it("applies rain coverage from weatherClouds instead of a dry-only override", () => {
    expect(skySource).toContain("weatherClouds(state.weather)");
    expect(skySource).toContain("uniforms.cloudCoverage!.value = clouds.coverage");
    const singleNightCap = skySource.match(/Math\.min\(\s*clouds\.coverage\s*,\s*([0-9.]+)\s*\)/);
    if (singleNightCap) {
      const cap = Number(singleNightCap[1]);
      const rainNight = Math.min(weatherClouds("rain").coverage, cap);
      const dryNight = Math.min(weatherClouds("dry").coverage, cap);
      expect(rainNight, "night rain cloud coverage must still exceed dry").toBeGreaterThan(dryNight);
    }
    const weatherNightCap = skySource.match(
      /Math\.min\(\s*clouds\.coverage\s*,\s*state\.weather === "dry" \? ([0-9.]+) : ([0-9.]+)\s*\)/,
    );
    if (weatherNightCap) {
      const dryNight = Math.min(weatherClouds("dry").coverage, Number(weatherNightCap[1]));
      const rainNight = Math.min(weatherClouds("rain").coverage, Number(weatherNightCap[2]));
      expect(rainNight, "night rain cloud coverage must still exceed dry").toBeGreaterThan(dryNight);
    }
  });

  it("maps sky radiance so a day dry sky cannot blow out to unstructured white", () => {
    expect(skySource).toContain("gl_FragColor = vec4( texColor, 1.0 );");
    expect(skySource).toMatch(/fragmentShader\.replace/);
    expect(skySource).toMatch(/mapped|exp\(-texColor|texColor \* /);
    expect(skySource).toContain("showSunDisc");
  });

  it("exposes water ripples and fog far planes", () => {
    expect(waterSource).toContain("ripples");
    expect(fogSource).toContain("fogFar");
    expect(fogSource).toContain("cameraFar");
    expect(waterSource).toContain("lake-ontario");
  });

  it("raises fog and camera far planes with quality and keeps fog inside the camera", () => {
    const low = lightingBudget("low");
    const medium = lightingBudget("medium");
    const high = lightingBudget("high");
    expect(medium.fogFar).toBeGreaterThan(low.fogFar);
    expect(high.fogFar).toBeGreaterThan(medium.fogFar);
    expect(medium.cameraFar).toBeGreaterThan(low.cameraFar);
    expect(high.cameraFar).toBeGreaterThan(medium.cameraFar);
    for (const quality of QUALITIES) {
      const budget = lightingBudget(quality);
      expect(budget.fogFar).toBeGreaterThan(1000);
      expect(budget.cameraFar).toBeGreaterThan(budget.fogFar);
      expect(budget.cameraFar).toBeGreaterThanOrEqual(9000);
    }
  });

  it("updates fog color and far plane for day dusk night and restores on disable", () => {
    const ctx = mockContext("high");
    const previousFar = ctx.camera.far;
    const previousFog = ctx.scene.fog;
    const fog = createFog(ctx);

    fog.update(0.016, frame("day", "dry"), new THREE.Vector3(0, 1, 0));
    const dayStats = fog.stats();
    expect(dayStats.enabled).toBe(true);
    expect(dayStats.fogFar).toBe(lightingBudget("high").fogFar);
    expect(dayStats.cameraFar).toBe(lightingBudget("high").cameraFar);
    expect(ctx.scene.fog && "far" in ctx.scene.fog ? ctx.scene.fog.far : 0).toBe(lightingBudget("high").fogFar);
    const dayHex = ctx.scene.fog && "color" in ctx.scene.fog ? ctx.scene.fog.color.getHex() : 0;

    fog.update(0.016, frame("dusk", "dry"), new THREE.Vector3(0, 1, 0));
    const duskHex = ctx.scene.fog && "color" in ctx.scene.fog ? ctx.scene.fog.color.getHex() : 0;
    expect(duskHex).not.toBe(dayHex);

    fog.update(0.016, frame("night", "rain"), new THREE.Vector3(0, 1, 0));
    const nightHex = ctx.scene.fog && "color" in ctx.scene.fog ? ctx.scene.fog.color.getHex() : 0;
    expect(nightHex).not.toBe(dayHex);
    expect(nightHex).toBeLessThan(duskHex);

    fog.setQuality("low");
    fog.update(0.016, frame("day", "snow"), new THREE.Vector3(0, 1, 0));
    expect(fog.stats().fogFar).toBe(lightingBudget("low").fogFar);
    expect(ctx.camera.far).toBe(lightingBudget("low").cameraFar);

    fog.setEnabled(false);
    expect(fog.stats().enabled).toBe(false);
    expect(ctx.camera.far).toBe(previousFar);
    expect(ctx.scene.fog).toBe(previousFog);

    fog.setEnabled(true);
    fog.update(0.016, frame("day", "dry"), new THREE.Vector3(0, 1, 0));
    expect(fog.stats().enabled).toBe(true);
    expect(ctx.camera.far).toBe(lightingBudget("low").cameraFar);
  });

  it("binds lake water, reports ripples, and restores the original material", () => {
    const ctx = mockContext("medium");
    const water = createWater(ctx);
    const sunDir = new THREE.Vector3(0.3, 0.8, 0.2);

    water.update(0.05, frame("day", "dry"), sunDir);
    const onStats = water.stats();
    expect(onStats.enabled).toBe(true);
    expect(onStats.ripples).toBe(true);
    expect(ctx.lake.material).not.toBe(ctx.originalMaterial);
    const material = ctx.lake.material as THREE.ShaderMaterial;
    expect(material.uniforms.time?.value).toBeGreaterThan(0);
    expect(material.uniforms.sunDir?.value.y).toBeCloseTo(0.8, 5);
    expect(ctx.lake.userData.kind).toBe("water");

    water.update(0.05, frame("dusk", "rain"), sunDir);
    expect((ctx.lake.material as THREE.ShaderMaterial).uniforms.time?.value).toBeGreaterThan(0.05);

    water.setEnabled(false);
    expect(water.stats().enabled).toBe(false);
    expect(water.stats().ripples).toBe(false);
    expect(ctx.lake.material).toBe(ctx.originalMaterial);

    water.setEnabled(true);
    water.update(0.016, frame("night", "snow"), sunDir);
    expect(water.stats().ripples).toBe(true);
    expect(ctx.lake.material).not.toBe(ctx.originalMaterial);

    water.dispose();
    expect(ctx.lake.material).toBe(ctx.originalMaterial);
  });

  it("survives repeated fog and water toggles without throwing", () => {
    const ctx = mockContext("high");
    const fog = createFog(ctx);
    const water = createWater(ctx);
    const sunDir = new THREE.Vector3(0.2, 0.7, 0.1);
    for (let i = 0; i < 12; i++) {
      fog.setEnabled(false);
      water.setEnabled(false);
      fog.setEnabled(true);
      water.setEnabled(true);
      fog.update(0.016, frame(TIMES[i % 3]!, WEATHERS[i % 3]!), sunDir);
      water.update(0.016, frame(TIMES[i % 3]!, WEATHERS[i % 3]!), sunDir);
      expect(fog.stats().enabled).toBe(true);
      expect(water.stats().ripples).toBe(true);
      expect(Number.isFinite(Number(fog.stats().fogFar))).toBe(true);
    }
  });
});
