import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCityGroup } from "../../../src/render/cityScene";
import { CITY } from "../../../src/world/cityData";
import { createTorontoWorld } from "../../../src/world/cityWorld";
import { buildFixture, triangleCount, type Lod } from "../../../src/fx/streetlamps/fixtures";
import { createModule, PRESETS, STORAGE_KEY, type FxContext, type FxState, type Quality } from "../../../src/fx/streetlamps";
import { CIRCUIT_CLEARANCE, CURB_CLEARANCE, LAMP_HEAD, LAMP_TYPES, computeLampPlan, lampPlan, type LampSpot } from "../../../src/fx/streetlamps/placement";

const plan = computeLampPlan();

function toSegment(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
}

function toLine(x: number, z: number, pts: number[]): number {
  let best = Infinity;
  for (let i = 0; i + 3 < pts.length; i += 2) best = Math.min(best, toSegment(x, z, pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!));
  return best;
}

function insideRing(x: number, z: number, pts: number[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    if (pts[i + 1]! > z !== pts[j + 1]! > z && x < ((pts[j]! - pts[i]!) * (z - pts[i + 1]!)) / (pts[j + 1]! - pts[i + 1]!) + pts[i]!) inside = !inside;
  }
  return inside;
}

const describeSpot = (s: LampSpot) => `${s.type} on ${s.street} at ${s.x.toFixed(1)},${s.z.toFixed(1)}`;

describe("street lamp placement", () => {
  it("is deterministic and covers the city with all three types", () => {
    expect(computeLampPlan()).toEqual(plan);
    expect(lampPlan()).toBe(lampPlan());
    for (const type of LAMP_TYPES) expect(plan.filter((s) => s.type === type).length, type).toBeGreaterThan(250);
  });

  it("keeps every pole off every carriageway, motorways included", () => {
    const bad = plan.filter((s) => CITY.roads.some((r) => toLine(s.x, s.z, r.pts) < r.width / 2 + CURB_CLEARANCE - 0.01));
    expect(bad.map(describeSpot)).toEqual([]);
  });

  it("keeps poles out of buildings and off the racing circuits", () => {
    const solid = CITY.buildings.filter((b) => b.kind !== "bridge" && b.kind !== "roof");
    expect(plan.filter((s) => solid.some((b) => insideRing(s.x, s.z, b.pts))).map(describeSpot)).toEqual([]);
    expect(plan.filter((s) => CITY.circuits.some((c) => toLine(s.x, s.z, c.line) < CIRCUIT_CLEARANCE - 0.01)).map(describeSpot)).toEqual([]);
  });

  it("points each arm over the asphalt of its own street", () => {
    const wrong = plan.filter((s) => {
      if (s.type === "heritage") return s.headX !== s.x || s.headZ !== s.z;
      return !CITY.roads.some((r) => r.name === s.street && toLine(s.headX, s.headZ, r.pts) < r.width / 2);
    });
    expect(wrong.map(describeSpot)).toEqual([]);
  });

  it("uses post lamps in Old Town and LED heads on the core arterials", () => {
    const corner = (street: string, x: number, z: number) => plan.filter((s) => s.street === street && Math.hypot(s.x - x, s.z - z) < 250);
    for (const [street, x, z] of [["Front Street East", 600, 390], ["King Street East", 600, 550], ["Church Street", 510, 480]] as const) {
      const near = corner(street, x, z);
      expect(near.length, street).toBeGreaterThan(8);
      expect(new Set(near.map((s) => s.type)), street).toEqual(new Set(["heritage"]));
    }
    expect(new Set(plan.filter((s) => s.street === "Bay Street").map((s) => s.type))).toEqual(new Set(["led"]));
  });

  it("keeps lamps apart and out of traffic light posts it is told about", () => {
    let closest = Infinity;
    for (let i = 0; i < plan.length; i++) for (let j = i + 1; j < plan.length; j++) closest = Math.min(closest, Math.hypot(plan[i]!.x - plan[j]!.x, plan[i]!.z - plan[j]!.z));
    expect(closest).toBeGreaterThan(7.4);
    const blocked = plan[0]!;
    const moved = computeLampPlan([{ x: blocked.x, z: blocked.z, r: 2.2 }]);
    expect(moved.every((s) => Math.hypot(s.x - blocked.x, s.z - blocked.z) >= 2.2)).toBe(true);
  });
});

describe("street lamp geometry", () => {
  it("drops triangles with each level and has a separate lens up close", () => {
    for (const type of LAMP_TYPES) {
      const parts = ([0, 1, 2] as Lod[]).map((lod) => buildFixture(type, lod));
      const tris = parts.map((p) => triangleCount(p.metal) + triangleCount(p.lens));
      expect(tris[0], type).toBeGreaterThan(tris[1]! * 2);
      expect(tris[1], type).toBeGreaterThan(tris[2]! * 2);
      expect(tris[0], type).toBeLessThan(4500);
      expect(tris[2], type).toBeLessThan(130);
      expect(parts.map((p) => p.lens !== null)).toEqual([true, true, false]);
    }
  });

  it("puts the lens where the plan says the light is, with sound outward normals", () => {
    for (const type of LAMP_TYPES) {
      const box = buildFixture(type, 0).lens!.boundingBox!;
      const centre = box.getCenter(new THREE.Vector3());
      expect(Math.abs(centre.y - LAMP_HEAD[type].y), type).toBeLessThan(0.06);
      expect(Math.abs(centre.z - LAMP_HEAD[type].reach), type).toBeLessThan(0.04);
      for (const lod of [0, 1, 2] as Lod[]) {
        const { metal } = buildFixture(type, lod);
        const p = metal.getAttribute("position");
        const n = metal.getAttribute("normal");
        for (let i = 0; i < p.count; i++) {
          expect(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i))).toBe(true);
          const len = Math.hypot(n.getX(i), n.getY(i), n.getZ(i));
          expect(len === 0 || Math.abs(len - 1) < 1e-3).toBe(true);
        }
        const height = metal.boundingBox!.max.y;
        expect(height).toBeGreaterThan(type === "heritage" ? 4.5 : 9);
        expect(height).toBeLessThan(type === "heritage" ? 5 : 10);
        const index = metal.getIndex()!;
        const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
        let volume = 0;
        for (let i = 0; i < index.count; i += 3) {
          a.fromBufferAttribute(p, index.getX(i));
          b.fromBufferAttribute(p, index.getX(i + 1));
          c.fromBufferAttribute(p, index.getX(i + 2));
          volume += a.dot(b.cross(c)) / 6;
        }
        // The far level leaves its hidden ends open, so its volume means nothing.
        if (lod < 2) expect(volume, `${type} ${lod}`).toBeGreaterThan(0.03);
      }
    }
  });
});

const NIGHT: FxState = { timeOfDay: "night", weather: "dry", wetness: 0, cameraMode: "chase", speedKmh: 0, inReplay: false, inMenu: false };

function rig(quality: Quality = "high") {
  const scene = new THREE.Scene();
  const city = buildCityGroup(createTorontoWorld(null));
  scene.add(city);
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 4200);
  camera.position.set(600, 1.7, 395);
  camera.lookAt(700, 1.7, 445);
  const ctx = { THREE, scene, city, camera, renderer: {}, sun: new THREE.DirectionalLight(), hemi: new THREE.HemisphereLight(), quality } as unknown as FxContext;
  const lamps = city.getObjectByName("street-lamps") as THREE.InstancedMesh;
  const poles = city.getObjectByName("streetlight-poles")!;
  return { scene, city, camera, ctx, lamps, poles, lens: lamps.material as THREE.MeshStandardMaterial };
}

describe("street lamp module", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("swaps the base lamps for an anchor and puts everything back", () => {
    const r = rig();
    const original = r.lamps.instanceMatrix;
    const count = r.lamps.count;
    const children = r.scene.children.length;
    const fx = createModule(r.ctx);
    expect([r.lamps.visible, r.poles.visible]).toEqual([false, false]);
    expect(r.lamps.instanceMatrix).not.toBe(original);
    const m = new THREE.Matrix4();
    r.lamps.getMatrixAt(0, m);
    expect(fx.nearest(5000).some((f) => Math.abs(f.headX - m.elements[12]!) < 0.01 && Math.abs(f.headZ - m.elements[14]!) < 0.01)).toBe(true);
    for (const undo of [() => fx.setEnabled("fixtures", false), () => (fx.setEnabled("fixtures", true), fx.dispose(), fx.dispose())]) {
      undo();
      expect([r.lamps.visible, r.poles.visible, r.lamps.count]).toEqual([true, true, count]);
      expect(r.lamps.instanceMatrix).toBe(original);
      expect(fx.stats().drawCalls).toBe(0);
    }
    expect(r.scene.children.length).toBe(children);
  });

  it("follows the base glow: off by day, lit at dusk, brighter at night", () => {
    const r = rig();
    const fx = createModule(r.ctx);
    const lens = r.scene.getObjectByName("fx-streetlamps-heritage-high-lens") as THREE.InstancedMesh;
    const seen = [0.08, 0.55, 1].map((level) => {
      r.lens.emissiveIntensity = level;
      fx.update(0.016, NIGHT);
      return { lens: (lens.material as THREE.MeshStandardMaterial).emissiveIntensity, pools: fx.stats().pools };
    });
    expect(seen[0]).toEqual({ lens: 0, pools: 0 });
    expect(seen[1]!.lens).toBeGreaterThan(0.3);
    expect(seen[1]!.pools).toBeGreaterThan(20);
    expect(seen[2]!.lens).toBeGreaterThan(seen[1]!.lens);
    fx.setEnabled("glow", false);
    expect([fx.stats().pools, fx.stats().halos]).toEqual([0, 0]);
    expect(fx.stats().instances.high).toBeGreaterThan(0);
    fx.dispose();
  });

  it("stays inside its budget on every preset and gets cheaper", () => {
    const r = rig();
    const fx = createModule(r.ctx);
    r.lens.emissiveIntensity = 1;
    const cost = (["high", "medium", "low"] as Quality[]).map((q) => {
      fx.setQuality(q);
      let calls = 0;
      let tris = 0;
      for (let turn = 0; turn < 12; turn++) {
        r.camera.rotation.set(0, (turn / 12) * Math.PI * 2, 0);
        fx.update(0.016, NIGHT);
        const s = fx.stats();
        calls = Math.max(calls, s.drawCalls + s.shadowDrawCalls);
        tris = Math.max(tris, s.triangles);
      }
      return { calls, tris };
    });
    console.log("street lamp worst case in Old Town", JSON.stringify(cost));
    expect(cost[0]!.calls).toBeLessThanOrEqual(22);
    expect(cost[0]!.tris).toBeLessThan(150000);
    expect(cost[1]!.tris).toBeLessThan(cost[0]!.tris * 0.7);
    expect(cost[2]!.tris).toBeLessThan(cost[0]!.tris * 0.2);
    fx.dispose();
  });

  it("refills only when the camera moves or turns enough, and never misses a visible lamp", () => {
    const r = rig();
    const fx = createModule(r.ctx);
    fx.update(0.016, NIGHT);
    const start = fx.stats().refills;
    for (let i = 0; i < 30; i++) {
      r.camera.position.x += 0.1;
      fx.update(0.016, NIGHT);
    }
    expect(fx.stats().refills).toBe(start);
    r.camera.position.x += 10;
    fx.update(0.016, NIGHT);
    expect(fx.stats().refills).toBe(start + 1);

    const root = r.scene.getObjectByName("fx-streetlamps")!;
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    for (let turn = 0; turn < 72; turn++) {
      r.camera.rotation.set(0, turn * 0.09, 0);
      fx.update(0.016, NIGHT);
      r.camera.updateMatrixWorld();
      const frustum = new THREE.Frustum().setFromProjectionMatrix(m.multiplyMatrices(r.camera.projectionMatrix, r.camera.matrixWorldInverse));
      const drawn = new Set<string>();
      for (const mesh of root.children as THREE.InstancedMesh[]) {
        if (!mesh.name.endsWith("-post") || !mesh.visible) continue;
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, m);
          p.setFromMatrixPosition(m);
          drawn.add(`${p.x.toFixed(1)},${p.z.toFixed(1)}`);
          expect(mesh.boundingSphere!.containsPoint(p)).toBe(true);
        }
      }
      const missing = fx
        .nearest(5000)
        .filter((f) => f.distance < PRESETS.high.far - 20 && frustum.containsPoint(p.set(f.headX, f.headY, f.headZ)))
        .filter((f) => !drawn.has(`${Math.fround(f.x).toFixed(1)},${Math.fround(f.z).toFixed(1)}`));
      expect(missing).toEqual([]);
    }
    fx.dispose();
  });

  it("raises the real lights once per atmosphere write and hands them back", () => {
    const r = rig();
    const fx = createModule(r.ctx);
    r.lens.emissiveIntensity = 1;
    const bay = fx.nearest(5000).find((f) => f.street === "Bay Street")!;
    r.camera.position.set(bay.x, 2, bay.z);
    fx.update(0.016, NIGHT);
    const group = new THREE.Group();
    group.name = "local-streetlights";
    r.scene.add(group);
    const light = new THREE.PointLight(0xffe0a8, 55, 36, 1.35);
    const target = fx.nearest(200).find((f) => f.type !== "heritage" && f.distance < 145)!;
    light.position.set(Math.fround(target.headX), 5.3, Math.fround(target.headZ));
    group.add(light);
    fx.update(0.016, NIGHT);
    const lifted = light.intensity;
    expect(light.position.y).toBeGreaterThan(6);
    expect(lifted).not.toBe(55);
    fx.update(0.016, NIGHT);
    expect(light.intensity).toBe(lifted);
    fx.setEnabled("fixtures", false);
    expect([light.color.getHex(), light.distance]).toEqual([0xffe0a8, 36]);
    fx.dispose();
  });

  it("hides the dressing stream's street lights only while its own are on", () => {
    const r = rig();
    const groups = ["dressing-streetlights", "dressing-lamps"].map((name) => {
      const group = new THREE.Group();
      group.name = name;
      r.scene.add(group);
      return group;
    });
    const fx = createModule(r.ctx);
    fx.update(0.016, NIGHT);
    expect(groups.map((g) => g.visible)).toEqual([false, false]);
    fx.setEnabled("fixtures", false);
    expect(groups.map((g) => g.visible)).toEqual([true, true]);
    fx.setEnabled("fixtures", true);
    fx.dispose();
    expect(groups.map((g) => g.visible)).toEqual([true, true]);
  });

  it("frees every buffer it made and tags every mesh", () => {
    const r = rig();
    const fx = createModule(r.ctx);
    const root = r.scene.getObjectByName("fx-streetlamps")!;
    let live = 0;
    const seen = new Set<unknown>();
    for (const mesh of root.children as THREE.InstancedMesh[]) {
      expect(mesh.userData.kind).toBe("prop");
      expect(["metal", "emissive"]).toContain(mesh.userData.surface);
      for (const item of [mesh, mesh.geometry, mesh.material as THREE.Material]) {
        if (seen.has(item)) continue;
        seen.add(item);
        live += 1;
        (item as THREE.Material).addEventListener("dispose", () => (live -= 1));
      }
    }
    expect(live).toBeGreaterThan(20);
    fx.dispose();
    expect(live).toBe(0);
  });

  it("remembers toggles and survives damaged or blocked storage", () => {
    const store = new Map<string, string>([[STORAGE_KEY, "{broken"]]);
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    const r = rig();
    const first = createModule(r.ctx);
    expect(first.toggles()).toEqual({ fixtures: true, glow: true });
    first.setEnabled("fixtures", false);
    first.dispose();
    const second = createModule(r.ctx);
    expect(second.toggles()).toEqual({ fixtures: false, glow: true });
    expect(r.lamps.visible).toBe(true);
    second.dispose();
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });
    const third = createModule(r.ctx);
    expect(() => third.setEnabled("glow", false)).not.toThrow();
    third.dispose();
  });

  it("does nothing outside the city", () => {
    const r = rig();
    const fx = createModule({ ...r.ctx, city: null });
    fx.update(0.016, NIGHT);
    expect(fx.stats().total).toBe(0);
    expect(r.scene.getObjectByName("fx-streetlamps")).toBeUndefined();
    fx.dispose();
  });
});
