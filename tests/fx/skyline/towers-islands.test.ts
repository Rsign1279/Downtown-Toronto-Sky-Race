import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CITY } from "../../../src/world/cityData";
import { addWater } from "../../../src/render/cityScene";
import { coreBuildings, extraBuildings, heightIsEstimated, partHeight, partSupport, standsInLake, SKYLINE } from "../../../src/fx/skyline/data";
import { createFacadeMaterial, stripeCover } from "../../../src/fx/skyline/facades";
import { openRing, ringCentroid } from "../../../src/fx/skyline/geom";
import { addCnTower } from "../../../src/fx/skyline/heroes/cnRogers";
import { HERO_SPECS } from "../../../src/fx/skyline/data";
import { ISLANDS } from "../../../src/fx/skyline/islandData";
import { buildIslands, canopyGeometry, coniferGeometry, shoreRing, treeSpots } from "../../../src/fx/skyline/islands";
import { buildLandmarks } from "../../../src/fx/skyline/landmarks";
import { towerLook } from "../../../src/fx/skyline/massing";
import { footprintFrame, planTower, pointInRing, type Ring } from "../../../src/fx/skyline/towers";

const QUALITIES = ["low", "medium", "high"] as const;

function block(wide: number, deep: number): number[] {
  return [0, 0, wide, 0, wide, deep, 0, deep];
}

function plan(id: number, pts: number[], height: number, estimated = true) {
  return planTower({ id, height, minHeight: 0, pts, estimated, office: false, part: false });
}

/** Metres outside the outline, zero within it. */
function outside(x: number, z: number, ring: Ring): number {
  if (pointInRing(x, z, ring)) return 0;
  let best = Infinity;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t));
  });
  return best;
}

function signedVolume(geometry: THREE.BufferGeometry): number {
  const position = geometry.getAttribute("position");
  const index = geometry.getIndex();
  geometry.computeBoundingBox();
  const center = geometry.boundingBox!.getCenter(new THREE.Vector3());
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const count = index ? index.count : position.count;
  let volume = 0;
  for (let i = 0; i < count; i += 3) {
    const at = (k: number) => (index ? index.getX(k) : k);
    a.fromBufferAttribute(position, at(i)).sub(center);
    b.fromBufferAttribute(position, at(i + 1)).sub(center);
    c.fromBufferAttribute(position, at(i + 2)).sub(center);
    volume += a.dot(b.cross(c)) / 6;
  }
  return volume;
}

describe("towers from wide footprints", () => {
  const tall = [...coreBuildings(), ...extraBuildings()].filter((building) => building.height >= 28);

  it("turns a whole block into a podium with separate slender towers", () => {
    const counts = new Set<number>();
    for (let id = 1; id <= 40; id++) {
      const { volumes, shafts } = plan(id, block(110, 46), 140);
      counts.add(shafts.length);
      expect(volumes[0]!.part).toBe("podium");
      expect(volumes[0]!.y1).toBeLessThan(25);
      for (const shaft of shafts) {
        const frame = footprintFrame(shaft.ring);
        expect(Math.min(frame.halfL, frame.halfW) * 2).toBeLessThan(33);
        expect(Math.max(frame.halfL, frame.halfW) * 2).toBeLessThan(42);
      }
      for (let i = 0; i < shafts.length; i++) {
        for (let j = i + 1; j < shafts.length; j++) {
          for (const p of shafts[i]!.ring) {
            for (const q of shafts[j]!.ring) expect(Math.hypot(p[0] - q[0], p[1] - q[1])).toBeGreaterThan(8);
          }
        }
      }
    }
    expect(Math.max(...counts)).toBeGreaterThanOrEqual(2);
  });

  it("breaks up the flat top: heights on equal blocks spread widely", () => {
    const tops = Array.from({ length: 40 }, (_, id) => Math.max(...plan(id + 1, block(110, 46), 140).shafts.map((s) => s.y1)));
    expect(Math.max(...tops) - Math.min(...tops)).toBeGreaterThan(30);
    expect(new Set(tops.map((top) => Math.round(top / 3))).size).toBeGreaterThan(10);
  });

  it("stays inside the mapped outline and height for real buildings, so collision still matches", () => {
    expect(tall.length).toBeGreaterThan(5000);
    let worst = 0;
    for (const building of tall) {
      const ring = openRing(building.pts) as Ring;
      const { volumes } = plan(building.id, building.pts, building.height, heightIsEstimated(building.id));
      for (const volume of volumes) {
        expect(volume.y1).toBeGreaterThan(volume.y0);
        expect(volume.y1).toBeLessThanOrEqual(building.height + 0.01);
        for (const [x, z] of volume.ring) {
          worst = Math.max(worst, outside(x, z, ring));
        }
      }
    }
    expect(worst).toBeLessThan(1.5);
  });

  it("leaves no raised map part hovering in the air", () => {
    const parts = (SKYLINE.parts ?? []) as Array<{ id: number; height: number; minHeight?: number; pts: number[] }>;
    const raised = parts.filter((part) => (part.minHeight ?? 0) > 1.2);
    expect(raised.length).toBeGreaterThan(50);
    for (const part of raised) {
      expect(partHeight(part)).toBeGreaterThan(part.minHeight!);
      const support = partSupport(part);
      expect(support).toBeLessThanOrEqual(part.minHeight!);
      if (support <= 0) continue;
      const center = ringCentroid(openRing(part.pts));
      const held = parts.some((other) => other.id !== part.id && partHeight(other) >= support - 0.01 && pointInRing(center.x, center.z, openRing(other.pts)));
      expect(held).toBe(true);
    }
  });
});

describe("facades", () => {
  it("averages a stripe exactly once it is smaller than a pixel", () => {
    expect(stripeCover(0.05, 0, 0.1, 1e-4)).toBe(1);
    expect(stripeCover(0.5, 0, 0.1, 1e-4)).toBe(0);
    for (const x of [0, 3.3, 17.9]) expect(stripeCover(x, 0.2, 0.5, 40)).toBeCloseTo(0.3, 2);
  });

  it("keeps glass and condo colours clear of mint and mustard", () => {
    for (const [kind, tint] of [["glass", "blue"], ["glass", "teal"], ["glass", "dark"], ["condo", ""]] as const) {
      const looks = new Set<string>();
      for (let id = 1; id < 300; id++) {
        const { wall, style } = towerLook(kind, tint, id);
        const { s } = wall.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
        expect(s).toBeLessThan(0.4);
        expect(wall.g).toBeLessThan(wall.b * 1.45);
        looks.add(`${wall.getHexString()}-${style}`);
      }
      expect(looks.size).toBeGreaterThan(250);
    }
  });

  it("patches the lit shader at every hook it relies on", () => {
    const material = createFacadeMaterial("condo", "high");
    const source = THREE.ShaderLib.standard;
    const shader = { uniforms: {}, vertexShader: source.vertexShader, fragmentShader: source.fragmentShader };
    material.onBeforeCompile(shader as never, null as never);
    for (const mark of ["skyFacade(diffuseColor.rgb)", "#define roughness skyRough", "#define metalness skyMetal", "totalEmissiveRadiance = skyGlow", "irradiance = mix(irradiance"]) {
      expect(shader.fragmentShader).toContain(mark);
    }
    expect(shader.vertexShader).toContain("vSkyTint = aTint");
    material.dispose();
  });
});

describe("landmark faces", () => {
  it("turns the walls of the CN Tower and the gold bank tower outwards", () => {
    const group = new THREE.Group();
    addCnTower(group, HERO_SPECS.find((spec) => /cn.tower/i.test(`${spec.id} ${spec.name}`))!);
    let solid = 0;
    group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh && !(mesh as THREE.InstancedMesh).isInstancedMesh) {
        const volume = signedVolume(mesh.geometry);
        solid += volume;
        expect(volume).toBeGreaterThan(-400);
      }
    });
    expect(solid).toBeGreaterThan(20_000);
    const bank = buildLandmarks("medium").group.getObjectByName("hero-royal-bank-plaza") as THREE.Mesh;
    expect(signedVolume(bank.geometry)).toBeGreaterThan(50_000);
  });
});

describe("landmark windows", () => {
  const SKINNED = ["first-canadian", "bay-adelaide-west", "commerce-west", "skytower-clad", "aura", "ten-york", "l-tower", "cibc-square"];

  it("gives landmark shafts the shared facade with real world spacing on every preset", () => {
    for (const quality of QUALITIES) {
      const { group, materials } = buildLandmarks(quality);
      expect(new Set(materials).size).toBe(materials.length);
      for (const name of SKINNED) {
        const mesh = group.getObjectByName(`hero-${name}`) as THREE.Mesh;
        const material = mesh.material as THREE.MeshStandardMaterial;
        expect(material.userData.skylineFacade, name).toBe(true);
        expect(materials).toContain(material);
        const tint = mesh.geometry.getAttribute("aTint");
        expect(tint.count).toBe(mesh.geometry.getAttribute("position").count);
        // Colours are stored as square roots. Nothing here may be chalk white.
        expect((tint.getX(0) ** 2 + tint.getY(0) ** 2 + tint.getZ(0) ** 2) / 3).toBeLessThan(0.55);
        const uv = mesh.geometry.getAttribute("uv");
        let low = Infinity;
        let high = -Infinity;
        for (let i = 0; i < uv.count; i++) {
          low = Math.min(low, uv.getX(i));
          high = Math.max(high, uv.getX(i));
        }
        // Width in metres, where the old texture ran from 0 to 1.
        expect(high - low).toBeGreaterThan(15);
        expect(high - low).toBeLessThan(160);
      }
    }
  }, 30_000);

  it("lines windows up with the marble piers of First Canadian Place", () => {
    const mesh = buildLandmarks("high").group.getObjectByName("hero-first-canadian") as THREE.Mesh;
    const bay = (mesh.material as THREE.MeshStandardMaterial).userData.bayW as number;
    const uv = mesh.geometry.getAttribute("uv");
    for (let i = 0; i < uv.count; i++) expect(Math.abs(uv.getX(i) / bay - Math.round(uv.getX(i) / bay))).toBeLessThan(1e-3);
  });
});

describe("Toronto Islands", () => {
  it("raises every island above the lake and clear of the circuits", () => {
    for (const island of ISLANDS) {
      expect(island.rise).toBeGreaterThan(1);
      for (const circuit of CITY.circuits) {
        for (let i = 0; i < circuit.line.length; i += 2) expect(pointInRing(circuit.line[i]!, circuit.line[i + 1]!, shoreRing(island))).toBe(false);
      }
    }
  });

  it("faces the lawn upwards", () => {
    const ground = buildIslands("low").getObjectByName("skyline-island-ground") as THREE.Mesh;
    const normal = ground.geometry.getAttribute("normal");
    const position = ground.geometry.getAttribute("position");
    let down = 0;
    for (let i = 0; i < normal.count; i++) if (position.getY(i) > 1.2 && normal.getY(i) < -0.2) down++;
    expect(down).toBe(0);
  });

  it("keeps every building out of open water", () => {
    for (const building of [...coreBuildings(), ...extraBuildings()]) expect(standsInLake(building.pts)).toBe(false);
  });

  it("plants trees on land, clear of buildings, with a mixed and uneven treeline", () => {
    const clearing: [number, number, number] = [-480, -1430, 18];
    for (const quality of QUALITIES) {
      const spots = treeSpots(quality, [clearing]);
      for (const spot of spots) {
        expect(Math.hypot(spot.x - clearing[0], spot.z - clearing[1])).toBeGreaterThan(clearing[2]);
      }
      const shores = ISLANDS.map(shoreRing);
      for (const spot of spots) expect(shores.some((shore) => pointInRing(spot.x, spot.z, shore))).toBe(true);
      const heights = spots.map((spot) => spot.height).sort((a, b) => a - b);
      expect(heights[Math.floor(heights.length * 0.95)]! - heights[Math.floor(heights.length * 0.05)]!).toBeGreaterThan(6);
      const last = Math.max(...spots.map((spot) => spot.variant));
      const conifers = spots.filter((spot) => spot.variant === last).length;
      expect(conifers).toBeGreaterThan(spots.length * 0.02);
      expect(conifers).toBeLessThan(spots.length * 0.25);
    }
  }, 30_000);

  it("gives broadleaf crowns a full, lumpy outline where a cone would taper", () => {
    const widthNear = (geometry: THREE.BufferGeometry, low: number, high: number) => {
      const p = geometry.getAttribute("position");
      let wide = 0;
      for (let i = 0; i < p.count; i++) if (p.getY(i) >= low && p.getY(i) <= high) wide = Math.max(wide, Math.hypot(p.getX(i), p.getZ(i)));
      return wide;
    };
    const outlines = new Set<string>();
    for (let variant = 0; variant < 4; variant++) {
      const crown = canopyGeometry(variant, 4);
      // Widest in the middle and still broad three quarters up. A cone is down to a quarter there.
      expect(widthNear(crown, 0.3, 0.7)).toBeGreaterThan(0.8);
      expect(widthNear(crown, 0.7, 0.82)).toBeGreaterThan(0.45);
      const p = crown.getAttribute("position");
      const around: number[] = [];
      for (let i = 0; i < p.count; i++) if (Math.abs(p.getY(i) - 0.5) < 0.1) around.push(Math.hypot(p.getX(i), p.getZ(i)));
      expect(Math.max(...around) / Math.min(...around)).toBeGreaterThan(1.15);
      outlines.add(around.slice(0, 6).map((r) => r.toFixed(2)).join());
    }
    expect(outlines.size).toBe(4);
    expect(widthNear(coniferGeometry(3), 0.75, 0.9)).toBeLessThan(0.45);
  });

  it("stays within a triangle and draw ceiling on each preset", () => {
    const ceiling = { low: 100_000, medium: 350_000, high: 620_000 };
    const trees = { low: [1200, 2600], medium: [2500, 4600], high: [4500, 7500] };
    for (const quality of QUALITIES) {
      const group = buildIslands(quality);
      let draws = 0;
      let count = 0;
      let triangles = 0;
      group.traverse((object) => {
        const mesh = object as THREE.InstancedMesh;
        if (!mesh.isMesh) return;
        draws++;
        const one = (mesh.geometry.getIndex()?.count ?? mesh.geometry.getAttribute("position").count) / 3;
        triangles += one * (mesh.isInstancedMesh ? mesh.count : 1);
        if (mesh.name.startsWith("skyline-island-tree-")) count += mesh.count;
      });
      expect(draws).toBeLessThanOrEqual(12);
      expect(triangles).toBeLessThan(ceiling[quality]);
      expect(count).toBeGreaterThan(trees[quality][0]!);
      expect(count).toBeLessThan(trees[quality][1]!);
    }
  }, 30_000);
});

describe("lake", () => {
  const group = new THREE.Group();
  addWater(group);
  const lake = group.getObjectByName("lake-ontario") as THREE.Mesh;
  lake.updateMatrixWorld(true);
  const over = (x: number, z: number) =>
    new THREE.Raycaster(new THREE.Vector3(x, 50, z), new THREE.Vector3(0, -1, 0)).intersectObject(lake).length;

  it("covers open water without gaps to beyond the far plane", () => {
    for (const [x, z] of [[0, -900], [300, -1500], [-3000, -4000], [0, -6000], [-9000, -2000], [9000, -2000], [0, -17000], [-12000, -12000], [12000, -12000]]) {
      expect(over(x!, z!), `${x},${z}`).toBeGreaterThan(0);
    }
    expect(over(0, 300)).toBe(0);
  });

  it("uses modest cells under the harbour, which keeps the mirror from fighting with the surface", () => {
    const position = lake.geometry.getAttribute("position");
    const index = lake.geometry.getIndex()!;
    for (let i = 0; i < index.count; i += 3) {
      const ids = [0, 1, 2].map((k) => index.getX(i + k));
      const xs = ids.map((id) => position.getX(id));
      const zs = ids.map((id) => position.getZ(id));
      const nearHarbour = Math.max(...xs) < 5470 && Math.min(...xs) > -5550 && Math.min(...zs) > -5790 && Math.max(...zs) < -1200;
      if (nearHarbour) expect(Math.max(...zs) - Math.min(...zs)).toBeLessThan(1300);
    }
  });
});
