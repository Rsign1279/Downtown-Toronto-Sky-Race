import * as THREE from "three";
import { lodUrl, type HeroLod } from "./lod";

export interface HeroGltf {
  scene: THREE.Object3D;
}

export type HeroGltfLoader = (url: string) => Promise<HeroGltf>;

export interface HeroKit {
  lods: [THREE.Object3D, THREE.Object3D, THREE.Object3D];
  triangles: [number, number, number];
}

let injectedLoader: HeroGltfLoader | null = null;
let renderer: THREE.WebGLRenderer | null = null;

export function setHeroCarGltfLoader(loader: HeroGltfLoader | null): void {
  injectedLoader = loader;
}

export function setHeroCarRenderer(next: THREE.WebGLRenderer | null): void {
  renderer = next;
}

export function triangleCount(root: THREE.Object3D): number {
  let total = 0;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const index = mesh.geometry.getIndex();
    const count = index ? index.count : mesh.geometry.getAttribute("position")?.count ?? 0;
    total += count / 3;
  });
  return total;
}

async function createBrowserLoader(): Promise<HeroGltfLoader> {
  const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
  const { KTX2Loader } = await import("three/addons/loaders/KTX2Loader.js");
  const { DRACOLoader } = await import("three/addons/loaders/DRACOLoader.js");
  const { MeshoptDecoder } = await import("three/addons/libs/meshopt_decoder.module.js");

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);

  const ktx2 = new KTX2Loader();
  ktx2.setTranscoderPath("/fx/dressing/basis/");
  if (renderer) ktx2.detectSupport(renderer);
  loader.setKTX2Loader(ktx2);

  const draco = new DRACOLoader();
  draco.setDecoderPath("/models/herocar/draco/");
  draco.preload();
  loader.setDRACOLoader(draco);

  return async (url: string) => {
    const gltf = await loader.loadAsync(url);
    return { scene: gltf.scene };
  };
}

function canLoadInThisRuntime(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

export async function loadHeroKit(): Promise<HeroKit | null> {
  try {
    const load = injectedLoader ?? (canLoadInThisRuntime() ? await createBrowserLoader() : null);
    if (!load) return null;
    const loaded: Array<THREE.Object3D | null> = [null, null, null];
    for (const lod of [0, 1, 2] as HeroLod[]) {
      try {
        const gltf = await load(lodUrl(lod));
        loaded[lod] = gltf.scene;
      } catch {
        loaded[lod] = null;
      }
    }
    const lod0 = loaded[0];
    if (!lod0) return null;
    const lod1 = loaded[1] ?? lod0;
    const lod2 = loaded[2] ?? lod1;
    return {
      lods: [lod0, lod1, lod2],
      triangles: [triangleCount(lod0), triangleCount(lod1), triangleCount(lod2)],
    };
  } catch {
    return null;
  }
}
