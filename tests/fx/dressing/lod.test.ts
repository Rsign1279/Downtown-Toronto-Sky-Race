import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createModule } from "../../../src/fx/dressing";
import { views } from "../../../src/fx/dressing/atlas";
import { DetailField } from "../../../src/fx/dressing/detail";
import { inChaseCorridor, insideBuildingFootprint, onRacingSurface, overlapsRoad } from "../../../src/fx/dressing/exclusion";
import { inVisualBounds } from "../../../src/fx/dressing/geom";
import { detailScale, isNear, selectLevel } from "../../../src/fx/dressing/lod";
import { loadToggles } from "../../../src/fx/dressing/panel";
import { planDressing } from "../../../src/fx/dressing/place";
import { buildStreetcars, updateStreetcars } from "../../../src/fx/dressing/streetcars";
import { buildTraffic, updateTraffic } from "../../../src/fx/dressing/traffic";
import { broadleafTreeGeometry, foliageMaterial, treeAtlas, treeCard } from "../../../src/fx/dressing/trees";
import type { DressingState, Placement } from "../../../src/fx/dressing/types";

const KEY = "toronto-fx-dressing";
const STATE: DressingState = {
  timeOfDay: "day", weather: "dry", wetness: 0, cameraMode: "chase", speedKmh: 90, inReplay: false, inMenu: false,
};

let saved: Map<string, string>;
beforeEach(() => {
  saved = new Map();
  vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v) });
});
afterEach(() => vi.unstubAllGlobals());

function makeCtx(software = false) {
  const gl = {
    getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1 }),
    getParameter: () => "SwiftShader",
  };
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(-300, 3, -150);
  return {
    THREE,
    scene: new THREE.Scene(),
    camera,
    renderer: (software ? { getContext: () => gl } : {}) as unknown as THREE.WebGLRenderer,
    sun: new THREE.DirectionalLight(),
    hemi: new THREE.HemisphereLight(),
    city: new THREE.Group(),
    quality: "high" as const,
  };
}

function positions(mesh: THREE.InstancedMesh): string[] {
  const matrix = new THREE.Matrix4();
  return Array.from({ length: mesh.visible ? mesh.count : 0 }, (_, i) => {
    mesh.getMatrixAt(i, matrix);
    return `${matrix.elements[12]!.toFixed(2)},${matrix.elements[14]!.toFixed(2)}`;
  });
}

const trees = (scene: THREE.Scene) => {
  const found: THREE.InstancedMesh[] = [];
  scene.traverse((node) => {
    if (node.name.startsWith("dressing-tree")) found.push(node as THREE.InstancedMesh);
  });
  return found.filter((mesh) => mesh.isInstancedMesh);
};

describe("level selection", () => {
  it("picks by distance and holds its choice inside the band", () => {
    const cuts = [100, 200, 400];
    expect([50, 150, 300, 500].map((d) => selectLevel(d, cuts))).toEqual([0, 1, 2, 3]);
    expect(isNear(105, 100, true)).toBe(true);
    expect(isNear(105, 100, false)).toBe(false);
    for (let previous = 0; previous <= 3; previous++) {
      expect(selectLevel(150, cuts, previous)).toBe(1);
      expect(selectLevel(900, cuts, previous)).toBe(3);
    }
    expect(selectLevel(104, cuts, 0)).toBe(0);
    expect(selectLevel(96, cuts, 1)).toBe(1);
    expect(selectLevel(109, cuts, 0)).toBe(1);
    expect(selectLevel(91, cuts, 1)).toBe(0);
  });

  it("does not flicker when the camera jitters across a cutoff", () => {
    let level = -1;
    let changes = 0;
    for (let i = 0; i < 200; i++) {
      const next = selectLevel(100 + (i % 2 ? 5 : -5), [100, 200], level);
      if (level >= 0 && next !== level) changes += 1;
      level = next;
    }
    expect(changes).toBe(0);
  });

  it("shortens distances on lower presets and on software renderers", () => {
    expect(detailScale("low", false)).toBeLessThan(detailScale("medium", false));
    expect(detailScale("medium", false)).toBeLessThan(detailScale("high", false));
    expect(detailScale("high", true)).toBeLessThan(detailScale("high", false));
  });
});

describe("sorted instances", () => {
  const items: Placement[] = Array.from({ length: 900 }, (_, i) => ({
    x: (i % 30) * 17 - 240, y: 0, z: Math.floor(i / 30) * 17 - 240, yaw: i, scale: 1, variant: 0, tint: i / 900,
  }));
  const material = foliageMaterial();
  const cuts = [90, 180, 300];
  function field(fade: boolean) {
    const group = new THREE.Group();
    const geometry = new THREE.BoxGeometry(2, 8, 2).translate(0, 4, 0);
    const made = new DetailField(group, items, cuts.map((cut, i) => ({
      name: ["near", "mid", "far"][i]!, geometry, material, cut, card: i === 2,
    })), fade, 820, (mesh, i, item) => {
      mesh.setMatrixAt(i, new THREE.Matrix4().makeRotationY(item.yaw).setPosition(item.x, item.y, item.z));
      mesh.setColorAt(i, new THREE.Color(item.tint, 0, 0));
    }, () => {});
    return { group, made, meshes: group.children as THREE.InstancedMesh[] };
  }

  it("draws each instance in range once, at its own level, with its own colour", () => {
    const { made, meshes } = field(false);
    for (const x of [0, 60, 130, 61, -200]) {
      const cam = new THREE.Vector3(x, 2, 20);
      made.update(cam, Infinity, 1);
      const drawn = meshes.flatMap(positions);
      expect(new Set(drawn).size).toBe(drawn.length);
      expect(made.counts.reduce((a, b) => a + b, 0)).toBe(drawn.length);
      const inRange = items.filter((p) => Math.hypot(p.x - cam.x, 2, p.z - cam.z) < 300 * 0.92);
      for (const p of inRange) expect(drawn).toContain(`${p.x.toFixed(2)},${p.z.toFixed(2)}`);
      const color = new THREE.Color();
      for (const mesh of meshes) {
        positions(mesh).forEach((at, slot) => {
          mesh.getColorAt(slot, color);
          const item = items[Math.round(color.r * 900)]!;
          expect(at).toBe(`${item.x.toFixed(2)},${item.z.toFixed(2)}`);
        });
      }
    }
  });

  it("overlaps levels only inside the crossfade band", () => {
    const { made, meshes } = field(true);
    const cam = new THREE.Vector3(3, 2, 9);
    made.update(cam, Infinity, 1);
    const seen = new Map<string, number>();
    for (const at of meshes.flatMap(positions)) seen.set(at, (seen.get(at) ?? 0) + 1);
    expect([...seen.values()].some((n) => n === 2)).toBe(true);
    for (const [at, times] of seen) {
      const [x, z] = at.split(",").map(Number) as [number, number];
      const distance = Math.hypot(x - cam.x, 2, z - cam.z);
      const clear = cuts.slice(0, 2).every((cut) => Math.abs(distance - cut) > cut * 0.08 + 4);
      if (clear) expect(times).toBe(1);
      expect(times).toBeLessThanOrEqual(2);
    }
    expect(made.counts.reduce((a, b) => a + b, 0)).toBe(seen.size);
  });

  it("waits for a few metres of travel, keeps its buffers and bounds what it draws", () => {
    const { made, meshes } = field(false);
    const cam = new THREE.Vector3(0, 2, 0);
    made.update(cam, 200, 1);
    const versions = meshes.map((mesh) => mesh.instanceMatrix.version);
    const arrays = meshes.map((mesh) => mesh.instanceMatrix.array);
    made.update(cam.set(1, 2, 1), 200, 1);
    expect(meshes.map((mesh) => mesh.instanceMatrix.version)).toEqual(versions);
    made.update(cam.set(12, 2, 1), 200, 1);
    expect(meshes.map((mesh) => mesh.instanceMatrix.version)).not.toEqual(versions);
    meshes.forEach((mesh, i) => expect(mesh.instanceMatrix.array).toBe(arrays[i]));
    for (const mesh of meshes.filter((item) => item.visible)) {
      const { center, radius } = mesh.boundingSphere!;
      expect(radius).toBeLessThan(330);
      for (const at of positions(mesh)) {
        const [x, z] = at.split(",").map(Number) as [number, number];
        expect(center.distanceTo(new THREE.Vector3(x, 8, z))).toBeLessThan(radius);
      }
    }
    made.update(cam.set(9000, 2, 0), 200, 1);
    expect(meshes.every((mesh) => !mesh.visible)).toBe(true);
  });

  it("turns cards to face the camera without tilting them", () => {
    const { made, meshes } = field(false);
    const cam = new THREE.Vector3(5, 40, 9);
    made.update(cam, Infinity, 1);
    const matrix = new THREE.Matrix4();
    const cards = meshes.filter((mesh) => mesh.name.startsWith("far") && mesh.visible);
    expect(cards.length).toBeGreaterThan(0);
    for (const mesh of cards) {
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        const at = new THREE.Vector3().setFromMatrixPosition(matrix);
        const front = new THREE.Vector3(0, 0, 1).transformDirection(matrix);
        expect(front.y).toBe(0);
        expect(front.dot(cam.clone().sub(at).setY(0).normalize())).toBeGreaterThan(0.9999);
      }
    }
  });
});

describe("tree atlas", () => {
  it("covers every species and view, with no dark texels behind the gaps", () => {
    const { data, width, height } = treeAtlas().image as { data: Uint8Array; width: number; height: number };
    const size = width / 4;
    expect(height).toBe(size * views);
    for (let tile = 0; tile < 4; tile++) {
      for (let view = 0; view < views; view++) {
        let solid = 0;
        let darkest = 255;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const at = 4 * ((view * size + y) * width + tile * size + x);
            if (data[at + 3]) {
              solid += 1;
              expect(x > 0 && y > 0 && x < size - 1 && y < size - 1).toBe(true);
            } else darkest = Math.min(darkest, data[at + 1]!);
          }
        }
        expect(solid / (size * size)).toBeGreaterThan(0.1);
        expect(solid / (size * size)).toBeLessThan(0.6);
        expect(darkest).toBeGreaterThan(50);
      }
    }
  });

  it("is deterministic and maps each card to its own column", () => {
    expect(treeAtlas()).toBe(treeAtlas());
    for (let species = 0; species < 4; species++) {
      const uv = treeCard(species).getAttribute("uv");
      for (let i = 0; i < uv.count; i++) {
        expect(uv.getX(i)).toBeGreaterThanOrEqual(species / 4);
        expect(uv.getX(i)).toBeLessThanOrEqual((species + 1) / 4);
        expect(uv.getY(i)).toBeLessThanOrEqual(1 / views);
      }
      expect(treeCard(species).index!.count).toBeLessThan(broadleafTreeGeometry(species, "low").index!.count);
    }
  });
});

describe("denser planting", () => {
  for (const circuit of [null, "financial-loop"]) {
    it(`adds trees and keeps every exclusion on ${circuit ?? "open roads"}`, () => {
      const base = planDressing("high", circuit, undefined, false);
      const dense = planDressing("high", circuit);
      const before = new Set(base.trees.map((tree) => `${tree.x},${tree.z}`));
      const added = dense.trees.filter((tree) => !before.has(`${tree.x},${tree.z}`));
      expect(added.length).toBeGreaterThan(50);
      const total = (plan: typeof base) => Object.values(plan).reduce((n, list) => n + (Array.isArray(list) ? list.length : 0), 0);
      expect(total(dense)).toBeGreaterThanOrEqual(total(base));
      for (const tree of dense.trees) {
        expect(overlapsRoad(tree.x, tree.z, 0.5) || onRacingSurface(tree.x, tree.z)).toBe(false);
      }
      for (const tree of added) {
        expect(inChaseCorridor(tree.x, tree.z) || insideBuildingFootprint(tree.x, tree.z, 0.35)).toBe(false);
        expect(inVisualBounds(tree.x, tree.z, 20)).toBe(true);
      }
      added.forEach((tree, i) => {
        const near = added.some((other, j) => j > i && Math.hypot(other.x - tree.x, other.z - tree.z) < 6);
        expect(near).toBe(false);
      });
      expect(planDressing("high", circuit).hash).toBe(dense.hash);
    });
  }

  it("leaves the original plan untouched", () => {
    expect(["low", "medium", "high"].map((q) => planDressing(q as "low", "financial-loop", undefined, false).hash)).toEqual(["3c5f6cbd", "0be2962d", "4c057153"]);
  });
});

describe("lod toggle", () => {
  it("loads saves from before the toggle existed, and keeps a saved choice", () => {
    saved.set(KEY, JSON.stringify({ enabled: { instancing: true, streets: false, vegetation: true, rail: true, waterfront: true, traffic: true } }));
    expect(loadToggles().enabled).toMatchObject({ lod: true, streets: false });
    saved.set(KEY, JSON.stringify({ enabled: { lod: false } }));
    expect(loadToggles().enabled).toMatchObject({ lod: false, streets: true });
    const module = createModule(makeCtx());
    expect(module.detail()).toBeNull();
    expect(module.stats().hash).toBe(planDressing("high", null, undefined, false).hash);
    module.setEnabled("lod", true);
    expect(JSON.parse(saved.get(KEY)!).enabled.lod).toBe(true);
    expect(module.stats().hash).toBe(planDressing("high", null).hash);
    module.dispose();
  });

  it("restores the same baseline and does not accumulate meshes", () => {
    saved.set(KEY, JSON.stringify({ enabled: { lod: false } }));
    const ctx = makeCtx();
    const module = createModule(ctx, "financial-loop");
    const snapshot = () => {
      const out: unknown[] = [];
      ctx.scene.traverse((node) => {
        const mesh = node as THREE.InstancedMesh;
        if (!mesh.isInstancedMesh) return;
        const { array } = mesh.instanceMatrix;
        out.push([mesh.name, mesh.visible, mesh.count, mesh.geometry.uuid, (mesh.material as THREE.Material).uuid, array.slice(0, 64).join()]);
      });
      return out.sort((a, b) => String(a).localeCompare(String(b)));
    };
    module.update(0, STATE);
    const stats = module.stats();
    const baseTrees = module.plan().trees.length;
    const before = snapshot();
    expect(stats.lod).toEqual({ near: 0, mid: 0, impostor: 0 });
    for (let i = 0; i < 3; i++) {
      module.setEnabled("lod", true);
      module.update(0, STATE);
      const on = module.stats();
      // The baseline holds every tree twice, once for its mesh and once for its cross card.
      expect(on.instances).toBeGreaterThan(stats.instances - baseTrees);
      expect(on.drawCalls).toBeLessThan(stats.drawCalls);
      expect(Math.min(on.lod.near, on.lod.mid, on.lod.impostor)).toBeGreaterThan(0);
      module.setEnabled("lod", false);
      module.update(0, STATE);
      expect(module.stats()).toEqual(stats);
      expect(snapshot()).toEqual(before);
    }
    module.dispose();
    expect(ctx.scene.children).toHaveLength(0);
  });

  for (const software of [false, true]) {
    it(`draws every tree in range exactly once ${software ? "within the software range" : "on a GPU"}`, () => {
      const ctx = makeCtx(software);
      const module = createModule(ctx, "financial-loop");
      for (const x of [-300, -220, 100]) {
        ctx.camera.position.x = x;
        module.update(0, STATE);
        const seen = trees(ctx.scene).flatMap(positions);
        const reach = software ? 200 : 2400;
        const cam = ctx.camera.position;
        const at = (tree: Placement) => `${Math.fround(tree.x).toFixed(2)},${Math.fround(tree.z).toFixed(2)}`;
        const within = (limit: number) => new Set(module.plan().trees
          .filter((tree) => Math.hypot(tree.x - cam.x, tree.y - cam.y, tree.z - cam.z) < limit).map(at));
        const drawn = new Set(seen);
        for (const tree of within(reach)) expect(drawn.has(tree)).toBe(true);
        // Distant cells are sorted less often, so a few trees past the limit wait fully faded out.
        const wide = within(reach * 1.06);
        expect([...drawn].every((tree) => wide.has(tree))).toBe(true);
        const ownsImpostorLayer = trees(ctx.scene).some((mesh) => mesh.name.startsWith("dressing-tree-impostors"));
        expect(ownsImpostorLayer).toBe(false);
      }
      module.dispose();
    });
  }
});

describe("vehicles", () => {
  it("packs each car once per frame, drops distant ones and restores the baseline", () => {
    const { agents, mesh, group } = buildTraffic("high", null);
    for (const lod of ["lod1", "lod2", "far"]) {
      const item = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), agents.length);
      item.name = `ambient-traffic-${lod}`;
      item.userData.lod = lod;
      group.add(item);
    }
    const [base, one, two, far] = group.children as THREE.InstancedMesh[];
    base!.visible = far!.visible = false;
    const camera = new THREE.PerspectiveCamera();
    updateTraffic(agents, mesh, 0, camera);
    const baseline = [one!, two!].map((item) => [item.visible, item.count, ...positions(item)]);
    for (const range of [200, 900, 1e6]) {
      updateTraffic(agents, mesh, 0, camera, { range, scale: 1 });
      const seen = [base!, one!, two!, far!].flatMap(positions);
      expect(new Set(seen).size).toBe(seen.length);
      if (range === 1e6) expect(seen).toHaveLength(agents.length);
      else expect(seen.length).toBeLessThan(agents.length);
    }
    updateTraffic(agents, mesh, 0, camera);
    expect([one!, two!].map((item) => [item.visible, item.count, ...positions(item)])).toEqual(baseline);
    expect(base!.visible || far!.visible).toBe(false);
  });

  it("hides streetcars out of range and brings them all back", () => {
    const { agents, mesh } = buildStreetcars("high", null);
    const camera = new THREE.PerspectiveCamera();
    updateStreetcars(agents, mesh, 0);
    const all = positions(mesh!);
    updateStreetcars(agents, mesh, 0, camera, { range: 400, scale: 1 });
    expect(mesh!.count).toBeLessThan(agents.length);
    camera.position.set(9000, 0, 0);
    updateStreetcars(agents, mesh, 0, camera, { range: 400, scale: 1 });
    expect(mesh!.visible).toBe(false);
    updateStreetcars(agents, mesh, 0);
    expect(mesh!.visible).toBe(true);
    expect(positions(mesh!)).toEqual(all);
  });
});
