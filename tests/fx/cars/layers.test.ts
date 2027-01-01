import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { createModule, type CarsModule } from "../../../src/fx/cars";
import { buildCar } from "../../../src/fx/cars/factory";
import { LAYER, LAYER_SIZE, layerPixels, layerTexture } from "../../../src/fx/cars/layerMaps";
import { CLEAN, FINISHES, finishFor, PaintLayers, SCRATCH, startWear, stepWear, weaveFragment, weaveVertex, type LayerPart, type LayerUniforms } from "../../../src/fx/cars/layers";
import { styleFor } from "../../../src/fx/cars/styles";
import type { FxContext, FxState, Quality } from "../../../src/fx/cars/types";
import { applyMaterials } from "../../../src/fx/materials/apply";
import { createCarView, type CarView } from "../../../src/render/carMesh";
import { CARS } from "../../../src/sim/cars";

const state = (over: Partial<FxState> = {}): FxState => ({
  timeOfDay: "day", weather: "dry", wetness: 0, cameraMode: "chase", speedKmh: 0, inReplay: false, inMenu: false, ...over,
});
const PARTS: LayerPart[] = ["paint", "glass", "trim", "tire", "rim", "decal"];
const open: CarsModule[] = [];
let store: Record<string, string>;

function setup(quality: Quality = "high") {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 3, -6);
  const views: CarView[] = CARS.map((def, i) => createCarView(def, i === 0));
  views.forEach((view, i) => {
    view.group.position.set(i * 3, 0.36, 0);
    scene.add(view.group);
  });
  const ghost = createCarView(CARS[0]!);
  scene.add(ghost.group);
  const module = createModule({ THREE, scene, camera, renderer: null, sun: null, hemi: null, city: null, quality } as unknown as FxContext);
  open.push(module);
  module.attach(views, ghost);
  return { scene, views, ghost, module };
}

function meshes(view: CarView, name: string): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  view.group.traverse((node) => void (node.name === `fx-car-${name}` && (node as THREE.Mesh).isMesh && out.push(node as THREE.Mesh)));
  return out;
}

interface Program { uniforms: Record<string, { value: unknown }>; vertexShader: string; fragmentShader: string }
/** What three.js would hand to the GPU for this material, minus include expansion. */
function compile(material: THREE.Material): Program {
  const lib = THREE.ShaderLib.physical;
  const shader: Program = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
  material.onBeforeCompile(shader as never, null as never);
  return shader;
}

beforeEach(() => {
  store = {};
  vi.stubGlobal("localStorage", { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v) });
});
afterEach(() => {
  while (open.length) open.pop()!.dispose();
  vi.unstubAllGlobals();
});

describe("paint layer parameters", () => {
  it("gives every car a finish with sane limits", () => {
    expect(new Set(CARS.map((car) => finishFor(car.id))).size).toBe(3);
    for (const spec of Object.values(FINISHES)) {
      for (const value of Object.values(spec)) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
    expect(FINISHES.metallic.flake).toBeGreaterThan(FINISHES.pearl.flake);
    expect(FINISHES.solid.flake).toBe(0);
    expect(FINISHES.pearl.pearl).toBe(1);
  });

  it("reaches every hook in the three.js shader for every part", () => {
    const { vertexShader, fragmentShader } = THREE.ShaderLib.physical;
    expect(weaveVertex(vertexShader)).toContain("vCarPos = position;");
    for (const part of PARTS) {
      for (const fine of [true, false]) {
        const out = weaveFragment(fragmentShader, part, fine);
        expect(out).toContain("uniform highp sampler2DArray uCarMaps;");
        expect(out).toContain("vec3 carPlain = diffuseColor.rgb;");
        expect(out).toContain("float carDull");
        expect(out).not.toMatch(/CAR_ROUGH|undefined|NaN/);
        expect(out.includes("#define CAR_FINE")).toBe(fine);
        expect(out.split("{").length, `${part} braces`).toBe(out.split("}").length);
      }
    }
    const paint = weaveFragment(fragmentShader, "paint", true);
    expect(paint).toContain("clearcoatNormal = carTilt(");
    expect(paint).toContain("material.clearcoat *= carBare;");
    expect(paint).toContain("carHair * close");
    // Water, snow and dirt sit on top of the base colour in that order of burial.
    expect(paint.indexOf("carSoil, carDirt)")).toBeLessThan(paint.lastIndexOf("vec3(0.8, 0.84, 0.9), carSnow)"));
  });

  it("keeps every layer map centred, so mipmaps fade it to a flat surface", () => {
    const data = layerPixels();
    const plane = LAYER_SIZE * LAYER_SIZE * 4;
    expect(data.length).toBe(plane * 5);
    const mean = (layer: number, channel: number): number => {
      let sum = 0;
      for (let i = plane * layer + channel; i < plane * (layer + 1); i += 4) sum += data[i]!;
      return sum / (plane / 4) / 255;
    };
    for (const [layer, channel] of [[LAYER.wear, 2], [LAYER.wear, 3], [LAYER.drops, 0], [LAYER.drops, 1], [LAYER.runs, 0], [LAYER.runs, 1], [LAYER.flake, 0], [LAYER.flake, 1]] as const) {
      expect(mean(layer, channel), `layer ${layer} channel ${channel}`).toBeCloseTo(0.5, 1);
    }
    expect(mean(LAYER.wear, 0), "scratches are sparse").toBeLessThan(0.08);
    expect(mean(LAYER.wear, 0), "scratches exist").toBeGreaterThan(0.005);
    expect(mean(LAYER.drops, 2)).toBeGreaterThan(0.2);
    expect(mean(LAYER.runs, 2)).toBeGreaterThan(0.02);
    const texture = layerTexture();
    expect(texture.generateMipmaps).toBe(true);
    expect(texture.wrapS).toBe(THREE.RepeatWrapping);
    texture.dispose();
  });

  it("marks carbon on the race car alone, and the sidewall on every tire", () => {
    for (const def of CARS) {
      const wheel = { radius: def.wheelRadius, width: def.wheelWidth };
      for (const lod of ["low", "medium", "high"] as const) {
        const car = buildCar(styleFor(def.id), lod, wheel);
        const alpha = (name: "trim" | "tire"): number[] => Array.from(car.meshes.get(name)!.getAttribute("color").array).filter((_, i) => i % 4 === 3);
        expect(alpha("trim").some((a) => a < 0.75), `${def.id} ${lod}`).toBe(def.id === "lakeshore-rs");
        const wall = alpha("tire");
        expect(Math.min(...wall)).toBeLessThan(0.05);
        expect(Math.max(...wall)).toBeGreaterThan(0.95);
      }
    }
  });
});

describe("details a close look would catch", () => {
  it("fades flake out before a grain gets smaller than a pixel, so paint never turns to sand", () => {
    const out = weaveFragment(THREE.ShaderLib.physical.fragmentShader, "paint", true);
    const [, full, gone] = /near = 1\.0 - smoothstep\(([\d.]+), ([\d.]+), max\(length\(carDx\), length\(carDy\)\)\)/.exec(out)!.map(Number);
    const grain = 0.62 / LAYER_SIZE;
    expect(full).toBeLessThan(grain);
    expect(gone).toBeLessThan(grain * 2.5);
  });

  it("leaves no panel gap ending in open paint on the hood or the trunk", () => {
    for (const def of CARS) {
      const style = styleFor(def.id);
      const car = buildCar(style, "high", { radius: def.wheelRadius, width: def.wheelWidth });
      const decal = car.meshes.get("decal")!;
      const uv = decal.getAttribute("uv");
      const position = decal.getAttribute("position");
      const normal = decal.getAttribute("normal");
      // Gaps use the lower left quarter of the atlas. On flat panels they should run up to the glass at either end.
      const flat: number[] = [];
      for (let i = 0; i < uv.count; i++) if (uv.getX(i) < 0.5 && uv.getY(i) < 0.5 && uv.getX(i) > 0 && normal.getY(i) > 0.9) flat.push(position.getZ(i));
      const glass = car.meshes.get("glass")!.getAttribute("position");
      let front = -Infinity;
      let back = Infinity;
      for (let i = 0; i < glass.count; i++) {
        if (Math.abs(glass.getX(i)) < 0.55 || glass.getY(i) > 1) continue;
        front = Math.max(front, glass.getZ(i));
        back = Math.min(back, glass.getZ(i));
      }
      expect(Math.min(...flat.filter((z) => z > 0)), `${def.id} hood`).toBeLessThan(front + 0.12);
      if (def.id !== "queen-compact") expect(Math.max(...flat.filter((z) => z < -0.9)), `${def.id} trunk`).toBeGreaterThan(back - 0.12);
    }
  });
});

describe("dirt, rain and snow", () => {
  it("grows dirt with distance only, never past its ceiling", () => {
    const wear = startWear("dry");
    expect(wear).toEqual({ dirt: CLEAN, rain: 0, snow: 0 });
    stepWear(wear, 0, 60, 0, "dry");
    expect(wear.dirt).toBeCloseTo(CLEAN, 6);
    let last = wear.dirt;
    for (let km = 0; km < 8; km++) {
      stepWear(wear, 1000, 20, 180, "dry");
      expect(wear.dirt).toBeGreaterThan(last);
      last = wear.dirt;
    }
    expect(last, "a full race shows").toBeGreaterThan(0.6);
    stepWear(wear, 1e7, 1, 100, "dry");
    expect(wear.dirt).toBeLessThanOrEqual(0.95);
  });

  it("does not care how the distance is cut into frames", () => {
    const fine = startWear("dry");
    const coarse = startWear("dry");
    for (let i = 0; i < 2000; i++) stepWear(fine, 1, 1 / 60, 120, "dry");
    stepWear(coarse, 2000, 2000 / 60, 120, "dry");
    expect(fine.dirt).toBeCloseTo(coarse.dirt, 6);
  });

  it("gets dirtier in rain and snow than on a dry road", () => {
    const after = (weather: FxState["weather"]): number => stepWear(startWear(weather), 2000, 40, 150, weather).dirt;
    expect(after("snow")).toBeGreaterThan(after("dry"));
    expect(after("rain")).toBeGreaterThan(after("snow"));
  });

  it("builds water and snow in their weather and clears them afterwards", () => {
    const wear = startWear("dry");
    for (let i = 0; i < 20; i++) stepWear(wear, 0, 1, 0, "rain");
    expect(wear.rain).toBeGreaterThan(0.95);
    expect(wear.snow).toBe(0);
    for (let i = 0; i < 90; i++) stepWear(wear, 0, 1, 0, "snow");
    expect(wear.snow).toBeGreaterThan(0.95);
    expect(wear.rain).toBeLessThan(0.02);
    for (let i = 0; i < 90; i++) stepWear(wear, 0, 1, 200, "snow");
    expect(wear.snow, "wind thins it").toBeLessThan(0.75);
    for (let i = 0; i < 90; i++) stepWear(wear, 0, 1, 0, "dry");
    expect(wear.snow).toBeLessThan(0.01);
  });
});

describe("layered paint in the cars module", () => {
  const wearOf = (view: CarView): THREE.Vector4 => (compile(meshes(view, "paint").at(0)!.material as THREE.Material).uniforms as unknown as LayerUniforms).uCarWear.value;

  it("puts the layers on paint, glass, trim, tires, rims and decals, each once, and leaves the ghost alone", () => {
    const { module, views, ghost } = setup();
    for (let i = 0; i < 3; i++) module.update(1 / 60, state());
    for (const view of views) {
      for (const part of PARTS) {
        const shader = compile(meshes(view, part)[0]!.material as THREE.Material);
        expect(shader.uniforms.uCarOn, part).toBeDefined();
        expect(shader.fragmentShader.split("uniform float uCarOn;").length, `${part} patched once`).toBe(2);
      }
    }
    for (const mesh of meshes(ghost, "paint")) expect((mesh.material as THREE.Material).userData.fxCarLayers).toBeUndefined();
    expect(module.stats().layers).toEqual({ active: true, meshes: 24, scratches: SCRATCH.full });
  });

  it("follows the materials stream when it swaps the paint", () => {
    const { module, scene, views } = setup();
    module.update(1 / 60, state());
    const before = meshes(views[1]!, "paint")[0]!.material;
    applyMaterials(scene, "high", new THREE.PerspectiveCamera(), { pbr: true, imperfections: true, sss: false, bevels: false });
    module.update(1 / 60, state());
    for (const view of views) {
      const material = meshes(view, "paint")[0]!.material as THREE.Material;
      expect(compile(material).uniforms.uCarOn).toBeDefined();
    }
    expect(before).toBeDefined();
  });

  it("adds no meshes and turns off through one shared switch that is saved", () => {
    const { module, views } = setup();
    module.update(1 / 60, state());
    const on = module.stats();
    const flag = compile(meshes(views[2]!, "paint")[0]!.material as THREE.Material).uniforms.uCarOn!;
    expect(flag.value).toBe(1);
    module.setEnabled("layeredPaint", false);
    module.update(1 / 60, state());
    expect(flag.value).toBe(0);
    expect(module.stats().totals).toEqual(on.totals);
    expect(module.stats().layers.active).toBe(false);
    expect(JSON.parse(store["toronto-fx-cars"]!)).toEqual({ bodies: true, reflections: true, contactShadow: true, layeredPaint: false });
    module.setQuality("medium");
    module.update(1 / 60, state());
    expect(compile(meshes(views[2]!, "paint")[0]!.material as THREE.Material).uniforms.uCarOn!.value, "stays off through a preset change").toBe(0);
    const again = setup();
    expect(again.module.toggles().layeredPaint).toBe(false);
  });

  it("dirties each car by its own distance and ignores resets and the menu", () => {
    const { module, views } = setup();
    module.update(1 / 60, state());
    for (let i = 0; i < 60; i++) {
      views[0]!.group.position.z += 50;
      module.update(1, state({ speedKmh: 180 }));
    }
    const [player, parked] = module.stats().cars;
    expect(player!.wear.dirt).toBeGreaterThan(0.4);
    expect(parked!.wear.dirt).toBeCloseTo(CLEAN, 5);
    expect(wearOf(views[0]!).x).toBeCloseTo(player!.wear.dirt, 6);
    views[1]!.group.position.z += 5000;
    module.update(1, state());
    expect(module.stats().cars[1]!.wear.dirt, "a teleport is not driving").toBeCloseTo(CLEAN, 5);
    views[2]!.group.position.z += 100;
    module.update(1, state({ inMenu: true }));
    expect(module.stats().cars[2]!.wear.dirt).toBeCloseTo(CLEAN, 5);
  });

  it("carries rain and snow to the shader and treats an unknown hour like day", () => {
    const { module, views } = setup();
    module.update(1 / 60, state({ weather: "rain" }));
    expect(wearOf(views[0]!).y).toBeGreaterThan(0.9);
    for (let i = 0; i < 40; i++) module.update(1, state({ weather: "snow" }));
    expect(wearOf(views[0]!).y).toBeLessThan(0.1);
    expect(wearOf(views[0]!).z).toBeGreaterThan(0.8);
    expect(() => module.update(1 / 60, state({ timeOfDay: "morning" as never }))).not.toThrow();
  });

  it("steps its scratches back while the surfaces stream draws its own", () => {
    const { module } = setup();
    vi.stubGlobal("window", { __fx: { surfaces: { toggles: () => ({ paintScratches: true }) } } });
    module.update(1 / 60, state());
    expect(module.stats().layers.scratches).toBe(SCRATCH.shared);
    vi.stubGlobal("window", { __fx: { surfaces: { toggles: () => ({ paintScratches: false }) } } });
    module.update(1 / 60, state());
    expect(module.stats().layers.scratches).toBe(SCRATCH.full);
  });

  it("rolls and steers the wheels from the path in a replay", () => {
    const { module, views } = setup();
    module.update(1 / 60, state());
    const tire = meshes(views[0]!, "tire").find((mesh) => mesh.parent!.visible) as THREE.InstancedMesh;
    const matrix = new THREE.Matrix4();
    const pose = (i: number): number[] => (tire.getMatrixAt(i, matrix), matrix.toArray().slice(0, 11));
    const still = pose(0);
    let yaw = 0;
    for (let i = 0; i < 20; i++) {
      yaw += 0.01;
      views[0]!.group.rotation.set(0, yaw, 0);
      views[0]!.group.position.x += Math.sin(yaw) * 0.5;
      views[0]!.group.position.z += Math.cos(yaw) * 0.5;
      module.update(1 / 60, state({ inReplay: true }));
    }
    const moved = pose(0);
    expect(moved.some((v, k) => Math.abs(v - still[k]!) > 0.05)).toBe(true);
    // The axle of a front wheel turns with the corner, a rear one stays square to the car.
    expect(Math.abs(pose(0)[2]!)).toBeGreaterThan(0.02);
    expect(Math.abs(pose(2)[2]!)).toBeLessThan(1e-6);
    expect(module.stats().cars[0]!.wear.dirt, "a replay does not add dirt").toBeCloseTo(CLEAN, 5);
  });

  it("lights the brake lamps in a replay when the recorded speed drops hard", () => {
    const { module, views } = setup();
    module.update(1 / 60, state());
    let speed = 50;
    const run = (drop: number, seconds: number): boolean => {
      for (let i = 0; i < seconds * 30; i++) {
        speed = Math.max(0, speed - drop / 30);
        views[0]!.group.position.z += speed / 30;
        views[0]!.rig.replaySpeed = speed;
        module.update(1 / 30, state({ inReplay: true }));
      }
      return module.stats().cars[0]!.braking;
    };
    expect(run(0, 3), "steady").toBe(false);
    expect(run(1, 2), "lifting off").toBe(false);
    expect(run(9, 1.5), "braking").toBe(true);
    expect(run(0, 2), "steady again").toBe(false);
  });

  it("keeps the brake lamps dark when poses come slower than frames, the clip loops, or the car reverses", () => {
    const { module, views } = setup();
    module.update(1 / 60, state());
    const { group, rig } = views[0]!;
    let clock = 0;
    let posed = 0;
    const lit = (speed: (t: number) => number, seconds: number): number => {
      let on = 0;
      for (let i = 0; i < seconds * 60; i++) {
        clock += 1 / 60;
        // The game moves a replay from a timer of its own, so some frames see no new pose and others see two.
        while (posed + 0.0345 <= clock) {
          posed += 0.0345;
          rig.replaySpeed = Math.abs(speed(i / 60));
          group.position.z += speed(i / 60) * 0.0345;
        }
        module.update(1 / 60, state({ inReplay: true }));
        on += Number(module.stats().cars[0]!.braking);
      }
      return on;
    };
    expect(lit(() => 50, 5), "steady").toBe(0);
    group.position.z -= 250;
    expect(lit((t) => 5 * t, 3), "looped back to a standing start").toBe(0);
    group.position.z += 60;
    expect(lit((t) => -5 * t, 2), "pulling away backwards").toBe(0);
  });

  it("keeps the ghost at one even opacity although its parts carry marks in vertex alpha", () => {
    for (const quality of ["low", "medium", "high"] as const) {
      const { module, ghost } = setup(quality);
      module.update(1 / 60, state());
      let marked = 0;
      ghost.group.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (!mesh.isMesh || !/^fx-car-(tire|trim)$/.test(mesh.name)) return;
        const material = mesh.material as THREE.Material;
        expect(material.transparent).toBe(true);
        expect(compile(material).fragmentShader, mesh.name).toContain("diffuseColor.a = opacity;");
        expect(material.customProgramCacheKey()).toContain("even-opacity");
        marked += 1;
      });
      expect(marked).toBe(2);
      for (const mesh of meshes(ghost, "tire")) expect((mesh.geometry.getAttribute("color") as THREE.BufferAttribute).itemSize).toBe(4);
    }
  });

  it("pushes rain streaks along by distance, so a change of speed never makes them jump", () => {
    const { module, views } = setup();
    const flow = (): number => (compile(meshes(views[0]!, "paint").find((m) => m.parent!.visible)!.material as THREE.Material).uniforms.uCarFlow as { value: number }).value;
    for (let i = 0; i < 60 * 60; i++) module.update(1 / 60, state({ weather: "rain", speedKmh: 100 }));
    const before = flow();
    module.update(1 / 60, state({ weather: "rain", speedKmh: 200 }));
    const step = (flow() - before + 1) % 1;
    expect(step).toBeGreaterThan(0.005);
    expect(step).toBeLessThan(0.02);
  });

  it("starts clean again on a restart, and a broken frame or a silly value does not stick", () => {
    const { module, views } = setup();
    const wear = () => module.stats().cars[0]!.wear;
    module.update(1 / 60, state());
    module.setWear({ dirt: 0.8 });
    module.restart();
    views[0]!.group.position.z += 300;
    module.update(1 / 60, state());
    expect(wear().dirt).toBeCloseTo(CLEAN, 5);

    views[0]!.group.position.z = NaN;
    module.update(1 / 60, state());
    views[0]!.group.position.z = 0;
    module.update(NaN, state());
    module.update(1 / 60, state());
    module.setWear({ dirt: NaN, rain: 5, snow: -2 });
    expect(wear().dirt).toBeCloseTo(CLEAN, 1);
    expect([wear().rain, wear().snow]).toEqual([1, 0]);
  });

  it("does not count the jump in and out of a replay as driving", () => {
    const { module, views } = setup();
    module.update(1 / 60, state());
    views[0]!.group.position.z += 390;
    module.update(1 / 60, state({ inReplay: true }));
    views[0]!.group.position.z -= 390;
    module.update(1 / 60, state());
    expect(module.stats().cars[0]!.wear.dirt).toBeCloseTo(CLEAN, 5);
  });

  it("gives the parts all cars share the wear of the newest player car after a second attach", () => {
    const { module, views } = setup();
    module.setWear({ dirt: 0.9 });
    module.update(1 / 60, state());
    module.attach([views[3]!, views[1]!], null);
    module.update(1 / 60, state({ weather: "snow" }));
    const uniform = (name: string, key: string) =>
      (compile(meshes(views[3]!, name).find((m) => m.parent!.visible)!.material as THREE.Material).uniforms[key] as { value: THREE.Vector4 }).value.toArray();
    for (const part of ["glass", "trim", "tire", "rim"]) {
      expect(uniform(part, "uCarWear"), part).toEqual(uniform("paint", "uCarWear"));
      expect(uniform(part, "uCarFrame"), part).toEqual(uniform("paint", "uCarFrame"));
    }
    expect(uniform("paint", "uCarWear")[0]).toBeCloseTo(CLEAN, 5);
  });

  it("frees its texture with the module and on every preset change", () => {
    const freed = vi.spyOn(THREE.DataArrayTexture.prototype, "dispose");
    const { module } = setup();
    module.update(1 / 60, state());
    module.setQuality("low");
    expect(freed).toHaveBeenCalledTimes(1);
    module.dispose();
    expect(freed).toHaveBeenCalledTimes(2);
    freed.mockRestore();
  });

  it("drops the fine layers on the low preset", () => {
    for (const quality of ["low", "high"] as const) {
      const layers = new PaintLayers(quality);
      const material = new THREE.MeshPhysicalMaterial();
      layers.apply(material, "paint", layers.uniforms(FINISHES.metallic, { ground: 0.35, front: 1.2, rear: -1.4 }));
      expect(compile(material).fragmentShader.includes("#define CAR_FINE")).toBe(quality === "high");
      layers.dispose();
    }
  });
});
