import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCityGroup } from "../../../src/render/cityScene";
import { CITY } from "../../../src/world/cityData";
import { createTorontoWorld } from "../../../src/world/cityWorld";
import { buildFixture, triangleCount, type Lod } from "../../../src/fx/streetlamps/fixtures";
import { createModule, PRESETS, STORAGE_KEY, type FxContext, type FxState, type Quality } from "../../../src/fx/streetlamps";
import { planDressing } from "../../../src/fx/dressing/place";
import { applyShadowFlags } from "../../../src/fx/lighting/scan";
import { applyMaterials } from "../../../src/fx/materials/apply";
import { EmitterBoost } from "../../../src/fx/postfx/emitters";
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

  it("never stands a pole inside the concrete blocks the dressing stream lines each circuit with", () => {
    for (const circuit of CITY.circuits) {
      const { barriers } = planDressing("high", circuit.id);
      expect(barriers.length).toBeGreaterThan(100);
      const hit = plan.filter((s) =>
        barriers.some((b) => {
          const dx = s.x - b.x;
          const dz = s.z - b.z;
          // A block is 2 m long and 0.6 m deep, turned by its yaw.
          return Math.abs(dx * Math.sin(b.yaw) + dz * Math.cos(b.yaw)) < 1.1 && Math.abs(dx * Math.cos(b.yaw) - dz * Math.sin(b.yaw)) < 0.42;
        }),
      );
      expect(hit.map(describeSpot), circuit.id).toEqual([]);
    }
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

  it("lights the track from behind the barriers in separate pools that never white out the road", () => {
    for (const quality of ["low", "medium", "high"] as const) {
      const r = rig(quality);
      const fx = createModule(r.ctx);
      const pools = r.scene.getObjectByName("fx-streetlamps-pools") as THREE.InstancedMesh;
      const material = pools.material as THREE.ShaderMaterial;
      const reach = { led: { along: 0, across: 0 }, cobra: { along: 0, across: 0 }, heritage: { along: 0, across: 0 } };
      let peak = 0;
      const views = [[600, 395, 700, 445], ...plan.filter((s) => s.street === "Bay Street").slice(0, 1).map((s) => [s.x, s.z, s.x + 10, s.z])];
      for (const [x, z, tx, tz] of views as [number, number, number, number][]) {
        r.camera.position.set(x, 1.7, z);
        r.camera.lookAt(tx, 1.7, tz);
        r.lens.emissiveIntensity = 1;
        fx.update(0.016, NIGHT);
        expect(pools.count, quality).toBeGreaterThan(10);
        const m = new THREE.Matrix4();
        const colour = new THREE.Color();
        const [along, up, across] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
        for (let i = 0; i < pools.count; i++) {
          pools.getMatrixAt(i, m);
          pools.getColorAt(i, colour);
          m.extractBasis(along, up, across);
          const spot = plan.find((s) => Math.abs(s.headX - m.elements[12]!) < 0.01 && Math.abs(s.headZ - m.elements[14]!) < 0.01)!;
          reach[spot.type].along = Math.max(reach[spot.type].along, along.length());
          reach[spot.type].across = Math.max(reach[spot.type].across, across.length());
          peak = Math.max(peak, Math.max(colour.r, colour.g, colour.b) * (material.uniforms.uStrength!.value as number));
        }
      }
      // The glow falls to nothing at the rim, so it has to end well past the centre line to show on the track.
      expect(reach.heritage.across, quality).toBeGreaterThan(CIRCUIT_CLEARANCE + 3);
      expect(reach.led.along, quality).toBeGreaterThan(10);
      expect(reach.led.along * 2, quality).toBeLessThan(33);
      expect(peak, quality).toBeGreaterThan(0.2);
      expect(peak, quality).toBeLessThan(0.58);
      // Barriers, cars and walls have to hide the pools behind them.
      expect([material.depthTest, material.depthWrite], quality).toEqual([true, false]);
      fx.dispose();
    }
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

/** Stands in for the dressing stream: it owns two light layers and the base lamps, and writes `visible` on all of them. */
function dressingRig(r: ReturnType<typeof rig>) {
  const root = new THREE.Group();
  root.name = "fx-dressing";
  r.scene.add(root);
  let instancing = true;
  const make = (name: string) => {
    const group = new THREE.Group();
    group.name = name;
    group.add(new THREE.Mesh());
    root.add(group);
    return group;
  };
  const layers = ["dressing-streetlights", "dressing-lamps"].map(make);
  const apply = () => {
    r.lamps.visible = !instancing;
    r.poles.visible = !instancing;
    for (const layer of layers) layer.visible = instancing;
  };
  apply();
  return {
    root,
    layers,
    toggle: (on: boolean) => ((instancing = on), apply()),
    /** Scanned props arriving: the old group leaves and a new visible one takes its place. */
    replace: () => {
      root.remove(layers[0]!);
      layers[0] = make("dressing-streetlights");
      apply();
    },
  };
}

/** Which sets of street lights any camera would draw. */
function drawnSets(r: ReturnType<typeof rig>): string[] {
  const names = ["street-lamps", "streetlight-poles", "dressing-streetlights", "dressing-lamps", "fx-streetlamps"];
  const seen: string[] = [];
  r.scene.traverseVisible((node) => void (names.includes(node.name) && seen.push(node.name)));
  return seen.sort();
}

describe("street lamps next to the other streams", () => {
  afterEach(() => vi.unstubAllGlobals());
  const OURS = ["fx-streetlamps"];
  const DRESSING = ["dressing-lamps", "dressing-streetlights"];
  const BASE = ["street-lamps", "streetlight-poles"];

  it("draws exactly one set of lamps for every order of the two toggles", () => {
    const r = rig();
    const dressing = dressingRig(r);
    const fx = createModule(r.ctx);
    let ours = true;
    let theirs = true;
    // Each step flips one toggle; the walk visits every combination from every side.
    for (const step of "dfdffddfdfdd") {
      if (step === "f") fx.setEnabled("fixtures", (ours = !ours));
      else dressing.toggle((theirs = !theirs));
      const want = ours ? OURS : theirs ? DRESSING : BASE;
      expect(drawnSets(r), "before the next update").toEqual(want);
      fx.update(0.016, NIGHT);
      expect(drawnSets(r), "after it").toEqual(want);
    }
    fx.dispose();
    expect(drawnSets(r)).toEqual(theirs ? DRESSING : BASE);
  });

  it("hides scanned lamps in the first frame after they load, and lets go of the group they replaced", () => {
    const r = rig();
    const dressing = dressingRig(r);
    const fx = createModule(r.ctx);
    fx.update(0.016, NIGHT);
    const old = dressing.layers[0]!;
    dressing.replace();
    fx.update(0.016, NIGHT);
    expect(drawnSets(r)).toEqual(OURS);
    expect(old.visible).toBe(true);
    expect(Object.getOwnPropertyDescriptor(old, "visible")!.get).toBeUndefined();
    fx.setEnabled("fixtures", false);
    expect(drawnSets(r)).toEqual(DRESSING);
    fx.dispose();
  });

  it("turns off the post-processing glow balls only while its own lenses stand there", () => {
    const r = rig();
    const fx = createModule(r.ctx);
    const boost = new EmitterBoost();
    boost.attach(r.scene, null);
    const cores = () => {
      boost.update("night", "dry", r.camera.position);
      let n = 0;
      r.scene.traverseVisible((node) => void (node.name === "postfx-lamp-core" && (n += 1)));
      return n;
    };
    expect(cores()).toBe(0);
    fx.setEnabled("fixtures", false);
    expect(cores()).toBe(18);
    fx.setEnabled("fixtures", true);
    expect(cores()).toBe(0);
    fx.dispose();
    expect(cores()).toBe(18);
    expect(r.lamps.userData.lampCores).toBeUndefined();
    boost.dispose();
  });

  it("boosts its lens like a street lamp, and reads the unboosted street level however long the menu idles", () => {
    const r = rig();
    const fx = createModule(r.ctx);
    const boost = new EmitterBoost();
    boost.attach(r.scene, null);
    const lens = (r.scene.getObjectByName("fx-streetlamps-cobra-high-lens") as THREE.Mesh).material as THREE.MeshStandardMaterial;
    const settle = (level: number, time: "day" | "dusk" | "night", weather: "dry" | "rain" | "snow") => {
      // The menu writes the level once, then only post-processing touches it.
      r.lens.emissiveIntensity = level;
      for (let i = 0; i < 6; i++) {
        fx.update(0.016, { ...NIGHT, timeOfDay: time, weather, inMenu: true });
        boost.update(time, weather, r.camera.position);
      }
      fx.update(0.016, { ...NIGHT, timeOfDay: time, weather, inMenu: true });
      const { glow } = fx.stats();
      boost.update(time, weather, r.camera.position);
      return { glow, lens: lens.emissiveIntensity };
    };
    for (const weather of ["dry", "rain", "snow"] as const) {
      const day = settle(0.08, "day", weather);
      expect(day.glow, weather).toBe(0);
      expect(day.lens, weather).toBeLessThan(0.1);
      const dusk = settle(0.55, "dusk", weather);
      expect(dusk.glow, weather).toBeCloseTo(0.614, 2);
      const night = settle(1, "night", weather);
      expect(night.glow, weather).toBe(1);
      // Bloom starts above 1, so dusk has to clear it and night has to be brighter still.
      expect(dusk.lens, weather).toBeGreaterThan(1.6);
      expect(night.lens, weather).toBeGreaterThan(dusk.lens * 1.5);
    }
    boost.dispose();
    fx.dispose();
  });

  it("trusts the level the atmosphere reports over a lamp material that another module reset", () => {
    const r = rig();
    const fx = createModule(r.ctx);
    r.lens.emissiveIntensity = 0.08;
    fx.update(0.016, { ...NIGHT, streetGlow: 1 });
    expect(fx.stats().glow).toBe(1);
    r.lens.emissiveIntensity = 1;
    fx.update(0.016, { ...NIGHT, streetGlow: 0.08 });
    expect(fx.stats().glow).toBe(0);
    const copy = r.lens.clone();
    copy.emissiveIntensity = 5;
    r.lamps.userData.fxOriginalMaterial = r.lens;
    r.lamps.material = copy;
    r.lens.emissiveIntensity = 0.55;
    fx.update(0.016, NIGHT);
    expect(fx.stats().glow).toBeCloseTo(0.614, 2);
    fx.dispose();
  });

  it("keeps its own paint and lens shader when the materials module goes over the scene", () => {
    const r = rig();
    const fx = createModule(r.ctx);
    const root = r.scene.getObjectByName("fx-streetlamps")!;
    const before = (root.children as THREE.Mesh[]).map((mesh) => mesh.material);
    applyMaterials(root, "high", r.camera, { software: true, pbr: true, imperfections: true, sss: true, bevels: true });
    expect((root.children as THREE.Mesh[]).map((mesh) => mesh.material)).toEqual(before);
    const steel = (r.scene.getObjectByName("fx-streetlamps-cobra-high-post") as THREE.Mesh).material as THREE.MeshStandardMaterial;
    // A metallic pole mirrors the sky and reads navy.
    expect(steel.metalness).toBeLessThan(0.1);
    expect(steel.roughness).toBeGreaterThan(0.6);
    fx.dispose();
  });

  it("casts shadows from the detailed posts alone, whatever the lighting scan decides", () => {
    for (const quality of ["high", "medium", "low"] as const) {
      const r = rig(quality);
      const fx = createModule(r.ctx);
      const root = r.scene.getObjectByName("fx-streetlamps")!;
      applyShadowFlags(root);
      const casting = (root.children as THREE.Mesh[]).filter((mesh) => mesh.castShadow).map((mesh) => mesh.name);
      expect(casting, quality).toEqual(quality === "high" ? LAMP_TYPES.map((type) => `fx-streetlamps-${type}-high-post`) : []);
      fx.dispose();
    }
  });

  it("gives stray lights a fixture nearby and leaves distant ones alone", () => {
    const r = rig();
    const fx = createModule(r.ctx);
    fx.update(0.016, NIGHT);
    const group = new THREE.Group();
    group.name = "local-streetlights";
    r.scene.add(group);
    const at = r.camera.position;
    const lights = [0, 1, 2].map((i) => {
      const light = new THREE.PointLight(0xffe0a8, 55, 36, 1.35);
      light.position.set(at.x + Math.cos(i * 2.1) * 14, 5.2, at.z + Math.sin(i * 2.1) * 14);
      group.add(light);
      return light;
    });
    const far = new THREE.PointLight(0xffe0a8, 55, 36, 1.35);
    far.position.set(at.x, 5.2, at.z - 4000);
    group.add(far);
    const home = lights.map((light) => light.position.toArray());
    for (let i = 0; i < 3; i++) fx.update(0.016, NIGHT);
    const heads = lights.map((light) => fx.nearest(1, light.position.x, light.position.z)[0]!);
    heads.forEach((head, i) => {
      expect(head.distance).toBeLessThan(0.01);
      expect(lights[i]!.position.y).toBeLessThanOrEqual(head.headY);
      expect(head.headY - lights[i]!.position.y).toBeLessThan(0.4);
      // The atmosphere keeps its lights within 40 m of the car.
      expect(Math.hypot(lights[i]!.position.x - at.x, lights[i]!.position.z - at.z)).toBeLessThan(36);
    });
    expect(new Set(heads.map((head) => `${head.x},${head.z}`)).size).toBe(3);
    expect(far.position.toArray()).toEqual([at.x, 5.2, at.z - 4000]);
    fx.setEnabled("fixtures", false);
    expect(lights.map((light) => light.position.toArray())).toEqual(home);
    expect(lights.map((light) => light.intensity)).toEqual([55, 55, 55]);
    fx.dispose();
  });

  it("can be rebuilt over and over on one city without leaving anything behind", () => {
    const r = rig();
    const dressing = dressingRig(r);
    const matrix = r.lamps.instanceMatrix;
    const userData = { ...r.lamps.userData };
    for (let i = 0; i < 4; i++) {
      const fx = createModule({ ...r.ctx, quality: (["high", "low", "medium"] as const)[i % 3]! });
      fx.update(0.016, NIGHT);
      dressing.replace();
      fx.update(0.016, NIGHT);
      fx.dispose();
      expect(drawnSets(r)).toEqual(DRESSING);
      expect(r.lamps.instanceMatrix).toBe(matrix);
      expect(r.lamps.userData).toEqual(userData);
      for (const node of [r.lamps, r.poles, ...dressing.layers]) expect(Object.getOwnPropertyDescriptor(node, "visible")!.writable).toBe(true);
    }
  });
});
