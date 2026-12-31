// Turns a style into merged buffers per level of detail and keeps them in a reference counted cache.
import * as THREE from "three";
import { Buf, range, tess } from "./geom";
import type { Detail, PartName } from "./kit";
import { makeKit, styleFor, type Style, type StyleId } from "./styles";
import { buildWheel } from "./wheels";

export type Lod = "low" | "medium" | "high";
export const LODS: Lod[] = ["low", "medium", "high"];

export type MeshName =
  | "paint" | "trim" | "glass" | "metal" | "head" | "tail" | "decal" | "cockpit" | "damage" | "tire" | "rim" | "brake";

export interface CarGeometry {
  style: StyleId;
  lod: Lod;
  meshes: Map<MeshName, THREE.BufferGeometry>;
  /** Index count that stays visible when the camera sits inside: roof and cabin come last in the buffer. */
  open: Map<MeshName, number>;
  parts: string[];
  /** Triangles for one whole car, four wheels included, driver-only parts excluded. */
  triangles: number;
  lamps: { head: THREE.Vector3; tail: THREE.Vector3 };
}

const COLUMNS = [30, 46, 94];
const ROWS: [number, number, number][] = [[4, 1, 3], [6, 2, 6], [12, 4, 11]];
/** Metal parts are folded into the trim mesh below high detail; this restores their brightness there. */
const METAL_IN_TRIM = 3.4;

export interface WheelDims {
  radius: number;
  width: number;
}

export function buildCar(style: Style, lod: Lod, wheel: WheelDims): CarGeometry {
  const detail = LODS.indexOf(lod) as Detail;
  const kit = makeKit(style, detail);
  style.build(kit);
  const [side, fillet, top] = ROWS[detail]!;
  const vs = [...range(side), ...range(fillet, 1, 2).slice(1), ...range(top, 2, 3).slice(1)];
  tess(kit.buf("paint"), kit.body, kit.body.columns(COLUMNS[detail]!), vs, { exclude: kit.shellCuts() });
  if (detail > 0) damagePatch(kit.buf("damage", true), kit);

  const finish = (name: PartName): Buf | null => {
    const half = kit.half.get(name);
    const full = kit.full.get(name);
    if (!half && !full) return null;
    const out = new Buf();
    if (half) {
      half.mirror();
      out.append(half);
    }
    if (full) out.append(full);
    return out;
  };
  const bufs = new Map<PartName, Buf>();
  for (const name of ["paint", "roof", "trim", "cabin", "glass", "metal", "head", "tail", "decal", "cockpit", "damage"] as PartName[]) {
    const buf = finish(name);
    if (buf && buf.idx.length) bufs.set(name, buf);
  }

  const open = new Map<MeshName, number>();
  const join = (into: PartName, extra: PartName): void => {
    const a = bufs.get(into)!;
    const b = bufs.get(extra);
    open.set(into as MeshName, a.idx.length);
    if (b) a.append(b);
    bufs.delete(extra);
  };
  if (detail < 2 && bufs.has("metal")) {
    const metal = bufs.get("metal")!;
    for (let i = 0; i < metal.col.length; i++) if (i % 4 !== 3) metal.col[i]! *= METAL_IN_TRIM;
    bufs.get("trim")!.append(metal);
    bufs.delete("metal");
  }
  join("paint", "roof");
  join("trim", "cabin");

  const meshes = new Map<MeshName, THREE.BufferGeometry>();
  let triangles = 0;
  const drop = -style.ground;
  const lamps = { head: new THREE.Vector3(), tail: new THREE.Vector3() };
  for (const [name, buf] of bufs) {
    if (name === "head" || name === "tail") {
      for (let i = 0; i < buf.col.length / 4; i++) {
        buf.uv[i * 2] = Math.min(0.97, Math.max(0.03, buf.col[i * 4]!));
        buf.uv[i * 2 + 1] = 0.5;
      }
      lampCentre(buf, lamps[name], drop);
    }
    const textured = name === "head" || name === "tail" || name === "decal" || name === "damage";
    meshes.set(name as MeshName, buf.geometry(drop, !(name === "paint" || textured), textured || name === "cockpit"));
    if (name !== "cockpit" && name !== "damage") triangles += buf.triangles;
  }
  const wheels = buildWheel({ ...style.wheel, ...wheel }, detail);
  for (const name of ["tire", "rim", "brake"] as const) {
    if (!wheels[name].idx.length || (name === "brake" && detail === 0)) continue;
    meshes.set(name, wheels[name].geometry());
    triangles += wheels[name].triangles * 4;
  }
  for (const geometry of meshes.values()) geometry.userData.fxCars = true;
  const parts = [...kit.labels, "body", "tires", "rims", ...(detail > 0 ? ["brakeDiscs", "calipers"] : [])].sort();
  kit.body.clearCache();
  return { style: style.id, lod, meshes, open, parts, triangles, lamps };
}

function lampCentre(buf: Buf, out: THREE.Vector3, drop: number): void {
  let n = 0;
  for (let i = 0; i < buf.pos.length; i += 3) {
    if (buf.pos[i]! < 0.4 || buf.pos[i + 1]! > 0.95) continue;
    out.x += buf.pos[i]!;
    out.y += buf.pos[i + 1]!;
    out.z += buf.pos[i + 2]!;
    n++;
  }
  if (n) out.set(out.x / n, out.y / n + drop, out.z / n);
}

/** Scuffed front corner that shows once the car has taken damage. */
function damagePatch(buf: Buf, kit: ReturnType<typeof makeKit>): void {
  const b = kit.body;
  const u0 = b.front(0.5, 0.45)[0];
  const u1 = b.side(b.spec.arches[0].z + b.spec.arches[0].r + 0.05, 0.6)[0];
  tess(buf, b, range(12, u0, u1), range(8, 0.15, 1.9), {
    offset: 0.0045,
    uv: (u, v) => [(u - u0) / (u1 - u0), (v - 0.15) / 1.75],
  });
}

interface Entry {
  car: CarGeometry;
  users: number;
}
const cache = new Map<string, Entry>();

export function acquireCar(carId: string, lod: Lod, wheel: WheelDims): CarGeometry {
  const style = styleFor(carId);
  const key = `${style.id}/${lod}`;
  let entry = cache.get(key);
  if (!entry) {
    entry = { car: buildCar(style, lod, wheel), users: 0 };
    cache.set(key, entry);
  }
  entry.users += 1;
  return entry.car;
}

/** Drops a reference. The last user frees the GPU buffers; the arrays stay for the next scene. */
export function releaseCar(car: CarGeometry): void {
  const entry = cache.get(`${car.style}/${car.lod}`);
  if (!entry || entry.car !== car || entry.users === 0) return;
  entry.users -= 1;
  if (entry.users === 0) for (const geometry of car.meshes.values()) geometry.dispose();
}

export function cacheUsers(): number {
  let sum = 0;
  for (const entry of cache.values()) sum += entry.users;
  return sum;
}
