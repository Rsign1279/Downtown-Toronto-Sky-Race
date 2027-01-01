import * as THREE from "three";

/** Square root storage keeps dark glass from banding in eight bits. The facade shader squares it again. */
export function packTint(value: number): number {
  return Math.round(Math.sqrt(Math.min(1, Math.max(0, value))) * 255);
}

export class MeshAccum {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  colors: number[] = [];
  indices: number[] = [];
  /** Packed rgba per vertex for facades: square root colour plus a style number from 0 to 255. */
  tints: number[] | null = null;
  style = 0;
  private lastTint = [-1, -1, -1, 0, 0, 0];

  get empty(): boolean {
    return this.indices.length === 0;
  }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, color: THREE.Color): void {
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.uvs.push(u, v);
    if (this.tints) {
      // Whole buildings share one colour, so the square roots are worth remembering.
      const last = this.lastTint;
      if (last[0] !== color.r || last[1] !== color.g || last[2] !== color.b) {
        this.lastTint = [color.r, color.g, color.b, packTint(color.r), packTint(color.g), packTint(color.b)];
      }
      this.tints.push(this.lastTint[3]!, this.lastTint[4]!, this.lastTint[5]!, this.style);
    } else this.colors.push(color.r, color.g, color.b);
  }

  quad(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    dx: number, dy: number, dz: number,
    color: THREE.Color,
  ): void {
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const len = Math.hypot(nx, ny, nz) || 1;
    const base = this.positions.length / 3;
    const width = Math.hypot(bx - ax, by - ay, bz - az);
    const height = Math.hypot(dx - ax, dy - ay, dz - az);
    this.vertex(ax, ay, az, nx / len, ny / len, nz / len, 0, 0, color);
    this.vertex(bx, by, bz, nx / len, ny / len, nz / len, width, 0, color);
    this.vertex(cx, cy, cz, nx / len, ny / len, nz / len, width, height, color);
    this.vertex(dx, dy, dz, nx / len, ny / len, nz / len, 0, height, color);
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  tri(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    color: THREE.Color,
  ): void {
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const len = Math.hypot(nx, ny, nz) || 1;
    const base = this.positions.length / 3;
    this.vertex(ax, ay, az, nx / len, ny / len, nz / len, ax * 0.04, az * 0.04, color);
    this.vertex(bx, by, bz, nx / len, ny / len, nz / len, bx * 0.04, bz * 0.04, color);
    this.vertex(cx, cy, cz, nx / len, ny / len, nz / len, cx * 0.04, cz * 0.04, color);
    this.indices.push(base, base + 1, base + 2);
  }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    if (this.tints) geometry.setAttribute("aTint", new THREE.BufferAttribute(new Uint8Array(this.tints), 4, true));
    else geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setIndex(this.indices);
    geometry.computeBoundingSphere();
    return geometry;
  }
}

export function openRing(pts: number[]): Array<[number, number]> {
  const ring: Array<[number, number]> = [];
  const last = pts.length >= 4 && pts[0] === pts[pts.length - 2] && pts[1] === pts[pts.length - 1] ? pts.length - 2 : pts.length;
  for (let i = 0; i < last; i += 2) ring.push([pts[i]!, pts[i + 1]!]);
  return ring;
}

export function ringArea(ring: Array<[number, number]>): number {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area * 0.5;
}

export function ringCentroid(ring: Array<[number, number]>): { x: number; z: number } {
  let x = 0;
  let z = 0;
  for (const point of ring) {
    x += point[0];
    z += point[1];
  }
  const n = Math.max(1, ring.length);
  return { x: x / n, z: z / n };
}

export function meshFrom(accum: MeshAccum, material: THREE.Material, name: string): THREE.Mesh | null {
  if (accum.empty) return null;
  const mesh = new THREE.Mesh(accum.geometry(), material);
  mesh.name = name;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

export function tag(object: THREE.Object3D, surface: string, kind: string): void {
  object.userData.surface = surface;
  object.userData.kind = kind;
}

export function extrudeFootprint(accum: MeshAccum, pts: number[], height: number, wall: THREE.Color, roof: THREE.Color): void {
  const ring = openRing(pts);
  if (ring.length < 3) return;
  if (ringArea(ring) < 0) ring.reverse();
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    // Positive shoelace rings run counter-clockwise in x/z, so this order faces outward.
    accum.quad(b[0], 0, b[1], a[0], 0, a[1], a[0], height, a[1], b[0], height, b[1], wall);
  }
  const shape = ring.map(([x, z]) => new THREE.Vector2(x, z));
  const faces = THREE.ShapeUtils.triangulateShape(shape, []);
  for (const face of faces) {
    const a = ring[face[0]!]!;
    const b = ring[face[1]!]!;
    const c = ring[face[2]!]!;
    accum.tri(a[0], height, a[1], c[0], height, c[1], b[0], height, b[1], roof);
  }
}

/** Equal for two materials that would draw the same. Builders often make a fresh material per part. */
function materialLook(material: THREE.Material): string {
  const look: unknown[] = [material.type, material.customProgramCacheKey()];
  for (const key of Object.keys(material).sort()) {
    if (key === "uuid" || key === "name" || key === "version" || key === "_listeners") continue;
    const value = (material as unknown as Record<string, unknown>)[key];
    if (typeof value === "function") return material.uuid;
    if (value instanceof THREE.Texture) look.push(key, value.uuid);
    else if (value instanceof THREE.Color) look.push(key, value.toArray());
    else look.push(key, value);
  }
  return JSON.stringify(look);
}

export function mergeMeshesByMaterial(root: THREE.Group): void {
  const looks = new Map<THREE.Material, string>();
  const buckets = new Map<string, THREE.Mesh[]>();
  const keep: THREE.Object3D[] = [];
  root.updateMatrixWorld(true);
  for (const child of [...root.children]) {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material) || (mesh as THREE.InstancedMesh).isInstancedMesh) {
      keep.push(child);
      continue;
    }
    let look = looks.get(mesh.material);
    if (look === undefined) looks.set(mesh.material, (look = materialLook(mesh.material)));
    const key = `${String(mesh.userData.surface)}|${mesh.castShadow}|${mesh.receiveShadow}|${look}`;
    const list = buckets.get(key) ?? [];
    list.push(mesh);
    buckets.set(key, list);
  }
  for (const child of [...root.children]) root.remove(child);
  for (const child of keep) root.add(child);
  for (const meshes of buckets.values()) {
    const first = meshes[0]!;
    const material = first.material as THREE.Material;
    if (meshes.length === 1) {
      root.add(first);
      continue;
    }
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    let vertexBase = 0;
    for (const mesh of meshes) {
      const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
      geometry.applyMatrix4(mesh.matrixWorld);
      const position = geometry.getAttribute("position");
      const normal = geometry.getAttribute("normal");
      const uv = geometry.getAttribute("uv");
      for (let i = 0; i < position.count; i++) {
        positions.push(position.getX(i), position.getY(i), position.getZ(i));
        if (normal) normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
        else normals.push(0, 1, 0);
        if (uv) uvs.push(uv.getX(i), uv.getY(i));
        else uvs.push(0, 0);
        indices.push(vertexBase + i);
      }
      vertexBase += position.count;
      if (geometry !== mesh.geometry) geometry.dispose();
      mesh.geometry.dispose();
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    merged.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    merged.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    merged.setIndex(indices);
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = "skyline-landmark-merged";
    mesh.userData.kind = "landmark";
    if (first.userData.surface !== undefined) mesh.userData.surface = first.userData.surface;
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    for (const source of meshes) if (source.material !== material) (source.material as THREE.Material).dispose();
    root.add(mesh);
  }
}

export function countTriangles(root: THREE.Object3D): { meshes: number; triangles: number } {
  let meshes = 0;
  let triangles = 0;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh && !(object as THREE.InstancedMesh).isInstancedMesh) return;
    meshes += 1;
    const geometry = mesh.geometry;
    if (!geometry) return;
    const index = geometry.getIndex();
    const position = geometry.getAttribute("position");
    const count = index ? index.count : position ? position.count : 0;
    const instances = (object as THREE.InstancedMesh).isInstancedMesh ? (object as THREE.InstancedMesh).count : 1;
    triangles += (count / 3) * instances;
  });
  return { meshes, triangles: Math.round(triangles) };
}

export function geometryHasNaN(root: THREE.Object3D): boolean {
  let bad = false;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    const position = mesh.geometry?.getAttribute("position");
    if (!position) return;
    for (let i = 0; i < position.count; i++) {
      if (!Number.isFinite(position.getX(i)) || !Number.isFinite(position.getY(i)) || !Number.isFinite(position.getZ(i))) {
        bad = true;
        return;
      }
    }
  });
  return bad;
}
