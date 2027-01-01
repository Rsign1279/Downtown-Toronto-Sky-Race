import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { createModule, type CarsModule } from "../../../src/fx/cars";
import { buildCar, cacheUsers, LODS } from "../../../src/fx/cars/factory";
import { STYLES } from "../../../src/fx/cars/styles";
import type { FxContext, FxState, Quality } from "../../../src/fx/cars/types";
import { ReflectionEnv, tameFill } from "../../../src/fx/cars/env";
import { createContactShadows } from "../../../src/fx/lighting/contact";
import { applyShadowFlags } from "../../../src/fx/lighting/scan";
import { applyMaterials } from "../../../src/fx/materials/apply";
import { EmitterBoost } from "../../../src/fx/postfx/emitters";
import { createCarView, type CarView } from "../../../src/render/carMesh";
import { CARS } from "../../../src/sim/cars";
import type { VehicleTelemetry } from "../../../src/sim/types";

const BUDGET = { low: [3500, 6500], medium: [12000, 20000], high: [38000, 50000] } as const;
const state = (over: Partial<FxState> = {}): FxState => ({
  timeOfDay: "day", weather: "dry", wetness: 0, cameraMode: "chase", speedKmh: 0, inReplay: false, inMenu: false, ...over,
});
let store: Record<string, string>;
const open: CarsModule[] = [];

function setup(quality: Quality = "high", withGhost = false) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 3, -8);
  const views: CarView[] = CARS.map((def, i) => createCarView(def, i === 0));
  views.forEach((view, i) => {
    view.group.position.set(i * 3, 0.36, 0);
    scene.add(view.group);
  });
  const ghost = withGhost ? createCarView(CARS[0]!) : null;
  if (ghost) scene.add(ghost.group);
  const ctx = { THREE, scene, camera, renderer: null, sun: null, hemi: null, city: null, quality } as unknown as FxContext;
  const module = createModule(ctx);
  open.push(module);
  module.attach(views, ghost);
  return { scene, camera, views, ghost, module };
}

const fxRoot = (view: CarView): THREE.Object3D => view.group.children.find((c) => c.name === "fx-car")!;
const fxMeshes = (view: CarView): THREE.Mesh[] => {
  const out: THREE.Mesh[] = [];
  fxRoot(view).traverse((node) => {
    if ((node as THREE.Mesh).isMesh) out.push(node as THREE.Mesh);
  });
  return out;
};
const baseMeshes = (view: CarView): THREE.Mesh[] => {
  const mine = new Set(fxMeshes(view));
  const out: THREE.Mesh[] = [];
  view.group.traverse((node) => {
    if ((node as THREE.Mesh).isMesh && !mine.has(node as THREE.Mesh)) out.push(node as THREE.Mesh);
  });
  return out;
};

beforeEach(() => {
  store = {};
  vi.stubGlobal("localStorage", { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v) });
});
afterEach(() => {
  while (open.length) open.pop()!.dispose();
  vi.unstubAllGlobals();
});

describe("car geometry", () => {
  for (const def of CARS) {
    const style = STYLES[def.id as keyof typeof STYLES];
    const cars = LODS.map((lod) => buildCar(style, lod, { radius: def.wheelRadius, width: def.wheelWidth }));

    it(`${def.id} keeps to its triangle budget at every level`, () => {
      cars.forEach((car, i) => {
        const [min, max] = BUDGET[LODS[i]!];
        expect(car.triangles).toBeGreaterThan(min);
        expect(car.triangles).toBeLessThan(max);
      });
    });

    it(`${def.id} has finite positions, unit normals and valid indices`, () => {
      for (const car of cars) {
        for (const [name, geometry] of car.meshes) {
          const position = geometry.getAttribute("position");
          const normal = geometry.getAttribute("normal");
          let bad = 0;
          for (let i = 0; i < position.count; i++) {
            const l = Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i));
            if (![position.getX(i), position.getY(i), position.getZ(i)].every(Number.isFinite) || !(Math.abs(l - 1) < 0.02)) bad++;
          }
          expect(bad, `${car.lod} ${name}`).toBe(0);
          let top = 0;
          for (const i of geometry.index!.array) top = Math.max(top, i);
          expect(top).toBeLessThan(position.count);
        }
      }
    });

    it(`${def.id} stays close to the physics body`, () => {
      for (const car of cars) {
        const box = new THREE.Box3();
        for (const name of ["paint", "trim", "head", "tail"] as const) box.union(car.meshes.get(name)!.boundingBox!);
        const size = box.getSize(new THREE.Vector3());
        expect(Math.abs(size.z - def.length)).toBeLessThan(0.22);
        // Mirrors may stick out a little.
        expect(size.x - def.width).toBeLessThan(0.3);
        expect(size.x - def.width).toBeGreaterThan(-0.1);
      }
    });

    it(`${def.id} carries the expected parts`, () => {
      for (const part of ["body", "headlights", "taillights", "thirdBrakeLight", "grille", "exhaust", "mirrors", "tires", "rims", "brakeDiscs", "calipers"]) {
        expect(cars[2]!.parts).toContain(part);
      }
    });
  }

  it("gives the race car its aero and the styles different shapes", () => {
    const rs = buildCar(STYLES["lakeshore-rs"], "high", { radius: 0.33, width: 0.3 });
    for (const part of ["splitter", "divePlanes", "rearWing", "endplates", "diffuser", "rollCage", "livery"]) expect(rs.parts).toContain(part);
    const roofs = CARS.map((def) => buildCar(STYLES[def.id as keyof typeof STYLES], "low", { radius: 0.33, width: 0.3 }).meshes.get("paint")!.boundingBox!);
    expect(new Set(roofs.map((b) => b.max.y.toFixed(2) + b.max.z.toFixed(2))).size).toBe(4);
  });
});

describe("cars module", () => {
  it("hides every base mesh and restores the exact layer masks", () => {
    const { views, module } = setup();
    const before = views.map((v) => baseMeshes(v).map((m) => m.visible));
    expect(baseMeshes(views[0]!).length).toBeGreaterThan(5);
    for (const view of views) for (const mesh of baseMeshes(view)) expect(mesh.layers.mask).toBe(0);
    module.setEnabled("bodies", false);
    for (const view of views) {
      expect(fxRoot(view).visible).toBe(false);
      for (const mesh of baseMeshes(view)) expect(mesh.layers.mask).toBe(1);
    }
    expect(views.map((v) => baseMeshes(v).map((m) => m.visible))).toEqual(before);
    module.setEnabled("bodies", true);
    for (const mesh of baseMeshes(views[0]!)) expect(mesh.layers.mask).toBe(0);
    module.dispose();
    expect(fxRoot(views[0]!)).toBeUndefined();
    views[0]!.group.traverse((node) => expect(node.layers.mask).toBe(1));
  });

  it("keeps each car within the draw call budget", () => {
    for (const quality of LODS) {
      const { module } = setup(quality);
      module.update(0.016, state());
      for (const car of module.stats().cars) {
        expect(car.meshes).toBeGreaterThan(6);
        expect(car.meshes).toBeLessThanOrEqual(14);
      }
      module.dispose();
    }
  });

  it("drops detail with distance and holds steady around the threshold", () => {
    const { module, camera } = setup();
    const lodAt = (d: number): string => {
      camera.position.set(3, 0.36, -d);
      module.update(0.016, state());
      return module.stats().cars[1]!.lod;
    };
    expect(lodAt(8)).toBe("high");
    expect(lodAt(17)).toBe("high");
    expect(lodAt(20)).toBe("medium");
    expect(lodAt(17)).toBe("medium");
    expect(lodAt(120)).toBe("low");
    expect(lodAt(10)).toBe("high");
  });

  it("never exceeds the preset detail and never adds or removes meshes while driving", () => {
    const { module, camera, views } = setup("medium");
    const count = fxMeshes(views[1]!).length;
    for (const d of [3, 30, 90, 3]) {
      camera.position.set(3, 1, -d);
      module.update(0.016, state());
      expect(module.stats().cars.every((c) => c.lod !== "high")).toBe(true);
      expect(fxMeshes(views[1]!).length).toBe(count);
    }
  });

  it("opens the cabin only for the player's inside cameras", () => {
    const { module, camera, views } = setup();
    camera.position.set(0, 1, 0.15);
    module.update(0.016, state({ cameraMode: "cockpit" }));
    const parts = (name: string): THREE.Mesh[] => fxMeshes(views[0]!).filter((m) => m.userData.part === name && m.parent!.visible);
    expect(module.stats().cars[0]!.interior).toBe(true);
    expect(module.stats().cars[1]!.interior).toBe(false);
    expect(parts("glass")[0]!.visible).toBe(false);
    expect(parts("cockpit")[0]!.visible).toBe(true);
    const cut = parts("paint")[0]!.geometry.drawRange.count;
    expect(cut).toBeLessThan(parts("paint")[0]!.geometry.index!.count);
    camera.position.set(0, 3, -8);
    module.update(0.016, state());
    expect(parts("cockpit")[0]!.visible).toBe(false);
    expect(parts("paint")[0]!.geometry.drawRange.count).toBe(Infinity);
  });

  it("follows paint damage and brake lights from the base car", () => {
    const { module, views } = setup();
    module.update(0.016, state());
    const calm = module.stats().cars[0]!;
    views[0]!.rig.paint.color.offsetHSL(0, 0, -0.1);
    views[0]!.rig.tail.emissiveIntensity = 1.5;
    module.update(0.016, state());
    const hit = module.stats().cars[0]!;
    expect(hit.paint).not.toBe(calm.paint);
    expect(hit.braking).toBe(true);
    expect(hit.tailEmissive).toBeGreaterThan(calm.tailEmissive * 2);
  });

  it("copies wheel spin and steer, with rims facing out on both sides", () => {
    const { module, views } = setup();
    const wheel = views[0]!.rig.wheels[0]!;
    const rim = fxMeshes(views[0]!).find((m) => m.userData.part === "rim" && m.parent!.visible) as THREE.InstancedMesh;
    const read = (i: number): THREE.Matrix4 => {
      const m = new THREE.Matrix4();
      rim.getMatrixAt(i, m);
      return m;
    };
    module.update(0.016, state());
    const rest = read(0);
    wheel.rotation.set(1.1, 0.3, 0);
    module.update(0.016, state());
    expect(read(0).equals(rest)).toBe(false);
    for (let i = 0; i < 4; i++) {
      const m = read(i);
      const outward = new THREE.Vector3(1, 0, 0).transformDirection(m);
      expect(Math.sign(outward.x)).toBe(Math.sign(new THREE.Vector3().setFromMatrixPosition(m).x));
    }
  });

  it("keeps the ghost translucent and out of the shadow pass", () => {
    const { module, ghost } = setup("high", true);
    module.update(0.016, state());
    const meshes = fxMeshes(ghost!).filter((m) => m.userData.part !== "contactShadow");
    expect(meshes.length).toBeGreaterThan(6);
    for (const mesh of meshes) {
      const material = mesh.material as THREE.Material;
      expect(material.transparent).toBe(true);
      expect(material.opacity).toBeLessThan(0.5);
      expect(mesh.castShadow).toBe(false);
    }
    expect(module.stats().cars.at(-1)!.ghost).toBe(true);
  });

  it("tags every mesh, and repairs tags the materials module rewrites", () => {
    const { module, views } = setup();
    const allowed = ["carpaint", "glass", "rubber", "metal", "emissive", "plastic"];
    for (const mesh of fxMeshes(views[0]!)) mesh.userData.surface = mesh.name.includes("trim") ? "trim" : mesh.userData.surface;
    module.update(0.016, state());
    for (const mesh of fxMeshes(views[0]!)) {
      expect(allowed).toContain(mesh.userData.surface);
      expect(mesh.userData.kind).toBe("car");
    }
  });

  it("stays correct when the materials module reapplies over the scene", () => {
    const { module, views, scene, camera } = setup();
    module.update(0.016, state());
    const shapes = fxMeshes(views[0]!).map((m) => m.geometry);
    const features = { pbr: true, imperfections: true, sss: true, bevels: true };
    for (let pass = 0; pass < 3; pass++) {
      applyMaterials(scene, "high", camera, features);
      module.update(0.016, state());
    }
    expect(fxMeshes(views[0]!).map((m) => m.geometry)).toEqual(shapes);
    const paint = fxMeshes(views[0]!).find((m) => m.userData.part === "paint" && m.parent!.visible)!;
    expect(paint.userData.surface).toBe("carpaint");
    expect((paint.material as THREE.MeshStandardMaterial).color.getHex()).toBe(CARS[0]!.paint);
    for (const mesh of baseMeshes(views[0]!)) expect(mesh.layers.mask).toBe(0);
  });

  it("uses varied, repeatable opponent paint and the player's own colour", () => {
    const paints = (): string[] => {
      const { module } = setup();
      module.update(0.016, state());
      return module.stats().cars.map((c) => c.paint);
    };
    const first = paints();
    expect(first).toEqual(paints());
    expect(new Set(first).size).toBe(4);
    expect(first[0]).toBe(`#${new THREE.Color(CARS[0]!.paint).getHexString()}`);
  });

  it("saves toggles and survives bad or blocked storage", () => {
    const { module } = setup();
    module.setEnabled("contactShadow", false);
    module.setEnabled("nonsense", true);
    expect(JSON.parse(store["toronto-fx-cars"]!)).toEqual({ bodies: true, reflections: true, contactShadow: false, layeredPaint: true });
    expect(setup().module.toggles().contactShadow).toBe(false);
    store["toronto-fx-cars"] = "{oops";
    expect(setup().module.toggles()).toEqual({ bodies: true, reflections: true, contactShadow: true, layeredPaint: true });
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });
    const blocked = setup().module;
    blocked.setEnabled("bodies", false);
    expect(blocked.toggles().bodies).toBe(false);
  });

  it("releases shared geometry once, however often it is rebuilt or disposed", () => {
    const base = cacheUsers();
    const { module, views } = setup();
    const users = cacheUsers();
    expect(users).toBeGreaterThan(base);
    module.setQuality("low");
    module.setQuality("high");
    module.attach(views, null);
    expect(cacheUsers()).toBe(users);
    module.dispose();
    module.dispose();
    expect(cacheUsers()).toBe(base);
    expect(module.stats().disposed).toBe(true);
  });
});

/** Just enough telemetry for carMesh.sync. */
const telemetry = (over: Partial<VehicleTelemetry> = {}): VehicleTelemetry => ({
  position: { x: 0, y: 0.36, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 }, brakeLights: false, headlights: true, damage: 0, wheels: [], ...over,
}) as unknown as VehicleTelemetry;

/** Stands in for the reflection map, which needs a real renderer. */
function fakeMap(module: CarsModule, scene: THREE.Scene): THREE.Texture {
  const map = new THREE.Texture();
  vi.spyOn(ReflectionEnv.prototype, "texture", "get").mockReturnValue(map);
  scene.environment = new THREE.Texture();
  module.update(0.016, state());
  return map;
}

describe("cars next to the other streams", () => {
  afterEach(() => vi.restoreAllMocks());
  const part = (view: CarView, name: string): THREE.Mesh => fxMeshes(view).find((m) => m.userData.part === name && m.parent!.visible)!;
  const std = (mesh: THREE.Mesh): THREE.MeshPhysicalMaterial => mesh.material as THREE.MeshPhysicalMaterial;

  it("mirrors its own street map over the scene environment, and reports what is applied", () => {
    const { module, views, scene, camera } = setup();
    const map = fakeMap(module, scene);
    for (const name of ["paint", "glass", "rim"]) {
      expect(std(part(views[0]!, name)).envMap, name).toBe(map);
      expect(std(part(views[0]!, name)).envMapIntensity).toBeGreaterThan(0.5);
    }
    expect(module.stats().env).toMatchObject({ active: true });
    expect(module.stats().env.meshes).toBeGreaterThanOrEqual(CARS.length * 4);
    // The materials module swaps the paint for a fresh copy without a map or finish of ours.
    const before = part(views[0]!, "paint").material;
    applyMaterials(scene, "low", camera, { pbr: true, imperfections: true, sss: true, bevels: true });
    expect(part(views[0]!, "paint").material).not.toBe(before);
    module.update(0.016, state());
    const paint = std(part(views[0]!, "paint"));
    expect(paint.envMap).toBe(map);
    if (paint.isMeshPhysicalMaterial) expect(paint.clearcoat).toBe(1);

    module.setEnabled("reflections", false);
    module.update(0.016, state());
    expect(std(part(views[0]!, "paint")).envMap).toBeNull();
    expect(module.stats().env).toEqual({ active: false, key: "", meshes: 0 });
  });

  it("gives the paint a full clear coat even where the library hands out its low preset", () => {
    const { module, views } = setup("high");
    module.update(0.016, state());
    const paint = std(part(views[0]!, "paint"));
    expect(paint.isMeshPhysicalMaterial).toBe(true);
    expect(paint.clearcoat).toBe(1);
    expect(paint.clearcoatRoughness).toBeLessThan(0.08);
  });

  it("patches a material for the reflection map once, keeping the patch it already had", () => {
    const material = new THREE.MeshPhysicalMaterial();
    const inner = vi.fn();
    material.onBeforeCompile = inner;
    material.customProgramCacheKey = () => "inner";
    const levels = { fill: { value: 0.1 }, base: { value: 0.4 } };
    tameFill(material, levels);
    tameFill(material, levels);
    const shader = { uniforms: {} as Record<string, unknown>, vertexShader: "", fragmentShader: THREE.ShaderLib.physical.fragmentShader };
    material.onBeforeCompile(shader as never, null as never);
    expect(inner).toHaveBeenCalledTimes(1);
    expect(shader.uniforms.uCarFill).toBe(levels.fill);
    expect(shader.fragmentShader.match(/iblIrradiance \*= uCarFill/g)).toHaveLength(1);
    expect(shader.fragmentShader.match(/uniform float uCarFill/g)).toHaveLength(1);
    expect(material.customProgramCacheKey()).toBe("inner|car-fill");
  });

  it("leaves one contact shadow per car, whoever draws it", () => {
    const { module, views, scene } = setup();
    const ours = (): boolean[] => views.map((v) => fxMeshes(v).find((m) => m.userData.part === "contactShadow")!.visible);
    module.update(0.016, state());
    expect(module.stats().contact).toBe("cars");
    expect(ours().every(Boolean)).toBe(true);

    const theirs = createContactShadows(scene);
    theirs.update(true);
    expect(theirs.mesh.count).toBe(CARS.length);
    module.update(0.016, state());
    expect(module.stats().contact).toBe("lighting");
    expect(ours().some(Boolean)).toBe(false);
    expect(theirs.mesh.layers.mask).toBe(1);

    module.setEnabled("contactShadow", false);
    module.update(0.016, state());
    expect(module.stats().contact).toBe("off");
    expect(theirs.mesh.layers.mask).toBe(0);
    expect(ours().some(Boolean)).toBe(false);
    module.setEnabled("bodies", false);
    expect(theirs.mesh.layers.mask).toBe(1);
    module.setEnabled("bodies", true);
    module.setEnabled("contactShadow", true);

    theirs.update(false);
    module.update(0.016, state({ inMenu: true }));
    expect(module.stats().contact).toBe("cars");
    module.setEnabled("contactShadow", false);
    module.dispose();
    expect(theirs.mesh.layers.mask).toBe(1);
    theirs.dispose();
  });

  it("casts only solid shadows after the lighting stream has flagged the scene", () => {
    const { module, views, scene } = setup("high", true);
    module.update(0.016, state({ timeOfDay: "night" }));
    applyShadowFlags(scene);
    const cast = new Set(views.flatMap((v) => fxMeshes(v)).filter((m) => m.castShadow).map((m) => m.userData.part as string));
    expect([...cast].sort()).toEqual(["paint", "tire", "trim"]);
    const eye = new THREE.Layers();
    for (const view of views) for (const mesh of baseMeshes(view)) expect(mesh.layers.test(eye)).toBe(false);
  });

  it("reads braking and headlights from the sync, not from boosted emissives", () => {
    const { module, views, scene } = setup();
    const view = views[0]!;
    const boost = new EmitterBoost();
    boost.attach(scene, null);
    view.sync(telemetry(), 0.016, 1);
    module.update(0.016, state({ timeOfDay: "night" }));
    const calm = module.stats().cars[0]!;
    for (let i = 0; i < 40; i++) {
      boost.update("night", "dry");
      module.update(0.016, state({ timeOfDay: "night" }));
    }
    // The boosted base tail light is well past the old "braking" threshold by now.
    expect(view.rig.tail.emissiveIntensity).toBeGreaterThan(1);
    const later = module.stats().cars[0]!;
    expect(later.braking).toBe(false);
    expect([later.headEmissive, later.tailEmissive]).toEqual([calm.headEmissive, calm.tailEmissive]);
    // What reaches the screen stays bounded and does not compound from frame to frame.
    const tail = std(part(view, "tail"));
    const once = tail.emissiveIntensity;
    boost.update("night", "dry");
    expect(tail.emissiveIntensity).toBeCloseTo(once, 5);
    expect(once).toBeLessThan(4);
    expect(std(part(view, "head")).emissiveIntensity).toBeLessThan(7);

    view.sync(telemetry({ brakeLights: true }), 0.016, 1);
    module.update(0.016, state({ timeOfDay: "night" }));
    expect(module.stats().cars[0]!.braking).toBe(true);
    // Nothing syncs the cars in a replay or the menu, so the last brake light must not stick.
    module.update(0.016, state({ timeOfDay: "night", inReplay: true }));
    expect(module.stats().cars[0]!.braking).toBe(false);
    expect(module.stats().cars[0]!.headEmissive).toBeCloseTo(calm.headEmissive, 5);
    module.update(0.016, state({ timeOfDay: "day", inMenu: true }));
    expect(module.stats().cars[0]!.headEmissive).toBeLessThan(calm.headEmissive);
    boost.dispose();
  });

  it("shows no lamp halos from the driver's seat and lights the instruments there", () => {
    const { module, camera, views } = setup();
    views[0]!.sync(telemetry(), 0.016, 1);
    module.update(0.016, state({ timeOfDay: "night" }));
    const glow = fxMeshes(views[0]!).find((m) => m.userData.part === "glow")!;
    expect(glow.visible).toBe(true);
    camera.position.set(0, 1, 0.15);
    module.update(0.016, state({ timeOfDay: "night", cameraMode: "cockpit" }));
    expect(glow.visible).toBe(false);
    const cockpit = part(views[0]!, "cockpit");
    const uv = cockpit.geometry.getAttribute("uv");
    let lit = 0;
    for (let i = 0; i < uv.count; i++) if (uv.getX(i) > 0.5) lit++;
    expect(lit).toBeGreaterThan(20);
    expect(std(cockpit).emissiveMap).not.toBeNull();
    expect(module.stats().cars[0]!.parts).toContain("instruments");
  });

  it("frees everything it made when a race is rebuilt over the same scene", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const ctx = { THREE, scene, camera, renderer: null, sun: null, hemi: null, city: null, quality: "high" } as unknown as FxContext;
    const users = cacheUsers();
    for (let race = 0; race < 3; race++) {
      const view = createCarView(CARS[race]!, true);
      scene.add(view.group);
      const module = createModule(ctx);
      module.attach([view], null);
      module.update(0.016, state());
      const owned = new Set(fxMeshes(view).map((m) => m.material as THREE.Material));
      let freed = 0;
      for (const material of owned) material.addEventListener("dispose", () => (freed += 1));
      module.dispose();
      expect(freed).toBe(owned.size);
      expect(fxRoot(view)).toBeUndefined();
      scene.remove(view.group);
      expect(cacheUsers()).toBe(users);
    }
    expect(scene.children).toHaveLength(0);
  });
});
