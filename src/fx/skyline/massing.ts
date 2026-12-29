import * as THREE from "three";
import { CITY } from "../../world/cityData";
import {
  coreBuildings,
  extraBuildings,
  facadeColor,
  facadeKindFor,
  heroSkip,
  nearCircuit,
} from "./data";
import { createFacadeMaterial, setFacadeNight } from "./facades";
import { MeshAccum, extrudeFootprint, meshFrom, openRing, ringCentroid, tag } from "./geom";
import type { FacadeKind, SkylineQuality, TimeOfDay } from "./types";

const CHUNK_NEAR = 1500;

export interface MassingBuild {
  group: THREE.Group;
  materials: THREE.MeshStandardMaterial[];
  stats: { buildings: number; nearDetail: number };
}

function colorFrom(rgb: [number, number, number]): THREE.Color {
  return new THREE.Color(rgb[0], rgb[1], rgb[2]);
}

function addBalconies(accum: MeshAccum, pts: number[], height: number, color: THREE.Color): void {
  const ring = openRing(pts);
  if (ring.length < 3 || height < 16) return;
  const floors = Math.min(28, Math.floor(height / 3.05));
  for (let floor = 2; floor < floors; floor += 2) {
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
      accum.quad(a[0] + nx, y, a[1] + nz, b[0] + nx, y, b[1] + nz, b[0] + nx, y + 0.12, b[1] + nz, a[0] + nx, y + 0.12, a[1] + nz, color);
    }
  }
}

export function buildMassing(quality: SkylineQuality, includeCore: boolean): MassingBuild {
  const group = new THREE.Group();
  group.name = "skyline-massing";
  const materials: THREE.MeshStandardMaterial[] = [];
  const chunks = new Map<string, MeshAccum>();
  const balcony = new MeshAccum();
  const roofs = new MeshAccum();
  let buildings = 0;
  let nearDetail = 0;
  const balconyTint = new THREE.Color(0xb9c3c8);
  const roofGear = new THREE.Color(0x6a7074);

  const consider = (building: { id: number; kind: string; height: number; pts: number[]; name?: string; lod?: string }, far: boolean) => {
    if (building.kind === "bridge" || building.kind === "roof") return;
    const ring = openRing(building.pts);
    if (ring.length < 3) return;
    const center = ringCentroid(ring);
    if (heroSkip(center.x, center.z)) return;
    if (far && quality === "low" && building.height < 14 && building.id % 3 !== 0) return;
    const kind = facadeKindFor(building);
    const key = far
      ? `far,${kind}`
      : `${Math.floor(center.x / CHUNK_NEAR)},${Math.floor(center.z / CHUNK_NEAR)},${kind},near`;
    let accum = chunks.get(key);
    if (!accum) {
      accum = new MeshAccum();
      chunks.set(key, accum);
    }
    const palette = facadeColor(kind, building.id);
    const height = Math.max(3.2, building.height);
    extrudeFootprint(accum, building.pts, height, colorFrom(palette.wall), colorFrom(palette.roof));
    buildings += 1;
    const near = !far && nearCircuit(center.x, center.z, quality === "high" ? 120 : 80);
    if (near && kind === "condo" && quality !== "low") {
      addBalconies(balcony, building.pts, height, balconyTint);
      nearDetail += 1;
    }
    if (!far && height >= 18 && quality !== "low" && building.id % 3 === 0) {
      const w = 3.2 + (building.id % 4);
      const d = 2.4 + (building.id % 3);
      const y = height;
      roofs.quad(center.x - w, y, center.z - d, center.x + w, y, center.z - d, center.x + w, y, center.z + d, center.x - w, y, center.z + d, roofGear);
      roofs.quad(center.x - w, y, center.z - d, center.x + w, y, center.z - d, center.x + w, y + 1.6, center.z - d, center.x - w, y + 1.6, center.z - d, roofGear);
    }
  };

  if (includeCore) {
    for (const building of coreBuildings()) consider(building, false);
  }
  for (const building of extraBuildings()) consider(building, building.lod === "far");

  const mats = new Map<string, THREE.MeshStandardMaterial>();
  for (const kind of ["glass", "condo", "concrete", "masonry", "brick"] as FacadeKind[]) {
    const material = createFacadeMaterial(kind, quality);
    mats.set(kind, material);
    materials.push(material);
  }
  for (const [key, accum] of chunks) {
    const kind = key.split(",")[2] as FacadeKind;
    const mesh = meshFrom(accum, mats.get(kind) ?? mats.get("concrete")!, `skyline-buildings-${key}`);
    if (!mesh) continue;
    tag(mesh, kind === "glass" || kind === "condo" ? "glass" : kind === "brick" ? "brick" : "concrete", "building");
    group.add(mesh);
  }
  const balconyMesh = meshFrom(balcony, new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.45, metalness: 0.18 }), "skyline-balconies");
  if (balconyMesh) {
    tag(balconyMesh, "glass", "building");
    group.add(balconyMesh);
  }
  const roofMesh = meshFrom(roofs, new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.7, metalness: 0.25 }), "skyline-rooftops");
  if (roofMesh) {
    tag(roofMesh, "metal", "building");
    group.add(roofMesh);
  }

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(18000, 18000),
    new THREE.MeshStandardMaterial({ color: 0x6a655c, roughness: 0.96 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.08;
  ground.name = "skyline-surround-ground";
  tag(ground, "concrete", "building");
  group.add(ground);

  const island = new THREE.Mesh(
    new THREE.CircleGeometry(780, 28),
    new THREE.MeshStandardMaterial({ color: 0x5d6a4a, roughness: 0.94 }),
  );
  island.rotation.x = -Math.PI / 2;
  island.position.set(180, -0.02, -2480);
  island.name = "skyline-island-ground";
  tag(island, "grass", "building");
  group.add(island);

  void CITY;
  return { group, materials, stats: { buildings, nearDetail } };
}

export function updateMassingNight(materials: THREE.MeshStandardMaterial[], timeOfDay: TimeOfDay): void {
  for (const material of materials) setFacadeNight(material, timeOfDay);
}

export function hideCoreBuildings(city: THREE.Group | null, hide: boolean): void {
  if (!city) return;
  city.traverse((object) => {
    if (object.name.startsWith("buildings-")) object.visible = !hide;
  });
}
