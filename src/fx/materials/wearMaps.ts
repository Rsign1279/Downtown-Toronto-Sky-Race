import * as THREE from "three";
import { bakeRoadGrain, bakeRoadIron, roadTexture, roadWearPixels } from "./roadWear";

/** Asphalt wear packed into three textures, so the road stays well inside 16 texture units. */
export interface WearMaps {
  grain: THREE.Texture;
  wear: THREE.Texture;
  iron: THREE.Texture;
  ready: boolean;
}

let blank: THREE.DataTexture | null = null;
let maps: WearMaps | null = null;

/** Middle grey reads as flat, crack free asphalt. */
function fallback(): THREE.DataTexture {
  if (blank) return blank;
  blank = new THREE.DataTexture(new Uint8Array([128, 128, 128, 128]), 1, 1);
  blank.needsUpdate = true;
  blank.userData.shared = true;
  return blank;
}

export function wearMaps(): WearMaps {
  if (maps) return maps;
  const flat = fallback();
  maps = { grain: flat, wear: flat, iron: flat, ready: false };
  return maps;
}

/** Bakes the road textures on first use. Later calls only adjust filtering. */
export function ensureWearMaps(anisotropy: number): WearMaps {
  const current = wearMaps();
  if (typeof document === "undefined") return current;
  if (current.ready) {
    for (const texture of [current.grain, current.wear, current.iron]) {
      if (texture.anisotropy === anisotropy) continue;
      texture.anisotropy = anisotropy;
      texture.needsUpdate = true;
    }
    return current;
  }
  maps = {
    grain: roadTexture(bakeRoadGrain(), anisotropy),
    wear: roadTexture(roadWearPixels(), anisotropy),
    iron: roadTexture(bakeRoadIron(), anisotropy),
    ready: true,
  };
  return maps;
}

export function wearMapBytes(): number {
  const current = wearMaps();
  if (!current.ready) return 0;
  return [current.grain, current.wear, current.iron].reduce((sum, texture) => {
    const { width, height } = texture.image as { width: number; height: number };
    return sum + Math.round((width * height * 4 * 4) / 3);
  }, 0);
}

export function disposeWearMaps(): void {
  if (!maps?.ready) return;
  maps.grain.dispose();
  maps.wear.dispose();
  maps.iron.dispose();
  maps = null;
}
