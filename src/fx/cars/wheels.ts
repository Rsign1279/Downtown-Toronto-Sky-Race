// Wheel assemblies. Local axes: x is the axle with +x facing outward, origin at the wheel centre.
import { Buf, lathe, loft, range, type P2, type Rgb, type V3 } from "./geom";
import type { Detail } from "./kit";

export interface WheelSpec {
  radius: number;
  width: number;
  /** Rim radius as a share of tire radius. */
  rim: number;
  spokes: number;
  /** Angular half gap of each spoke pair at hub and rim, zero for single spokes. */
  splitHub: number;
  splitRim: number;
  /** Spoke half width at hub and rim in metres. */
  widthHub: number;
  widthRim: number;
  concave: number;
  face: Rgb;
  lip: Rgb;
  centreLock: boolean;
  caliper: Rgb;
  slick: boolean;
}

export interface WheelBufs {
  tire: Buf;
  rim: Buf;
  brake: Buf;
}

const dim = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k, 1];

export function buildWheel(s: WheelSpec, detail: Detail): WheelBufs {
  const tire = new Buf();
  const rim = new Buf();
  const brake = new Buf();
  const seg = [14, 24, 48][detail]!;
  const R = s.radius;
  const hw = s.width / 2;
  const rr = R * s.rim;

  const grooves: P2[] = [];
  if (detail === 2) {
    const n = 2;
    for (let i = 0; i < n; i++) {
      const c = ((i + 0.5) / n - 0.5) * s.width * 0.66;
      const w = s.slick ? 0.004 : 0.008;
      grooves.push([R, c + w], [R - 0.009, c], [R, c - w]);
    }
    grooves.sort((a, b) => b[1] - a[1]);
  }
  const side = (x: number): P2[] =>
    detail === 0
      ? [[rr, x * 0.86], [R * 0.93, x], [R * 0.998, x * 0.8]]
      : detail === 1
      ? [[rr - 0.004, x * 0.82], [rr + (R - rr) * 0.4, x * 0.985], [R * 0.94, x * 0.985], [R * 0.998, x * 0.78]]
      : [[rr - 0.004, x * 0.8], [rr + 0.004, x * 0.9], [rr + (R - rr) * 0.32, x * 0.985], [R * 0.915, x], [R * 0.96, x * 0.965], [R * 0.988, x * 0.88], [R * 0.998, x * 0.74]];
  const outer = side(hw);
  const inner = side(-hw).filter((_, i) => detail < 2 || i % 2 === 0).reverse();
  lathe(tire, [...outer, ...grooves, ...inner], seg, { color: [1, 1, 1, 1], crease: 0.6, from: () => [0, 0, 0] });

  const lipX = hw * 0.86;
  if (detail === 2) {
    // Raised sidewall ring, reads as moulded lettering from a distance.
    const mid = rr + (R - rr) * 0.52;
    lathe(tire, [[mid - 0.008, hw * 0.985], [mid - 0.006, hw * 0.998], [mid + 0.006, hw + 0.0008], [mid + 0.008, hw * 0.992]], seg, {
      color: [1.7, 1.7, 1.7, 1], from: () => [0, 0, 0], crease: 0.5,
    });
  }

  // Vertex alpha tells the paint layers how far out on the sidewall a point lies: 0 at the rim, 1 at the tread.
  for (let i = 0; i < tire.pos.length / 3; i++) {
    tire.col[i * 4 + 3] = Math.min(1, Math.max(0, (Math.hypot(tire.pos[i * 3 + 1]!, tire.pos[i * 3 + 2]!) - rr) / (R - rr)));
  }

  const lipProfile: P2[] = [
    [rr + 0.004, lipX - 0.004], [rr + 0.002, lipX + 0.005], [rr - 0.006, lipX + 0.006], [rr - 0.012, lipX],
    [rr - 0.018, lipX - 0.022],
  ];
  lathe(rim, detail < 2 ? [lipProfile[1]!, lipProfile[3]!] : lipProfile, seg, { color: s.lip, from: () => [-1, 0, 0], crease: 0.5 });
  const barrel: P2[] = [[rr - 0.018, lipX - 0.022], [rr - 0.03, -hw * 0.1], [rr - 0.022, -hw * 0.8]];
  lathe(rim, barrel, seg, { color: dim(s.face, 0.35), inward: true, from: () => [0, 0, 0] });

  const r0 = R * 0.14;
  const r1 = rr - 0.012;
  const faceAt = (t: number): number => lipX - 0.012 - s.concave * (1 - t) ** 1.5;
  const steps = [1, 2, s.spokes > 6 ? 4 : 6][detail]!;
  const lanes = s.splitRim > 0 ? [-1, 1] : [0];
  for (let k = 0; k < s.spokes; k++) {
    for (const lane of lanes) {
      const base = (k / s.spokes) * Math.PI * 2;
      const rings = range(steps).map((t): V3[] => {
        const r = r0 + (r1 - r0) * t;
        const a = base + lane * (s.splitHub + (s.splitRim - s.splitHub) * t);
        const w = s.widthHub + (s.widthRim - s.widthHub) * Math.sin((t * Math.PI) / 2);
        const f = faceAt(t);
        const b = Math.min(0.006, w * 0.35);
        const depth = 0.034 - 0.012 * t;
        const c = Math.cos(a);
        const n = Math.sin(a);
        const put = (side2: number, x: number): V3 => [x, r * c - side2 * n, r * n + side2 * c];
        return detail === 0
          ? [put(-w, f - depth), put(-w, f), put(w, f), put(w, f - depth)]
          : [put(-w * 0.7, f - depth), put(-w, f - b), put(-w + b, f), put(w - b, f), put(w, f - b), put(w * 0.7, f - depth)];
      });
      loft(rim, rings, { color: s.face, crease: 0.85 });
    }
  }

  const hubX = faceAt(0);
  const hub: P2[] = [[0.001, hubX + 0.012], [R * 0.075, hubX + 0.012], [R * 0.085, hubX + 0.008], [R * 0.09, hubX - 0.004], [R * 0.17, hubX - 0.002], [R * 0.185, hubX - 0.012], [R * 0.185, hubX - 0.05]];
  lathe(rim, detail === 0 ? [hub[0]!, hub[4]!, hub[6]!] : hub, Math.max(10, seg / 2), { color: dim(s.face, 0.8), from: () => [-1, 0, 0], crease: 0.6 });
  if (detail === 2) {
    if (s.centreLock) {
      const hex = [0.03, 0.034, 0.03].map((r, i): V3[] =>
        range(5).map((_, k): V3 => {
          const a = (k / 6) * Math.PI * 2;
          return [hubX + 0.008 + i * 0.013, Math.cos(a) * r, Math.sin(a) * r];
        }));
      loft(rim, hex, { caps: true, color: [0.9, 0.12, 0.08, 1], crease: 0.8 });
    } else {
      for (let k = 0; k < 5; k++) {
        const a = ((k + 0.5) / 5) * Math.PI * 2;
        const o: V3 = [hubX - 0.004, Math.cos(a) * R * 0.135, Math.sin(a) * R * 0.135];
        lathe(rim, [[0.0005, 0.011], [0.0075, 0.01], [0.009, 0]], 6, { origin: o, color: dim(s.lip, 0.45), from: () => [-1, o[1], o[2]] });
      }
    }
  }

  const disc = rr * 0.74;
  const dx = hubX - 0.062;
  const steel: Rgb = [0.72, 0.73, 0.75, 1];
  lathe(brake, [[disc * 0.42, dx + 0.022], [disc * 0.5, dx + 0.014], [disc * 0.52, dx]], Math.max(12, seg / 2), { color: [0.25, 0.25, 0.27, 1], from: () => [-1, 0, 0], crease: 0.5 });
  lathe(brake, [[disc * 0.52, dx], [disc * 0.995, dx], [disc, dx - 0.004], [disc, dx - 0.026]], seg, { color: steel, from: () => [-1, 0, 0], crease: 0.6 });
  lathe(brake, [[0.001, dx - 0.03], [rr - 0.03, dx - 0.03]], Math.max(12, seg / 2), { color: [0.03, 0.03, 0.035, 1], from: () => [-1, 0, 0] });
  if (detail === 2) {
    for (let k = 0; k < 40; k++) {
      const a = (k / 40) * Math.PI * 2;
      const r = disc * [0.62, 0.72, 0.82, 0.91][k % 4]!;
      const y = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const h = 0.0036;
      const n: V3 = [1, 0, 0];
      const c: Rgb = [0.02, 0.02, 0.02, 1];
      const x = dx + 0.0008;
      brake.quad(brake.vert([x, y - h, z], n, c), brake.vert([x, y, z - h], n, c), brake.vert([x, y + h, z], n, c), brake.vert([x, y, z + h], n, c));
    }
  }
  if (detail > 0) {
    const n = detail === 2 ? 10 : 5;
    const rings = range(n, -0.62, 0.62).map((a0): V3[] => {
      const a = a0 + Math.PI * 0.5;
      const e = 1 - 0.18 * Math.abs(a0 / 0.62) ** 4;
      const lo = disc * 0.7;
      const hi = disc * 0.7 + (Math.min(rr - 0.03, disc * 1.1) - disc * 0.7) * e;
      const x0 = dx - 0.02;
      const x1 = dx + 0.034 * e;
      const put = (r: number, x: number): V3 => [x, Math.cos(a) * r, Math.sin(a) * r];
      return [put(lo, x0), put(lo, x1 - 0.008), put(lo + 0.008, x1), put(hi - 0.01, x1), put(hi, x1 - 0.01), put(hi, x0)];
    });
    loft(brake, rings, { caps: true, color: s.caliper, crease: 0.7 });
  }
  return { tire, rim, brake };
}
