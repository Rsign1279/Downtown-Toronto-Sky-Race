import * as THREE from "three";
import type { Placement, Quality } from "./types";

const CHUNK = 480;

interface ChunkBucket {
  key: string;
  cx: number;
  cz: number;
  items: Placement[];
  mesh: THREE.InstancedMesh | null;
  lodMesh: THREE.InstancedMesh | null;
}

export interface LayerOptions {
  name: string;
  geometry: THREE.BufferGeometry;
  lodGeometry?: THREE.BufferGeometry;
  material: THREE.Material;
  surface: string;
  kind: string;
  lodDistance?: number;
  castShadow?: boolean;
  varyColor?: boolean;
}

export class ChunkedLayer {
  readonly group = new THREE.Group();
  private readonly buckets = new Map<string, ChunkBucket>();
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();
  private quality: Quality = "high";
  private enabled = true;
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

  setPlacements(items: Placement[]): void {
    this.clearMeshes();
    this.buckets.clear();
    for (const item of items) {
      const cx = Math.floor(item.x / CHUNK);
      const cz = Math.floor(item.z / CHUNK);
      const key = `${cx},${cz}`;
      let bucket = this.buckets.get(key);
      if (!bucket) {
        bucket = { key, cx, cz, items: [], mesh: null, lodMesh: null };
        this.buckets.set(key, bucket);
      }
      bucket.items.push(item);
    }
    for (const bucket of this.buckets.values()) this.buildBucket(bucket);
  }

  update(camera: THREE.Camera): void {
    this.visibleInstances = 0;
    this.visibleChunks = 0;
    if (!this.enabled) return;
    const cull = this.quality === "low" ? 720 : this.quality === "medium" ? 1100 : 1650;
    const lodDistance = this.options.lodDistance ?? 280;
    const cam = camera.position;
    for (const bucket of this.buckets.values()) {
      const dx = bucket.cx * CHUNK + CHUNK * 0.5 - cam.x;
      const dz = bucket.cz * CHUNK + CHUNK * 0.5 - cam.z;
      const dist = Math.hypot(dx, dz);
      const visible = dist < cull + CHUNK;
      const useLod = Boolean(bucket.lodMesh) && dist >= lodDistance;
      if (bucket.mesh) bucket.mesh.visible = visible && !useLod;
      if (bucket.lodMesh) bucket.lodMesh.visible = visible && useLod;
      if (visible) {
        this.visibleChunks += 1;
        this.visibleInstances += bucket.items.length;
      }
    }
  }

  stats(): { drawCalls: number; triangles: number; chunks: number; instances: number } {
    let drawCalls = 0;
    let triangles = 0;
    let instances = 0;
    for (const bucket of this.buckets.values()) {
      instances += bucket.items.length;
      for (const mesh of [bucket.mesh, bucket.lodMesh]) {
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
      bucket.lodMesh = this.makeMesh(bucket.items, this.options.lodGeometry, `${this.options.name}-lod-${bucket.key}`);
      bucket.lodMesh.visible = false;
      this.group.add(bucket.lodMesh);
    }
  }

  private makeMesh(items: Placement[], geometry: THREE.BufferGeometry, name: string): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, this.options.material, items.length);
    mesh.name = name;
    mesh.castShadow = this.options.castShadow ?? false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;
    mesh.userData.surface = this.options.surface;
    mesh.userData.kind = this.options.kind;
    items.forEach((item, index) => {
      this.dummy.position.set(item.x, item.y, item.z);
      this.dummy.rotation.set(0, item.yaw, 0);
      this.dummy.scale.setScalar(item.scale);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(index, this.dummy.matrix);
      if (this.options.varyColor) this.color.setHSL(item.tint, 0.32, 0.38 + item.variant * 0.05);
      else this.color.setRGB(1, 1, 1);
      mesh.setColorAt(index, this.color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  }

  private clearMeshes(): void {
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
    }
  }
}

export function chunkCountFor(items: Placement[]): number {
  const keys = new Set(items.map((item) => `${Math.floor(item.x / CHUNK)},${Math.floor(item.z / CHUNK)}`));
  return keys.size;
}
