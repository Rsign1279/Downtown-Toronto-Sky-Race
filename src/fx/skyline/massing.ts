import * as THREE from "three";
import {
  SKYLINE,
  coreBuildings,
  extraBuildings,
  facadeKindFor,
  heightIsEstimated,
  heroSkip,
  nearCircuit,
  partHeight,
  partSupport,
  standsInLake,
} from "./data";
import { createFacadeMaterial, facadeStyle, setFacadeNight, type GlassTint } from "./facades";
import { MeshAccum, meshFrom, openRing, ringCentroid, tag } from "./geom";
import { buildUrbanGround } from "./ground";
import { onIsland } from "./islandData";
import { clearingFor, type Clearing } from "./islands";
import { footprintFrame, planTower, rngFrom, type Ring, type TowerVolume } from "./towers";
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
  part?: boolean;
}

const rgb = (hexes: number[]) => hexes.map((hex) => new THREE.Color(hex));

/** What Toronto towers are clad in, read from the lake: grey blues, grey greens, silver, a few bronzes, lots of white slab. */
const GLASS: Record<GlassTint, THREE.Color[]> = {
  blue: rgb([0x6d8798, 0x4f6c82, 0x3f5d76, 0x94a6b0, 0x35516a, 0x5c7686, 0x2f4558]),
  teal: rgb([0x66797c, 0x4f666b, 0x7d8d8f, 0x42595f, 0x8d9a9b, 0x586c73]),
  dark: rgb([0x4f5d68, 0x5f6b73, 0x57534d, 0x465661, 0x6b655b, 0x4a5055]),
};
const CONDO = rgb([0x748a97, 0x5a7585, 0x74858a, 0x48647a, 0x98a5aa, 0x56696f, 0x3b4d59, 0x7f8484, 0x2f4252]);
const PRECAST = rgb([0x9c988f, 0x8b8983, 0xaeaaa1, 0x7d7a74, 0x958b7b, 0x737678]);
const STONE = rgb([0xaa9e89, 0x9b8f7a, 0xb5aa97, 0x8d8272]);
const BRICK = rgb([0x8a4f3d, 0x7a4435, 0x9a634b, 0x6f4a3e, 0xa88a6c, 0x85604d]);

/** Cladding and surface number for one building. The number picks slab, rail, fin and roof variants in the shader. */
export function towerLook(kind: FacadeKind, tint: GlassTint | "", id: number): { wall: THREE.Color; style: number } {
  const random = rngFrom(id ^ 0x51a7);
  const list = kind === "glass" ? GLASS[tint === "" ? "blue" : tint] : kind === "condo" ? CONDO : kind === "masonry" ? STONE : kind === "brick" ? BRICK : PRECAST;
  const wall = list[Math.floor(random() * list.length) % list.length]!.clone();
  wall.multiplyScalar(0.66 + random() * 0.5);
  return { wall, style: 1 + Math.floor(random() * 254) };
}

/** Condominiums line the water from Bathurst to the Don and fill the blocks around the core. */
export function towerKind(building: { id: number; kind: string; height: number; name?: string }, x: number, z: number): FacadeKind {
  const kind = facadeKindFor(building);
  if (building.height < 40 || building.kind === "office" || building.kind === "hotel") return kind;
  if (kind !== "glass" && kind !== "condo") return kind;
  const dice = rngFrom(building.id ^ 0x2c1b)();
  const home = building.kind === "apartments" || building.kind === "residential";
  const financial = Math.abs(x) < 620 && z > -60 && z < 900;
  if (financial && !home) return dice < 0.62 ? "glass" : dice < 0.8 ? "condo" : dice < 0.92 ? "concrete" : "masonry";
  return dice < (home ? 0.82 : 0.66) ? "condo" : dice < 0.9 ? "glass" : "concrete";
}

function extrude(accum: MeshAccum, volume: TowerVolume, color: THREE.Color, capBottom: boolean): void {
  const { ring, y0, y1, slope } = volume;
  if (ring.length < 3 || y1 - y0 < 0.4) return;
  let cx = 0;
  let cz = 0;
  if (slope) {
    for (const [x, z] of ring) {
      cx += x / ring.length;
      cz += z / ring.length;
    }
  }
  const top = (x: number, z: number) => (slope ? y1 + (x - cx) * slope[0] + (z - cz) * slope[1] : y1);
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    accum.quad(b[0], y0, b[1], a[0], y0, a[1], a[0], top(a[0], a[1]), a[1], b[0], top(b[0], b[1]), b[1], color);
  }
  const faces = THREE.ShapeUtils.triangulateShape(ring.map(([x, z]) => new THREE.Vector2(x, z)), []);
  for (const face of faces) {
    const a = ring[face[0]!]!;
    const b = ring[face[1]!]!;
    const c = ring[face[2]!]!;
    accum.tri(a[0], top(a[0], a[1]), a[1], c[0], top(c[0], c[1]), c[1], b[0], top(b[0], b[1]), b[1], color);
    if (capBottom) accum.tri(a[0], y0, a[1], b[0], y0, b[1], c[0], y0, c[1], color);
  }
}

/** Real slabs on the nearest condominiums, set on the same floors the shader draws. */
function addBalconies(accum: MeshAccum, shaft: TowerVolume, floors: number, step: number, color: THREE.Color): void {
  const floorH = 3.05;
  const depth = 1.25;
  const { ring } = shaft;
  const first = Math.ceil((shaft.y0 + 1) / floorH);
  const last = Math.min(first + floors, Math.floor((shaft.y1 - 1) / floorH));
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 7) continue;
    const ux = (b[0] - a[0]) / len;
    const uz = (b[1] - a[1]) / len;
    const nx = uz * depth;
    const nz = -ux * depth;
    const ax = a[0] + ux * 0.9;
    const az = a[1] + uz * 0.9;
    const bx = b[0] - ux * 0.9;
    const bz = b[1] - uz * 0.9;
    for (let floor = first; floor < last; floor += step) {
      const y = floor * floorH;
      const t = y + 0.24;
      accum.quad(bx + nx, y, bz + nz, ax + nx, y, az + nz, ax + nx, t, az + nz, bx + nx, t, bz + nz, color);
      accum.quad(ax, t, az, bx, t, bz, bx + nx, t, bz + nz, ax + nx, t, az + nz, color);
      accum.quad(ax, y, az, ax + nx, y, az + nz, bx + nx, y, bz + nz, bx, y, bz, color);
    }
  }
}

function addBox(accum: MeshAccum, cx: number, cz: number, ux: number, uz: number, l: number, w: number, y0: number, y1: number, color: THREE.Color): void {
  const ring: Ring = ([[-l, -w], [l, -w], [l, w], [-l, w]] as Ring).map(([a, b]) => [cx + a * ux - b * uz, cz + a * uz + b * ux]);
  extrude(accum, { ring, y0, y1, part: "screen" }, color, false);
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
    if (standsInLake(numericPts)) continue;
    const height = partHeight({ id, height: storedHeight, minHeight });
    const item: MassingItem = {
      id,
      kind,
      height,
      pts: numericPts,
      minHeight: partSupport({ id, pts: numericPts, minHeight: Number.isFinite(minHeight) ? minHeight : 0 }),
      part: true,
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
  const balconyTint = new THREE.Color(0xc9cbca);
  const roofGear = new THREE.Color(0x8b8f91);
  const louvre = new THREE.Color(0x565c60);
  const clearings: Clearing[] = [];
  const accumFor = (key: string): MeshAccum => {
    let accum = chunks.get(key);
    if (!accum) {
      accum = new MeshAccum();
      accum.tints = [];
      chunks.set(key, accum);
    }
    return accum;
  };

  const drawn = new Set<number>();
  const consider = (building: MassingItem, far: boolean) => {
    if (building.kind === "bridge" || building.kind === "roof") return;
    if (drawn.has(building.id)) return;
    drawn.add(building.id);
    const outline = openRing(building.pts);
    if (outline.length < 3) return;
    const center = ringCentroid(outline);
    if (heroSkip(center.x, center.z)) return;
    if (center.z < -1100 && onIsland(center.x, center.z)) clearings.push(clearingFor(outline));
    const kind = towerKind(building, center.x, center.z);
    const tint: GlassTint | "" = kind === "glass" ? (building.id % 3 === 0 ? "dark" : building.id % 3 === 1 ? "teal" : "blue") : "";
    const facadeKey = kind === "glass" ? `glass-${tint}` : kind;
    const prefix = far ? "far," : `${Math.floor(center.x / chunkSize)},${Math.floor(center.z / chunkSize)},`;
    const suffix = far ? "" : ",near";
    const accum = accumFor(prefix + facadeKey + suffix);
    const look = towerLook(kind, tint, building.id);
    const minHeight = Math.max(0, building.minHeight ?? 0);
    const height = Math.max(minHeight + 3.2, building.height);
    const near = !far && nearCircuit(center.x, center.z, quality === "high" ? 120 : 80);
    const plan = planTower(
      {
        id: building.id,
        height,
        minHeight,
        pts: building.pts,
        estimated: !building.part && heightIsEstimated(building.id),
        office: kind !== "condo",
        part: building.part === true,
      },
      far ? 1.4 : near ? 0.12 : 0.45,
    );
    for (const volume of plan.volumes) {
      if (volume.part === "podium") {
        // Street walls are mostly precast and stone, with some of the tower's own glass.
        const podium = accumFor(`${prefix}concrete${suffix}`);
        podium.style = look.style;
        extrude(podium, volume, towerLook("concrete", "", building.id + 17).wall, false);
      } else if (volume.part === "screen") {
        extrude(detailFor(center.x, center.z).roofs, volume, building.id % 3 === 0 ? louvre : roofGear, false);
      } else if (volume.part === "fin") {
        extrude(detailFor(center.x, center.z).balcony, volume, balconyTint, false);
      } else {
        accum.style = look.style;
        extrude(accum, volume, look.wall, volume.y0 > 0.4);
      }
    }
    buildings += 1;
    const waterfront = center.z < -250 && center.z > -1100 && Math.abs(center.x) < 1750;
    const wrapped = facadeStyle(look.style)[0] < 0.34;
    if (kind === "condo" && height >= 28 && quality !== "low" && !far && (near || (waterfront && wrapped && quality === "high"))) {
      for (const shaft of plan.shafts) {
        if (shaft.ring.length <= 12) addBalconies(detailFor(center.x, center.z).balcony, shaft, near && !wrapped ? 14 : 80, near || quality === "high" ? 1 : 2, balconyTint);
      }
      if (near) nearDetail += 1;
    }
    if (!far && height >= 18 && height - minHeight < 62 && quality !== "low" && building.id % 2 === 0) {
      const frame = footprintFrame(plan.shafts[0]!.ring);
      const top = Math.max(...plan.volumes.map((volume) => volume.y1));
      addBox(
        detailFor(center.x, center.z).roofs,
        frame.cx,
        frame.cz,
        frame.ux,
        frame.uz,
        Math.min(frame.halfL * 0.4, 2.4 + (building.id % 4)),
        Math.min(frame.halfW * 0.4, 1.8 + (building.id % 3)),
        top - 0.1,
        top + 2.2 + (building.id % 3) * 0.4,
        roofGear,
      );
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
  const balconyMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.7, metalness: 0 });
  const roofMaterial = new THREE.MeshStandardMaterial({ color: 0xbdbcb8, vertexColors: true, roughness: 0.74, metalness: 0.1 });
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

  group.add(buildUrbanGround(quality, clearings));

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
