import * as THREE from "three";
import { createFacadeMaterial, type GlassTint } from "../facades";
import { packTint } from "../geom";
import type { FacadeKind, SkylineQuality } from "../types";

export interface SkinLook {
  kind: FacadeKind;
  /** Wall or glass colour. */
  color: number;
  /** 1 to 254. Picks panel proportions the same way it does for ordinary towers. */
  style: number;
  tint?: GlassTint;
  floorH?: number;
  /** Height of one floor line, so painted slabs meet modelled balconies and bands. */
  floorBase?: number;
  /** Whole bays per side, x faces then z faces, so windows sit between modelled piers. */
  bays?: [number, number];
  /** Length of the outline in metres, for round shafts whose u runs once around. */
  around?: number;
}

/**
 * Gives a landmark the same windows, slabs and night lights as the towers around it.
 * Call before the mesh moves into the scene. Width comes from the geometry itself.
 */
export function skinShaft(mesh: THREE.Mesh, look: SkinLook, quality: SkylineQuality): THREE.Mesh {
  const geometry = mesh.geometry;
  const material = look.kind === "glass" ? createFacadeMaterial("glass", quality, look.tint ?? "blue") : createFacadeMaterial(look.kind, quality);
  if (look.floorH) material.userData.floorH = look.floorH;
  material.userData.floorBase = look.floorBase ?? 0;
  const bayW = material.userData.bayW ?? 2;

  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const uv = geometry.getAttribute("uv");
  geometry.computeBoundingBox();
  const size = geometry.boundingBox!.getSize(new THREE.Vector3());
  const color = new THREE.Color(look.color);
  const tints = new Uint8Array(position.count * 4);
  const coords = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    const nx = normal.getX(i);
    const nz = normal.getZ(i);
    const len = Math.hypot(nx, nz) || 1;
    let u = (position.getZ(i) * nx - position.getX(i) * nz) / len;
    if (look.around) u = uv.getX(i) * look.around;
    else if (look.bays) {
      const acrossX = Math.abs(nz) >= Math.abs(nx);
      const span = acrossX ? size.x : size.z;
      u = ((u + span * 0.5) / span) * (acrossX ? look.bays[0] : look.bays[1]) * bayW;
    }
    coords[i * 2] = u;
    coords[i * 2 + 1] = position.getY(i);
    tints.set([packTint(color.r), packTint(color.g), packTint(color.b), look.style], i * 4);
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(coords, 2));
  geometry.setAttribute("aTint", new THREE.BufferAttribute(tints, 4, true));
  mesh.material = material;
  return mesh;
}
