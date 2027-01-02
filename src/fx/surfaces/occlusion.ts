/**
 * Ground ambient occlusion for contact shade under trees, props, curbs,
 * building bases, and cars. Screen space AO is skipped: only postfx owns the
 * final render, and a depth prepass would add cost without a post slot.
 */

import * as THREE from "three";
import type { SurfacesContext, SurfacesFrameState, SurfacesQuality } from "./types";
import { CITY } from "../../world/cityData";
import { markContactOverlay } from "./overlayGeom";

export const AO_BUDGETS = {
  low: { instances: 320, distance: 70, chunks: 2 },
  medium: { instances: 720, distance: 110, chunks: 3 },
  high: { instances: 1400, distance: 170, chunks: 3 },
} as const;

export const AO_MAX_DARKENING = 0.34;
export const AO_CAR_STRENGTH = 0.32;
export const AO_CAR_CONTACT_SCALE = 1;

export type AoKind = "canopy" | "trunk" | "prop" | "curb" | "wall" | "car";

export interface AoPlacement {
  x: number;
  y: number;
  z: number;
  radius: number;
  strength: number;
  kind: AoKind;
  yaw?: number;
  length?: number;
}

export function aoFalloff(distance: number, radius: number): number {
  if (radius <= 0) return 0;
  const t = Math.min(1, Math.max(0, distance / radius));
  const smooth = t * t * (3 - 2 * t);
  return (1 - smooth) * (1 - smooth);
}

export function aoDistanceFade(distance: number, maxDistance: number): number {
  if (maxDistance <= 0) return 0;
  const start = maxDistance * 0.72;
  if (distance <= start) return 1;
  if (distance >= maxDistance) return 0;
  const t = (distance - start) / (maxDistance - start);
  return 1 - t * t * (3 - 2 * t);
}

export function isWaterObject(object: THREE.Object3D): boolean {
  const kind = String(object.userData.kind ?? "");
  const surface = String(object.userData.surface ?? "");
  return kind === "water" || surface === "water" || object.name === "lake-ontario";
}

function makeFalloffTexture(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size * 2 - 1;
      const v = (y + 0.5) / size * 2 - 1;
      const d = Math.hypot(u, v);
      const fall = aoFalloff(d, 1);
      const i = (y * size + x) * 4;
      const shade = Math.round(fall * 255);
      data[i] = shade;
      data[i + 1] = shade;
      data[i + 2] = shade;
      data[i + 3] = shade;
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.needsUpdate = true;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

const AO_VERT = /* glsl */ `
attribute float aStrength;
attribute float aFade;
varying vec2 vUv;
varying float vStrength;
void main() {
  vUv = uv;
  vStrength = aStrength * aFade;
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const AO_FRAG = /* glsl */ `
uniform sampler2D uFalloff;
uniform vec3 uSkyTint;
uniform float uMaxDark;
varying vec2 vUv;
varying float vStrength;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float d = length(p);
  float fall = 1.0 - smoothstep(0.04, 1.0, d);
  fall *= fall;
  float shade = clamp(fall * vStrength, 0.0, uMaxDark);
  if (shade < 0.012) discard;
  // Multiply the ground by a sky-tinted shade so contact stays coloured.
  vec3 tint = mix(vec3(1.0 - shade), uSkyTint, shade * 0.18);
  gl_FragColor = vec4(tint, 1.0);
}
`;

function classifyMesh(mesh: THREE.Object3D): AoKind | null {
  if (isWaterObject(mesh)) return null;
  const kind = String(mesh.userData.kind ?? "");
  const name = mesh.name.toLowerCase();
  if (kind === "vegetation" || name.includes("tree") || name.includes("foliage")) return "canopy";
  if (kind === "prop" || name.includes("hydrant") || name.includes("bench") || name.includes("barrier")) return "prop";
  return null;
}

function instancePosition(mesh: THREE.InstancedMesh, index: number, target: THREE.Vector3, scale: THREE.Vector3): void {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(index, matrix);
  const quat = new THREE.Quaternion();
  matrix.decompose(target, quat, scale);
  mesh.localToWorld(target);
}

export function collectAoPlacements(
  scene: THREE.Scene,
  budget: number,
  focus?: { x: number; z: number },
): AoPlacement[] {
  const placements: AoPlacement[] = [];
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();

  const sceneBudget = Math.floor(budget * 0.56);
  const sceneCandidates: AoPlacement[] = [];
  scene.traverse((object) => {
    if (isWaterObject(object)) return;
    if (!object.visible) return;
    const name = object.name.toLowerCase();
    if (name.includes("-lod-") || name.includes("-far-") || name.includes("impostor")) return;
    const mesh = object as THREE.Mesh;
    const kind = classifyMesh(object);
    if (!kind) return;

    if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
      const instanced = mesh as THREE.InstancedMesh;
      const count = instanced.count;
      for (let i = 0; i < count; i++) {
        instancePosition(instanced, i, pos, scale);
        if (pos.y < -0.4) continue;
        const s = Math.min(1.8, Math.max(scale.x, scale.z, 0.6));
        if (kind === "canopy") {
          sceneCandidates.push({
            x: pos.x,
            y: 0.10,
            z: pos.z,
            radius: 7.2 * s,
            strength: 0.64,
            kind: "canopy",
          });
          sceneCandidates.push({
            x: pos.x,
            y: 0.102,
            z: pos.z,
            radius: 0.7 * s,
            strength: 0.16,
            kind: "trunk",
          });
        } else if (kind === "prop") {
          sceneCandidates.push({
            x: pos.x,
            y: 0.10,
            z: pos.z,
            radius: 0.7 * s,
            strength: 0.16,
            kind: "prop",
          });
        }
      }
      return;
    }

  });

  if (focus) {
    sceneCandidates.sort((a, b) => {
      const da = (a.x - focus.x) ** 2 + (a.z - focus.z) ** 2;
      const db = (b.x - focus.x) ** 2 + (b.z - focus.z) ** 2;
      return da - db;
    });
  }
  const spaced: AoPlacement[] = [];
  for (const candidate of sceneCandidates) {
    if (spaced.length >= sceneBudget) break;
    const gap = candidate.kind === "canopy" ? 5.5 : candidate.kind === "trunk" ? 1.2 : 1.6;
    const crowded = spaced.some((item) => item.kind === candidate.kind && Math.hypot(item.x - candidate.x, item.z - candidate.z) < gap);
    if (!crowded) spaced.push(candidate);
  }
  placements.push(...spaced);

  addCityContactAo(placements, budget, focus);
  return placements;
}

function nearerFirst(focus?: { x: number; z: number }) {
  return (a: AoPlacement, b: AoPlacement): number => {
    if (!focus) return 0;
    const da = (a.x - focus.x) ** 2 + (a.z - focus.z) ** 2;
    const db = (b.x - focus.x) ** 2 + (b.z - focus.z) ** 2;
    return da - db;
  };
}

function addCityContactAo(placements: AoPlacement[], budget: number, focus?: { x: number; z: number }): void {
  const buildingBudget = Math.floor(budget * 0.28);
  const curbBudget = Math.floor(budget * 0.16);
  const walls: AoPlacement[] = [];
  const curbs: AoPlacement[] = [];

  for (const building of CITY.buildings) {
    const pts = building.pts;
    const count = Math.floor(pts.length / 2);
    if (count < 3 || building.height < 3) continue;
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < count; i++) {
      cx += pts[i * 2]!;
      cz += pts[i * 2 + 1]!;
    }
    cx /= count;
    cz /= count;
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      const x0 = pts[i * 2]!;
      const z0 = pts[i * 2 + 1]!;
      const x1 = pts[j * 2]!;
      const z1 = pts[j * 2 + 1]!;
      const dx = x1 - x0;
      const dz = z1 - z0;
      const length = Math.hypot(dx, dz);
      if (length < 2.5) continue;
      const samples = Math.max(1, Math.min(3, Math.round(length / 8)));
      for (let s = 0; s < samples; s++) {
        const t = (s + 0.5) / samples;
        const mx = x0 + dx * t;
        const mz = z0 + dz * t;
        let ox = mx - cx;
        let oz = mz - cz;
        const olen = Math.hypot(ox, oz) || 1;
        ox /= olen;
        oz /= olen;
        walls.push({
          x: mx + ox * 1.35,
          y: 0.10,
          z: mz + oz * 1.35,
          radius: 1.45,
          strength: 0.36,
          kind: "wall",
        });
      }
    }
  }

  for (const road of CITY.roads) {
    const pts = road.pts;
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const x0 = pts[i]!;
      const z0 = pts[i + 1]!;
      const x1 = pts[i + 2]!;
      const z1 = pts[i + 3]!;
      const dx = x1 - x0;
      const dz = z1 - z0;
      const length = Math.hypot(dx, dz);
      if (length < 4) continue;
      const nx = -dz / length;
      const nz = dx / length;
      // Sit on the road beside the curb. The curb mesh tops out at 0.14 m, so
      // the decal has to clear that face or the near chase crop stays unchanged.
      const half = Math.max(0.6, road.width * 0.5 - 0.92);
      // Overlap neighbouring strips so the chase curb stays a continuous contact line.
      const steps = Math.max(1, Math.round(length / 3.0));
      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps;
        for (const side of [-1, 1]) {
          curbs.push({
            x: x0 + dx * t + nx * half * side,
            y: 0.22,
            z: z0 + dz * t + nz * half * side,
            radius: 2.55,
            strength: 0.58,
            kind: "curb",
            yaw: Math.atan2(-dz, dx),
            length: Math.min(6.4, length / steps + 2.2),
          });
        }
      }
    }
  }

  walls.sort(nearerFirst(focus));
  curbs.sort(nearerFirst(focus));
  let wallCount = 0;
  for (const wall of walls) {
    if (placements.length >= budget || wallCount >= buildingBudget) break;
    placements.push(wall);
    wallCount += 1;
  }
  let curbCount = 0;
  for (const curb of curbs) {
    if (placements.length >= budget || curbCount >= curbBudget) break;
    placements.push(curb);
    curbCount += 1;
  }
}

export interface OcclusionSystem {
  setEnabled(on: boolean): void;
  setQuality(q: SurfacesQuality): void;
  update(dt: number, state: SurfacesFrameState, cameraPos: THREE.Vector3): void;
  resize(w: number, h: number): void;
  dispose(): void;
  stats(): Record<string, number | boolean | string>;
  placements(): AoPlacement[];
}

export function createOcclusionSystem(ctx: SurfacesContext): OcclusionSystem {
  let quality = ctx.quality;
  let enabled = true;
  let built = false;
  let lastChildCount = -1;
  let lastFocusX = Number.POSITIVE_INFINITY;
  let lastFocusZ = Number.POSITIVE_INFINITY;
  let placements: AoPlacement[] = [];
  const falloff = makeFalloffTexture();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uFalloff: { value: falloff },
      uSkyTint: { value: new THREE.Color(0.62, 0.7, 0.82) },
      uMaxDark: { value: AO_MAX_DARKENING },
    },
    vertexShader: AO_VERT,
    fragmentShader: AO_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    // Multiply so contact shade darkens the ground instead of painting a tint.
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.ZeroFactor,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -16,
  });

  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);

  const chunks: THREE.InstancedMesh[] = [];
  const dummy = new THREE.Object3D();
  const carMaterial = material.clone();
  carMaterial.uniforms = material.uniforms;
  carMaterial.fragmentShader = AO_FRAG.replace(
    "float fall = 1.0 - smoothstep(0.04, 1.0, d);\n  fall *= fall;",
    "float fall = 1.0 - smoothstep(0.55, 1.0, d);\n  fall *= fall;",
  );
  carMaterial.needsUpdate = true;
  const carMesh = new THREE.InstancedMesh(geometry, carMaterial, 12);
  carMesh.name = "surfaces-ao-cars";
  carMesh.frustumCulled = false;
  carMesh.renderOrder = 117;
  markContactOverlay(carMesh);
  carMesh.count = 0;
  const carStrength = new THREE.InstancedBufferAttribute(new Float32Array(12), 1);
  const carFade = new THREE.InstancedBufferAttribute(new Float32Array(12).fill(1), 1);
  carMesh.geometry = geometry.clone();
  carMesh.geometry.setAttribute("aStrength", carStrength);
  carMesh.geometry.setAttribute("aFade", carFade);
  ctx.scene.add(carMesh);

  const rebuild = (focus?: { x: number; z: number }): void => {
    for (const chunk of chunks) {
      ctx.scene.remove(chunk);
      chunk.geometry.dispose();
    }
    chunks.length = 0;
    const budget = AO_BUDGETS[quality];
    placements = collectAoPlacements(ctx.scene, budget.instances, focus);
    const chunkCount = Math.max(1, budget.chunks);
    const perChunk = Math.max(1, Math.ceil(placements.length / chunkCount));
    for (let c = 0; c < chunkCount; c++) {
      const slice = placements.slice(c * perChunk, (c + 1) * perChunk);
      if (slice.length === 0) continue;
      const geom = geometry.clone();
      const strength = new Float32Array(slice.length);
      const fade = new Float32Array(slice.length).fill(1);
      const mesh = new THREE.InstancedMesh(geom, material, slice.length);
      mesh.name = `surfaces-ao-chunk-${c}`;
      // Instance bounds stay at the origin unless recomputed, and the race
      // starts far from (0, 0), so culling would hide every ground decal.
      mesh.frustumCulled = false;
      markContactOverlay(mesh);
      // Draw after wet, polish, and roughness so later overlays do not cover contact shade.
      mesh.renderOrder = 116;
      slice.forEach((item, index) => {
        dummy.position.set(item.x, item.y, item.z);
        dummy.rotation.set(0, item.yaw ?? 0, 0);
        const length = item.length ?? item.radius * 2;
        dummy.scale.set(item.kind === "wall" || item.kind === "curb" ? length : item.radius * 2, 1, item.radius * 2);
        dummy.updateMatrix();
        mesh.setMatrixAt(index, dummy.matrix);
        strength[index] = item.strength;
      });
      geom.setAttribute("aStrength", new THREE.InstancedBufferAttribute(strength, 1));
      geom.setAttribute("aFade", new THREE.InstancedBufferAttribute(fade, 1));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      ctx.scene.add(mesh);
      chunks.push(mesh);
    }
    built = true;
  };

  const contactActive = (): boolean => {
    const contact = ctx.scene.getObjectByName("car-contact-shadows");
    return Boolean(contact && contact.visible);
  };

  return {
    setEnabled(on: boolean) {
      enabled = on;
      for (const chunk of chunks) chunk.visible = on;
      carMesh.visible = on;
    },

    setQuality(q: SurfacesQuality) {
      quality = q;
      built = false;
    },

    update(_dt: number, state: SurfacesFrameState, cameraPos: THREE.Vector3) {
      const moved = Math.hypot(cameraPos.x - lastFocusX, cameraPos.z - lastFocusZ);
      if (!built || ctx.scene.children.length !== lastChildCount || moved > 28) {
        rebuild({ x: cameraPos.x, z: cameraPos.z });
        lastChildCount = ctx.scene.children.length;
        lastFocusX = cameraPos.x;
        lastFocusZ = cameraPos.z;
      }
      const budget = AO_BUDGETS[quality];
      const sky = state.timeOfDay === "night"
        ? new THREE.Color(0.18, 0.22, 0.32)
        : state.timeOfDay === "dusk"
          ? new THREE.Color(0.55, 0.48, 0.52)
          : new THREE.Color(0.62, 0.7, 0.82);
      (material.uniforms.uSkyTint!.value as THREE.Color).copy(sky);

      for (const chunk of chunks) {
        chunk.visible = enabled && !state.inMenu;
        const fadeAttr = chunk.geometry.getAttribute("aFade") as THREE.InstancedBufferAttribute;
        for (let i = 0; i < chunk.count; i++) {
          dummy.matrix.fromArray(chunk.instanceMatrix.array, i * 16);
          dummy.position.setFromMatrixPosition(dummy.matrix);
          const dist = dummy.position.distanceTo(cameraPos);
          fadeAttr.setX(i, aoDistanceFade(dist, budget.distance));
        }
        fadeAttr.needsUpdate = true;
      }

      const lightingContact = contactActive();
      let carCount = 0;
      if (enabled && !state.inMenu) {
        for (const child of ctx.scene.children) {
          if (child.userData.kind !== "car" || !child.visible || carCount >= 12) continue;
          dummy.position.set(child.position.x, 0.15, child.position.z);
          dummy.rotation.set(0, child.rotation.y, 0);
          // Reach past the body so chase view sees a contact ring, not a hidden patch.
          dummy.scale.set(13.4, 1, 8.6);
          dummy.updateMatrix();
          carMesh.setMatrixAt(carCount, dummy.matrix);
          carStrength.setX(carCount, lightingContact ? AO_CAR_STRENGTH * AO_CAR_CONTACT_SCALE : AO_CAR_STRENGTH);
          carFade.setX(carCount, aoDistanceFade(dummy.position.distanceTo(cameraPos), budget.distance));
          carCount += 1;
        }
      }
      carMesh.count = carCount;
      carMesh.visible = enabled && carCount > 0;
      carMesh.instanceMatrix.needsUpdate = true;
      carStrength.needsUpdate = true;
      carFade.needsUpdate = true;
    },

    resize() {
      // AO decals live in world space.
    },

    dispose() {
      for (const chunk of chunks) {
        ctx.scene.remove(chunk);
        chunk.geometry.dispose();
      }
      chunks.length = 0;
      ctx.scene.remove(carMesh);
      carMesh.geometry.dispose();
      geometry.dispose();
      material.dispose();
      carMaterial.dispose();
      falloff.dispose();
    },

    stats() {
      return {
        enabled,
        quality,
        instances: placements.length,
        chunks: chunks.length,
        cars: carMesh.count,
        maxDarkening: AO_MAX_DARKENING,
        contactAware: true,
      };
    },

    placements() {
      return placements.slice();
    },
  };
}
