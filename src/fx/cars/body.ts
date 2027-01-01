// Body and greenhouse surfaces. Each is an analytic (u, v) surface over the right half of the car.
// Heights are metres above the ground, z runs forward from the centre of gravity.
import { clamp, cross, curve, gauss, lerp, norm, planCurve, smooth, sub, type P2, type PlanCurve, type Poly, type Surface, type V3 } from "./geom";

export interface ArchSpec {
  z: number;
  y: number;
  r: number;
}

export interface BodySpec {
  /** Widest plan outline, [x, z] from the front centre to the rear centre. */
  plan: P2[];
  /** Height along the centreline and along the shoulder, [z, y]. */
  centre: P2[];
  edge: P2[];
  /** Extra height on the top surfaces: bulges, creases, ducktail. */
  relief: (x: number, z: number) => number;
  bottom: P2[];
  /** Inset profiles from the outline, [height fraction, inset], for nose, flank and tail. */
  front: P2[];
  side: P2[];
  rear: P2[];
  frontBlend: P2;
  rearBlend: P2;
  fillet: P2[];
  /** Outward push on the flanks: character lines, scoops. */
  sculpt: (z: number, y: number) => number;
  flare: { amp: number; width: number };
  spine: P2;
  arches: [ArchSpec, ArchSpec];
}

export interface GreenhouseSpec {
  /** Matching base and roof edge plan points from windshield centre to rear glass centre. */
  nodes: { b: P2; t: P2 }[];
  roof: P2[];
  crown: number;
  bulge: number;
  fillet: number;
}

interface Section {
  x: number;
  z: number;
  dx: number;
  dz: number;
  yb: number;
  ySr: number;
  a: P2;
  c: P2;
  b: P2;
  end: number;
  profile: (f: number) => number;
}

const softMin = (a: number, b: number, k: number): number => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - (h * h * k) / 4;
};
const softClamp = (v: number, lo: number, hi: number, k: number): number =>
  -softMin(-softMin(v, hi, k), -lo, k);

function numericNormal(surf: { p(u: number, v: number): V3 }, u: number, v: number, eu: number, ev: number, vMax: number): V3 {
  const du = sub(surf.p(u + eu, v), surf.p(u - eu, v));
  const dv = sub(surf.p(u, Math.min(vMax, v + ev)), surf.p(u, v - ev));
  return norm(cross(du, dv));
}

export class Body implements Surface {
  readonly plan: PlanCurve;
  readonly spec: BodySpec;
  private readonly centre: (z: number) => number;
  private readonly edge: (z: number) => number;
  private readonly bottomY: (z: number) => number;
  private readonly profiles: ((f: number) => number)[];
  private readonly filletR: (z: number) => number;
  private opening: P2[] = [];
  private cache = new Map<number, Section>();

  constructor(spec: BodySpec) {
    this.spec = spec;
    this.plan = planCurve(spec.plan, 0.04);
    this.centre = curve(spec.centre, 0.09);
    this.edge = curve(spec.edge, 0.09);
    this.bottomY = curve(spec.bottom, 0.05);
    this.profiles = [spec.front, spec.side, spec.rear].map((p) => curve(p, 0.035));
    this.filletR = curve(spec.fillet, 0.05);
  }

  setOpening(outline: P2[]): void {
    this.opening = outline;
    this.cache.clear();
  }

  clearCache(): void {
    this.cache.clear();
  }

  /** Height of the hood, belt and deck surface. */
  top(x: number, z: number): number {
    const ax = Math.abs(x);
    const w = 0.93;
    const t = ax / w;
    const c = this.centre(z);
    return lerp(c, this.edge(z), smooth(0.2, 0.86, t)) + this.spec.relief(ax, z);
  }

  fillet(z: number): number {
    return this.filletR(z);
  }

  topSurface(): Surface {
    return {
      p: (x, z) => [x, this.top(x, z), z],
      n: (x, z) => this.topNormal(x, z),
    };
  }

  topNormal(x: number, z: number): V3 {
    const e = 0.006;
    return norm([
      -(this.top(x + e, z) - this.top(x - e, z)) / (2 * e),
      1,
      -(this.top(x, z + e) - this.top(x, z - e)) / (2 * e),
    ]);
  }

  private push(z: number, y: number): number {
    let out = this.spec.sculpt(z, y);
    const { amp, width } = this.spec.flare;
    for (const arch of this.spec.arches) {
      const r = Math.hypot(z - arch.z, y - arch.y);
      if (r < arch.r + width * 4) out += amp * gauss(Math.max(0, r - arch.r - 0.012) / width);
    }
    return out;
  }

  section(u: number): Section {
    const cached = this.cache.get(u);
    if (cached) return cached;
    const s = this.spec;
    const mirror = u < 0 || u > 1;
    const uu = u < 0 ? -u : u > 1 ? 2 - u : u;
    const x = this.plan.x(uu) * (mirror ? -1 : 1);
    const z = this.plan.z(uu);
    const zs = softClamp(z, s.spine[0], s.spine[1], 0.3);
    const len = Math.hypot(x, zs - z) || 1e-6;
    const dx = -x / len;
    const dz = (zs - z) / len;
    const yb = this.bottomY(z);
    const wf = smooth(s.frontBlend[0], s.frontBlend[1], z);
    const wr = smooth(s.rearBlend[0], s.rearBlend[1], z);
    const [pf, ps, pr] = this.profiles as [(f: number) => number, (f: number) => number, (f: number) => number];
    const profile = (f: number): number => lerp(lerp(ps(f), pf(f), wf), pr(f), wr);
    const r = this.filletR(z);
    const H = (d: number): number => this.top(x + dx * d, z + dz * d);
    const d0 = profile(1);
    const rough = H(d0) - r - yb;
    const lean = clamp((profile(1) - profile(0.95)) / (0.05 * rough), -0.2, 2.2);
    const cd = d0 + lean * r;
    const bd = cd + r;
    const hb = H(bd);
    const cy = hb - ((H(bd + 0.01) - hb) / 0.01) * r;
    const ySr = cy - r;
    const ad = d0 - this.push(z, ySr);
    const zb = z + dz * bd;
    let end = 0;
    for (let i = 0; i < this.opening.length - 1; i++) {
      const p = this.opening[i]!;
      const q = this.opening[i + 1]!;
      if ((p[1] - zb) * (q[1] - zb) > 0 || p[1] === q[1]) continue;
      end = Math.max(end, lerp(p[0], q[0], (zb - p[1]) / (q[1] - p[1])));
    }
    const section: Section = { x, z, dx, dz, yb, ySr, a: [ad, ySr], c: [cd, cy], b: [bd, hb], end, profile };
    this.cache.set(u, section);
    return section;
  }

  private inset(s: Section, v: number): P2 {
    if (v <= 1) {
      const y = s.yb + v * (s.ySr - s.yb);
      const d = s.profile(Math.max(0, v)) - this.push(s.z, y);
      return [d, y];
    }
    if (v <= 2) {
      const t = v - 1;
      const k = 1 - t;
      return [
        k * k * s.a[0] + 2 * k * t * s.c[0] + t * t * s.b[0],
        k * k * s.a[1] + 2 * k * t * s.c[1] + t * t * s.b[1],
      ];
    }
    return s.b;
  }

  p(u: number, v: number): V3 {
    const s = this.section(u);
    if (v > 2) {
      // From the shoulder the surface runs straight inboard to the glass or the centreline.
      const x0 = s.x + s.dx * s.b[0];
      const z = s.z + s.dz * s.b[0];
      const x = lerp(x0, x0 < 0 ? 0 : Math.min(x0, s.end), Math.min(1, v - 2));
      return [x, this.top(x, z), z];
    }
    const [d, y] = this.inset(s, v);
    return [s.x + s.dx * d, y, s.z + s.dz * d];
  }

  n(u: number, v: number): V3 {
    if (v >= 2) {
      const p = this.p(u, v);
      return this.topNormal(p[0], p[2]);
    }
    return numericNormal(this, u, v, 0.0012, 0.008, 2);
  }

  /** Surface parameter v for a height on column u, valid on the flank and the shoulder radius. */
  vOf(u: number, y: number): number {
    const s = this.section(u);
    if (y <= s.ySr) return (y - s.yb) / (s.ySr - s.yb);
    let a = 1;
    let b = 2;
    for (let i = 0; i < 18; i++) {
      const m = (a + b) / 2;
      if (this.inset(s, m)[1] < y) a = m;
      else b = m;
    }
    return a;
  }

  private solve(axis: 0 | 2, target: number, y: number, u0: number, u1: number, rising: boolean): P2 {
    let a = u0;
    let b = u1;
    for (let i = 0; i < 24; i++) {
      const m = (a + b) / 2;
      const value = this.p(m, this.vOf(m, y))[axis];
      if (value < target === rising) a = m;
      else b = m;
    }
    const u = (a + b) / 2;
    return [u, this.vOf(u, y)];
  }

  uAt(z: number): number {
    let a = 0;
    let b = 1;
    for (let i = 0; i < 26; i++) {
      const m = (a + b) / 2;
      if (this.plan.z(m) > z) a = m;
      else b = m;
    }
    return (a + b) / 2;
  }

  /** Column whose shoulder point sits at the given z. */
  private uAtTop(z: number): number {
    let a = 0;
    let b = 1;
    for (let i = 0; i < 24; i++) {
      const m = (a + b) / 2;
      if (this.p(m, 2)[2] > z) a = m;
      else b = m;
    }
    return (a + b) / 2;
  }

  front(x: number, y: number): P2 {
    if (x <= 1e-6) return [0, this.vOf(0, y)];
    return this.solve(0, x, y, 0, this.uAt(this.spec.arches[0].z), true);
  }

  rear(x: number, y: number): P2 {
    if (x <= 1e-6) return [1, this.vOf(1, y)];
    return this.solve(0, x, y, this.uAt(this.spec.arches[1].z), 1, false);
  }

  side(z: number, y: number): P2 {
    return this.solve(2, z, y, 0, 1, false);
  }

  /** Column positions, denser where the plan turns and around the wheel arches. */
  columns(count: number): number[] {
    const n = 400;
    const cum = [0];
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n;
      const e = 0.006;
      const ax = this.plan.x(u + e) - this.plan.x(u - e);
      const az = this.plan.z(u + e) - this.plan.z(u - e);
      const bx = this.plan.x(Math.min(1, u + 3 * e)) - this.plan.x(Math.min(1, u + e));
      const bz = this.plan.z(Math.min(1, u + 3 * e)) - this.plan.z(Math.min(1, u + e));
      const turn = Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz));
      let w = 1 + Math.min(2, turn * 7);
      for (const arch of this.spec.arches) {
        const dz = Math.abs(this.plan.z(u) - arch.z);
        if (Math.abs(this.plan.x(u)) > 0.6) w += 1.4 * gauss((dz - arch.r) / 0.1) + (dz < arch.r ? 0.5 : 0);
      }
      cum.push(cum[i]! + w);
    }
    const total = cum[n]!;
    const us: number[] = [];
    let k = 0;
    for (let i = 0; i <= count; i++) {
      const target = (total * i) / count;
      while (k < n - 1 && cum[k + 1]! < target) k++;
      us.push(clamp((k + (target - cum[k]!) / (cum[k + 1]! - cum[k]!)) / n, 0, 1));
    }
    us[0] = 0;
    us[count] = 1;
    if (this.opening.length) {
      for (const z of [this.opening[0]![1], this.opening[this.opening.length - 1]![1]]) us.push(this.uAtTop(z));
    }
    return us.sort((a, b) => a - b);
  }
}

export class Greenhouse implements Surface {
  readonly spec: GreenhouseSpec;
  readonly length: number;
  readonly nodeU: number[];
  private readonly body: Body;
  private readonly ch: ((s: number) => number)[];
  private readonly roofY: (z: number) => number;

  constructor(spec: GreenhouseSpec, body: Body) {
    this.spec = spec;
    this.body = body;
    this.roofY = curve(spec.roof, 0.08);
    const nodes = spec.nodes;
    const s = [0];
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1]!;
      const b = nodes[i]!;
      const d = (Math.hypot(b.b[0] - a.b[0], b.b[1] - a.b[1]) + Math.hypot(b.t[0] - a.t[0], b.t[1] - a.t[1])) / 2;
      s.push(s[i - 1]! + d);
    }
    this.length = s[s.length - 1]!;
    this.nodeU = s.map((v) => v / this.length);
    const last = nodes.length - 1;
    const make = (get: (n: { b: P2; t: P2 }) => number, sign: number): ((v: number) => number) => {
      const knots: P2[] = [
        [-this.nodeU[1]!, sign * get(nodes[1]!)],
        ...nodes.map((n, i): P2 => [this.nodeU[i]!, get(n)]),
        [2 - this.nodeU[last - 1]!, sign * get(nodes[last - 1]!)],
      ];
      return curve(knots, 0.012);
    };
    this.ch = [make((n) => n.b[0], -1), make((n) => n.b[1], 1), make((n) => n.t[0], -1), make((n) => n.t[1], 1)];
  }

  outline(count: number): P2[] {
    return Array.from({ length: count + 1 }, (_, i): P2 => [Math.max(0, this.ch[0]!(i / count)), this.ch[1]!(i / count)]);
  }

  roof(x: number, z: number): number {
    return this.roofY(z) - this.spec.crown * (x / 0.55) ** 2;
  }

  private outward(u: number): P2 {
    const e = 0.004;
    const tx = this.ch[0]!(u + e) - this.ch[0]!(u - e) + this.ch[2]!(u + e) - this.ch[2]!(u - e);
    const tz = this.ch[1]!(u + e) - this.ch[1]!(u - e) + this.ch[3]!(u + e) - this.ch[3]!(u - e);
    const l = Math.hypot(tx, tz) || 1;
    return [-tz / l, tx / l];
  }

  p(u: number, v: number): V3 {
    const bx = this.ch[0]!(u);
    const bz = this.ch[1]!(u);
    const tx = this.ch[2]!(u);
    const tz = this.ch[3]!(u);
    const a: V3 = [bx, this.body.top(bx, bz) - 0.02, bz];
    const c: V3 = [tx, this.roof(tx, tz), tz];
    const span = Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]);
    const r = this.spec.fillet;
    const k = r / span;
    const e: V3 = [lerp(c[0], a[0], k), lerp(c[1], a[1], k), lerp(c[2], a[2], k)];
    if (v <= 1) {
      const [ox, oz] = this.outward(u);
      const out = this.spec.bulge * 4 * v * (1 - v);
      return [lerp(a[0], e[0], v) + ox * out, lerp(a[1], e[1], v) + out * 0.3, lerp(a[2], e[2], v) + oz * out];
    }
    const front = this.spec.nodes[0]!.t[1];
    const back = this.spec.nodes[this.spec.nodes.length - 1]!.t[1];
    const zs = softClamp(tz, back + 0.22, front - 0.22, 0.2);
    const len = Math.hypot(tx, zs - tz) || 1e-6;
    const dx = -tx / len;
    const dz = (zs - tz) / len;
    if (v <= 2) {
      const t = v - 1;
      const q: V3 = [tx + dx * r, this.roof(tx + dx * r, tz + dz * r), tz + dz * r];
      const w = 1 - t;
      return [0, 1, 2].map((i) => w * w * e[i]! + 2 * w * t * c[i]! + t * t * q[i]!) as V3;
    }
    const d = lerp(r, len, v - 2);
    const x = tx + dx * d;
    const z = tz + dz * d;
    return [x, this.roof(x, z), z];
  }

  n(u: number, v: number): V3 {
    if (v >= 2) {
      const p = this.p(u, v);
      const e = 0.01;
      return norm([
        -(this.roof(p[0] + e, p[2]) - this.roof(p[0] - e, p[2])) / (2 * e),
        1,
        -(this.roof(p[0], p[2] + e) - this.roof(p[0], p[2] - e)) / (2 * e),
      ]);
    }
    return numericNormal(this, u, clamp(v, 0.01, 1.99), 0.0015, 0.01, 2);
  }

  private solve(axis: 0 | 2, target: number, y: number, u0: number, u1: number, rising: boolean): P2 {
    let a = u0;
    let b = u1;
    let v = 0;
    for (let i = 0; i < 24; i++) {
      const m = (a + b) / 2;
      v = this.vOf(m, y);
      if (this.p(m, v)[axis] < target === rising) a = m;
      else b = m;
    }
    return [(a + b) / 2, v];
  }

  vOf(u: number, y: number): number {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 16; i++) {
      const m = (lo + hi) / 2;
      if (this.p(u, m)[1] < y) lo = m;
      else hi = m;
    }
    return (lo + hi) / 2;
  }

  /** Point on the side glass plane by z and height. */
  side(z: number, y: number): P2 {
    return this.solve(2, z, y, 0, 1, false);
  }

  columns(count: number): number[] {
    const us: number[] = [];
    const weights = this.nodeU.slice(1).map((u, i) => Math.max(u - this.nodeU[i]!, 0.035));
    const total = weights.reduce((a, b) => a + b, 0);
    weights.forEach((w, i) => {
      const n = Math.max(1, Math.round((w / total) * count));
      for (let k = 0; k < n; k++) us.push(lerp(this.nodeU[i]!, this.nodeU[i + 1]!, k / n));
    });
    us.push(1);
    return us;
  }
}

/** Convex hull, used for wheel arch trims that must stay a single convex region. */
export function hull(points: P2[]): Poly {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: P2[]): P2[] => {
    const out: P2[] = [];
    for (const p of list) {
      while (out.length > 1) {
        const a = out[out.length - 2]!;
        const b = out[out.length - 1]!;
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(pts), ...half([...pts].reverse())];
}
