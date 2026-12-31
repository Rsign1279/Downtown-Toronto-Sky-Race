import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { createFacadeMaterial, setFacadeNight } from "../../../src/fx/skyline/facades";
import { countTriangles, geometryHasNaN } from "../../../src/fx/skyline/geom";
import { buildMassing } from "../../../src/fx/skyline/massing";
import type { FacadeKind, SkylineQuality } from "../../../src/fx/skyline/types";

type GlassTint = "blue" | "teal" | "dark";

interface FacadeUserData {
  windows?: boolean;
  skylineFacade?: boolean;
  floorH?: number;
  bayW?: number;
  nightBoost?: number;
  glassTint?: GlassTint | "auto";
  mapped?: boolean;
  facadeMap?: THREE.Texture;
  facadeGlow?: THREE.Texture;
}

const QUALITY: SkylineQuality = "medium";
const KINDS: FacadeKind[] = ["glass", "condo", "concrete", "masonry", "brick"];
const GLASS_TINTS: GlassTint[] = ["blue", "teal", "dark"];
const FLOOR_MIN = 2.8;
const FLOOR_MAX = 4.0;
const BAY_MIN = 1.4;
const BAY_MAX = 4.5;

const created: THREE.Material[] = [];

function installCanvasDocument(): void {
  if (typeof document !== "undefined") return;
  const makeCanvas = () => {
    const canvas = {
      width: 0,
      height: 0,
      pixels: new Uint8ClampedArray(0),
      getContext(type: string) {
        if (type !== "2d") return null;
        const ensure = () => {
          const needed = Math.max(0, canvas.width) * Math.max(0, canvas.height) * 4;
          if (canvas.pixels.length !== needed) canvas.pixels = new Uint8ClampedArray(needed);
        };
        return {
          fillStyle: "",
          strokeStyle: "",
          lineWidth: 1,
          fillRect() {
            ensure();
          },
          beginPath() {},
          moveTo() {},
          lineTo() {},
          stroke() {},
          createImageData(width: number, height: number) {
            return { data: new Uint8ClampedArray(width * height * 4), width, height };
          },
          getImageData(_x: number, _y: number, width: number, height: number) {
            ensure();
            const data = new Uint8ClampedArray(width * height * 4);
            data.set(canvas.pixels.subarray(0, Math.min(data.length, canvas.pixels.length)));
            return { data, width, height };
          },
          putImageData(image: { data: Uint8ClampedArray }) {
            ensure();
            canvas.pixels.set(image.data.subarray(0, canvas.pixels.length));
          },
        };
      },
    };
    return canvas;
  };
  (globalThis as { document?: unknown }).document = {
    createElement(tag: string) {
      if (tag !== "canvas") return {};
      return makeCanvas();
    },
  };
}

function facadeData(material: THREE.Material): FacadeUserData {
  return (material.userData ?? {}) as FacadeUserData;
}

function makeFacade(kind: FacadeKind, tint?: GlassTint): THREE.MeshStandardMaterial {
  const material = tint
    ? createFacadeMaterial(kind, QUALITY, tint)
    : createFacadeMaterial(kind, QUALITY);
  created.push(material);
  return material;
}

function triangleCount(object: THREE.Object3D): number {
  return countTriangles(object).triangles;
}

beforeAll(() => {
  installCanvasDocument();
});

afterAll(() => {
  for (const material of created) material.dispose();
});

describe("facade variety", () => {
  it("creates glass blue, teal, and dark plus condo, concrete, masonry, and brick", () => {
    const glassBlue = makeFacade("glass", "blue");
    const glassTeal = makeFacade("glass", "teal");
    const glassDark = makeFacade("glass", "dark");
    const condo = makeFacade("condo");
    const concrete = makeFacade("concrete");
    const masonry = makeFacade("masonry");
    const brick = makeFacade("brick");

    expect(facadeData(glassBlue).skylineFacade).toBe(true);
    expect(facadeData(glassTeal).skylineFacade).toBe(true);
    expect(facadeData(glassDark).skylineFacade).toBe(true);
    expect(facadeData(glassBlue).glassTint).toBe("blue");
    expect(facadeData(glassTeal).glassTint).toBe("teal");
    expect(facadeData(glassDark).glassTint).toBe("dark");
    expect(facadeData(condo).skylineFacade).toBe(true);
    expect(facadeData(concrete).skylineFacade).toBe(true);
    expect(facadeData(masonry).skylineFacade).toBe(true);
    expect(facadeData(brick).skylineFacade).toBe(true);

    const looks = [
      glassBlue.roughness,
      glassTeal.roughness,
      glassDark.roughness,
      condo.roughness,
      concrete.roughness,
      masonry.roughness,
      brick.roughness,
    ];
    expect(new Set(looks.map((value) => value.toFixed(3))).size).toBeGreaterThan(3);
    expect(glassBlue.metalness).toBeGreaterThan(condo.metalness);
    expect(brick.roughness).toBeGreaterThan(glassBlue.roughness);
    expect(masonry.roughness).toBeGreaterThan(glassTeal.roughness);
  });

  it("puts an env map on glass and keeps floor heights between 2.8 and 4.0 m", () => {
    for (const tint of GLASS_TINTS) {
      const glass = makeFacade("glass", tint);
      expect(glass.envMap, `glass ${tint} envMap`).toBeTruthy();
      expect(glass.envMapIntensity, `glass ${tint} envMapIntensity`).toBeGreaterThan(0);
    }
    for (const kind of KINDS) {
      const material = kind === "glass" ? makeFacade("glass", "blue") : makeFacade(kind);
      const floorH = facadeData(material).floorH;
      expect(floorH, `${kind} floorH`).toEqual(expect.any(Number));
      expect(Number.isFinite(floorH), `${kind} floorH finite`).toBe(true);
      expect(floorH!, `${kind} floorH min`).toBeGreaterThanOrEqual(FLOOR_MIN);
      expect(floorH!, `${kind} floorH max`).toBeLessThanOrEqual(FLOOR_MAX);
    }
  });
});

describe("facade night", () => {
  it("changes night boost or emissive intensity between day and night", () => {
    const samples = [
      makeFacade("glass", "blue"),
      makeFacade("glass", "teal"),
      makeFacade("glass", "dark"),
      makeFacade("condo"),
      makeFacade("concrete"),
      makeFacade("masonry"),
      makeFacade("brick"),
    ];
    for (const material of samples) {
      setFacadeNight(material, "day");
      const dayBoost = facadeData(material).nightBoost;
      const dayEmissive = material.emissiveIntensity;
      setFacadeNight(material, "night");
      const nightBoost = facadeData(material).nightBoost;
      const nightEmissive = material.emissiveIntensity;
      const boostChanged = dayBoost !== nightBoost;
      const emissiveChanged = dayEmissive !== nightEmissive;
      expect(
        boostChanged || emissiveChanged,
        `nightBoost ${dayBoost} -> ${nightBoost}, emissiveIntensity ${dayEmissive} -> ${nightEmissive}`,
      ).toBe(true);
      expect(Number.isFinite(nightBoost ?? NaN) || Number.isFinite(nightEmissive)).toBe(true);
    }
  });
});

describe("rooftops", () => {
  it("includes skyline-rooftops in medium massing and reports the triangle count", () => {
    const massing = buildMassing("medium", true);
    const rooftops = massing.group.getObjectByName("skyline-rooftops");
    expect(rooftops, "skyline-rooftops").toBeTruthy();
    const triangles = triangleCount(rooftops!);
    console.log(`skyline-rooftops triangles: ${triangles}`);
    expect(triangles).toBeGreaterThan(0);
    expect(geometryHasNaN(rooftops!)).toBe(false);
    const kinds = new Set<string>();
    const tints = new Set<string>();
    for (const material of massing.materials) {
      const data = facadeData(material);
      if (data.glassTint && data.glassTint !== "auto") tints.add(data.glassTint);
      if (typeof data.floorH === "number") kinds.add(String(data.floorH));
    }
    expect(tints.has("blue")).toBe(true);
    expect(tints.has("teal")).toBe(true);
    expect(tints.has("dark")).toBe(true);
    massing.group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
    });
    for (const material of massing.materials) material.dispose();
  });
});

describe("facade stretching", () => {
  it("stores bay-scale floorH and bayW and repeats the facade texture from those sizes", () => {
    const materials = [
      makeFacade("glass", "blue"),
      makeFacade("glass", "teal"),
      makeFacade("glass", "dark"),
      makeFacade("condo"),
      makeFacade("concrete"),
      makeFacade("masonry"),
      makeFacade("brick"),
    ];
    const repeatProductsX: number[] = [];
    const repeatProductsY: number[] = [];
    for (const material of materials) {
      const data = facadeData(material);
      const floorH = data.floorH;
      const bayW = data.bayW;
      expect(floorH, "userData.floorH").toEqual(expect.any(Number));
      expect(bayW, "userData.bayW").toEqual(expect.any(Number));
      expect(Number.isFinite(floorH)).toBe(true);
      expect(Number.isFinite(bayW)).toBe(true);
      expect(floorH!).toBeGreaterThanOrEqual(FLOOR_MIN);
      expect(floorH!).toBeLessThanOrEqual(FLOOR_MAX);
      expect(bayW!, "bayW must be a bay width, not a building span").toBeGreaterThanOrEqual(BAY_MIN);
      expect(bayW!, "bayW must be a bay width, not a building span").toBeLessThanOrEqual(BAY_MAX);

      const map = material.map;
      expect(map, "facade map required to measure texture repeat").toBeTruthy();
      expect(map!.repeat.x, "repeat.x").toBeGreaterThan(0);
      expect(map!.repeat.y, "repeat.y").toBeGreaterThan(0);
      expect(map!.repeat.x === 1 && map!.repeat.y === 1, "repeat 1,1 stretches one tile").toBe(false);
      const cellsX = 1 / (map!.repeat.x * bayW!);
      const cellsY = 1 / (map!.repeat.y * floorH!);
      expect(cellsX, "horizontal cells implied by repeat and bayW").toBeGreaterThan(1.5);
      expect(cellsY, "vertical cells implied by repeat and floorH").toBeGreaterThan(1.5);
      expect(Math.abs(cellsX - cellsY), "repeat must use the same cell count on both axes").toBeLessThan(0.05);
      repeatProductsX.push(map!.repeat.x * bayW!);
      repeatProductsY.push(map!.repeat.y * floorH!);
    }
    const spanX = Math.max(...repeatProductsX) - Math.min(...repeatProductsX);
    const spanY = Math.max(...repeatProductsY) - Math.min(...repeatProductsY);
    expect(spanX, "repeat.x * bayW should stay constant across facade kinds").toBeLessThan(1e-6);
    expect(spanY, "repeat.y * floorH should stay constant across facade kinds").toBeLessThan(1e-6);
  });
});
