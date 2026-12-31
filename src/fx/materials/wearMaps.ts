import * as THREE from "three";

export interface WearMaps {
  asphalt: THREE.Texture;
  asphaltRough: THREE.Texture;
  damage: THREE.Texture;
  damageOpacity: THREE.Texture;
  ready: boolean;
}

let white: THREE.DataTexture | null = null;
let maps: WearMaps | null = null;
let loading: Promise<WearMaps> | null = null;

function fallback(): THREE.DataTexture {
  if (white) return white;
  white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  white.needsUpdate = true;
  white.userData.shared = true;
  return white;
}

function configure(texture: THREE.Texture, colorSpace: THREE.ColorSpace, anisotropy: number): THREE.Texture {
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = colorSpace;
  texture.anisotropy = anisotropy;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.userData.shared = true;
  return texture;
}

export function wearMaps(): WearMaps {
  if (maps) return maps;
  const blank = fallback();
  maps = {
    asphalt: blank,
    asphaltRough: blank,
    damage: blank,
    damageOpacity: blank,
    ready: false,
  };
  return maps;
}

export function loadWearMaps(anisotropy: number): Promise<WearMaps> {
  const current = wearMaps();
  if (current.ready || typeof document === "undefined") return Promise.resolve(current);
  if (loading) return loading;
  const loader = new THREE.TextureLoader();
  const load = (url: string, colorSpace: THREE.ColorSpace) =>
    new Promise<THREE.Texture>((resolve, reject) => {
      loader.load(
        url,
        (texture) => resolve(configure(texture, colorSpace, anisotropy)),
        undefined,
        () => reject(new Error(url)),
      );
    });
  loading = Promise.all([
    load("/fx/materials/asphalt-color.jpg", THREE.SRGBColorSpace),
    load("/fx/materials/asphalt-rough.jpg", THREE.NoColorSpace),
    load("/fx/materials/damage-color.jpg", THREE.SRGBColorSpace),
    load("/fx/materials/damage-opacity.jpg", THREE.NoColorSpace),
  ])
    .then(([asphalt, asphaltRough, damage, damageOpacity]) => {
      maps = { asphalt, asphaltRough, damage, damageOpacity, ready: true };
      return maps;
    })
    .catch(() => current);
  return loading;
}

export function wearMapBytes(): number {
  const current = wearMaps();
  if (!current.ready) return 0;
  return 1024 * 1024 * 4 * 4;
}

export function disposeWearMaps(): void {
  if (!maps?.ready) return;
  maps.asphalt.dispose();
  maps.asphaltRough.dispose();
  maps.damage.dispose();
  maps.damageOpacity.dispose();
  maps = null;
  loading = null;
}
