// Small CAD-like toolkit: smooth design curves, trimmed surface patches, lofts and ribbons.
import * as THREE from "three";

export type V3 = [number, number, number];
export type P2 = [number, number];
export type Rgb = [number, number, number] | [number, number, number, number];

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
export const smooth = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const gauss = (v: number): number => Math.exp(-v * v);
export const add = (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
};
export const range = (n: number, a = 0, b = 1): number[] =>
  Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);

function cubic(p0: number, p1: number, p2: number, p3: number, t: number): number {
  return (
    p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)))
  );
}

function sampleTable(table: Float64Array, f: number, left: (i: number) => number, right: (i: number) => number): number {
  const last = table.length - 1;
  const i = clamp(Math.floor(f), 0, last - 1);
  const at = (k: number): number => (k < 0 ? left(k) : k > last ? right(k) : table[k]!);
  return cubic(at(i - 1), at(i), at(i + 1), at(i + 2), f - i);
}

/** Smooth y(x) curve through knots, given in any order, blurred by sigma metres. */
export function curve(input: P2[], sigma = 0.05): (x: number) => number {
  const knots = [...input].sort((a, b) => a[0] - b[0]);
  const n = 220;
  const x0 = knots[0]![0];
  const x1 = knots[knots.length - 1]![0];
  const h = knots.slice(1).map((k, i) => k[0] - knots[i]![0]);
  const slope = h.map((dx, i) => (knots[i + 1]![1] - knots[i]![1]) / dx);
  const tangent = knots.map((_, i) => {
    const a = slope[i - 1];
    const b = slope[i];
    if (a === undefined || b === undefined) return a ?? b ?? 0;
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  const raw = new Float64Array(n + 1);
  let k = 0;
  for (let i = 0; i <= n; i++) {
    const x = lerp(x0, x1, i / n);
    while (k < h.length - 1 && x > knots[k + 1]![0]) k++;
    const dx = h[k] ?? 1;
    const t = (x - knots[k]![0]) / dx;
    const y0 = knots[k]![1];
    const y1 = knots[k + 1]![1];
    const t2 = t * t;
    const t3 = t2 * t;
    raw[i] =
      (2 * t3 - 3 * t2 + 1) * y0 +
      (t3 - 2 * t2 + t) * dx * tangent[k]! +
      (3 * t2 - 2 * t3) * y1 +
      (t3 - t2) * dx * tangent[k + 1]!;
  }
  const table = blur(raw, (sigma / (x1 - x0)) * n, (i) => 2 * raw[0]! - raw[-i]!, (i) => 2 * raw[n]! - raw[2 * n - i]!);
  return (x) => {
    const f = ((clamp(x, x0, x1) - x0) / (x1 - x0)) * n;
    return sampleTable(table, f, () => table[0]!, () => table[n]!);
  };
}

function blur(raw: Float64Array, sigma: number, left: (i: number) => number, right: (i: number) => number): Float64Array {
  if (sigma < 0.3) return raw;
  const reach = Math.min(raw.length - 1, Math.ceil(sigma * 3));
  const last = raw.length - 1;
  const out = new Float64Array(raw.length);
  for (let i = 0; i <= last; i++) {
    let sum = 0;
    let total = 0;
    for (let j = -reach; j <= reach; j++) {
      const w = Math.exp((-j * j) / (2 * sigma * sigma));
      const k = i + j;
      sum += w * (k < 0 ? left(k) : k > last ? right(k) : raw[k]!);
      total += w;
    }
    out[i] = sum / total;
  }
  return out;
}

export interface PlanCurve {
  x(u: number): number;
  z(u: number): number;
  length: number;
}

/** Plan view outline of the right half, front centre (u=0) to rear centre (u=1), arc length parametrised. */
export function planCurve(points: P2[], sigma = 0.03): PlanCurve {
  const flip = (p: P2): P2 => [-p[0], p[1]];
  const pts = [flip(points[1]!), ...points, flip(points[points.length - 2]!)];
  const dense: P2[] = [];
  for (let i = 1; i < pts.length - 2; i++) {
    for (let s = 0; s < 40; s++) {
      const t = s / 40;
      dense.push([
        cubic(pts[i - 1]![0], pts[i]![0], pts[i + 1]![0], pts[i + 2]![0], t),
        cubic(pts[i - 1]![1], pts[i]![1], pts[i + 1]![1], pts[i + 2]![1], t),
      ]);
    }
  }
  dense.push(points[points.length - 1]!);
  const n = 360;
  const arc = resample(dense, n);
  const sig = (sigma / arc.length) * n;
  const bx = blur(arc.x, sig, (i) => -arc.x[-i]!, (i) => -arc.x[2 * n - i]!);
  const bz = blur(arc.z, sig, (i) => arc.z[-i]!, (i) => arc.z[2 * n - i]!);
  bx[0] = 0;
  bx[n] = 0;
  return {
    x: (u) => sampleTable(bx, clamp(u, 0, 1) * n, (i) => -bx[-i]!, (i) => -bx[2 * n - i]!),
    z: (u) => sampleTable(bz, clamp(u, 0, 1) * n, (i) => bz[-i]!, (i) => bz[2 * n - i]!),
    length: arc.length,
  };
}

function resample(dense: P2[], n: number): { x: Float64Array; z: Float64Array; length: number } {
  const cum = [0];
  for (let i = 1; i < dense.length; i++) {
    cum.push(cum[i - 1]! + Math.hypot(dense[i]![0] - dense[i - 1]![0], dense[i]![1] - dense[i - 1]![1]));
  }
  const length = cum[cum.length - 1]!;
  const x = new Float64Array(n + 1);
  const z = new Float64Array(n + 1);
  let k = 0;
  for (let i = 0; i <= n; i++) {
    const s = (length * i) / n;
    while (k < dense.length - 2 && cum[k + 1]! < s) k++;
    const t = clamp((s - cum[k]!) / Math.max(1e-9, cum[k + 1]! - cum[k]!), 0, 1);
    x[i] = lerp(dense[k]![0], dense[k + 1]![0], t);
    z[i] = lerp(dense[k]![1], dense[k + 1]![1], t);
  }
  return { x, z, length };
}

/** Growable indexed triangle buffer. */
export class Buf {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  idx: number[] = [];

  vert(p: V3, n: V3, c: Rgb = [1, 1, 1, 1], u = 0, v = 0): number {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.col.push(c[0], c[1], c[2], c[3] ?? 1);
    this.uv.push(u, v);
    return this.pos.length / 3 - 1;
  }

  /** Adds a triangle, winding it to agree with its vertex normals and dropping slivers. */
  tri(a: number, b: number, c: number): void {
    const p = this.pos;
    const n = this.nor;
    const ux = p[b * 3]! - p[a * 3]!;
    const uy = p[b * 3 + 1]! - p[a * 3 + 1]!;
    const uz = p[b * 3 + 2]! - p[a * 3 + 2]!;
    const vx = p[c * 3]! - p[a * 3]!;
    const vy = p[c * 3 + 1]! - p[a * 3 + 1]!;
    const vz = p[c * 3 + 2]! - p[a * 3 + 2]!;
    const x = uy * vz - uz * vy;
    const y = uz * vx - ux * vz;
    const z = ux * vy - uy * vx;
    if (x * x + y * y + z * z < 1e-14) return;
    const s =
      x * (n[a * 3]! + n[b * 3]! + n[c * 3]!) +
      y * (n[a * 3 + 1]! + n[b * 3 + 1]! + n[c * 3 + 1]!) +
      z * (n[a * 3 + 2]! + n[b * 3 + 2]! + n[c * 3 + 2]!);
    if (s >= 0) this.idx.push(a, b, c);
    else this.idx.push(a, c, b);
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /** Appends the x-mirrored copy of everything added so far. */
  mirror(): void {
    const base = this.pos.length / 3;
    const count = base;
    const tris = this.idx.length;
    for (let i = 0; i < count; i++) {
      this.pos.push(-this.pos[i * 3]!, this.pos[i * 3 + 1]!, this.pos[i * 3 + 2]!);
      this.nor.push(-this.nor[i * 3]!, this.nor[i * 3 + 1]!, this.nor[i * 3 + 2]!);
      for (let k = 0; k < 4; k++) this.col.push(this.col[i * 4 + k]!);
      this.uv.push(this.uv[i * 2]!, this.uv[i * 2 + 1]!);
    }
    for (let i = 0; i < tris; i += 3) {
      this.idx.push(base + this.idx[i]!, base + this.idx[i + 2]!, base + this.idx[i + 1]!);
    }
  }

  /** Mirrored copy only, for parts whose two sides differ (text decals). */
  mirrored(): Buf {
    const out = new Buf();
    out.append(this);
    out.mirror();
    const cut = this.pos.length / 3;
    out.pos.splice(0, cut * 3);
    out.nor.splice(0, cut * 3);
    out.col.splice(0, cut * 4);
    out.uv.splice(0, cut * 2);
    out.idx = out.idx.slice(this.idx.length).map((i) => i - cut);
    return out;
  }

  append(other: Buf): void {
    const base = this.pos.length / 3;
    for (const v of other.pos) this.pos.push(v);
    for (const v of other.nor) this.nor.push(v);
    for (const v of other.col) this.col.push(v);
    for (const v of other.uv) this.uv.push(v);
    for (const v of other.idx) this.idx.push(base + v);
  }

  /** Copies a geometry in, placed at c and rotated about x then y then z. */
  add(geometry: THREE.BufferGeometry, c: V3, rot: V3 = [0, 0, 0], color?: Rgb): void {
    const matrix = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])).setPosition(c[0], c[1], c[2]);
    const turn = new THREE.Matrix3().getNormalMatrix(matrix);
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    const base = this.pos.length / 3;
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).applyMatrix4(matrix);
      n.fromBufferAttribute(normal, i).applyMatrix3(turn).normalize();
      this.vert([p.x, p.y, p.z], [n.x, n.y, n.z], color);
    }
    const count = geometry.index?.count ?? position.count;
    for (let i = 0; i < count; i += 3) {
      const at = (k: number): number => base + (geometry.index ? geometry.index.getX(i + k) : i + k);
      this.tri(at(0), at(1), at(2));
    }
  }

  /** Same triangles with coincident vertices joined, for normal weighting. */
  welded(): { geometry: THREE.BufferGeometry; map: number[] } {
    const seen = new Map<string, number>();
    const pos: number[] = [];
    const map: number[] = [];
    for (let i = 0; i < this.pos.length; i += 3) {
      const key = `${Math.round(this.pos[i]! * 1e5)},${Math.round(this.pos[i + 1]! * 1e5)},${Math.round(this.pos[i + 2]! * 1e5)}`;
      let id = seen.get(key);
      if (id === undefined) {
        id = pos.length / 3;
        seen.set(key, id);
        pos.push(this.pos[i]!, this.pos[i + 1]!, this.pos[i + 2]!);
      }
      map.push(id);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geometry.setIndex(this.idx.map((i) => map[i]!));
    return { geometry, map };
  }

  get triangles(): number {
    return this.idx.length / 3;
  }

  geometry(offsetY = 0, withColor = true, withUv = false): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    const position = new Float32Array(this.pos);
    if (offsetY) for (let i = 1; i < position.length; i += 3) position[i]! += offsetY;
    geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    if (withColor) geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(this.col), 4));
    if (withUv) geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    const wide = this.pos.length / 3 > 65535;
    geometry.setIndex(new THREE.BufferAttribute(wide ? new Uint32Array(this.idx) : new Uint16Array(this.idx), 1));
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    return geometry;
  }
}

export interface Surface {
  p(u: number, v: number): V3;
  n(u: number, v: number): V3;
}

export type Poly = P2[];

const area = (poly: Poly): number => {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
};

export const ccw = (poly: Poly): Poly => (area(poly) < 0 ? [...poly].reverse() : poly);

/** Splits a polygon into convex pieces so it can be used as a trim region. */
export function convexParts(input: Poly): Poly[] {
  const poly = ccw(input);
  const n = poly.length;
  let convex = true;
  for (let i = 0; i < n && convex; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    const c = poly[(i + 2) % n]!;
    if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) < -1e-9) convex = false;
  }
  if (convex) return [poly];
  const pts = poly.map((p) => new THREE.Vector2(p[0], p[1]));
  return THREE.ShapeUtils.triangulateShape(pts, []).map((t) => ccw(t.map((i) => poly[i]!)));
}

const sideOf = (a: P2, b: P2, p: P2): number => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);

function split(poly: Poly, a: P2, b: P2): { inside: Poly; outside: Poly } {
  const inside: Poly = [];
  const outside: Poly = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const dp = sideOf(a, b, p);
    const dq = sideOf(a, b, q);
    if (dp >= 0) inside.push(p);
    if (dp <= 0) outside.push(p);
    if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) {
      const t = dp / (dp - dq);
      const m: P2 = [lerp(p[0], q[0], t), lerp(p[1], q[1], t)];
      inside.push(m);
      outside.push(m);
    }
  }
  return { inside, outside };
}

function subtract(poly: Poly, cut: Poly): Poly[] {
  const n = cut.length;
  for (let i = 0; i < n; i++) {
    const a = cut[i]!;
    const b = cut[(i + 1) % n]!;
    if (poly.every((p) => sideOf(a, b, p) <= 1e-12)) return [poly];
  }
  const out: Poly[] = [];
  let rest = poly;
  for (let i = 0; i < n && rest.length > 2; i++) {
    const a = cut[i]!;
    const b = cut[(i + 1) % n]!;
    if (rest.every((p) => sideOf(a, b, p) >= 0)) continue;
    const { inside, outside } = split(rest, a, b);
    if (outside.length > 2) out.push(outside);
    rest = inside;
  }
  return out;
}

function intersect(poly: Poly, clip: Poly): Poly {
  let rest = poly;
  for (let i = 0; i < clip.length && rest.length > 2; i++) {
    const a = clip[i]!;
    const b = clip[(i + 1) % clip.length]!;
    if (rest.every((p) => sideOf(a, b, p) >= 0)) continue;
    rest = split(rest, a, b).inside;
  }
  return rest.length > 2 ? rest : [];
}

export interface TessOptions {
  include?: Poly[];
  exclude?: Poly[];
  offset?: number;
  shift?: V3;
  color?: Rgb;
  flip?: boolean;
  uv?: (u: number, v: number, p: V3) => P2;
}

/** Tessellates a surface over a (u, v) grid, trimmed by convex include and exclude regions. */
export function tess(buf: Buf, surf: Surface, us: number[], vs: number[], opt: TessOptions = {}): void {
  const seen = new Map<number, number>();
  const offset = opt.offset ?? 0;
  let edges: [number, number, number, number] | null = null;
  // A cut that crosses the border of a cell lands on the straight edge the neighbouring cell draws, so no gap opens.
  const onEdge = (q: P2): V3 | null => {
    if (!edges) return null;
    const [u0, u1, v0, v1] = edges;
    const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-7;
    const alongV = near(q[0], u0) || near(q[0], u1);
    const alongU = near(q[1], v0) || near(q[1], v1);
    if (alongU === alongV) return null;
    const [a, b, t] = alongV
      ? [surf.p(q[0], v0), surf.p(q[0], v1), (q[1] - v0) / (v1 - v0)]
      : [surf.p(u0, q[1]), surf.p(u1, q[1]), (q[0] - u0) / (u1 - u0)];
    return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  };
  const put = (q: P2): number => {
    const key = Math.round((q[0] + 0.5) * 2e5) * 4194304 + Math.round((q[1] + 1) * 2e5);
    const found = seen.get(key);
    if (found !== undefined) return found;
    const n = surf.n(q[0], q[1]);
    let p = add(onEdge(q) ?? surf.p(q[0], q[1]), n, offset);
    if (opt.shift) p = add(p, opt.shift);
    const t = opt.uv?.(q[0], q[1], p);
    const id = buf.vert(p, opt.flip ? [-n[0], -n[1], -n[2]] : n, opt.color, t?.[0], t?.[1]);
    seen.set(key, id);
    return id;
  };
  for (let i = 0; i < us.length - 1; i++) {
    for (let j = 0; j < vs.length - 1; j++) {
      const cell: Poly = ccw([
        [us[i]!, vs[j]!],
        [us[i + 1]!, vs[j]!],
        [us[i + 1]!, vs[j + 1]!],
        [us[i]!, vs[j + 1]!],
      ]);
      let parts: Poly[] = opt.include ? opt.include.map((c) => intersect(cell, c)).filter((c) => c.length > 2) : [cell];
      for (const cut of opt.exclude ?? []) parts = parts.flatMap((part) => (intersect(part, cut).length ? subtract(part, cut) : [part]));
      edges = opt.include || parts.length !== 1 || parts[0] !== cell ? [us[i]!, us[i + 1]!, vs[j]!, vs[j + 1]!] : null;
      for (const part of parts) {
        const ids = part.map(put);
        if (ids.length === 4) {
          if ((i + j) % 2) buf.quad(ids[0]!, ids[1]!, ids[2]!, ids[3]!);
          else buf.quad(ids[1]!, ids[2]!, ids[3]!, ids[0]!);
        } else for (let k = 1; k < ids.length - 1; k++) buf.tri(ids[0]!, ids[k]!, ids[k + 1]!);
      }
    }
  }
}

/** Tessellates just one trimmed region with its own local grid. */
export function patch(buf: Buf, surf: Surface, region: Poly, nu: number, nv: number, opt: TessOptions = {}): void {
  const xs = region.map((p) => p[0]);
  const ys = region.map((p) => p[1]);
  tess(buf, surf, range(nu, Math.min(...xs), Math.max(...xs)), range(nv, Math.min(...ys), Math.max(...ys)), {
    ...opt,
    include: convexParts(region),
  });
}

export function densify(points: P2[], step: number, closed = false, scale: P2 = [1, 1]): P2[] {
  const out: P2[] = [];
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const d = Math.hypot((b[0] - a[0]) * scale[0], (b[1] - a[1]) * scale[1]);
    const n = Math.max(1, Math.ceil(d / step));
    for (let k = 0; k < n; k++) out.push([lerp(a[0], b[0], k / n), lerp(a[1], b[1], k / n)]);
  }
  if (!closed) out.push(points[points.length - 1]!);
  return out;
}

/** True for parameters on the car's centreline, where the two halves join. */
export const onCentre = (u: number): boolean => Math.abs(u) < 1e-6 || Math.abs(u - 1) < 1e-6;

/** Rounds polygon corners by corner cutting, leaving points on the centreline alone. */
export function chaikin(points: Poly, rounds = 2, cut = 0.25): Poly {
  let poly = points;
  for (let r = 0; r < rounds; r++) {
    const next: Poly = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      next.push(onCentre(a[0]) ? a : [lerp(a[0], b[0], cut), lerp(a[1], b[1], cut)]);
      next.push(onCentre(b[0]) ? b : [lerp(a[0], b[0], 1 - cut), lerp(a[1], b[1], 1 - cut)]);
    }
    poly = next.filter((p, i) => {
      const q = next[(i + 1) % next.length]!;
      return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-9;
    });
  }
  return poly;
}

export function grow(region: Poly, metres: number, scale: P2): Poly {
  const pts = ccw(region.map((p): P2 => [p[0] * scale[0], p[1] * scale[1]]));
  const n = pts.length;
  return pts.map((p, i) => {
    const a = pts[(i + n - 1) % n]!;
    const b = pts[(i + 1) % n]!;
    const e0 = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1;
    const e1 = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1;
    const nx = (p[1] - a[1]) / e0 + (b[1] - p[1]) / e1;
    const ny = -(p[0] - a[0]) / e0 - (b[0] - p[0]) / e1;
    const l = Math.max(0.6, (nx * nx + ny * ny) / 2);
    const edge = onCentre(p[0] / scale[0]);
    const x = edge ? p[0] : p[0] + (nx / l) * metres;
    return [x / scale[0], (p[1] + (ny / l) * metres) / scale[1]];
  });
}

/** Walls from a trimmed edge inward: gives lamps, grilles and wheel arches real depth. */
export function walls(buf: Buf, edge: V3[], inner: V3[], closed: boolean, color: Rgb, towards: V3): void {
  const n = edge.length;
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % n;
    const a = edge[i]!;
    const b = edge[j]!;
    if (Math.abs(a[0]) < 1e-4 && Math.abs(b[0]) < 1e-4) continue;
    const c = inner[j]!;
    const d = inner[i]!;
    let normal = norm(cross(sub(b, a), sub(d, a)));
    const mid = add(a, b);
    if (dot(normal, sub(towards, [mid[0] / 2, mid[1] / 2, mid[2] / 2])) < 0) normal = [-normal[0], -normal[1], -normal[2]];
    buf.quad(buf.vert(a, normal, color), buf.vert(b, normal, color), buf.vert(c, normal, color), buf.vert(d, normal, color));
  }
}

export interface RibbonOptions {
  width: number | ((t: number) => number);
  offset?: number;
  color?: Rgb;
  shift?: V3;
  closed?: boolean;
  step?: number;
  scale?: P2;
  uv?: (t: number, side: number) => P2;
}

/** Thin strip that follows a surface along a (u, v) path. Used for shut lines, trims and light bars. */
export function ribbon(buf: Buf, surf: Surface, path: P2[], opt: RibbonOptions): void {
  const pts = opt.step ? densify(path, opt.step, opt.closed, opt.scale ?? [4, 1]) : path;
  const n = pts.length;
  const p3 = pts.map((q) => surf.p(q[0], q[1]));
  let prev: [number, number] | null = null;
  let first: [number, number] | null = null;
  for (let i = 0; i < n; i++) {
    const a = p3[opt.closed ? (i + n - 1) % n : Math.max(0, i - 1)]!;
    const b = p3[opt.closed ? (i + 1) % n : Math.min(n - 1, i + 1)]!;
    const normal = surf.n(pts[i]![0], pts[i]![1]);
    const side = norm(cross(sub(b, a), normal));
    const t = i / Math.max(1, n - 1);
    const w = (typeof opt.width === "number" ? opt.width : opt.width(t)) / 2;
    let c = add(p3[i]!, normal, opt.offset ?? 0.002);
    if (opt.shift) c = add(c, opt.shift);
    const t0 = opt.uv?.(t, 0);
    const t1 = opt.uv?.(t, 1);
    const cur: [number, number] = [
      buf.vert(add(c, side, -w), normal, opt.color, t0?.[0], t0?.[1]),
      buf.vert(add(c, side, w), normal, opt.color, t1?.[0], t1?.[1]),
    ];
    if (prev) buf.quad(prev[0], prev[1], cur[1], cur[0]);
    else first = cur;
    prev = cur;
  }
  if (opt.closed && prev && first) buf.quad(prev[0], prev[1], first[1], first[0]);
}

export interface LoftOptions {
  closed?: boolean;
  caps?: boolean;
  color?: Rgb;
  crease?: number;
  /** Point the normals should face away from, overrides the automatic outward test. */
  from?: (ring: number) => V3;
  inward?: boolean;
  wrap?: boolean;
}

/** Skins a list of rings. Edges sharper than the crease cosine stay hard. */
export function loft(buf: Buf, rings: V3[][], opt: LoftOptions = {}): void {
  const closed = opt.closed ?? true;
  const crease = opt.crease ?? 0.72;
  const m = rings[0]!.length;
  const rows = opt.wrap ? rings.length : rings.length - 1;
  const cols = closed ? m : m - 1;
  const ringAt = (i: number): V3[] => rings[i % rings.length]!;
  const centre = (i: number): V3 => {
    if (opt.from) return opt.from(i % rings.length);
    const ring = ringAt(i);
    const c: V3 = [0, 0, 0];
    for (const p of ring) for (let k = 0; k < 3; k++) c[k]! += p[k]! / m;
    return c;
  };
  const face: V3[][] = [];
  let sign = 0;
  for (let i = 0; i < rows; i++) {
    const row: V3[] = [];
    const mid = centre(i);
    for (let j = 0; j < cols; j++) {
      const a = ringAt(i)[j]!;
      const b = ringAt(i + 1)[j]!;
      const c = ringAt(i + 1)[(j + 1) % m]!;
      const d = ringAt(i)[(j + 1) % m]!;
      const raw = cross(sub(c, a), sub(d, b));
      row.push(raw);
      sign += dot(raw, sub(a, mid));
    }
    face.push(row);
  }
  const s = (sign < 0 ? -1 : 1) * (opt.inward ? -1 : 1);
  for (const row of face) for (let j = 0; j < cols; j++) row[j] = [row[j]![0] * s, row[j]![1] * s, row[j]![2] * s];
  const normalAt = (i: number, j: number, di: number, dj: number): V3 => {
    const own = norm(face[i]![j]!);
    const sum: V3 = [0, 0, 0];
    for (const a of [0, di]) {
      for (const b of [0, dj]) {
        let r = i + a;
        let c = j + b;
        if (opt.wrap) r = (r + rows) % rows;
        if (closed) c = (c + cols) % cols;
        const f = face[r]?.[c];
        if (!f) continue;
        const unit = norm(f);
        if (dot(unit, own) < crease) continue;
        for (let k = 0; k < 3; k++) sum[k]! += f[k]!;
      }
    }
    return norm(sum);
  };
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const a = buf.vert(ringAt(i)[j]!, normalAt(i, j, -1, -1), opt.color);
      const b = buf.vert(ringAt(i + 1)[j]!, normalAt(i, j, 1, -1), opt.color);
      const c = buf.vert(ringAt(i + 1)[(j + 1) % m]!, normalAt(i, j, 1, 1), opt.color);
      const d = buf.vert(ringAt(i)[(j + 1) % m]!, normalAt(i, j, -1, 1), opt.color);
      buf.quad(a, b, c, d);
    }
  }
  if (opt.caps && !opt.wrap) {
    for (const end of [0, rings.length - 1]) {
      const ring = rings[end]!;
      const other = rings[end === 0 ? 1 : end - 1]!;
      let normal: V3 = [0, 0, 0];
      for (let j = 1; j < m - 1; j++) normal = add(normal, cross(sub(ring[j]!, ring[0]!), sub(ring[j + 1]!, ring[0]!)));
      normal = norm(normal);
      if (dot(normal, sub(ring[0]!, other[0]!)) < 0) normal = [-normal[0], -normal[1], -normal[2]];
      const ids = ring.map((p) => buf.vert(p, normal, opt.color));
      const mid = ring.reduce((c, p): V3 => add(c, p, 1 / m), [0, 0, 0] as V3);
      const hub = buf.vert(mid, normal, opt.color);
      for (let j = 0; j < m; j++) buf.tri(hub, ids[j]!, ids[(j + 1) % m]!);
    }
  }
}

/** Round tube along a 3D path. */
export function tube(buf: Buf, path: V3[], radius: number | ((t: number) => number), sides: number, opt: LoftOptions = {}): void {
  const n = path.length;
  let up: V3 = [0, 1, 0];
  const rings = path.map((p, i) => {
    const a = path[opt.wrap ? (i + n - 1) % n : Math.max(0, i - 1)]!;
    const b = path[opt.wrap ? (i + 1) % n : Math.min(n - 1, i + 1)]!;
    const t = norm(sub(b, a));
    if (Math.abs(dot(t, up)) > 0.95) up = Math.abs(t[0]) > 0.7 ? [0, 0, 1] : [1, 0, 0];
    const s = norm(cross(t, up));
    up = cross(s, t);
    const r = typeof radius === "number" ? radius : radius(i / Math.max(1, n - 1));
    return Array.from({ length: sides }, (_, k): V3 => {
      const ang = (k / sides) * Math.PI * 2;
      return add(add(p, s, Math.cos(ang) * r), up, Math.sin(ang) * r);
    });
  });
  loft(buf, rings, { crease: 0.3, ...opt });
}

/** Revolves a (radius, x) profile about the x axis. */
export function lathe(
  buf: Buf,
  profile: P2[],
  segments: number,
  opt: LoftOptions & { origin?: V3; axis?: "x" | "z" } = {},
): void {
  const o = opt.origin ?? [0, 0, 0];
  const rings = Array.from({ length: segments }, (_, i) => {
    const a = (i / segments) * Math.PI * 2;
    return profile.map(([r, x]): V3 =>
      opt.axis === "z"
        ? [o[0] + Math.cos(a) * r, o[1] + Math.sin(a) * r, o[2] + x]
        : [o[0] + x, o[1] + Math.cos(a) * r, o[2] + Math.sin(a) * r],
    );
  });
  loft(buf, rings, { closed: false, wrap: true, ...opt });
}
