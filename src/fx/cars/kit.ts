// Shared construction helpers used by every body style.
import { adapter } from "./materialsAdapter";
import { hull, type Body, type Greenhouse } from "./body";
import {
  add, Buf, ccw, chaikin, clamp, lerp, convexParts, cross, densify, grow, lathe, loft, norm, onCentre, patch, range, ribbon, smooth, sub, tess, tube, walls,
  type P2, type Poly, type Rgb, type Surface, type V3,
} from "./geom";

export type PartName =
  | "paint" | "roof" | "trim" | "cabin" | "glass" | "metal" | "head" | "tail" | "decal" | "glow" | "cockpit" | "damage";

export type Detail = 0 | 1 | 2;

export const grey = (v: number, a = 1): Rgb => [v, v, v, a];
export const BLACK = grey(0.05);
export const GLOSS = grey(0.09);
export const DARK = grey(0.16);
export const MID = grey(0.45);
export const LIGHT = grey(1);
export const LENS: Rgb = [1, 1, 1, 0.2];
export const RED_LENS: Rgb = [0.55, 0.02, 0.02, 0.45];

/** Regions of the decal atlas in texture space. */
export const ATLAS = {
  number: [0.0, 0.5, 0.5, 1.0],
  plate: [0.5, 0.75, 1.0, 1.0],
  accent: [0.75, 0.25],
  second: [0.75, 0.62],
  /** Soft dark line across u, for panel gaps. */
  /** Few texels across and empty space on both sides. A wide strip shrinks to a mip level that mixes in the number and the accents. */
  seam: [116 / 512, 140 / 512, 0.25],
} as const;

export class Kit {
  readonly half = new Map<PartName, Buf>();
  readonly full = new Map<PartName, Buf>();
  readonly cuts: Poly[] = [];
  private readonly archCuts: Poly[] = [];
  readonly labels = new Set<string>();
  readonly scale: P2;

  constructor(readonly body: Body, readonly gh: Greenhouse, readonly detail: Detail) {
    this.scale = [body.plan.length, 0.6];
  }

  buf(name: PartName, full = false): Buf {
    const map = full ? this.full : this.half;
    let buf = map.get(name);
    if (!buf) {
      buf = new Buf();
      map.set(name, buf);
    }
    return buf;
  }

  /** Box part, bevelled by the materials library when it is thick enough. */
  box(buf: Buf, c: V3, size: V3, bevel: number, color?: Rgb, rot: V3 = [0, 0, 0]): void {
    const geometry = adapter.box(size, bevel, this.detail === 2 ? 2 : 1);
    buf.add(geometry, c, rot, color);
    geometry.dispose();
  }

  /** Appends a closed shell after giving it the materials library's area weighted normals. */
  shell(target: Buf, shell: Buf): void {
    const { geometry, map } = shell.welded();
    if (adapter.weight(geometry)) {
      const normal = geometry.getAttribute("normal");
      map.forEach((id, i) => {
        shell.nor[i * 3] = normal.getX(id);
        shell.nor[i * 3 + 1] = normal.getY(id);
        shell.nor[i * 3 + 2] = normal.getZ(id);
      });
    }
    geometry.dispose();
    target.append(shell);
  }

  /** Low detail draws flat facets under the true surface, so everything layered on top rides a little higher. */
  get lift(): number {
    return this.detail === 0 ? 0.012 : 0;
  }

  label(...names: string[]): void {
    for (const name of names) this.labels.add(name);
  }

  /** Low detail only opens the wheel arches and layers everything else on top. */
  shellCuts(): Poly[] {
    return this.detail === 0 ? this.archCuts : [...this.archCuts, ...this.cuts];
  }

  /** Removes a region from the painted shell. */
  cut(region: Poly): Poly {
    this.cuts.push(...convexSafe(region));
    return region;
  }

  /** Swaps a region of the painted shell for another material, flush with the surface. */
  inlay(region: Poly, name: PartName, color: Rgb, offset = 0, nu = 10, nv = 6): void {
    this.cut(region);
    this.overlay(region, name, color, offset, nu, nv);
  }

  overlay(region: Poly, name: PartName, color: Rgb, offset = 0.002, nu = 10, nv = 6): void {
    const k = [0.45, 0.6, 1][this.detail]!;
    patch(this.buf(name), this.body, region, Math.max(1, Math.round(nu * k)), Math.max(1, Math.round(nv * k)), { color, offset: offset + this.lift });
  }

  /** Cuts a recess with real walls and a floor. */
  pocket(region: Poly, shift: V3, floor: Rgb, wall: Rgb, floorPart: PartName = "trim"): void {
    this.cut(region);
    const edge2 = densify(ccw(region), this.detail === 2 ? 0.03 : 0.09, true, this.scale);
    const edge = edge2.map((q) => this.body.p(q[0], q[1]));
    const inner = edge.map((p) => add(p, shift));
    const mid: V3 = [0, 0, 0];
    for (const p of inner) for (let k = 0; k < 3; k++) mid[k]! += p[k]! / inner.length;
    walls(this.buf("trim"), edge, inner, true, wall, mid);
    patch(this.buf(floorPart), this.body, region, this.detail === 2 ? 10 : 6, 3, { color: floor, shift });
  }

  /** Dark opening with slats, the usual grille or intake. */
  grille(region: Poly, depth: V3, slats: number, bars: number, color: Rgb = DARK, frame?: Rgb, reach = Infinity): void {
    if (this.detail === 0) {
      this.inlay(region, "trim", BLACK, 0, 8, 4);
    } else {
      this.pocket(region, depth, grey(0.015), grey(0.05));
      const vs = region.map((p) => p[1]);
      const us = region.map((p) => p[0]);
      const [v0, v1] = [Math.min(...vs), Math.max(...vs)];
      const [u0, u1] = [Math.min(...us), Math.max(...us)];
      const shift: V3 = [depth[0] * 0.3, depth[1] * 0.3, depth[2] * 0.3];
      const n = this.detail === 2 ? slats : Math.ceil(slats / 2);
      for (let i = 1; i <= n; i++) {
        const v = v0 + ((v1 - v0) * i) / (n + 1);
        const span = scan(region, v, 1);
        if (span) ribbon(this.buf("trim"), this.body, [[span[0], v], [Math.min(span[1], reach), v]], { width: 0.007, color, shift, step: 0.05, scale: this.scale });
      }
      if (this.detail === 2) {
        for (let i = 1; i <= bars; i++) {
          const u = u0 + ((u1 - u0) * i) / (bars + 1);
          const span = scan(region, u, 0);
          if (span) ribbon(this.buf("trim"), this.body, [[u, span[0]], [u, span[1]]], { width: 0.005, color, shift: [shift[0] * 1.1, shift[1] * 1.1, shift[2] * 1.1] });
        }
      }
    }
    if (frame) this.rim(region, "trim", frame, 0.012, 0.002);
  }

  /** Border line around a region. */
  rim(region: Poly, name: PartName, color: Rgb, width: number, offset = 0.0015): void {
    const path = densify(ccw(region), [0.3, 0.1, 0.04][this.detail]!, true, this.scale);
    if (path.some((q) => onCentre(q[0]))) {
      const open = openAtCentre(path);
      ribbon(this.buf(name), this.body, open, { width, offset: offset + this.lift, color });
    } else ribbon(this.buf(name), this.body, path, { width, offset: offset + this.lift, color, closed: true });
  }

  /** Panel gap: a dark core that fades out on both sides, so it stays an even line once it is thinner than a pixel. */
  seam(path: P2[], width = 0.0075, surf: Surface = this.body): void {
    if (this.detail === 0) return;
    const scale: P2 = surf === this.body ? this.scale : [1, 1];
    const [u0, u1, v] = ATLAS.seam;
    ribbon(this.buf("decal"), surf, path, {
      width: width * (this.detail === 2 ? 3 : 3.6),
      offset: 0.003,
      uv: (_t, side) => [side ? u1 : u0, v],
      step: this.detail === 2 ? 0.035 : 0.08,
      scale,
    });
  }

  line(path: P2[], name: PartName, color: Rgb, width: number | ((t: number) => number), offset: number, shift?: V3): void {
    ribbon(this.buf(name), this.body, path, {
      width, offset: offset + this.lift, color, step: [0.12, 0.08, 0.03][this.detail]!, scale: this.scale, ...(shift ? { shift } : {}),
    });
  }

  /** Runs a small cross section along the body outline: splitters, skirts, lips. [outset, height] pairs. */
  skirt(name: PartName, color: Rgb, u0: number, u1: number, y: (u: number) => number, section: P2[], n: number): void {
    const plan = this.body.plan;
    const rings = range(Math.max(3, Math.round(n * [0.3, 0.6, 1][this.detail]!)), u0, u1).map((u) => {
      const e = 0.003;
      const tx = plan.x(u + e) - plan.x(u - e);
      const tz = plan.z(u + e) - plan.z(u - e);
      const l = Math.hypot(tx, tz) || 1;
      const base = y(u);
      return section.map(([out, up]): V3 => {
        const x = plan.x(u) - (tz / l) * out;
        return [Math.max(0, x), base + up, plan.z(u) + (tx / l) * out];
      });
    });
    loft(this.buf(name), rings, { caps: true, color, crease: 0.75 });
  }

  /** Round lamp unit: bezel, bowl and lit core, facing along the given direction. */
  projector(centre: V3, radius: number, part: "head" | "tail", facing: 1 | -1, tilt = 0): void {
    const sides = this.detail === 2 ? 20 : 10;
    const [x, y, z] = centre;
    const f = facing;
    const shell: P2[] = [[radius * 1.18, 0.004 * f], [radius * 1.12, 0.012 * f], [radius, 0.006 * f], [radius * 0.72, -0.018 * f]];
    lathe(this.buf("metal"), shell, sides, { origin: [x, y, z + tilt], axis: "z", color: grey(0.7), from: () => [x, y, z - f], crease: 0.5 });
    const dome: P2[] = [[radius * 0.74, -0.016 * f], [radius * 0.55, 0], [radius * 0.28, 0.008 * f], [0.0005, 0.011 * f]];
    lathe(this.buf(part), dome, sides, { origin: [x, y, z + tilt], axis: "z", from: () => [x, y, z - f], crease: 0.3 });
  }

  exhaust(x: number, y: number, z: number, radius: number, squash = 1): void {
    const sides = [7, 12, 24][this.detail]!;
    const ring = (r: number, dz: number): V3[] =>
      Array.from({ length: sides }, (_, k): V3 => {
        const a = (k / sides) * Math.PI * 2;
        return [x + Math.cos(a) * r * squash, y + Math.sin(a) * r, z + dz];
      });
    loft(this.buf("metal"), [ring(radius * 0.94, 0.12), ring(radius, 0.02), ring(radius, 0.004), ring(radius * 0.95, 0), ring(radius * 0.87, 0.004), ring(radius * 0.84, 0.05)], {
      color: grey(0.8), crease: 0.5, from: (i) => [x, y, z + (i < 4 ? 0.06 : 0.06)],
    });
    const hole = this.buf("trim");
    const hub = hole.vert([x, y, z + 0.035], [0, 0, -1], grey(0.01));
    const ids = ring(radius * 0.86, 0.035).map((p) => hole.vert(p, [0, 0, -1], grey(0.01)));
    ids.forEach((id, k) => hole.tri(hub, id, ids[(k + 1) % sides]!));
  }

  mirror(z: number, y: number, x: number, color: PartName): void {
    const sides = [6, 8, 18][this.detail]!;
    const steps = [2, 4, 8][this.detail]!;
    const rings: V3[][] = [];
    const width = 0.19;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const k = Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 4)) * 0.88 + 0.12;
      const px = x + t * width;
      rings.push(
        Array.from({ length: sides }, (_, s): V3 => {
          const a = (s / sides) * Math.PI * 2;
          const zz = Math.cos(a);
          const yy = Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.8;
          return [px, y + t * 0.012 + yy * 0.062 * k, z - t * 0.035 + (zz > 0 ? zz * 0.085 : zz * 0.03) * k];
        }),
      );
    }
    const housing = new Buf();
    loft(housing, rings, { caps: true, crease: 0.5 });
    this.shell(this.buf(color), housing);
    // Black lower shell, split from the painted cap the way most road cars do it.
    if (this.detail === 2) {
      const base = rings.map((ring): V3[] => {
        const [cy, cz] = [ring.reduce((n, p) => n + p[1], 0) / sides, ring.reduce((n, p) => n + p[2], 0) / sides];
        return range(8, Math.PI * 1.06, Math.PI * 1.94).map((a): V3 => {
          const at = (a / (Math.PI * 2)) * sides;
          const [i, t] = [Math.floor(at), at % 1];
          const [p, q] = [ring[i % sides]!, ring[(i + 1) % sides]!];
          return [p[0], cy + (lerp(p[1], q[1], t) - cy) * 1.05, cz + (lerp(p[2], q[2], t) - cz) * 1.05];
        });
      });
      loft(this.buf("trim"), base, { closed: false, color: GLOSS, crease: 0.5, from: () => [x + width / 2, y, z] });
    }
    const glass = this.buf("metal");
    const face: V3[] = [];
    for (let s = 0; s < 12; s++) {
      const a = (s / 12) * Math.PI * 2;
      const cx = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.6;
      const sy = Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.6;
      face.push([x + width * 0.52 + cx * 0.082, y + 0.006 + sy * 0.044, z - 0.0525 - cx * 0.012]);
    }
    const n: V3 = norm([0.14, 0, -1]);
    const ids = face.map((p) => glass.vert(p, n, grey(0.5)));
    for (let k = 1; k < 11; k++) glass.tri(ids[0]!, ids[k]!, ids[k + 1]!);
    loft(this.buf("trim"), [[x - 0.09, y - 0.1, 0.07, 0.014], [x - 0.03, y - 0.075, 0.055, 0.013], [x + 0.03, y - 0.045, 0.042, 0.012], [x + 0.06, y - 0.02, 0.035, 0.012]].map(([mx, my, w, h]): V3[] => [
      [mx!, my! - h!, z - w! * 0.6], [mx!, my! + h!, z - w! * 0.6], [mx!, my! + h! * 1.2, z], [mx!, my! + h!, z + w! * 0.8], [mx!, my! - h!, z + w! * 0.8],
    ]), { color: BLACK, crease: 0.6 });
    this.label("mirrors");
  }

  plate(y: number, z: number, tilt = 0): void {
    const buf = this.buf("decal", true);
    const [a, b, c, d] = ATLAS.plate;
    const w = 0.155;
    const h = 0.078;
    const n: V3 = norm([0, Math.sin(tilt), -Math.cos(tilt)]);
    const lean = Math.sin(tilt) * h;
    const p = (sx: number, sy: number): V3 => [sx * w, y + sy * h, z + sy * lean - 0.007];
    const e = 0.004;
    buf.quad(
      buf.vert(p(1, -1), n, LIGHT, a + e, b + e), buf.vert(p(-1, -1), n, LIGHT, c - e, b + e),
      buf.vert(p(-1, 1), n, LIGHT, c - e, d - e), buf.vert(p(1, 1), n, LIGHT, a + e, d - e),
    );
    this.box(this.buf("trim", true), [0, y, z + 0.001], [0.33, 0.172, 0.012], 0.004, GLOSS, [tilt, 0, 0]);
    this.label("plate");
  }

  /** Race number roundel on both doors, reading the right way round on each side. */
  doorNumber(z: number, y: number, size: number): void {
    const steps = 5;
    const region: Poly = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as P2[]).map(([a, b]) => this.body.side(z + (a * size) / 2, y + (b * size) / 2));
    const [x0, y0, x1, y1] = ATLAS.number;
    for (const flip of [false, true]) {
      const buf = new Buf();
      patch(buf, this.body, region, steps, steps, {
        offset: 0.0045 + this.lift,
        uv: (_u, _v, p) => {
          let s = clamp((z + size / 2 - p[2]) / size, 0.01, 0.99);
          if (flip) s = 1 - s;
          return [x0 + (x1 - x0) * s, y0 + (y1 - y0) * clamp((p[1] - y + size / 2) / size, 0.01, 0.99)];
        },
      });
      this.buf("decal", true).append(flip ? buf.mirrored() : buf);
    }
    this.label("raceNumber");
  }

  /** Number on an upward facing surface, readable from the front or from behind. */
  topNumber(surf: Surface, z: number, size: number, fromFront: boolean): void {
    const [x0, y0, x1, y1] = ATLAS.number;
    const buf = this.buf("decal", true);
    tess(buf, surf, range(4, -size / 2, size / 2), range(4, z - size / 2, z + size / 2), {
      offset: 0.003,
      uv: (_u, _v, p) => {
        const s = fromFront ? -1 : 1;
        return [x0 + (x1 - x0) * clamp(0.5 - (s * p[0]) / size, 0.01, 0.99), y0 + (y1 - y0) * clamp((s * (p[2] - z)) / size + 0.5, 0.01, 0.99)];
      },
    });
  }

  /** Liner behind each wheel arch, starting at the painted lip. */
  arches(): void {
    for (const arch of this.body.spec.arches) {
      const n = [10, 18, 36][this.detail]!;
      const u = this.body.uAt(arch.z);
      const sill = (z: number, r: number): number =>
        Math.asin(clamp((this.body.section(this.body.uAt(z)).yb - 0.002 - arch.y) / r, -0.95, 0.9));
      const sweep = (r: number): number[] => range(n, sill(arch.z + r, r), Math.PI - sill(arch.z - r, r));
      const arc: P2[] = sweep(arch.r).map((a) => this.body.side(arch.z + Math.cos(a) * arch.r, arch.y + Math.sin(a) * arch.r));
      const rows = [1, 3, 5][this.detail]!;
      const headroom = this.body.top(this.body.plan.x(u) - 0.1, arch.z) - arch.y - arch.r;
      const crown = Math.max(0.018, Math.min(this.body.spec.flare.width * 2.4, headroom - 0.022, headroom - this.body.fillet(arch.z) * 0.85));
      // Only the crown has to stay clear of the shoulder. Down the flanks the ring takes in the whole swell.
      const lipWidth = (a: number): number => lerp(Math.max(crown, this.body.spec.flare.width * 2.8), crown, smooth(0.45, 0.9, Math.sin(a)));
      const paint = this.buf("paint");
      let seamLine = arc;
      let prev: number[] | null = null;
      for (let j = 0; j <= rows; j++) {
        const outer = sweep(arch.r + crown * (j / rows) ** 1.3).map((a) => {
          const grown = arch.r + lipWidth(a) * (j / rows) ** 1.3;
          return this.body.side(arch.z + Math.cos(a) * grown, arch.y + Math.sin(a) * grown);
        });
        // Past the cut the ring dips under the shell. Left at the same height, the two would show through each other in shards.
        const under = 0.006 * Math.max(0, j - Math.floor(rows * 0.7));
        const row = outer.map((q) => {
          const n = this.body.n(q[0], q[1]);
          return paint.vert(sub(this.body.p(q[0], q[1]), [n[0] * under, n[1] * under, n[2] * under]), n);
        });
        if (prev) for (let i = 0; i < n; i++) paint.quad(prev[i]!, prev[i + 1]!, row[i + 1]!, row[i]!);
        prev = row;
        if (j === Math.floor(rows * 0.7)) seamLine = outer;
      }
      // The shell is trimmed inside the ring, so the two overlap slightly and no gap can open between them.
      this.archCuts.push(hull([[seamLine[0]![0], -0.6], ...seamLine, [seamLine[n]![0], -0.6]]));
      const edge = arc.map((q) => this.body.p(q[0], q[1]));
      const lip = edge.map((p): V3 => [p[0] - 0.022, p[1], p[2]]);
      const mid: V3 = [this.body.p(u, 0.4)[0] - 0.1, arch.y, arch.z];
      walls(this.buf("paint"), edge, lip, false, LIGHT, mid);
      const back = edge.map((p): V3 => [0.46, p[1] + 0.01, p[2]]);
      const liner = this.buf("trim");
      const first = liner.nor.length;
      walls(liner, lip, back, false, grey(0.015), mid);
      const hub = liner.vert([0.46, arch.y, arch.z], [1, 0, 0], grey(0.008));
      const ids = back.map((p) => liner.vert(p, [1, 0, 0], grey(0.008)));
      for (let i = 0; i < ids.length - 1; i++) liner.tri(hub, ids[i]!, ids[i + 1]!);
      // Tilted down in the shading, so the faint sheen of the well shows road instead of a crescent of blue sky.
      for (let i = first; i < liner.nor.length; i++) liner.nor[i] = [0.8, -0.6, 0][i % 3]!;
    }
    this.label("arches", "liners");
  }

  /** Flat floor and a dark cockpit tub that closes the body below the glass. */
  floorAndTub(us: number[], drop: number): void {
    const trim = this.buf("trim");
    const body = this.body;
    const inArch = (z: number): boolean => body.spec.arches.some((a) => Math.abs(z - a.z) < a.r * 0.98);
    let prev: number[] | null = null;
    for (const u of us) {
      const p = body.p(u, 0);
      const x = inArch(p[2]) ? Math.min(p[0], 0.47) : p[0];
      const y = p[1] + 0.012;
      const cur = [trim.vert([x, y, p[2]], [0, -1, 0], grey(0.05)), trim.vert([0, y, clamp(p[2], -1.8, 1.6)], [0, -1, 0], grey(0.05))];
      if (prev) trim.quad(prev[0]!, prev[1]!, cur[1]!, cur[0]!);
      prev = cur;
    }
    const line = this.gh.outline([10, 20, 36][this.detail]!);
    const tub = this.buf("cabin");
    let row: number[] | null = null;
    const zMid = (line[0]![1] + line[line.length - 1]![1]) / 2;
    for (const [x, z] of line) {
      const h = body.top(x, z);
      const ix = Math.max(0, x - 0.05);
      const iz = z + Math.sign(zMid - z) * 0.05 * smoothEnd(z, line);
      const cur = [
        tub.vert([x + 0.012, h - 0.002, z], [0, 1, 0], grey(0.05)),
        tub.vert([ix, h - 0.035, iz], [0, 1, 0], grey(0.1)),
        tub.vert([0, h - drop, clamp(iz, line[line.length - 1]![1] + 0.1, line[0]![1] - 0.1)], [0, 1, 0], grey(0.07)),
      ];
      if (row) {
        tub.quad(row[0]!, row[1]!, cur[1]!, cur[0]!);
        tub.quad(row[1]!, row[2]!, cur[2]!, cur[1]!);
      }
      row = cur;
    }
    this.label("floor");
  }

  /** Builds the greenhouse from window openings given in its own (u, v) space. */
  greenhouse(windows: { region: Poly; tint: number }[], blackout: Poly[], cols: number, rows: number): void {
    const gh = this.gh;
    const scale: P2 = [gh.length, 0.5];
    const holes = windows.map((w) => grow(w.region, 0.018, scale));
    const us = gh.columns(cols);
    const side = range(rows);
    const top = [...range([1, 2, 4][this.detail]!, 1, 2), ...range([1, 3, 6][this.detail]!, 2, 3).slice(1)];
    const cutParts = [...holes, ...blackout].flatMap(convexSafe);
    tess(this.buf("roof"), gh, us, side, { exclude: cutParts });
    tess(this.buf("roof"), gh, us, top);
    const k = [0.35, 0.6, 1][this.detail]!;
    const res = (region: Poly): [number, number] => {
      const w = (Math.max(...region.map((p) => p[0])) - Math.min(...region.map((p) => p[0]))) * gh.length;
      return [Math.max(2, Math.round(w * 11 * k)), [2, 4, 6][this.detail]!];
    };
    windows.forEach((w, i) => {
      patch(this.buf("glass"), gh, w.region, ...res(w.region), { color: grey(w.tint, 1), offset: -0.003 });
      const others = blackout.flatMap(convexSafe);
      const hole = holes[i]!;
      const xs = hole.map((p) => p[0]);
      const ys = hole.map((p) => p[1]);
      const [nu, nv] = res(hole);
      tess(this.buf("cabin"), gh, range(nu, Math.min(...xs), Math.max(...xs)), range(nv, Math.min(...ys), Math.max(...ys)), {
        include: convexSafe(hole), exclude: [...convexSafe(w.region), ...others], color: GLOSS,
      });
    });
    for (const region of blackout) patch(this.buf("cabin"), gh, region, ...res(region), { color: GLOSS, offset: 0.0005 });
    if (this.detail > 0) {
      const inner = this.detail === 2 ? us : gh.columns(12);
      tess(this.buf("cabin"), gh, inner, range(3), { exclude: windows.flatMap((w) => convexSafe(w.region)), offset: -0.02, flip: true, color: grey(0.06) });
      tess(this.buf("cabin"), gh, inner, range(3, 1, 3), { offset: -0.02, flip: true, color: grey(0.09) });
    }
    this.label("windshield", "sideGlass", "rearGlass", "roof", "pillars");
  }

  /** Windshield and rear glass rectangles between column parameters. */
  band(u0: number, u1: number, v0: number, v1: number): Poly {
    return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  }

  cowl(uEnd: number, width: number): void {
    const gh = this.gh;
    const top = this.body.topSurface();
    const n = [14, 30, 60][this.detail]!;
    const line = gh.outline(n);
    const front = line.slice(0, Math.round(uEnd * n) + 1);
    ribbon(this.buf("trim"), top, front.map(([x, z]): P2 => [x, z + 0.012]), { width, offset: 0.002 + this.lift, color: BLACK });
    ribbon(this.buf("trim"), top, line.map(([x, z]): P2 => [x, z]), { width: 0.018, offset: 0.0016 + this.lift, color: BLACK });
  }

  wipers(uCorner: number): void {
    if (this.detail < 2) return;
    const gh = this.gh;
    const blade = (u0: number, u1: number, v0: number, v1: number): void => {
      const path = range(8).map((t): V3 => {
        const u = u0 + (u1 - u0) * t;
        const v = v0 + (v1 - v0) * t;
        return add(gh.p(Math.abs(u), v), gh.n(Math.abs(u), v), 0.014);
      }).map((p, i): V3 => [u0 + (u1 - u0) * (i / 8) < 0 ? -p[0] : p[0], p[1], p[2]]);
      tube(this.buf("cabin", true), path, 0.006, 5, { color: BLACK });
    };
    blade(uCorner * 0.8, -uCorner * 0.05, 0.035, 0.1);
    blade(-uCorner * 0.1, -uCorner * 0.85, 0.035, 0.1);
    this.label("wipers");
  }

  seat(x: number, z: number, base: number, top: number, race = false): void {
    if (this.detail === 0) return;
    const sides = this.detail === 2 ? 14 : 7;
    const profile: P2[] = race
      ? [[0, 0.24], [0.35, 0.25], [0.62, 0.27], [0.74, 0.17], [0.9, 0.16], [1, 0.1]]
      : [[0, 0.24], [0.4, 0.25], [0.62, 0.24], [0.7, 0.12], [0.76, 0.13], [0.94, 0.12], [1, 0.08]];
    const rings = profile.map(([t, w]) => {
      const y = base + (top - base) * t;
      const zz = z - (top - base) * t * 0.36;
      return Array.from({ length: sides }, (_, k): V3 => {
        const a = (k / sides) * Math.PI * 2;
        const cx = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.6;
        return [x + cx * w, y, zz + Math.sin(a) * 0.065];
      });
    });
    const seat = new Buf();
    loft(seat, rings, { caps: true, color: race ? grey(0.12) : grey(0.22), crease: 0.4 });
    this.shell(this.buf("cabin"), seat);
    this.label("seats");
  }

  steeringWheel(name: PartName, centre: V3, radius: number, tilt: number, full = true): void {
    const buf = this.buf(name, full);
    const n = name === "cockpit" ? 56 : this.detail === 2 ? 28 : 12;
    const at = (a: number, r: number, d = 0): V3 => [
      centre[0] + Math.cos(a) * r,
      centre[1] + Math.sin(a) * r * Math.cos(tilt) + d * Math.sin(tilt),
      centre[2] + Math.sin(a) * r * Math.sin(tilt) - d * Math.cos(tilt),
    ];
    tube(buf, Array.from({ length: n }, (_, i) => at((i / n) * Math.PI * 2, radius)), 0.0145, this.detail === 2 ? 8 : 5, { wrap: true, color: grey(0.1) });
    for (const a of [0.12, Math.PI - 0.12, -Math.PI / 2]) {
      loft(buf, [0.2, 0.96].map((r) => {
        const c = at(a, radius * r, 0.004);
        const w = 0.018;
        const s: V3 = [-Math.sin(a) * w, Math.cos(a) * Math.cos(tilt) * w, Math.cos(a) * Math.sin(tilt) * w];
        const d: V3 = [0, Math.sin(tilt) * 0.006, -Math.cos(tilt) * 0.006];
        return [add(add(c, s), d), add(add(c, s, -1), d), add(add(c, s, -1), d, -1), add(add(c, s), d, -1)];
      }), { color: grey(0.35) });
    }
    this.box(buf, at(0, 0, 0.01), [0.12, 0.09, 0.06], 0.02, grey(0.14), [-tilt, 0, 0]);
    this.label("steeringWheel");
  }

  /** Lit gauges, a centre display, vents and switches on the face of the dash. The glow level sits in uv.x. */
  private instruments(buf: Buf, top: number, face: number, bend: (x: number) => number, halfWidth: number, race: boolean): void {
    const n: V3 = norm([0, 0.12, -1]);
    let z = face;
    const glow = (x: number, y: number, w: number, h: number, level: number, dz = 0.0175): void => {
      const c = grey(0.3);
      const at = (sx: number, sy: number): number => buf.vert([x + (sx * w) / 2, y + (sy * h) / 2, z - dz], n, c, level, 0.5);
      buf.quad(at(-1, -1), at(1, -1), at(1, 1), at(-1, 1));
    };
    const dial = (x: number, y: number, r: number, reach: number): void => {
      const arc = 26;
      for (let i = 0; i < arc; i++) {
        const on = i / arc < reach;
        const ids = [i, i + 0.8].flatMap((k) => {
          const a = Math.PI * (1.25 - (1.5 * k) / arc);
          return [r, r * (on ? 0.8 : 0.9)].map((q) => buf.vert([x - Math.cos(a) * q, y + Math.sin(a) * q, z - 0.0175], n, grey(0.3), on ? 0.95 : 0.35, 0.5));
        });
        buf.quad(ids[0]!, ids[2]!, ids[3]!, ids[1]!);
      }
      glow(x, y, r * 0.5, r * 0.34, 0.8);
    };
    /** Seven segment figures. The driver looks along +z, so text runs towards -x. */
    const figures = (text: string, x: number, y: number, h: number, level: number): void => {
      const w = h * 0.5;
      const t = h * 0.12;
      [...text].forEach((ch, i) => {
        const cx = x + ((text.length - 1) / 2 - i) * w * 1.5;
        const on = SEGMENTS[ch] ?? "";
        const bar = (id: string, sx: number, sy: number, wide: boolean): void => {
          if (on.includes(id)) glow(cx + (sx * w) / 2, y + (sy * h) / 2, wide ? w - t * 1.3 : t, wide ? t : h / 2 - t * 1.3, level);
        };
        bar("a", 0, 1, true);
        bar("g", 0, 0, true);
        bar("d", 0, -1, true);
        bar("f", 1, 0.5, false);
        bar("b", -1, 0.5, false);
        bar("e", 1, -0.5, false);
        bar("c", -1, -0.5, false);
      });
    };
    // Driver's cluster, high enough to read over the wheel rim.
    z = face - bend(0.42);
    this.box(buf, [0.34, top - 0.048, z], [0.31, 0.115, 0.03], 0.006, grey(0.04));
    if (race) {
      for (let i = 0; i < 12; i++) glow(0.34 + 0.125 - i * 0.0227, top - 0.005, 0.015, 0.012, i < 7 ? 0.95 : 0.3);
      figures("4", 0.34, top - 0.037, 0.038, 0.95);
      figures("92", 0.34 + 0.095, top - 0.036, 0.024, 0.8);
      figures("104", 0.34 - 0.095, top - 0.036, 0.024, 0.8);
      for (const s of [1, -1]) for (let i = 0; i < 6; i++) glow(0.34 + s * (0.125 - i * 0.012), top - 0.064, 0.009, 0.007, i < 4 ? 0.7 : 0.25);
    } else {
      dial(0.34 + 0.085, top - 0.052, 0.046, 0.3);
      dial(0.34 - 0.085, top - 0.052, 0.046, 0.45);
      glow(0.34, top - 0.037, 0.05, 0.026, 0.75);
      glow(0.34, top - 0.074, 0.05, 0.006, 0.45);
    }
    // Centre display with a map: a bright route over dim streets.
    z = face;
    if (race) {
      // Switch panel: coloured caps in dark wells on a lighter plate.
      const caps: Rgb[] = [[3.4, 0.25, 0.2, 1], [3.2, 1.9, 0.2, 1], grey(2.6), [0.3, 1.9, 0.5, 1], [0.3, 0.9, 2.8, 1], grey(2.6), [3.2, 1.9, 0.2, 1], [3.4, 0.25, 0.2, 1]];
      z = face - bend(0.24);
      this.box(buf, [-0.14, top - 0.09, z], [0.25, 0.108, 0.02], 0.004, grey(0.75));
      caps.forEach((cap, i) => {
        const at: V3 = [-0.14 + 0.084 - (i % 4) * 0.056, top - 0.067 - Math.floor(i / 4) * 0.046, z - 0.011];
        this.box(buf, at, [0.038, 0.034, 0.006], 0.002, grey(0.03));
        this.box(buf, add(at, [0, 0.004, -0.008]), [0.018, 0.018, 0.014], 0.003, cap, [0.35, 0, 0]);
      });
      this.label("switchPanel");
    } else {
      this.box(buf, [0, top - 0.1, z], [0.27, 0.16, 0.03], 0.006, grey(0.04));
      glow(0, top - 0.1, 0.25, 0.14, 0.12, 0.0165);
      for (let i = 0; i < 5; i++) glow(-0.1 + i * 0.05, top - 0.1, 0.003, 0.14, 0.3, 0.017);
      for (let i = 0; i < 3; i++) glow(0, top - 0.06 - i * 0.04, 0.25, 0.003, 0.3, 0.017);
      glow(-0.05, top - 0.12, 0.007, 0.1, 0.95);
      glow(0, top - 0.0715, 0.1, 0.007, 0.95);
    }
    for (const x of race ? [] : [0.62, 0.17, -0.17, -0.62]) {
      if (Math.abs(x) > halfWidth - 0.08) continue;
      const vz = z + 0.016 - bend(x);
      const w = Math.abs(x) < 0.3 ? 0.05 : 0.12;
      this.box(buf, [x, top - 0.1, vz], [w, 0.062, 0.02], 0.004, grey(1.6));
      this.box(buf, [x, top - 0.1, vz - 0.004], [w - 0.01, 0.052, 0.02], 0.004, grey(0.03));
      for (let i = -1; i <= 1; i++) this.box(buf, [x, top - 0.1 + i * 0.014, vz - 0.012], [w - 0.014, 0.004, 0.01], 0.001, grey(0.5));
    }
    this.label("instruments");
  }

  /** Dash, wheel, instruments and the cabin frame, shown only from the driver's camera. `eye` is that camera's height. */
  cockpit(cowlY: number, cowlZ: number, halfWidth: number, eye: number, race: boolean): void {
    // The glass base curves back towards the doors by its own amount, so the dash takes its front edge from there.
    const base = this.gh.outline(160);
    const glassZ = (x: number): number => {
      const ax = Math.abs(x);
      const i = Math.max(1, base.findIndex((p) => p[0] >= ax));
      const [a, b] = [base[i - 1]!, base[i]!];
      return a[1] + ((b[1] - a[1]) * (ax - a[0])) / Math.max(1e-6, b[0] - a[0]);
    };
    /** Front edge, tucked well under the painted cowl. Paint is invisible from below, so a short overlap would leave a slit of road. */
    const tuck = (x: number): V3 => {
      const z = glassZ(x) + 0.12;
      return [x, this.body.top(x, z) - 0.012, z];
    };
    const front = (x: number): number => Math.min(cowlZ - 0.02 - (Math.abs(x) / halfWidth) ** 2 * 0.18, glassZ(x) - 0.02);
    // Plain dash that fills the footwell behind the cowl, seen through the windshield and from the hood camera.
    const shelf = (x: number): V3[] => {
      const z = front(x);
      return [tuck(x), [x, cowlY - 0.04, z], [x, cowlY - 0.03, z - 0.15], [x, cowlY - 0.6, z - 0.12]];
    };
    loft(this.buf("trim", true), range([8, 12, 16][this.detail]!, -halfWidth, halfWidth).map(shelf), { closed: false, color: grey(0.05), crease: 0.5, from: () => [0, cowlY - 0.6, cowlZ + 0.2] });
    const buf = this.buf("cockpit", true);
    const dash = (x: number): V3[] => {
      const z = front(x);
      const rise = 0.028 * gauss2((x - 0.36) / 0.2);
      return [
        tuck(x),
        [x, cowlY - 0.012, z],
        [x, cowlY + 0.004 + rise * 0.5, z - 0.08],
        [x, cowlY + 0.002 + rise, z - 0.15],
        [x, cowlY - 0.022 + rise, z - 0.18],
        [x, cowlY - 0.09, z - 0.165],
        [x, cowlY - 0.5, z - 0.13],
      ];
    };
    loft(buf, range(28, -halfWidth, halfWidth).map(dash), { closed: false, color: grey(race ? 0.22 : 0.42), crease: 0.5, from: () => [0, cowlY - 0.6, cowlZ + 0.2] });
    // Rubber along the base of the glass, over the thin edge of paint that would show past the cowl trim at the corners.
    // Low detail cuts the paint in coarse steps there, hence the wider band.
    const band = this.detail === 0 ? 0.19 : 0.055;
    const rail = base.filter((p) => p[1] > front(halfWidth) - 0.05).map(([x, z]): P2 => [x, z + 0.0235 - band / 2]);
    ribbon(buf, this.body.topSurface(), [...rail.slice(1).reverse().map(([x, z]): P2 => [-x, z]), ...rail], { width: band, offset: 0.003 + this.lift, color: BLACK });
    /** Flat line on the dash skin. Path points are [x, row], with fractions between the rows above. */
    const inlay = (path: P2[], width: number, color: Rgb, lift: number): void => {
      const at = ([x, row]: P2): V3 => {
        const line = dash(x);
        const i = Math.min(line.length - 2, Math.floor(row));
        return add(line[i]!, sub(line[i + 1]!, line[i]!), row - i);
      };
      let prev: P2 | null = null;
      densify(path, 0.05).forEach((q, i, all) => {
        const p = at(q);
        const tangent = norm(sub(at(all[Math.min(all.length - 1, i + 1)]!), at(all[Math.max(0, i - 1)]!)));
        const n = norm(cross(sub(at([q[0], q[1] + 0.02]), at([q[0], q[1] - 0.02])), sub(at([q[0] + 0.01, q[1]]), at([q[0] - 0.01, q[1]]))));
        const up: V3 = n[1] - n[2] < 0 ? [-n[0], -n[1], -n[2]] : n;
        const side = norm(cross(tangent, up));
        const out = add(p, up, lift);
        const cur: P2 = [buf.vert(add(out, side, width / 2), up, color), buf.vert(add(out, side, -width / 2), up, color)];
        if (prev) buf.quad(prev[0], prev[1], cur[1], cur[0]);
        prev = cur;
      });
    };
    const edge = halfWidth - 0.03;
    if (!race) {
      const satin = grey(2.3);
      inlay([[-edge, 4.48], [0.17, 4.48]], 0.011, satin, 0.004);
      inlay([[0.51, 4.48], [edge, 4.48]], 0.011, satin, 0.004);
      // Passenger side: airbag lid on top of the dash and the glovebox below the strip.
      inlay([[-0.17, 3.75], [-0.17, 2.45], [-0.43, 2.45], [-0.43, 3.75]], 0.004, grey(0.13), 0.0012);
      inlay([[-0.215, 5.5], [-0.215, 5.04], [-0.46, 5.04], [-0.46, 5.5]], 0.0045, grey(0.06), 0.0012);
      this.label("dashTrim", "glovebox");
    }
    this.instruments(buf, cowlY, front(0) - 0.185, (x) => front(0) - front(x), halfWidth, race);
    this.steeringWheel("cockpit", [0.34, cowlY - (race ? 0.11 : 0.085), Math.max(cowlZ - 0.27, 0.46)], 0.165, 0.42);
    this.cabinFrame(buf, [halfWidth + 0.03, cowlY - 0.04, front(halfWidth) - 0.02], eye, race);
    this.label("cockpit");
  }

  /**
   * Pillars, windshield header and mirror. The camera sits ahead of the real roof, so these are staged for its
   * frame: `at` takes screen slopes (1 is 45 degrees off axis) and a distance ahead of the lens.
   */
  private cabinFrame(buf: Buf, foot: V3, eye: number, race: boolean): void {
    const at = (x: number, y: number, ahead: number): V3 => [x * ahead, eye + y * ahead, 0.15 + ahead];
    const steps = this.detail === 0 ? 10 : 22;
    const sides = this.detail === 0 ? 6 : 12;
    const shade = grey(race ? 0.62 : 0.55);
    // The edge of the windshield opening: level across the top, rounding down into the pillars.
    const sill = race ? 0.5 : 0.53;
    const pillar: V3[] = [foot, at(1.13, 0.235, 0.47), at(0.965, 0.44, 0.47), at(0.84, 0.6, 0.465), at(0.74, 0.74, 0.46)];
    for (const s of [1, -1]) {
      const path = pillar.map(([x, y, z]): V3 => [s * x, y, z]);
      tube(buf, path, race ? 0.0175 : 0.019, sides, { color: shade });
      if (race) {
        // Foam sleeve on the cage leg, and a gusset in the corner.
        tube(buf, [lerp3(path[1]!, path[2]!, 0.35), path[2]!], 0.022, sides, { color: grey(0.12), caps: true });
        const plate = [at(0.905, 0.5, 0.475), at(0.7, 0.5, 0.475), at(0.985, 0.4, 0.475)].map(([x, y, z]) => buf.vert([s * x, y, z], [0, 0, -1], grey(0.5)));
        buf.tri(plate[0]!, plate[1]!, plate[2]!);
      } else {
        // Rubber seal where the trim meets the glass.
        const inner = pillar.map(([x, y, z], i): V3 => [s * (x - (i ? 0.018 : 0)), y - (i ? 0.009 : 0), z + 0.013]);
        tube(buf, inner, 0.0065, 6, { color: grey(0.05) });
      }
    }
    const header = (x: number): V3[] => {
      const y = sill - 0.03 * Math.min(1, Math.abs(x) / 0.85) ** 4;
      const lip = at(x, y, 0.5);
      return [
        [lip[0], lip[1] + 0.06, lip[2] + 0.03], [lip[0], lip[1] + 0.004, lip[2] + 0.006], lip, [lip[0], lip[1] + 0.003, lip[2] - 0.02],
        [lip[0], lip[1] + 0.05, lip[2] - 0.1], [lip[0], lip[1] + 0.16, lip[2] - 0.2],
      ];
    };
    loft(buf, range(steps, -1.3, 1.3).map(header), { closed: false, color: race ? grey(0.1) : grey(0.4), crease: 0.6, from: () => at(0, 1.2, 0.5) });
    if (race) tube(buf, range(6, -0.89, 0.89).map((x) => at(x, sill - 0.005, 0.47)), 0.0165, sides, { color: shade });
    this.label("cabinPillars", "cabinHeader", "cabinMirror");

    // Rear view mirror on a short stem. The glass holds a still of the rear window, like the other fixed instruments.
    const wide = race ? 0.098 : 0.077;
    const tall = 0.0215;
    const mid = at(0, race ? 0.415 : 0.45, 0.42);
    tube(buf, [add(mid, [0, 0.01, 0.014]), add(mid, [0, 0.03, 0.03]), at(0, sill + 0.03, 0.49)], 0.0055, 6, { color: grey(0.12) });
    const round = (w: number, h: number, dz: number): V3[] =>
      Array.from({ length: 24 }, (_, i): V3 => {
        const a = (i / 24) * Math.PI * 2;
        const c = Math.cos(a);
        const q = Math.sin(a);
        return [mid[0] + Math.sign(c) * Math.abs(c) ** 0.45 * w, mid[1] + Math.sign(q) * Math.abs(q) ** 0.6 * h, mid[2] + dz];
      });
    loft(buf, [round(wide * 0.8, tall * 0.6, 0.02), round(wide, tall, 0.006), round(wide, tall, -0.004), round(wide - 0.003, tall - 0.003, -0.007)], { caps: true, color: grey(0.08), crease: 0.5 });
    const pane = (w: number, low: number, high: number, top: number, dz: number, a: Rgb, b: Rgb): void => {
      const v = (x: number, y: number, c: Rgb): number => buf.vert([mid[0] + x, mid[1] + y * tall, mid[2] + dz], [0, 0, -1], c);
      buf.quad(v(-w, low, a), v(w, low, a), v(w * top, high, b), v(-w * top, high, b));
    };
    const rim = round(wide * 0.94, tall * 0.84, -0.0076).map((p) => buf.vert(p, [0, 0, -1], [0.36, 0.38, 0.43, 1]));
    for (let i = 1; i < rim.length - 1; i++) buf.tri(rim[0]!, rim[i]!, rim[i + 1]!);
    pane(wide * 0.66, -0.4, 0.06, 0.95, -0.0083, [1.1, 1.08, 1.05, 1], [2.1, 2.05, 2, 1]);
    pane(wide * 0.63, 0.06, 0.52, 0.88, -0.0083, [3.2, 3.1, 3, 1], [4.6, 4.4, 4.2, 1]);
  }
}

/** Lit segments per figure: a top, b and c right, d bottom, e and f left, g middle. */
const SEGMENTS: Record<string, string> = { "0": "abcdef", "1": "bc", "2": "abged", "4": "fgbc", "9": "abcdfg" };

const lerp3 = (a: V3, b: V3, t: number): V3 => add(a, sub(b, a), t);

const gauss2 = (v: number): number => Math.exp(-v * v);

function smoothEnd(z: number, line: P2[]): number {
  const front = line[0]![1];
  const back = line[line.length - 1]![1];
  const d = Math.min(Math.abs(front - z), Math.abs(z - back));
  return clamp(1 - d / 0.5, 0, 1);
}

function convexSafe(region: Poly): Poly[] {
  return convexParts(region);
}

/** Interval of a region along one axis at a fixed value of the other. */
function scan(region: Poly, at: number, axis: 0 | 1): P2 | null {
  const other = axis === 1 ? 0 : 1;
  const hits: number[] = [];
  for (let i = 0; i < region.length; i++) {
    const a = region[i]!;
    const b = region[(i + 1) % region.length]!;
    if ((a[axis] <= at && b[axis] > at) || (b[axis] <= at && a[axis] > at)) {
      hits.push(a[other] + ((b[other] - a[other]) * (at - a[axis])) / (b[axis] - a[axis]));
    }
  }
  if (hits.length < 2) return null;
  return [Math.min(...hits), Math.max(...hits)];
}

/** Reorders a closed loop that touches the centreline so it starts and ends there. */
function openAtCentre(path: P2[]): P2[] {
  const centre = (q: P2): boolean => onCentre(q[0]);
  const n = path.length;
  for (let i = 0; i < n; i++) {
    if (centre(path[i]!) && !centre(path[(i + 1) % n]!)) {
      const out: P2[] = [path[i]!];
      for (let k = 1; k < n; k++) {
        const q = path[(i + k) % n]!;
        out.push(q);
        if (centre(q)) break;
      }
      return out;
    }
  }
  return path;
}

export { chaikin };
