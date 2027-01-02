import * as THREE from "three";
import { DetailField, type DetailLevel } from "./detail";
import { detailScale } from "./lod";
import type { Placement, Quality } from "./types";

const CHUNK = 820;

interface ChunkBucket {
  key: string;
  cx: number;
  cz: number;
  items: Placement[];
  mesh: THREE.InstancedMesh | null;
  lodMesh: THREE.InstancedMesh | null;
  farMesh: THREE.InstancedMesh | null;
}

export interface LayerOptions {
  name: string;
  geometry: THREE.BufferGeometry;
  lodGeometry?: THREE.BufferGeometry;
  farGeometry?: THREE.BufferGeometry;
  farMaterial?: THREE.Material;
  farDistance?: number;
  minDistance?: number;
  maxDistance?: number;
  material: THREE.Material | THREE.Material[];
  lodMaterial?: THREE.Material | THREE.Material[];
  surface: string;
  kind: string;
  lodDistance?: number;
  lodByInstance?: boolean;
  castShadow?: boolean;
  varyColor?: boolean;
  tintMode?: "foliage" | "prop";
  /** Levels used instead of the meshes above while detail levels are on. */
  detail?: Omit<DetailLevel, "name">[];
  crossfade?: boolean;
  /** Cell size while detail levels are on. Bounds are tight, so larger cells save draw calls. */
  detailCell?: number;
}

export class ChunkedLayer {
  readonly group = new THREE.Group();
  private readonly buckets = new Map<string, ChunkBucket>();
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();
  private quality: Quality = "high";
  private enabled = true;
  private detailed = false;
  private field: DetailField | null = null;
  private forced: number | null = null;
  visibleInstances = 0;
  visibleChunks = 0;

  constructor(private readonly options: LayerOptions) {
    this.group.name = options.name;
  }

  setQuality(quality: Quality): void {
    this.quality = quality;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    this.group.visible = on;
  }

  /** Takes effect with the next placements. */
  setDetailed(on: boolean): void {
    this.detailed = on;
  }

  forceLevel(level: number | null): void {
    this.forced = level;
    if (this.field) this.field.forced = level;
  }

  /** Instances drawn by each level: near mesh, low mesh, then facing card. */
  levelCounts(): [number, number, number] {
    const counts: [number, number, number] = [0, 0, 0];
    if (this.enabled) this.field?.counts.forEach((count, i) => counts[i]! += count);
    return counts;
  }

  setPlacements(items: Placement[]): void {
    this.clearMeshes();
    this.buckets.clear();
    if (this.detailed && this.options.detail) {
      this.field = new DetailField(
        this.group,
        items,
        this.options.detail.map((level, i) => ({ ...level, name: `${this.options.name}-${["near", "mid", "far"][i]}` })),
        this.options.crossfade ?? false,
        this.options.detailCell ?? CHUNK,
        (mesh, index, item) => this.writeInstance(mesh, index, item),
        (mesh) => this.tag(mesh),
      );
      this.field.forced = this.forced;
      return;
    }
    for (const item of items) {
      const cx = Math.floor(item.x / CHUNK);
      const cz = Math.floor(item.z / CHUNK);
      const key = `${cx},${cz}`;
      let bucket = this.buckets.get(key);
      if (!bucket) {
        bucket = { key, cx, cz, items: [], mesh: null, lodMesh: null, farMesh: null };
        this.buckets.set(key, bucket);
      }
      bucket.items.push(item);
    }
    for (const bucket of this.buckets.values()) this.buildBucket(bucket);
  }

  update(camera: THREE.Camera, range = Infinity): void {
    this.visibleInstances = 0;
    this.visibleChunks = 0;
    if (!this.enabled) return;
    if (this.field) {
      this.field.update(camera.position, range, detailScale(this.quality, Number.isFinite(range)));
      this.visibleInstances = this.field.shown;
      this.visibleChunks = this.field.shownCells;
      return;
    }
    const cull = this.options.maxDistance ?? (this.quality === "low" ? 720 : this.quality === "medium" ? 1100 : 1650);
    const minDistance = this.options.minDistance ?? 0;
    const lodDistance = this.options.lodDistance ?? 280;
    const cam = camera.position;
    for (const bucket of this.buckets.values()) {
      const dx = bucket.cx * CHUNK + CHUNK * 0.5 - cam.x;
      const dz = bucket.cz * CHUNK + CHUNK * 0.5 - cam.z;
      const dist = Math.hypot(dx, dz);
      const visible = dist < Math.min(cull + CHUNK, range + CHUNK * Math.SQRT1_2) && dist >= minDistance;
      if (Number.isFinite(range) && bucket.mesh) {
        this.partitionLod(bucket, cam, visible, lodDistance, range);
        this.visibleInstances += bucket.mesh.count + (bucket.lodMesh?.count ?? 0);
        if (bucket.mesh.visible || bucket.lodMesh?.visible) this.visibleChunks += 1;
        continue;
      }
      if (this.options.lodByInstance && bucket.mesh && bucket.lodMesh) {
        this.partitionLod(bucket, cam, visible, lodDistance);
      } else {
        const farDistance = this.options.farDistance ?? lodDistance + 220;
        const useFar = Boolean(bucket.farMesh) && dist >= farDistance;
        const useLod = Boolean(bucket.lodMesh) && dist >= lodDistance && !useFar;
        if (bucket.mesh) bucket.mesh.visible = visible && !useLod && !useFar;
        if (bucket.lodMesh) bucket.lodMesh.visible = visible && useLod;
        if (bucket.farMesh) bucket.farMesh.visible = visible && useFar;
      }
      if (visible) {
        this.visibleChunks += 1;
        this.visibleInstances += bucket.items.length;
      }
    }
  }

  private partitionLod(
    bucket: ChunkBucket,
    cam: THREE.Vector3,
    visible: boolean,
    lodDistance: number,
    range = Infinity,
  ): void {
    const close = bucket.mesh;
    const lod = bucket.lodMesh;
    if (!close) return;
    if (!visible) {
      close.visible = false;
      if (lod) lod.visible = false;
      close.count = 0;
      if (lod) lod.count = 0;
      return;
    }
    let closeCount = 0;
    let lodCount = 0;
    for (const item of bucket.items) {
      const distance = Math.hypot(item.x - cam.x, item.z - cam.z);
      if (distance > range) continue;
      const near = !lod || distance < lodDistance;
      const mesh = near ? close : lod;
      const index = near ? closeCount : lodCount;
      this.writeInstance(mesh, index, item);
      if (near) closeCount += 1;
      else lodCount += 1;
    }
    close.count = closeCount;
    if (lod) lod.count = lodCount;
    close.visible = closeCount > 0;
    if (lod) lod.visible = lodCount > 0;
    close.instanceMatrix.needsUpdate = true;
    if (lod) lod.instanceMatrix.needsUpdate = true;
    if (close.instanceColor) close.instanceColor.needsUpdate = true;
    if (lod?.instanceColor) lod.instanceColor.needsUpdate = true;
  }

  private writeInstance(mesh: THREE.InstancedMesh, index: number, item: Placement): void {
    this.dummy.position.set(item.x, item.y, item.z);
    this.dummy.rotation.set(0, item.yaw, 0);
    this.dummy.scale.setScalar(item.scale);
    this.dummy.updateMatrix();
    mesh.setMatrixAt(index, this.dummy.matrix);
    if (this.options.varyColor) {
      const warmth = item.tint;
      if (this.options.tintMode === "prop") {
        const hue = item.variant / 5;
        this.color.setRGB(0.78 + warmth * 0.28, 0.76 + (1 - warmth) * 0.22 + hue * 0.08, 0.74 + hue * 0.26);
      } else {
        this.color.setRGB(0.82 + warmth * 0.22, 0.88 + (1 - warmth) * 0.12, 0.7 + warmth * 0.16);
      }
    } else this.color.setRGB(1, 1, 1);
    mesh.setColorAt(index, this.color);
  }

  stats(): { drawCalls: number; triangles: number; chunks: number; instances: number } {
    let drawCalls = 0;
    let triangles = 0;
    let instances = 0;
    if (this.field) {
      const drawn = this.enabled ? this.field.stats() : { drawCalls: 0, triangles: 0 };
      return {
        drawCalls: drawn.drawCalls,
        triangles: Math.round(drawn.triangles),
        chunks: this.field.cellCount,
        instances: this.field.instances,
      };
    }
    for (const bucket of this.buckets.values()) {
      instances += bucket.items.length;
      if (!this.enabled) continue;
      for (const mesh of [bucket.mesh, bucket.lodMesh, bucket.farMesh]) {
        if (!mesh || !mesh.visible) continue;
        drawCalls += 1;
        const index = mesh.geometry.getIndex();
        const position = mesh.geometry.getAttribute("position");
        const count = index ? index.count : position.count;
        triangles += (count / 3) * mesh.count;
      }
    }
    return { drawCalls, triangles: Math.round(triangles), chunks: this.buckets.size, instances };
  }

  dispose(): void {
    this.clearMeshes();
    this.buckets.clear();
  }

  private buildBucket(bucket: ChunkBucket): void {
    bucket.mesh = this.makeMesh(bucket.items, this.options.geometry, `${this.options.name}-${bucket.key}`);
    this.group.add(bucket.mesh);
    if (this.options.lodGeometry) {
      bucket.lodMesh = this.makeMesh(
        bucket.items,
        this.options.lodGeometry,
        `${this.options.name}-lod-${bucket.key}`,
        this.options.lodMaterial ?? this.options.material,
      );
      bucket.lodMesh.visible = false;
      this.group.add(bucket.lodMesh);
    }
    if (this.options.farGeometry) {
      bucket.farMesh = this.makeMesh(
        bucket.items,
        this.options.farGeometry,
        `${this.options.name}-far-${bucket.key}`,
        this.options.farMaterial ?? this.options.material,
      );
      bucket.farMesh.visible = false;
      this.group.add(bucket.farMesh);
    }
  }

  private makeMesh(
    items: Placement[],
    geometry: THREE.BufferGeometry,
    name: string,
    material: THREE.Material | THREE.Material[] = this.options.material,
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, items.length);
    mesh.name = name;
    this.tag(mesh);
    items.forEach((item, index) => {
      this.dummy.position.set(item.x, item.y, item.z);
      this.dummy.rotation.set(0, item.yaw, 0);
      this.dummy.scale.setScalar(item.scale);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(index, this.dummy.matrix);
      if (this.options.varyColor) {
        const warmth = item.tint;
        if (this.options.tintMode === "prop") {
          const hue = item.variant / 5;
          this.color.setRGB(
            0.78 + warmth * 0.28,
            0.76 + (1 - warmth) * 0.22 + hue * 0.08,
            0.74 + hue * 0.26,
          );
        } else {
          this.color.setRGB(0.82 + warmth * 0.22, 0.88 + (1 - warmth) * 0.12, 0.7 + warmth * 0.16);
        }
      }
      else this.color.setRGB(1, 1, 1);
      mesh.setColorAt(index, this.color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  }

  private tag(mesh: THREE.InstancedMesh): void {
    mesh.castShadow = this.options.castShadow ?? false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;
    mesh.userData.surface = this.options.surface;
    mesh.userData.kind = this.options.kind;
  }

  private clearMeshes(): void {
    this.field?.dispose();
    this.field = null;
    for (const bucket of this.buckets.values()) {
      if (bucket.mesh) {
        this.group.remove(bucket.mesh);
        bucket.mesh.dispose();
        bucket.mesh = null;
      }
      if (bucket.lodMesh) {
        this.group.remove(bucket.lodMesh);
        bucket.lodMesh.dispose();
        bucket.lodMesh = null;
      }
      if (bucket.farMesh) {
        this.group.remove(bucket.farMesh);
        bucket.farMesh.dispose();
        bucket.farMesh = null;
      }
    }
  }
}

export function chunkCountFor(items: Placement[]): number {
  const keys = new Set(items.map((item) => `${Math.floor(item.x / CHUNK)},${Math.floor(item.z / CHUNK)}`));
  return keys.size;
}
