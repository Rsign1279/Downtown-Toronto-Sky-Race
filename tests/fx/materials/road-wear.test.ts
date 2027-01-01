import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  crackAmount, lanePosition, patchAmount, racingLineDarkness, roadCost, streetPatchAmount, utilityCut, wornPaintAmount,
} from "../../../src/fx/materials/imperfections";
import { applyMaterials } from "../../../src/fx/materials/apply";
import { createUniforms, patchMaterialShader } from "../../../src/fx/materials/shader";
import { ROAD_ALBEDO, bakeRoadGrain, bakeRoadIron, PATCH_CELL, roadWearPixels } from "../../../src/fx/materials/roadWear";
import { disposeWearMaps, ensureWearMaps, wearMapBytes, wearMaps } from "../../../src/fx/materials/wearMaps";

const channelMean = (pixels: { size: number; data: Uint8Array }, channel: number, y0 = 0, y1 = pixels.size) => {
  let sum = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < pixels.size; x++) sum += pixels.data[(((y + pixels.size) % pixels.size) * pixels.size + x) * 4 + channel]!;
  }
  return sum / ((y1 - y0) * pixels.size * 255);
};

function compile(surface: string, tier: 0 | 1 | 2): string {
  const material = new THREE.MeshStandardMaterial();
  patchMaterialShader(material, createUniforms(), surface, tier);
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.physical.vertexShader,
    fragmentShader: THREE.ShaderLib.physical.fragmentShader,
  };
  material.onBeforeCompile(shader as never, null as never);
  return shader.fragmentShader;
}

/** Drops the FX_ROAD_TIER branches that do not apply, the way the GLSL preprocessor does. */
function forTier(source: string, tier: number): string {
  const keep: boolean[] = [];
  const out: string[] = [];
  for (const line of source.split("\n")) {
    const start = line.match(/^\s*#if(.*)/);
    if (start) {
      const level = start[1]!.match(/^ FX_ROAD_TIER > (\d)/);
      keep.push(level ? tier > Number(level[1]) : true);
    } else if (/^\s*#else/.test(line)) keep.push(!keep.pop());
    else if (/^\s*#endif/.test(line)) keep.pop();
    else if (keep.every(Boolean)) out.push(line);
  }
  return out.join("\n");
}

describe("road wear textures", () => {
  const wear = roadWearPixels();

  it("draws thin cracks and wider tar seals over a small part of the road", () => {
    const cracks = channelMean(wear, 0);
    const tar = channelMean(wear, 1);
    expect(cracks).toBeGreaterThan(0.004);
    expect(cracks).toBeLessThan(0.05);
    expect(tar).toBeGreaterThan(0.004);
    expect(tar).toBeLessThan(0.05);
  });

  it("puts long cracks and seals on the joints between lanes", () => {
    const lane = wear.size / 4;
    let joints = 0;
    let middles = 0;
    for (let k = 0; k < 4; k++) {
      joints += channelMean(wear, 0, k * lane - 14, k * lane + 14) + channelMean(wear, 1, k * lane - 14, k * lane + 14);
      middles += channelMean(wear, 0, (k + 0.5) * lane - 14, (k + 0.5) * lane + 14) + channelMean(wear, 1, (k + 0.5) * lane - 14, (k + 0.5) * lane + 14);
    }
    expect(joints).toBeGreaterThan(middles * 2);
  });

  it("repeats without a seam in the tone noise", () => {
    let seam = 0;
    let inner = 0;
    for (let y = 0; y < wear.size; y++) {
      const at = (x: number) => wear.data[(y * wear.size + x) * 4 + 3]!;
      seam += Math.abs(at(0) - at(wear.size - 1));
      inner += Math.abs(at(512) - at(511)) + Math.abs(at(400) - at(399));
    }
    expect(seam).toBeLessThan(inner * 1.5);
  });

  it("keeps the stone grain neutral on average, so distance does not change the road's tone", () => {
    const grain = bakeRoadGrain();
    expect(channelMean(grain, 0)).toBeCloseTo(0.5, 1);
    expect(channelMean(grain, 1)).toBeCloseTo(0.5, 2);
    expect(channelMean(grain, 2)).toBeCloseTo(0.5, 2);
    let spread = 0;
    for (let i = 0; i < grain.data.length; i += 4) spread += Math.abs(grain.data[i]! / 255 - 0.5);
    expect(spread / (grain.data.length / 4)).toBeGreaterThan(0.08);
  });

  it("casts round covers and a square grate with slots", () => {
    const iron = bakeRoadIron(256);
    const at = (kind: number, x: number, y: number, channel: number) => {
      const px = (kind % 2) * 128 + Math.floor((x + 0.5) * 128);
      const py = Math.floor(kind / 2) * 128 + Math.floor((y + 0.5) * 128);
      return iron.data[(py * 256 + px) * 4 + channel]!;
    };
    for (const kind of [0, 1, 3]) {
      expect(at(kind, 0, 0, 3)).toBe(255);
      expect(at(kind, 0.4, 0.4, 3)).toBe(0);
    }
    expect(at(2, 0.4, 0.4, 3)).toBe(255);
    const row = Array.from({ length: 100 }, (_, i) => at(2, -0.38 + i * 0.0076, 0.12, 2));
    expect(Math.max(...row) - Math.min(...row)).toBeGreaterThan(150);
  });
});

describe("street features", () => {
  it("leaves room between utility cuts and never repeats one", () => {
    const seen = new Set<string>();
    let found = 0;
    for (let cell = 0; cell < 200; cell++) {
      const cut = utilityCut(cell, 0, 6.3);
      if (!cut) continue;
      found += 1;
      expect(cut.centre[0] - cut.size[0]).toBeGreaterThanOrEqual(cell * PATCH_CELL);
      expect(cut.centre[0] + cut.size[0]).toBeLessThanOrEqual((cell + 1) * PATCH_CELL);
      expect(cut.centre[1] - cut.size[1]).toBeGreaterThanOrEqual(-1e-9);
      expect(cut.centre[1] + cut.size[1]).toBeLessThanOrEqual(6.3 + 1e-9);
      expect(Math.abs(cut.tone - 1)).toBeGreaterThan(0.1);
      seen.add(`${(cut.centre[0] - cell * PATCH_CELL).toFixed(2)}|${cut.size[0].toFixed(2)}|${cut.tone.toFixed(2)}`);
      expect(streetPatchAmount(cut.centre[0], cut.centre[1], 6.3)).toBe(1);
      expect(streetPatchAmount(cut.centre[0] + cut.size[0] + 0.01, cut.centre[1], 6.3)).toBe(0);
    }
    expect(found).toBeGreaterThan(90);
    expect(found).toBeLessThan(160);
    expect(seen.size).toBe(found);
  });

  it("wears two wheel bands into every lane with oil between them", () => {
    for (const half of [3.5, 4.725, 6.3, 7.875]) {
      const lanes = Math.round((half * 2) / 3.15);
      let bands = 0;
      let before = 0;
      for (let across = -half; across <= half; across += 0.02) {
        const { wheel } = lanePosition(across, half);
        if (before < 0.5 && wheel >= 0.5) bands += 1;
        before = wheel;
      }
      expect(bands).toBe(lanes * 2);
      const middle = -half + half / lanes;
      expect(lanePosition(middle, half).oil).toBeGreaterThan(0.95);
      expect(lanePosition(middle, half).wheel).toBeLessThan(0.01);
    }
  });

  it("lays rubber in the wheel paths only close to a stop line", () => {
    const tyre = 0.83;
    expect(racingLineDarkness(tyre, 1)).toBeGreaterThan(racingLineDarkness(tyre, 30) + 0.3);
  });

  it("varies cracks, cuts, and paint loss over the city", () => {
    const counts = { crack: 0, patch: 0 };
    const paint: number[] = [];
    const total = 20000;
    for (let i = 0; i < total; i++) {
      const x = (i * 7.31) % 900;
      const z = (i * 13.7) % 700;
      if (crackAmount(x, z) > 0.2) counts.crack += 1;
      counts.patch += patchAmount(x, z);
      paint.push(wornPaintAmount(x, z));
    }
    expect(counts.crack / total).toBeGreaterThan(0.001);
    expect(counts.crack / total).toBeLessThan(0.05);
    expect(counts.patch / total).toBeGreaterThan(0.02);
    expect(counts.patch / total).toBeLessThan(0.3);
    const mean = paint.reduce((a, b) => a + b, 0) / total;
    expect(mean).toBeGreaterThan(0.1);
    expect(mean).toBeLessThan(0.6);
    expect(paint.filter((value) => value > 0.8).length).toBeGreaterThan(total * 0.01);
  });

  it("uses a physically sane neutral grey", () => {
    for (const value of ROAD_ALBEDO) {
      expect(value).toBeGreaterThan(0.1);
      expect(value).toBeLessThan(0.16);
    }
    expect(Math.max(...ROAD_ALBEDO) / Math.min(...ROAD_ALBEDO)).toBeLessThan(1.1);
  });
});

describe("road shader cost", () => {
  it.each([["low", 0], ["medium", 1], ["high", 2]] as const)("stays inside the measured reads and samplers on %s", (quality, tier) => {
    const source = forTier(compile("asphalt", tier), tier);
    const body = source.slice(source.indexOf("float fxRoadRough = 0.9;"));
    const streetReads = (body.match(/textureGrad\(/g) ?? []).length - 1; // one read belongs to paint alone
    const cost = roadCost(quality);
    expect(streetReads).toBe(cost.reads);
    const samplers = new Set([...body.matchAll(/textureGrad\((\w+)/g)].map((match) => match[1]));
    expect(samplers.size).toBe(cost.samplers);
    // The old layered noise is gone from the road on every preset.
    expect(body).not.toMatch(/fxFbm\(|fxWarp\(|uDetailMap/);
  });

  it("gets cheaper with each lower preset", () => {
    expect(roadCost("low").reads).toBeLessThan(roadCost("medium").reads);
    expect(roadCost("medium").reads).toBeLessThan(roadCost("high").reads);
  });

  it("costs other surfaces nothing", () => {
    expect(compile("concrete", 2)).not.toContain("uRoadWear");
  });

  it("gives up the generic normal and roughness maps on the road", () => {
    const scene = new THREE.Scene();
    const road = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshStandardMaterial({ vertexColors: true }));
    road.name = "roads";
    const walk = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshStandardMaterial({ vertexColors: true }));
    walk.name = "crosswalks";
    walk.userData.surface = "asphalt";
    scene.add(road, walk);
    applyMaterials(scene, "high", new THREE.PerspectiveCamera(), { pbr: true, imperfections: true, sss: false, bevels: false });
    const kind = (mesh: THREE.Mesh) => (mesh.material as THREE.Material).userData.fxUniforms.uRoadKind.value;
    expect((road.material as THREE.MeshStandardMaterial).normalMap).toBeNull();
    expect((road.material as THREE.MeshStandardMaterial).roughnessMap).toBeNull();
    expect(kind(road)).toBe(0);
    expect(kind(walk)).toBe(1);
    applyMaterials(scene, "low", new THREE.PerspectiveCamera(), { pbr: true, imperfections: false, sss: false, bevels: false });
    expect((road.material as THREE.Material).userData.fxUniforms.uImperfection.value).toBe(0);
  });
});

describe("road texture lifetime", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("bakes once, reports its memory, and frees all three textures", () => {
    vi.stubGlobal("document", {});
    const first = ensureWearMaps(8);
    expect(first.ready).toBe(true);
    const uploads = first.wear.version;
    expect(ensureWearMaps(8)).toBe(first);
    expect(first.wear.version).toBe(uploads);
    expect(ensureWearMaps(2)).toBe(first);
    expect(first.wear.anisotropy).toBe(2);
    expect(first.wear.version).toBe(uploads + 1);
    expect(wearMapBytes()).toBeGreaterThan(1e6);
    expect(wearMapBytes()).toBeLessThan(10e6);
    let freed = 0;
    for (const texture of [first.grain, first.wear, first.iron]) texture.addEventListener("dispose", () => (freed += 1));
    disposeWearMaps();
    expect(freed).toBe(3);
    expect(wearMaps().ready).toBe(false);
    expect(wearMapBytes()).toBe(0);
  });
});
