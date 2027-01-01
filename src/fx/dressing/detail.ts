import * as THREE from "three";
import { BAND, JUMP, STEP, ditherFade, selectLevel } from "./lod";
import type { Placement } from "./types";

export interface DetailLevel {
  name: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
  /** Farthest distance in metres on the high preset. */
  cut: number;
  /** Turns about the vertical axis towards the camera. */
  card?: boolean;
  /** Rows in the texture atlas to pick from. */
  views?: number;
}

interface Cell {
  items: Placement[];
  matrices: Float32Array;
  colors: Float32Array;
  levels: Int8Array;
  box: THREE.Box3;
  last: THREE.Vector3;
  step: number;
  counts: number[];
  meshes: THREE.InstancedMesh[];
}

/** Sorts every instance of a layer into the mesh for its own distance. */
export class DetailField {
  readonly counts: number[];
  shown = 0;
  shownCells = 0;
  /** Draws everything in range at one level, or nothing below zero, to compare levels in captures and tests. */
  forced: number | null = null;
  readonly instances: number;
  private readonly cells: Cell[] = [];
  private readonly cuts: Float64Array;
  private readonly bands: THREE.Vector4[];
  private lastRange = -1;
  private lastScale = -1;
  private lastForced: number | null = null;

  constructor(
    private readonly group: THREE.Group,
    items: Placement[],
    private readonly levels: DetailLevel[],
    private readonly fade: boolean,
    cellSize: number,
    writeInstance: (mesh: THREE.InstancedMesh, index: number, item: Placement) => void,
    prepare: (mesh: THREE.InstancedMesh) => void,
  ) {
    this.instances = items.length;
    this.counts = levels.map(() => 0);
    this.cuts = new Float64Array(levels.length);
    this.bands = levels.map(() => new THREE.Vector4());
    const groups = new Map<string, Placement[]>();
    for (const item of items) {
      const key = `${Math.floor(item.x / cellSize)},${Math.floor(item.z / cellSize)}`;
      const list = groups.get(key);
      if (list) list.push(item);
      else groups.set(key, [item]);
    }
    for (const [key, list] of groups) {
      const meshes = levels.map((level, i) => {
        const mesh = new THREE.InstancedMesh(level.geometry, level.material, list.length);
        mesh.name = `${level.name}-${key}`;
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(list.length * 3), 3);
        mesh.boundingSphere = new THREE.Sphere();
        mesh.visible = false;
        prepare(mesh);
        if (fade) ditherFade(mesh, this.bands[i]!, level.views);
        group.add(mesh);
        return mesh;
      });
      const first = meshes[0]!;
      list.forEach((item, i) => writeInstance(first, i, item));
      this.cells.push({
        items: list,
        matrices: (first.instanceMatrix.array as Float32Array).slice(),
        colors: (first.instanceColor!.array as Float32Array).slice(),
        levels: new Int8Array(list.length).fill(-1),
        box: new THREE.Box3().setFromPoints(list.map((item) => new THREE.Vector3(item.x, item.y, item.z))),
        last: new THREE.Vector3(Infinity, 0, 0),
        step: 0,
        counts: levels.map(() => 0),
        meshes,
      });
    }
    for (const level of levels) if (!level.geometry.boundingSphere) level.geometry.computeBoundingSphere();
  }

  get cellCount(): number {
    return this.cells.length;
  }

  update(cam: THREE.Vector3, range: number, scale: number): void {
    const settled = range === this.lastRange && scale === this.lastScale && this.forced === this.lastForced;
    if (!settled) this.setBands(range, scale);
    let sorted = false;
    for (const cell of this.cells) {
      const moved = cam.distanceTo(cell.last);
      // Distant cells change slowly, so they wait longer between sorts.
      const step = Math.max(STEP, cell.box.distanceToPoint(cam) * 0.025);
      if (settled && moved < Math.min(step, cell.step)) continue;
      if (moved > Math.max(JUMP, step * 2)) cell.levels.fill(-1);
      const empty = cell.box.distanceToPoint(cam) > this.cuts[this.cuts.length - 1]! * (1 + BAND) + step;
      sorted = true;
      cell.last.copy(cam);
      cell.step = step;
      if (empty) {
        cell.levels.fill(-1);
        cell.counts.fill(0);
        for (const mesh of cell.meshes) mesh.visible = false;
      } else this.sort(cell, cam, step);
    }
    if (!sorted) return;
    this.counts.fill(0);
    this.shown = 0;
    this.shownCells = 0;
    for (const cell of this.cells) {
      let shown = 0;
      for (let i = 0; i < this.counts.length; i++) {
        this.counts[i]! += cell.counts[i]!;
        shown += cell.counts[i]!;
      }
      this.shown += shown;
      if (shown) this.shownCells += 1;
    }
  }

  private setBands(range: number, scale: number): void {
    this.lastRange = range;
    this.lastScale = scale;
    this.lastForced = this.forced;
    const { cuts, bands, levels } = this;
    for (let i = 0; i < levels.length; i++) {
      cuts[i] = Math.min(levels[i]!.cut * scale, range);
      const inner = i === 0 ? 0 : cuts[i - 1]!;
      const end = i === levels.length - 1;
      if (this.forced !== null) bands[i]!.set(-2, -1, 1e8, 1e9);
      else bands[i]!.set(
        i === 0 ? -2 : inner * (1 - BAND),
        i === 0 ? -1 : inner * (1 + BAND),
        cuts[i]! * (1 - BAND),
        cuts[i]! * (end ? 1 : 1 + BAND),
      );
    }
  }

  private sort(cell: Cell, cam: THREE.Vector3, step: number): void {
    const { cuts, bands, levels, forced } = this;
    const limit = cuts[cuts.length - 1]!;
    cell.counts.fill(0);
    for (const mesh of cell.meshes) mesh.count = 0;
    for (let i = 0; i < cell.items.length; i++) {
      const item = cell.items[i]!;
      const distance = Math.hypot(item.x - cam.x, item.y - cam.y, item.z - cam.z);
      let level = selectLevel(distance, cuts, cell.levels[i]!);
      // A fading layer thins out on its own before the limit.
      if (this.fade) level = distance < limit ? Math.min(level, levels.length - 1) : levels.length;
      cell.levels[i] = level;
      if (forced !== null && forced < 0) continue;
      if (!this.fade || forced !== null) {
        if (level < levels.length) {
          if (forced !== null) level = Math.min(forced, levels.length - 1);
          cell.counts[level]! += 1;
          this.write(cell, level, i, cam);
        }
        continue;
      }
      // Inside a band both meshes are drawn, and the dither gives each pixel to one of them.
      let written = false;
      for (let k = 0; k < levels.length; k++) {
        const band = bands[k]!;
        if (distance > band.x - step && distance < band.w + step) {
          this.write(cell, k, i, cam);
          written = true;
        }
      }
      if (written) cell.counts[Math.min(level, levels.length - 1)]! += 1;
    }
    for (let k = 0; k < levels.length; k++) finishPacked(cell.meshes[k]!);
  }

  private write(cell: Cell, level: number, index: number, cam: THREE.Vector3): void {
    const mesh = cell.meshes[level]!;
    const slot = mesh.count++;
    const matrix = mesh.instanceMatrix.array as Float32Array;
    const color = mesh.instanceColor!.array as Float32Array;
    const to = slot * 16;
    const from = index * 16;
    if (this.levels[level]!.card) {
      const item = cell.items[index]!;
      const yaw = Math.atan2(cam.x - item.x, cam.z - item.z);
      const sin = Math.sin(yaw) * item.scale;
      const cos = Math.cos(yaw) * item.scale;
      matrix.fill(0, to, to + 16);
      matrix[to] = cos;
      matrix[to + 2] = -sin;
      matrix[to + 5] = item.scale;
      matrix[to + 8] = sin;
      matrix[to + 10] = cos;
      matrix[to + 12] = item.x;
      matrix[to + 13] = item.y;
      matrix[to + 14] = item.z;
      matrix[to + 15] = 1;
    } else {
      for (let i = 0; i < 16; i++) matrix[to + i] = cell.matrices[from + i]!;
    }
    for (let i = 0; i < 3; i++) color[slot * 3 + i] = cell.colors[index * 3 + i]!;
  }

  stats(): { drawCalls: number; triangles: number } {
    let drawCalls = 0;
    let triangles = 0;
    for (const cell of this.cells) {
      for (const mesh of cell.meshes) {
        if (!mesh.visible) continue;
        drawCalls += 1;
        const count = mesh.geometry.getIndex()?.count ?? mesh.geometry.getAttribute("position").count;
        triangles += (count / 3) * mesh.count;
      }
    }
    return { drawCalls, triangles };
  }

  dispose(): void {
    for (const cell of this.cells) for (const mesh of cell.meshes) {
      this.group.remove(mesh);
      disposeClones(mesh, this.levels);
      mesh.dispose();
    }
    this.cells.length = 0;
  }
}

/** Uploads only the instances in use. */
export function upload(attribute: THREE.InstancedBufferAttribute, count: number): void {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}

/** Sphere around the instances in use, so culling works after they are packed. */
export function fitBounds(mesh: THREE.InstancedMesh): void {
  const matrix = mesh.instanceMatrix.array;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity, scale = 0;
  for (let i = 0; i < mesh.count; i++) {
    const at = i * 16;
    const x = matrix[at + 12]!, y = matrix[at + 13]!, z = matrix[at + 14]!;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
    scale = Math.max(scale, matrix[at + 5]!);
  }
  const own = mesh.geometry.boundingSphere!;
  const sphere = mesh.boundingSphere!;
  sphere.center.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
  sphere.radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2 + (own.center.length() + own.radius) * scale;
}

/** Hides an empty mesh, or uploads the instances in use and fits the bounds to them. */
export function finishPacked(item: THREE.InstancedMesh): void {
  item.visible = item.count > 0;
  if (!item.visible) return;
  if (!item.geometry.boundingSphere) item.geometry.computeBoundingSphere();
  item.boundingSphere ??= new THREE.Sphere();
  fitBounds(item);
  upload(item.instanceMatrix, item.count);
  if (item.instanceColor) upload(item.instanceColor, item.count);
}

// The materials module draws with its own copies, which nothing else frees.
function disposeClones(mesh: THREE.InstancedMesh, levels: DetailLevel[]): void {
  const drawn = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const material of drawn) {
    if (!levels.some((level) => level.material === material || (Array.isArray(level.material) && level.material.includes(material)))) {
      material.dispose();
    }
  }
}
