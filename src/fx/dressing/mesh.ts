import * as THREE from "three";

export class MeshAccum {
  positions: number[] = [];
  normals: number[] = [];
  colors: number[] = [];
  indices: number[] = [];

  get empty(): boolean {
    return this.indices.length === 0;
  }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, color: THREE.Color): void {
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.colors.push(color.r, color.g, color.b);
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
    this.vertex(ax, ay, az, nx / len, ny / len, nz / len, color);
    this.vertex(bx, by, bz, nx / len, ny / len, nz / len, color);
    this.vertex(cx, cy, cz, nx / len, ny / len, nz / len, color);
    this.vertex(dx, dy, dz, nx / len, ny / len, nz / len, color);
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  tri(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    color: THREE.Color,
  ): void {
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (ny < 0) {
      const tx = bx;
      const ty = by;
      const tz = bz;
      bx = cx;
      by = cy;
      bz = cz;
      cx = tx;
      cy = ty;
      cz = tz;
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    const len = Math.hypot(nx, ny, nz) || 1;
    const base = this.positions.length / 3;
    this.vertex(ax, ay, az, nx / len, ny / len, nz / len, color);
    this.vertex(bx, by, bz, nx / len, ny / len, nz / len, color);
    this.vertex(cx, cy, cz, nx / len, ny / len, nz / len, color);
    this.indices.push(base, base + 1, base + 2);
  }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setIndex(this.indices);
    geometry.computeBoundingSphere();
    return geometry;
  }
}

export function meshFrom(
  accum: MeshAccum,
  material: THREE.Material,
  name: string,
  surface: string,
  kind: string,
): THREE.Mesh | null {
  if (accum.empty) return null;
  const mesh = new THREE.Mesh(accum.geometry(), material);
  mesh.name = name;
  mesh.receiveShadow = true;
  mesh.userData.surface = surface;
  mesh.userData.kind = kind;
  return mesh;
}

export function addRibbon(
  accum: MeshAccum,
  pts: number[],
  width: number,
  y: number,
  color: THREE.Color,
  offset = 0,
): void {
  const half = width * 0.5;
  for (let i = 0; i < pts.length - 2; i += 2) {
    const ax = pts[i]!;
    const az = pts[i + 1]!;
    const bx = pts[i + 2]!;
    const bz = pts[i + 3]!;
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.2) continue;
    const nx = (-dz / len) * half;
    const nz = (dx / len) * half;
    const ox = (-dz / len) * offset;
    const oz = (dx / len) * offset;
    accum.quad(
      ax + ox + nx, y, az + oz + nz,
      bx + ox + nx, y, bz + oz + nz,
      bx + ox - nx, y, bz + oz - nz,
      ax + ox - nx, y, az + oz - nz,
      color,
    );
  }
}

export function addPoly(accum: MeshAccum, pts: number[], y: number, color: THREE.Color): void {
  const ring: Array<[number, number]> = [];
  const last = pts.length >= 4 && pts[0] === pts[pts.length - 2] && pts[1] === pts[pts.length - 1] ? pts.length - 2 : pts.length;
  for (let i = 0; i < last; i += 2) ring.push([pts[i]!, pts[i + 1]!]);
  if (ring.length < 3) return;
  const shape = ring.map(([x, z]) => new THREE.Vector2(x, z));
  const faces = THREE.ShapeUtils.triangulateShape(shape, []);
  for (const face of faces) {
    const a = ring[face[0]!]!;
    const b = ring[face[1]!]!;
    const c = ring[face[2]!]!;
    accum.tri(a[0], y, a[1], b[0], y, b[1], c[0], y, c[1], color);
  }
}

export function surfaceMaterial(roughness: number, metalness = 0.04): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness,
    metalness,
  });
}
