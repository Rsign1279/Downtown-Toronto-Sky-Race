import * as THREE from "three";
import { adapter } from "./materialsAdapter";
import { decalAtlas, glowTexture, scratchTexture } from "./textures";
import type { Quality } from "./types";

/** Emission levels for lamp parts, looked up through uv.x so one draw call can hold dim and bright pieces. */
function rampTexture(): THREE.DataTexture {
  const data = new Uint8Array(32 * 4);
  for (let i = 0; i < 32; i++) data.fill(Math.round((i / 31) * 255), i * 4, i * 4 + 3).fill(255, i * 4 + 3, i * 4 + 4);
  const texture = new THREE.DataTexture(data, 32, 1, THREE.RGBAFormat);
  texture.needsUpdate = true;
  return texture;
}

/** Dark plastic tone in linear space. Vertex colours scale it, and it stays inside the library's trim range. */
const TRIM = new THREE.Color(0.17, 0.17, 0.175);

/** Materials every car in the scene can share. All are private copies of materials library surfaces. */
export class SharedMaterials {
  readonly trim: THREE.MeshStandardMaterial;
  readonly glass: THREE.MeshStandardMaterial;
  readonly metal: THREE.MeshStandardMaterial;
  readonly tire: THREE.MeshStandardMaterial;
  readonly rim: THREE.MeshStandardMaterial;
  readonly brake: THREE.MeshStandardMaterial;
  readonly cockpit: THREE.MeshStandardMaterial;
  readonly damage: THREE.MeshStandardMaterial;
  readonly ramp = rampTexture();
  readonly glowMap = glowTexture();
  private readonly scratches = scratchTexture();

  constructor(quality: Quality) {
    const part = { quality, vertexColors: true };
    this.trim = adapter.part("trim", { ...part, color: TRIM, roughness: 0.42 });
    this.cockpit = adapter.part("trim", { ...part, color: TRIM, roughness: 0.74 });
    // Gauges read their level from uv.x. Dim and blue enough that post-processing does not take them for lamps.
    this.cockpit.emissive.setRGB(0.42, 0.62, 0.78);
    this.cockpit.emissiveMap = this.ramp;
    this.cockpit.emissiveIntensity = 0.3;
    this.glass = adapter.part("glass", { ...part, color: 0x1c2529, opacity: 0.66 });
    this.glass.depthWrite = false;
    this.metal = adapter.part("metal", { ...part, color: 0xe4e7ea, roughness: 0.18 });
    this.rim = adapter.part("metal", { ...part, color: 0xb4b8bd, roughness: 0.27 });
    this.brake = adapter.part("metal", { ...part, color: 0xffffff, roughness: 0.42 });
    this.tire = adapter.part("rubber", { ...part, color: 0x18191b });
    this.damage = adapter.part("trim", { quality, color: 0xffffff, roughness: 0.8 });
    this.damage.map = this.scratches;
    overlay(this.damage, -2);
    this.damage.depthWrite = false;
  }

  dispose(): void {
    for (const m of [this.trim, this.glass, this.metal, this.tire, this.rim, this.brake, this.cockpit, this.damage]) m.dispose();
    this.ramp.dispose();
    this.glowMap.dispose();
    this.scratches.dispose();
  }
}

function overlay(material: THREE.MeshStandardMaterial, factor: number): void {
  material.transparent = true;
  material.polygonOffset = true;
  material.polygonOffsetFactor = factor;
  material.polygonOffsetUnits = factor;
}

export interface CarMaterials {
  paint: THREE.MeshStandardMaterial;
  decal: THREE.MeshStandardMaterial;
  head: THREE.MeshStandardMaterial;
  tail: THREE.MeshStandardMaterial;
}

export function carMaterials(shared: SharedMaterials, quality: Quality, index: number, color: THREE.Color, accent: number): CarMaterials {
  const paint = adapter.part("carpaint", { color, quality });
  const accentHex = `#${accent.toString(16).padStart(6, "0")}`;
  const light = new THREE.Color(accent).getHSL({ h: 0, s: 0, l: 0 }).l > 0.45;
  const number = [27, 8, 51, 16, 73, 34, 62, 19][index % 8]!;
  const map = decalAtlas(String(number), `SKY ${String(number * 13 + 7).padStart(3, "0")}`, accentHex, light ? "#15171b" : "#eceeef");
  const decal = adapter.part("trim", { quality, color: map ? 0xffffff : accent, roughness: 0.3 });
  decal.map = map;
  overlay(decal, -3);
  const head = adapter.part("emissive", { quality, color: 0xb9bec4, roughness: 0.2, emissive: 0xf3f7ff, emissiveIntensity: 0.5 });
  const tail = adapter.part("emissive", { quality, color: 0x4a0508, roughness: 0.25, emissive: 0xff140c, emissiveIntensity: 0.3 });
  head.emissiveMap = shared.ramp;
  tail.emissiveMap = shared.ramp;
  return { paint, decal, head, tail };
}

export function disposeCarMaterials(m: CarMaterials): void {
  m.decal.map?.dispose();
  for (const item of [m.paint, m.decal, m.head, m.tail]) item.dispose();
}
