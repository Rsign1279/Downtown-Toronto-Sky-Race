import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { applyMaterials, syncLiveMaterials } from "../../../src/fx/materials/apply";
import { inferSurface } from "../../../src/fx/materials/infer";
import { createModule } from "../../../src/fx/materials/index";

function fakeRenderer(): THREE.WebGLRenderer {
  return {
    capabilities: { getMaxAnisotropy: () => 8 },
  } as unknown as THREE.WebGLRenderer;
}

describe("materials apply pass", () => {
  it("leaves the wet road reflector shader intact during live updates", () => {
    const shader = new THREE.ShaderMaterial();
    const reflector = new THREE.Mesh(new THREE.PlaneGeometry(), shader);
    reflector.userData.surface = "asphalt";
    syncLiveMaterials(reflector, 0.5, 0, 0, 1);
    expect(reflector.material).toBe(shader);
  });

  it("infers surfaces for untagged city meshes and skips water", () => {
    const road = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshStandardMaterial());
    road.name = "roads";
    const lake = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshStandardMaterial());
    lake.name = "lake-ontario";
    const slip = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshStandardMaterial({ color: 0x1d4f73, roughness: 0.28, metalness: 0.18 }),
    );
    const lamp = new THREE.Mesh(
      new THREE.SphereGeometry(0.2),
      new THREE.MeshStandardMaterial({ color: 0xffe6b0, emissive: 0xffd27a, emissiveIntensity: 0.08 }),
    );
    const plain = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xc5c0b4 }));
    expect(inferSurface(road)).toBe("asphalt");
    expect(inferSurface(lake)).toBe("skip");
    expect(inferSurface(slip)).toBe("skip");
    expect(inferSurface(lamp)).toBe("emissive");
    expect(inferSurface(plain)).not.toBe("emissive");
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshStandardMaterial({ color: 0x6d675c }));
    const city = new THREE.Group();
    city.name = "toronto";
    city.add(ground);
    expect(inferSurface(ground)).toBe("grass");
  });

  it("upgrades tagged meshes and leaves water materials in place", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const roadMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.88 });
    const road = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), roadMat);
    road.name = "roads";
    road.userData.surface = "asphalt";
    const waterMat = new THREE.MeshStandardMaterial({ color: 0x1d4f73 });
    const water = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), waterMat);
    water.name = "lake-ontario";
    water.userData.surface = "water";
    scene.add(road, water);
    const stats = applyMaterials(scene, "high", camera, { pbr: true, imperfections: true, sss: true, bevels: true });
    expect(stats.upgraded).toBeGreaterThan(0);
    expect(stats.skippedWater).toBe(1);
    expect(water.material).toBe(waterMat);
    expect((road.material as THREE.MeshStandardMaterial).userData.fxSurface).toBe("asphalt");
  });

  it("keeps building facades as facades after a second apply", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true });
    material.userData.windows = true;
    const building = new THREE.Mesh(new THREE.BoxGeometry(4, 8, 4), material);
    building.name = "buildings-0,0,glass";
    scene.add(building);
    applyMaterials(scene, "high", camera, { pbr: true, imperfections: true, sss: true, bevels: false });
    applyMaterials(scene, "high", camera, { pbr: true, imperfections: true, sss: true, bevels: false });
    expect(building.userData.fxFacade).toBe(true);
    expect((building.material as THREE.MeshStandardMaterial).transparent).toBe(false);
    expect((building.material as THREE.MeshStandardMaterial).userData.windows).toBe(true);
  });

  it("upgrades a mesh added after the first apply", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const sun = new THREE.DirectionalLight();
    const hemi = new THREE.HemisphereLight();
    const module = createModule({
      THREE,
      scene,
      camera,
      renderer: fakeRenderer(),
      sun,
      hemi,
      city: null,
      quality: "medium",
    });
    const late = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: 0x8a7355, roughness: 0.8 }),
    );
    late.name = "late-prop";
    late.userData.surface = "concrete";
    scene.add(late);
    module.update(0.016, {
      timeOfDay: "day",
      weather: "dry",
      wetness: 0,
      cameraMode: "chase",
      speedKmh: 0,
      inReplay: false,
      inMenu: true,
    });
    expect((late.material as THREE.MeshStandardMaterial).userData.fxSurface).toBe("concrete");
    module.dispose();
  });

  it("exposes the FxModule contract and feature toggles", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const sun = new THREE.DirectionalLight();
    const hemi = new THREE.HemisphereLight();
    const module = createModule({
      THREE,
      scene,
      camera,
      renderer: fakeRenderer(),
      sun,
      hemi,
      city: null,
      quality: "medium",
    });
    expect(module.id).toBe("materials");
    expect(module.features.map((feature) => feature.id)).toEqual(["pbr", "imperfections", "sss", "bevels"]);
    module.setEnabled("sss", false);
    module.setQuality("low");
    module.update(0.016, {
      timeOfDay: "day",
      weather: "dry",
      wetness: 0,
      cameraMode: "chase",
      speedKmh: 0,
      inReplay: false,
      inMenu: true,
    });
    module.resize(800, 600);
    module.dispose();
  });
});
