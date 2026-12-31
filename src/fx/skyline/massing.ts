import * as THREE from "three";
import {
  SKYLINE,
  coreBuildings,
  extraBuildings,
  facadeColor,
  facadeKindFor,
  heroSkip,
  nearCircuit,
  recoveredHeight,
} from "./data";
import { createFacadeMaterial, setFacadeNight } from "./facades";
import { MeshAccum, meshFrom, openRing, ringArea, ringCentroid, tag } from "./geom";
import { buildUrbanGround } from "./ground";
import type { FacadeKind, SkylineQuality, TimeOfDay } from "./types";

const CHUNK_NEAR = 1500;

export interface MassingBuild {
  group: THREE.Group;
  materials: THREE.MeshStandardMaterial[];
  stats: { buildings: number; nearDetail: number };
}

interface MassingItem {
  id: number;
  kind: string;
  height: number;
  pts: number[];
  name?: string;
  lod?: string;
  minHeight?: number;
}

function colorFrom(rgb: [number, number, number]): THREE.Color {
  return new THREE.Color(rgb[0], rgb[1], rgb[2]);
}

function addBalconies(accum: MeshAccum, pts: number[], height: number, color: THREE.Color): void {
  const ring = openRing(pts);
  if (ring.length < 3 || height < 16) return;
  const floors = Math.min(14, Math.floor(height / 3.05));
  for (let floor = 2; floor < floors; floor += 3) {
    const y = floor * 3.05;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 6) continue;
      const nx = (-dz / len) * 0.55;
      const nz = (dx / len) * 0.55;
      accum.quad(b[0] + nx, y, b[1] + nz, a[0] + nx, y, a[1] + nz, a[0] + nx, y + 0.12, a[1] + nz, b[0] + nx, y + 0.12, b[1] + nz, color);
    }
  }
}

function extrudeSpan(
  accum: MeshAccum,
  pts: number[],
  y0: number,
  y1: number,
  wall: THREE.Color,
  roof: THREE.Color,
  capBottom: boolean,
): void {
  const ring = openRing(pts);
  if (ring.length < 3 || y1 - y0 < 0.4) return;
  if (ringArea(ring) < 0) ring.reverse();
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    accum.quad(b[0], y0, b[1], a[0], y0, a[1], a[0], y1, a[1], b[0], y1, b[1], wall);
  }
  const shape = ring.map(([x, z]) => new THREE.Vector2(x, z));
  const faces = THREE.ShapeUtils.triangulateShape(shape, []);
  for (const face of faces) {
    const a = ring[face[0]!]!;
    const b = ring[face[1]!]!;
    const c = ring[face[2]!]!;
    accum.tri(a[0], y1, a[1], c[0], y1, c[1], b[0], y1, b[1], roof);
    if (capBottom) accum.tri(a[0], y0, a[1], b[0], y0, b[1], c[0], y0, c[1], roof);
  }
}

function extrudeTower(
  accum: MeshAccum,
  pts: number[],
  y0: number,
  height: number,
  wall: THREE.Color,
  roof: THREE.Color,
  id: number,
  kind: string,
): void {
  if (height - y0 < 28) {
    extrudeSpan(accum, pts, y0, height, wall, roof, y0 > 0.4);
    return;
  }
  const setbackAt = y0 + (height - y0) * (kind === "condo" ? 0.78 : 0.7);
  const crown = 3.2 + (id % 3) * 0.6;
  extrudeSpan(accum, pts, y0, setbackAt, wall, roof, y0 > 0.4);
  const inset = expandFootprint(pts, -(1.3 + (id % 3) * 0.25));
  extrudeSpan(accum, inset, setbackAt, height - crown, wall, roof, false);
  const tip = expandFootprint(inset, -1.1);
  extrudeSpan(accum, tip, height - crown, height, wall, roof, false);
  const ring = openRing(tip);
  if (ring.length >= 3) {
    const center = ringCentroid(ring);
    const pent = 2.4 + (id % 3) * 0.5;
    accum.quad(center.x - 3.2, height + pent, center.z + 2.4, center.x + 3.2, height + pent, center.z + 2.4, center.x + 3.2, height + pent, center.z - 2.4, center.x - 3.2, height + pent, center.z - 2.4, roof);
    accum.quad(center.x - 3.2, height, center.z + 2.4, center.x + 3.2, height, center.z + 2.4, center.x + 3.2, height + pent, center.z + 2.4, center.x - 3.2, height + pent, center.z + 2.4, wall);
  }
}

function expandFootprint(pts: number[], meters: number): number[] {
  const ring = openRing(pts);
  if (ring.length < 3) return pts;
  if (ringArea(ring) < 0) ring.reverse();
  const out: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const prev = ring[(i + ring.length - 1) % ring.length]!;
    const cur = ring[i]!;
    const next = ring[(i + 1) % ring.length]!;
    const e1x = cur[0] - prev[0];
    const e1z = cur[1] - prev[1];
    const e2x = next[0] - cur[0];
    const e2z = next[1] - cur[1];
    const l1 = Math.hypot(e1x, e1z) || 1;
    const l2 = Math.hypot(e2x, e2z) || 1;
    let nx = e1z / l1 + e2z / l2;
    let nz = -e1x / l1 - e2x / l2;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl;
    nz /= nl;
    out.push(cur[0] + nx * meters, cur[1] + nz * meters);
  }
  return out;
}

function readSkylineParts(): MassingItem[] {
  const list = (SKYLINE as any).parts;
  if (!Array.isArray(list)) return [];
  const parts: MassingItem[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const part = entry as Record<string, unknown>;
    const pts = part.pts;
    if (!Array.isArray(pts) || pts.length < 6) continue;
    const storedHeight = typeof part.height === "number" ? part.height : Number(part.height);
    if (!Number.isFinite(storedHeight)) continue;
    const id = typeof part.id === "number" ? part.id : Number(part.id) || 0;
    const kind = typeof part.kind === "string" ? part.kind : "yes";
    const minHeight = typeof part.minHeight === "number" ? part.minHeight : Number(part.minHeight ?? 0);
    const numericPts = pts.map((value) => Number(value));
    const height = recoveredHeight({ id, kind, height: storedHeight, pts: numericPts });
    const item: MassingItem = {
      id,
      kind,
      height,
      pts: numericPts,
      minHeight: Number.isFinite(minHeight) ? minHeight : 0,
    };
    if (typeof part.name === "string") item.name = part.name;
    if (typeof part.lod === "string") item.lod = part.lod;
    parts.push(item);
  }
  return parts;
}

export function buildMassing(quality: SkylineQuality, includeCore: boolean, compact = false): MassingBuild {
  const chunkSize = compact ? 500 : CHUNK_NEAR;
  const group = new THREE.Group();
  group.name = "skyline-massing";
  const materials: THREE.MeshStandardMaterial[] = [];
  const chunks = new Map<string, MeshAccum>();
  // Compact builds split balconies and rooftop gear by chunk so they cull with their buildings.
  const details = new Map<string, { balcony: MeshAccum; roofs: MeshAccum }>();
  const detailFor = (x: number, z: number) => {
    const key = compact ? `-${Math.floor(x / chunkSize)},${Math.floor(z / chunkSize)}` : "";
    let detail = details.get(key);
    if (!detail) {
      detail = { balcony: new MeshAccum(), roofs: new MeshAccum() };
      details.set(key, detail);
    }
    return detail;
  };
  let buildings = 0;
  let nearDetail = 0;
  const balconyTint = new THREE.Color(0xb9c3c8);
  const roofGear = new THREE.Color(0x6a7074);
  const podiumWall = new THREE.Color(0.46, 0.45, 0.42);
  const podiumRoof = new THREE.Color(0.34, 0.34, 0.33);

  const drawn = new Set<number>();
  const consider = (building: MassingItem, far: boolean) => {
    if (building.kind === "bridge" || building.kind === "roof") return;
    if (drawn.has(building.id)) return;
    drawn.add(building.id);
    const ring = openRing(building.pts);
    if (ring.length < 3) return;
    const center = ringCentroid(ring);
    if (heroSkip(center.x, center.z)) return;
    const kind = facadeKindFor(building);
    const tint = kind === "glass" ? (building.id % 3 === 0 ? "dark" : building.id % 3 === 1 ? "teal" : "blue") : "";
    const facadeKey = kind === "glass" ? `glass-${tint}` : kind;
    const key = far
      ? `far,${facadeKey}`
      : `${Math.floor(center.x / chunkSize)},${Math.floor(center.z / chunkSize)},${facadeKey},near`;
    let accum = chunks.get(key);
    if (!accum) {
      accum = new MeshAccum();
      chunks.set(key, accum);
    }
    const palette = facadeColor(kind, building.id);
    const minHeight = Math.max(0, building.minHeight ?? 0);
    const height = Math.max(minHeight + 3.2, building.height);
    const wall = colorFrom(palette.wall);
    const roof = colorFrom(palette.roof);
    if (height > 36 && minHeight < 1.2) {
      const podiumH = 6 + (building.id % 5);
      const grow = 0.7 + (building.id % 3) * 0.12;
      const podiumPts = expandFootprint(building.pts, grow);
      const podiumKey = far ? "far,concrete" : `${Math.floor(center.x / chunkSize)},${Math.floor(center.z / chunkSize)},concrete,near`;
      let podiumAccum = chunks.get(podiumKey);
      if (!podiumAccum) {
        podiumAccum = new MeshAccum();
        chunks.set(podiumKey, podiumAccum);
      }
      extrudeSpan(podiumAccum, podiumPts, 0, podiumH, podiumWall, podiumRoof, false);
      extrudeTower(accum, building.pts, podiumH, height, wall, roof, building.id, kind);
    } else {
      extrudeTower(accum, building.pts, minHeight, height, wall, roof, building.id, kind);
    }
    buildings += 1;
    const near = !far && nearCircuit(center.x, center.z, quality === "high" ? 120 : 80);
    if (kind === "condo" && height >= 28 && quality !== "low" && (!far || near)) {
      addBalconies(detailFor(center.x, center.z).balcony, building.pts, height, balconyTint);
      if (near) nearDetail += 1;
    }
    if (!far && height >= 18 && quality !== "low" && building.id % 2 === 0) {
      const roofs = detailFor(center.x, center.z).roofs;
      const w = 3.4 + (building.id % 4);
      const d = 2.6 + (building.id % 3);
      const y = height + 0.05;
      const h = 2.2 + (building.id % 3) * 0.4;
      roofs.quad(center.x - w, y + h, center.z + d, center.x + w, y + h, center.z + d, center.x + w, y + h, center.z - d, center.x - w, y + h, center.z - d, roofGear);
      roofs.quad(center.x - w, y, center.z + d, center.x + w, y, center.z + d, center.x + w, y + h, center.z + d, center.x - w, y + h, center.z + d, roofGear);
      roofs.quad(center.x + w, y, center.z - d, center.x - w, y, center.z - d, center.x - w, y + h, center.z - d, center.x + w, y + h, center.z - d, roofGear);
      roofs.quad(center.x + w, y, center.z + d, center.x + w, y, center.z - d, center.x + w, y + h, center.z - d, center.x + w, y + h, center.z + d, roofGear);
      roofs.quad(center.x - w, y, center.z - d, center.x - w, y, center.z + d, center.x - w, y + h, center.z + d, center.x - w, y + h, center.z - d, roofGear);
    }
  };

  if (includeCore) {
    for (const building of coreBuildings()) consider(building, false);
  }
  for (const building of extraBuildings()) consider(building, building.lod === "far");
  for (const part of readSkylineParts()) consider(part, part.lod === "far");

  const mats = new Map<string, THREE.MeshStandardMaterial>();
  for (const kind of ["glass", "condo", "concrete", "masonry", "brick"] as FacadeKind[]) {
    const material = createFacadeMaterial(kind, quality);
    mats.set(kind, material);
    materials.push(material);
  }
  for (const tint of ["blue", "teal", "dark"] as const) {
    const material = createFacadeMaterial("glass", quality, tint);
    mats.set(`glass-${tint}`, material);
    materials.push(material);
  }
  for (const [key, accum] of chunks) {
    const tokens = key.split(",");
    const kind = (tokens[0] === "far" ? tokens[1] : tokens[2]) as string;
    const mesh = meshFrom(accum, mats.get(kind) ?? mats.get("concrete")!, `skyline-buildings-${key}`);
    if (!mesh) continue;
    if (tokens[0] === "far") mesh.userData.distant = true;
    else if (compact) mesh.geometry.computeBoundingBox();
    tag(mesh, kind === "glass" || kind === "condo" ? "glass" : kind === "brick" ? "brick" : "concrete", "building");
    group.add(mesh);
  }
  const balconyMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.45, metalness: 0.18 });
  const roofMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.7, metalness: 0.25 });
  for (const [key, detail] of details) {
    const balconyMesh = meshFrom(detail.balcony, balconyMaterial, `skyline-balconies${key}`);
    const roofMesh = meshFrom(detail.roofs, roofMaterial, `skyline-rooftops${key}`);
    if (balconyMesh) tag(balconyMesh, "glass", "building");
    if (roofMesh) tag(roofMesh, "metal", "building");
    for (const mesh of [balconyMesh, roofMesh]) {
      if (!mesh) continue;
      if (compact) mesh.geometry.computeBoundingBox();
      group.add(mesh);
    }
  }

  group.add(buildUrbanGround());

  return { group, materials, stats: { buildings, nearDetail } };
}


export function updateMassingNight(materials: THREE.MeshStandardMaterial[], timeOfDay: TimeOfDay): void {
  for (const material of materials) setFacadeNight(material, timeOfDay);
}

export function hideCoreBuildings(city: THREE.Group | null, hide: boolean): void {
  if (!city) return;
  city.traverse((object) => {
    if (object.name.startsWith("buildings-")) object.visible = !hide;
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || mesh.name === "lake-ontario") return;
    const geometry = mesh.geometry as THREE.PlaneGeometry | undefined;
    if (geometry?.type === "PlaneGeometry" && Math.abs(mesh.position.y + 0.04) < 0.02 && mesh.position.y < 0) {
      mesh.visible = !hide;
    }
  });
}
