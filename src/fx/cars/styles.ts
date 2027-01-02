// The four body styles. Everything is original and fictional: generic proportions, no real marque cues.
import { Body, Greenhouse, type BodySpec, type GreenhouseSpec } from "./body";
import { add, chaikin, gauss, lathe, lerp, loft, norm, range, ribbon, smooth, tube, type P2, type Poly, type Rgb, type V3 } from "./geom";
import { ATLAS, BLACK, DARK, GLOSS, grey, Kit, LENS, MID, RED_LENS, type Detail } from "./kit";
import type { WheelSpec } from "./wheels";

export type StyleId = "harbor-gt" | "lakeshore-rs" | "queen-compact" | "don-valley-v8";

export interface Style {
  id: StyleId;
  label: string;
  body: BodySpec;
  greenhouse: GreenhouseSpec;
  wheel: Omit<WheelSpec, "radius" | "width">;
  /** Moves the wheel meshes inboard so wide tires sit inside the arches. */
  wheelInset: number;
  /** Rest height of the centre of gravity above the road once the suspension settles. */
  ground: number;
  /** How far the shell sinks for the hood camera. */
  hoodDrop: number;
  build(k: Kit): void;
}

const pts = (k: Kit, where: "front" | "rear" | "side", list: P2[]): Poly => list.map(([a, b]) => k.body[where](a, b));
const ripple = (v: number, at: number, w: number): number => gauss((v - at) / w);
const crease = (v: number, at: number, above: number, below: number): number =>
  v > at ? Math.max(0, 1 - (v - at) / above) ** 2 : Math.max(0, 1 - (at - v) / below) ** 2;
const white = (v = 1): Rgb => [v, v, v, 1];

/** Lifted blade spoiler that follows the rear outline of the deck. */
function wing(k: Kit, z: number, y: number, span: number, chord: number, color: Rgb, sweep: number, pitch: number): void {
  const n = [1, 4, 12][k.detail]!;
  const upper: P2[] = [[0, 0], [0.03, 0.028], [0.12, 0.055], [0.3, 0.07], [0.55, 0.055], [0.8, 0.028], [1, 0.006]];
  const lower: P2[] = [[1, 0], [0.75, 0.0], [0.45, -0.018], [0.2, -0.03], [0.04, -0.018]];
  const profile = [...upper, ...lower];
  const rings = range(n, 0, span).map((x): V3[] => {
    const t = x / span;
    const drop = 0.012 * t * t;
    return profile.map(([c, h]) => {
      const dz = -c * chord;
      const dy = h * chord;
      return [x, y - drop + dy * Math.cos(pitch) - dz * Math.sin(pitch), z - sweep * t * t + dz * Math.cos(pitch) + dy * Math.sin(pitch)];
    });
  });
  loft(k.buf("trim"), rings, { color, crease: 0.55 });
}

const harbor: Style = {
  id: "harbor-gt",
  label: "Grand tourer coupe",
  body: {
    plan: [
      [0, 2.245], [0.3, 2.225], [0.56, 2.155], [0.75, 2.02], [0.865, 1.8], [0.915, 1.55], [0.937, 1.28], [0.925, 0.95], [0.905, 0.5],
      [0.9, 0], [0.91, -0.5], [0.94, -1.0], [0.955, -1.42], [0.93, -1.72], [0.865, -1.98], [0.745, -2.13], [0.53, -2.21], [0.27, -2.25], [0, -2.26],
    ],
    centre: [[2.26, 0.6], [2.0, 0.675], [1.6, 0.735], [1.2, 0.775], [0.75, 0.815], [0.4, 0.86], [0, 0.89], [-0.6, 0.905], [-1.3, 0.905], [-1.8, 0.88], [-2.26, 0.835]],
    edge: [[2.26, 0.6], [2.0, 0.685], [1.65, 0.775], [1.28, 0.822], [0.9, 0.832], [0.5, 0.852], [0, 0.872], [-0.6, 0.885], [-1.1, 0.908], [-1.5, 0.915], [-1.9, 0.875], [-2.26, 0.82]],
    relief: (x, z) => {
      const hood = smooth(0.78, 1.5, z) * smooth(2.2, 1.9, z);
      const line = 0.42 - (z - 0.8) * 0.07;
      const lip = 0.03 * smooth(-2.02, -2.19, z);
      return hood * (0.012 * smooth(line + 0.05, line - 0.02, x) - 0.008 * ripple(x, line + 0.1, 0.06)) + lip;
    },
    bottom: [[2.26, 0.17], [1.9, 0.155], [1, 0.16], [-1, 0.165], [-1.95, 0.225], [-2.26, 0.28]],
    front: [[0, 0.05], [0.12, 0.006], [0.35, 0], [0.6, 0.016], [0.85, 0.055], [1, 0.1]],
    side: [[0, 0.075], [0.12, 0.03], [0.35, 0.028], [0.55, 0.012], [0.75, 0.008], [0.9, 0.024], [1, 0.045]],
    rear: [[0, 0.1], [0.16, 0.012], [0.34, 0], [0.44, 0.012], [0.54, 0.05], [0.78, 0.062], [0.92, 0.045], [1, 0.02]],
    frontBlend: [1.6, 2.15],
    rearBlend: [-1.75, -2.15],
    fillet: [[2.26, 0.075], [1.8, 0.07], [1.28, 0.085], [0.6, 0.05], [0, 0.036], [-0.7, 0.045], [-1.4, 0.085], [-1.95, 0.055], [-2.26, 0.028]],
    sculpt: (z, y) => {
      const door = smooth(1.05, 0.7, z) * smooth(-1.05, -0.75, z);
      const lineY = 0.7 - z * 0.022;
      return 0.017 * crease(y, lineY, 0.12, 0.17) * smooth(1.85, 1.2, z) * smooth(-2.0, -1.4, z) - 0.03 * door * ripple(y, 0.43, 0.13) + 0.018 * door * ripple(y, 0.23, 0.05);
    },
    flare: { amp: 0.012, width: 0.028 },
    spine: [-1.95, 1.75],
    arches: [{ z: 1.278, y: 0.341, r: 0.385 }, { z: -1.442, y: 0.341, r: 0.387 }],
  },
  greenhouse: {
    nodes: [
      { b: [0, 0.8], t: [0, 0.02] }, { b: [0.35, 0.755], t: [0.28, 0.0] }, { b: [0.62, 0.62], t: [0.47, -0.06] }, { b: [0.72, 0.51], t: [0.535, -0.12] },
      { b: [0.765, 0.38], t: [0.56, -0.2] }, { b: [0.785, 0], t: [0.572, -0.35] }, { b: [0.79, -0.55], t: [0.565, -0.62] }, { b: [0.775, -1.1], t: [0.53, -0.86] },
      { b: [0.735, -1.42], t: [0.5, -0.96] }, { b: [0.66, -1.62], t: [0.45, -1.03] }, { b: [0.35, -1.74], t: [0.25, -1.09] }, { b: [0, -1.77], t: [0, -1.1] },
    ],
    roof: [[0.1, 1.245], [-0.05, 1.272], [-0.35, 1.305], [-0.6, 1.302], [-0.9, 1.272], [-1.15, 1.225]],
    crown: 0.045,
    bulge: 0.022,
    fillet: 0.06,
  },
  wheel: {
    rim: 0.755, spokes: 5, splitHub: 0.12, splitRim: 0.2, widthHub: 0.017, widthRim: 0.012, concave: 0.05,
    face: [0.78, 0.8, 0.83, 1], lip: [0.9, 0.91, 0.93, 1], centreLock: false, caliper: [0.55, 0.03, 0.03, 1], slick: false,
  },
  wheelInset: 0.012,
  ground: 0.355,
  hoodDrop: 0.13,
  build(k) {
    const b = k.body;
    const lamp = chaikin(pts(k, "front", [[0.44, 0.545], [0.62, 0.535]]).concat(pts(k, "side", [[1.78, 0.585], [1.6, 0.655], [1.74, 0.672]]), pts(k, "front", [[0.66, 0.608], [0.45, 0.572]])), 2, 0.2);
    k.label("headlights", "taillights", "thirdBrakeLight", "grille", "intakes", "splitter", "diffuser", "exhaust");
    if (k.detail > 0) {
      k.pocket(lamp, [0, 0, -0.1], grey(0.12), grey(0.05));
      k.overlay(lamp, "glass", LENS, -0.001, 12, 5);
      for (const [x, y] of [[0.555, 0.565], [0.655, 0.575], [0.745, 0.59]] as P2[]) {
        const p = b.p(...k.body.front(x, y));
        k.projector([p[0], y, p[2] - 0.075], 0.022, "head", 1);
      }
    } else k.inlay(lamp, "trim", GLOSS);
    const drl = [...pts(k, "front", [[0.455, 0.558], [0.58, 0.55], [0.7, 0.557]]), ...pts(k, "side", [[1.86, 0.585], [1.7, 0.625], [1.62, 0.655]])];
    k.line(drl, "head", white(), k.detail === 0 ? 0.022 : 0.011, 0.001, k.detail ? [0, 0, -0.012] : undefined);

    const mouth = chaikin(pts(k, "front", [[0, 0.255], [0.4, 0.255], [0.52, 0.32], [0.5, 0.42], [0.4, 0.475], [0, 0.485]]), 2, 0.22);
    k.grille(mouth, [0, 0, -0.07], 7, 0, MID, grey(0.12));
    const duct = chaikin(pts(k, "front", [[0.6, 0.245], [0.78, 0.26], [0.79, 0.42], [0.64, 0.36]]), 1, 0.2);
    k.grille(duct, [0, 0, -0.06], 3, 0, DARK, grey(0.1));
    const u1 = b.uAt(1.72);
    k.skirt("trim", grey(0.14), 0, u1, (u) => b.section(u).yb - 0.035, [[-0.12, 0.045], [0.012, 0.045], [0.022, 0.03], [0.016, 0.012], [-0.12, 0.0]], 22);
    k.skirt("trim", grey(0.14), b.uAt(0.87), b.uAt(-1.03), (u) => b.section(u).yb - 0.03, [[-0.13, 0.05], [-0.045, 0.05], [-0.008, 0.035], [-0.012, 0.012], [-0.13, 0.0]], 14);

    const tailBand = pts(k, "rear", [[0, 0.61], [0.45, 0.61], [0.7, 0.625]]).concat(pts(k, "side", [[-1.98, 0.66], [-1.84, 0.715]]), pts(k, "rear", [[0.735, 0.71], [0.45, 0.692], [0, 0.687]]));
    k.inlay(tailBand, "trim", GLOSS, 0, 18, 4);
    k.rim(tailBand, "trim", grey(0.02), 0.008);
    const bar = [...pts(k, "rear", [[0, 0.65], [0.45, 0.653], [0.68, 0.668]]), ...pts(k, "side", [[-2.0, 0.682], [-1.86, 0.706]])];
    k.line(bar, "tail", white(), (t) => 0.013 + 0.02 * smooth(0.45, 0.8, t), 0.004);
    if (k.detail > 0) {
      for (let i = 0; i < 4; i++) {
        const x = 0.48 + i * 0.07;
        k.line(pts(k, "rear", [[x, 0.629], [x + 0.047, 0.631]]), "tail", white(0.75), 0.012, 0.004);
      }
      k.overlay(tailBand, "glass", RED_LENS, 0.007, 18, 4);
    }
    const lower = chaikin(pts(k, "rear", [[0, 0.29], [0.6, 0.295], [0.76, 0.33], [0.64, 0.405], [0.5, 0.42], [0, 0.42]]), 1, 0.2);
    k.inlay(lower, "trim", grey(0.13), 0, 14, 5);
    if (k.detail > 0) for (const x of [0.12, 0.3]) k.box(k.buf("trim"), [x, 0.285, -2.12], [0.012, 0.1, 0.24], 0.004, grey(0.1));
    k.skirt("trim", grey(0.12), b.uAt(-1.86), 1, (u) => b.section(u).yb - 0.05, [[-0.2, 0.09], [-0.02, 0.075], [-0.008, 0.055], [-0.03, 0.03], [-0.2, 0.0]], 14);
    k.exhaust(0.5, 0.35, -2.24, 0.046);
    if (k.detail > 0) k.exhaust(0.61, 0.353, -2.215, 0.046);
    k.plate(0.515, -2.262);

    coupeGlass(k, {
      side: [[0.32, 0.9], [-0.95, 0.925], [-1.18, 0.965], [-0.93, 1.12], [-0.62, 1.205], [-0.28, 1.21], [-0.02, 1.12]],
      pillar: [-0.72, 0.05],
      drop: 0.12,
    });
    k.arches();
    k.floorAndTub(b.columns([12, 24, 40][k.detail]!), 0.16);
    k.seat(0.37, -0.2, 0.5, 1.15);
    k.mirror(0.4, 0.95, 0.785, "paint");
    doors(k, [[0.74, 0.86], [0.76, 0.7], [0.72, 0.4], [0.66, 0.275], [0.5, 0.255], [-0.45, 0.262], [-0.62, 0.32], [-0.72, 0.52], [-0.83, 0.72], [-0.86, 0.885]], [[-0.52, 0.76]]);
    hoodSeams(k, 0.7, 0.8, 2.02, 0.92);
    deckSeams(k, 0.68);
    k.seam(pts(k, "side", [[1.645, 0.64], [1.64, 0.56], [1.655, 0.42]]), 0.006);
    k.seam(pts(k, "side", [[-1.84, 0.68], [-1.82, 0.5]]), 0.006);
    thirdLight(k, 0.045);
    if (k.detail === 2) for (const y of [0.55, 0.585, 0.62]) k.line(pts(k, "side", [[0.86, y], [0.8, y - 0.002]]), "trim", grey(0.05), 0.014, 0.002);
    k.cockpit(0.83, 0.8, 0.7, 1.005, false);
  },
};

interface CoupeGlass {
  side: P2[];
  pillar: P2;
  drop: number;
}

/** Windshield, one side window split by a dark pillar, and rear glass. */
function coupeGlass(k: Kit, g: CoupeGlass): void {
  const n = k.gh.nodeU;
  const w = n[3]! - 0.012;
  const r = n[9]! - 0.004;
  const shield = k.band(0, w, 0.03, 0.96);
  const back = k.band(r, 1, 0.05, 0.94);
  const side = chaikin(g.side.map(([z, y]) => k.gh.side(z, y)), 2, 0.16);
  const [pz, pw] = g.pillar;
  const pillar = [k.gh.side(pz + pw / 2 + 0.05, 0.93), k.gh.side(pz - pw / 2 + 0.05, 0.93), k.gh.side(pz - pw / 2, 1.2), k.gh.side(pz + pw / 2, 1.2)];
  k.greenhouse([{ region: shield, tint: 0.55 }, { region: side, tint: 0.35 }, { region: back, tint: 0.3 }], [], [10, 22, 40][k.detail]!, [1, 4, 8][k.detail]!);
  k.gh.p(0, 0);
  ribbon(k.buf("cabin"), k.gh, [mid(pillar[0]!, pillar[1]!), mid(pillar[2]!, pillar[3]!)], { width: pw, offset: 0.0015, color: GLOSS, step: 0.2 });
  k.cowl(w, 0.045);
  k.wipers(w);
  if (k.detail > 0) k.box(k.buf("cabin", true), [0, k.gh.roof(0, k.gh.spec.nodes[0]!.t[1]) - 0.085, k.gh.spec.nodes[0]!.t[1] + 0.02], [0.2, 0.055, 0.03], 0.012, BLACK);
  dashAndWheel(k);
}

const mid = (a: P2, b: P2): P2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

function dashAndWheel(k: Kit): void {
  if (k.detail === 0) return;
  const front = k.gh.spec.nodes[0]!.b[1];
  const y = k.body.top(0, front);
  const rings = range(8, 0, 0.66).map((x): V3[] => {
    const z = front - 0.06 - x * x * 0.45;
    return [[x, y - 0.03, z], [x, y + 0.012, z - 0.16], [x, y + 0.004, z - 0.34], [x, y - 0.14, z - 0.36]];
  });
  loft(k.buf("cabin"), rings, { closed: false, color: grey(0.14), crease: 0.4, from: () => [0, y - 0.5, front] });
  k.steeringWheel("cabin", [0.36, y + 0.0, front - 0.6], 0.17, 0.4);
  k.label("dash");
}

function doors(k: Kit, line: P2[], handles: P2[], hatch = false): void {
  const path = line.map(([z, y]) => k.body.side(z, y));
  k.seam(smoothPath(path));
  for (const [z, y] of handles) {
    const a = k.body.side(z + 0.085, y);
    const c = k.body.side(z - 0.085, y + 0.004);
    if (k.detail > 0) {
      // A dark cup in the skin with a pull bar standing off it. The bar bows out and returns to the panel at both ends.
      const cup = range(6).map((t): P2 => [lerp(a[0], c[0], 0.2 + t * 0.6), lerp(a[1], c[1], 0.2 + t * 0.6)]);
      k.line(cup, "trim", grey(0.025), (t) => 0.012 + 0.046 * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2)), 0.0012);
      const rings = range(k.detail === 2 ? 8 : 4).map((t): V3[] => {
        const q: P2 = [lerp(a[0], c[0], t), lerp(a[1], c[1], t)];
        const p = k.body.p(q[0], q[1]);
        const n = k.body.n(q[0], q[1]);
        const bow = 0.004 + 0.016 * smooth(0, 0.22, t) * smooth(1, 0.78, t);
        return range(k.detail === 2 ? 8 : 5).slice(1).map((s): V3 => {
          const turn = s * Math.PI * 2;
          const out = bow + 0.0055 * Math.cos(turn);
          return [p[0] + n[0] * out, p[1] + n[1] * out + 0.0115 * Math.sin(turn), p[2] + n[2] * out];
        });
      });
      loft(k.buf(hatch ? "trim" : "paint"), rings, { caps: true, color: hatch ? GLOSS : white(), crease: 0.2 });
    }
  }
  k.label("doors", "handles");
}

function smoothPath(path: P2[]): P2[] {
  let out = path;
  for (let r = 0; r < 2; r++) {
    const next: P2[] = [out[0]!];
    for (let i = 0; i < out.length - 1; i++) {
      const a = out[i]!;
      const c = out[i + 1]!;
      next.push([a[0] * 0.75 + c[0] * 0.25, a[1] * 0.75 + c[1] * 0.25], [a[0] * 0.25 + c[0] * 0.75, a[1] * 0.25 + c[1] * 0.75]);
    }
    next.push(out[out.length - 1]!);
    out = next;
  }
  return out;
}

/** Where a lengthwise panel gap meets the foot of the windshield or the rear glass. */
function glassCorner(k: Kit, x: number, front: boolean): P2 {
  const foot = k.gh.outline(80).filter(([, z], i) => (front ? i < 40 : i > 40) && Number.isFinite(z));
  return foot.reduce((best, p) => (Math.abs(p[0] - x + 0.02) < Math.abs(best[0] - x + 0.02) ? p : best));
}

/** Trunk lid: from the rear glass down both sides and across in front of the tail. */
function deckSeams(k: Kit, x: number): void {
  const end = Math.min(...k.body.spec.plan.map((p) => p[1])) + 0.1;
  const [x0, z0] = glassCorner(k, x, false);
  k.seam(smoothPath([[x0, z0], [x, z0 - 0.1], [x + 0.01, (z0 + end) / 2], [x, end + 0.14], [x * 0.94, end + 0.03], [x * 0.7, end], [0, end - 0.01]]), 0.0075, k.body.topSurface());
  k.label("trunk");
}

function hoodSeams(k: Kit, xBack: number, zBack: number, zFront: number, taper: number): void {
  const top = k.body.topSurface();
  const [x0, z0] = glassCorner(k, xBack, true);
  k.seam(smoothPath([[x0, z0], [xBack, Math.max(zBack - 0.06, z0 + 0.06)], [xBack + 0.02, zBack + 0.2], [xBack, (zBack + zFront) / 2], [xBack * taper, zFront - 0.12], [xBack * taper * 0.75, zFront + 0.02], [xBack * 0.35, zFront + 0.07], [0, zFront + 0.08]]), 0.0075, top);
  k.label("hood");
}

function thirdLight(k: Kit, v: number): void {
  const n = k.gh.nodeU;
  ribbon(k.buf("tail"), k.gh, [[1, 1 - v], [1 - (1 - n[9]!) * 0.35, 1 - v]], { width: 0.012, offset: 0.004, color: white(0.8), step: 0.2 });
}

const lakeshore: Style = {
  id: "lakeshore-rs",
  label: "GT race coupe",
  body: {
    plan: [
      [0, 2.18], [0.35, 2.165], [0.62, 2.1], [0.8, 1.97], [0.9, 1.76], [0.965, 1.5], [0.985, 1.24], [0.975, 0.98], [0.925, 0.72], [0.895, 0.4],
      [0.89, 0], [0.905, -0.4], [0.955, -0.8], [0.995, -1.15], [1.0, -1.4], [0.985, -1.75], [0.94, -1.98], [0.82, -2.11], [0.55, -2.165], [0.25, -2.18], [0, -2.185],
    ],
    centre: [[2.2, 0.49], [1.9, 0.575], [1.5, 0.645], [1.1, 0.705], [0.8, 0.745], [0.4, 0.8], [0, 0.83], [-0.6, 0.86], [-1.2, 0.88], [-1.7, 0.875], [-2.2, 0.85]],
    edge: [[2.2, 0.5], [1.95, 0.62], [1.6, 0.755], [1.24, 0.81], [0.95, 0.795], [0.6, 0.79], [0.1, 0.815], [-0.5, 0.845], [-0.95, 0.89], [-1.38, 0.915], [-1.8, 0.89], [-2.2, 0.835]],
    relief: (x, z) => {
      const hood = smooth(0.85, 1.05, z) * smooth(2.1, 1.85, z);
      return hood * 0.014 * smooth(0.36, 0.28, Math.abs(x - 0.0)) + 0.02 * smooth(-1.98, -2.15, z);
    },
    bottom: [[2.2, 0.125], [1.8, 0.12], [1, 0.12], [-1, 0.12], [-1.9, 0.17], [-2.2, 0.27]],
    front: [[0, 0.04], [0.15, 0], [0.4, 0.01], [0.65, 0.05], [0.85, 0.11], [1, 0.18]],
    side: [[0, 0.05], [0.12, 0.022], [0.35, 0.025], [0.55, 0.012], [0.75, 0.01], [0.9, 0.03], [1, 0.055]],
    rear: [[0, 0.12], [0.2, 0.03], [0.4, 0], [0.6, 0.02], [0.8, 0.05], [1, 0.035]],
    frontBlend: [1.6, 2.08],
    rearBlend: [-1.75, -2.1],
    fillet: [[2.2, 0.06], [1.8, 0.07], [1.24, 0.085], [0.6, 0.045], [0, 0.034], [-0.7, 0.045], [-1.4, 0.09], [-1.9, 0.05], [-2.2, 0.026]],
    sculpt: (z, y) => {
      const door = smooth(0.95, 0.6, z) * smooth(-0.85, -0.5, z);
      return -0.045 * door * ripple(y, 0.46, 0.15) + 0.016 * crease(y, 0.68 - z * 0.03, 0.1, 0.14) * smooth(1.0, 0.6, z) * smooth(-1.0, -0.6, z) + 0.03 * door * ripple(y, 0.17, 0.05);
    },
    flare: { amp: 0.026, width: 0.055 },
    spine: [-1.9, 1.7],
    arches: [{ z: 1.239, y: 0.334, r: 0.375 }, { z: -1.381, y: 0.334, r: 0.378 }],
  },
  greenhouse: {
    nodes: [
      { b: [0, 0.96], t: [0, 0.16] }, { b: [0.35, 0.91], t: [0.26, 0.14] }, { b: [0.62, 0.77], t: [0.44, 0.08] }, { b: [0.72, 0.65], t: [0.5, 0.01] },
      { b: [0.76, 0.5], t: [0.52, -0.08] }, { b: [0.78, 0.1], t: [0.532, -0.25] }, { b: [0.78, -0.45], t: [0.525, -0.55] }, { b: [0.75, -1.0], t: [0.48, -0.8] },
      { b: [0.68, -1.36], t: [0.44, -0.9] }, { b: [0.58, -1.6], t: [0.39, -0.97] }, { b: [0.3, -1.76], t: [0.22, -1.02] }, { b: [0, -1.8], t: [0, -1.03] },
    ],
    roof: [[0.25, 1.14], [0.1, 1.178], [-0.2, 1.215], [-0.45, 1.215], [-0.8, 1.185], [-1.1, 1.13]],
    crown: 0.05,
    bulge: 0.026,
    fillet: 0.07,
  },
  wheel: {
    rim: 0.73, spokes: 10, splitHub: 0.035, splitRim: 0.13, widthHub: 0.011, widthRim: 0.0085, concave: 0.075,
    face: [0.2, 0.2, 0.215, 1], lip: [0.42, 0.43, 0.45, 1], centreLock: true, caliper: [0.75, 0.42, 0.02, 1], slick: true,
  },
  wheelInset: 0.022,
  ground: 0.325,
  hoodDrop: 0.14,
  build(k) {
    const b = k.body;
    // Alpha under one marks carbon for the paint layers. The trim material is opaque and ignores it.
    const carbon = grey(0.13, 0.5);
    k.label("headlights", "taillights", "thirdBrakeLight", "grille", "intakes", "splitter", "divePlanes", "rearWing", "endplates", "diffuser", "exhaust", "hoodVents", "louvres", "rollCage", "livery", "towHook");
    const lamp = chaikin(pts(k, "front", [[0.6, 0.475], [0.7, 0.44]]).concat(pts(k, "side", [[1.86, 0.5], [1.64, 0.625], [1.74, 0.665]]), pts(k, "front", [[0.72, 0.575]])), 2, 0.2);
    if (k.detail > 0) {
      k.pocket(lamp, [0, 0, -0.13], grey(0.1), grey(0.05));
      k.overlay(lamp, "glass", LENS, -0.001, 10, 5);
      const p = b.p(...b.front(0.715, 0.515));
      k.projector([0.715, 0.51, p[2] - 0.095], 0.028, "head", 1);
      const q = b.p(...b.front(0.8, 0.55));
      k.projector([0.79, 0.555, q[2] - 0.095], 0.028, "head", 1);
    } else k.inlay(lamp, "trim", GLOSS);
    const drl = [...pts(k, "front", [[0.725, 0.578], [0.645, 0.5], [0.71, 0.462]]), ...pts(k, "side", [[1.88, 0.51], [1.68, 0.62]])];
    k.line(drl, "head", white(), k.detail === 0 ? 0.024 : 0.012, 0.001, k.detail ? [0, 0, -0.01] : undefined);

    const mouth = chaikin(pts(k, "front", [[0, 0.16], [0.44, 0.16], [0.52, 0.2], [0.46, 0.33], [0.4, 0.37], [0, 0.375]]), 1, 0.18);
    k.grille(mouth, [0, 0, -0.1], 6, 9, DARK, grey(0.1));
    const duct = chaikin(pts(k, "front", [[0.6, 0.165], [0.82, 0.18], [0.84, 0.36], [0.62, 0.32]]), 1, 0.16);
    k.grille(duct, [0, 0, -0.09], 4, 3, DARK, grey(0.1));
    const u1 = b.uAt(1.63);
    k.skirt("trim", carbon, 0, u1, () => 0.06, [[-0.3, 0.02], [0.075, 0.02], [0.085, 0.012], [0.085, 0.004], [-0.3, 0]], 24);
    if (k.detail > 0) {
      for (const [y0, z0] of [[0.27, 1.95], [0.4, 1.86]] as P2[]) {
        const steps = 6;
        const rings = range(steps).map((t): V3[] => {
          const z = z0 - t * 0.27;
          const y = y0 + t * 0.085;
          const p = b.p(...b.side(z, y));
          const n = b.n(...b.side(z, y));
          const out = 0.085 * Math.sin(Math.min(1, t * 1.6 + 0.12) * Math.PI * 0.5);
          return [[p[0] - 0.02, y, p[2]], [p[0] + n[0] * out, y + 0.012, p[2] + n[2] * out], [p[0] + n[0] * out, y + 0.018, p[2] + n[2] * out], [p[0] - 0.02, y + 0.007, p[2]]];
        });
        loft(k.buf("trim"), rings, { caps: true, color: grey(0.12), crease: 0.8 });
      }
      for (const x of [0.28, 0.6]) tube(k.buf("metal"), [[x, 0.08, 2.24 - x * 0.12], [x, 0.24, 2.17 - x * 0.12]], 0.005, 6, { color: grey(0.25) });
    }
    k.skirt("trim", grey(0.09), b.uAt(0.84), b.uAt(-0.98), () => 0.06, [[-0.2, 0.1], [-0.03, 0.08], [0.02, 0.022], [0.028, 0.008], [-0.2, 0]], 16);

    // Hood outlet, fender louvres and the scoop ahead of the rear wheels.
    const top = b.topSurface();
    const vent = chaikin([[0, 1.62], [0.3, 1.58], [0.36, 1.36], [0, 1.33]], 1, 0.16);
    overlayTop(k, vent, grey(0.03), 0.002);
    if (k.detail > 0) for (let i = 0; i < 4; i++) {
      const z = 1.56 - i * 0.055;
      ribbon(k.buf("trim"), top, [[0, z], [0.31 + i * 0.008, z - 0.018]], { width: 0.02, offset: 0.008, color: grey(0.16), step: 0.06 });
    }
    for (let i = 0; i < (k.detail === 0 ? 2 : 5); i++) {
      const z = 1.42 - i * 0.075;
      ribbon(k.buf("trim"), top, [[0.69, z], [0.87, z - 0.012]], { width: k.detail === 0 ? 0.05 : 0.034, offset: 0.0025 + k.lift, color: grey(0.02), step: 0.05 });
      if (k.detail === 2) ribbon(k.buf("paint"), top, [[0.69, z + 0.022], [0.87, z + 0.01]], { width: 0.02, offset: 0.007, step: 0.05 });
    }
    const scoop = chaikin(pts(k, "side", [[-0.62, 0.36], [-0.88, 0.42], [-0.84, 0.72], [-0.7, 0.7]]), 1, 0.18);
    k.grille(scoop, [-0.07, 0, 0], 4, 0, DARK, grey(0.09));
    const exit = chaikin(pts(k, "side", [[0.86, 0.3], [0.7, 0.3], [0.76, 0.6], [0.86, 0.66]]), 1, 0.15);
    k.grille(exit, [-0.05, 0, 0], 4, 0, DARK);

    const tailBand = pts(k, "rear", [[0, 0.61], [0.6, 0.61], [0.86, 0.63], [0.9, 0.73], [0.6, 0.755], [0, 0.755]]);
    k.inlay(tailBand, "trim", grey(0.05), 0, 16, 5);
    if (k.detail > 0) for (let i = 0; i < 4; i++) k.line(pts(k, "rear", [[0, 0.632 + i * 0.03], [0.42, 0.632 + i * 0.03]]), "trim", grey(0.12), 0.008, 0.003);
    k.line(pts(k, "rear", [[0.5, 0.735], [0.72, 0.733], [0.875, 0.72], [0.865, 0.645], [0.74, 0.636]]), "tail", white(), 0.017, 0.004);
    k.line(pts(k, "rear", [[0.58, 0.685], [0.8, 0.682]]), "tail", white(0.9), 0.022, 0.004);
    if (k.detail > 0) k.overlay(pts(k, "rear", [[0.48, 0.615], [0.86, 0.632], [0.895, 0.728], [0.48, 0.752]]), "glass", RED_LENS, 0.008, 8, 4);

    const lower = pts(k, "rear", [[0, 0.24], [0.8, 0.24], [0.86, 0.33], [0.7, 0.44], [0, 0.44]]);
    k.inlay(lower, "trim", grey(0.05), 0, 14, 4);
    const ramp = k.buf("trim");
    const lo: V3[] = [[0, 0.09, -1.7], [0.7, 0.09, -1.7], [0.7, 0.29, -2.17], [0, 0.29, -2.17]];
    ramp.quad(...(lo.map((p) => ramp.vert(p, norm([0, -0.92, -0.38]), grey(0.07))) as [number, number, number, number]));
    const up = lo.map((p): V3 => [p[0], p[1] + 0.012, p[2]]);
    ramp.quad(...(up.map((p) => ramp.vert(p, norm([0, 0.92, 0.38]), grey(0.07))) as [number, number, number, number]));
    for (const x of k.detail === 0 ? [0.69] : [0.14, 0.32, 0.5, 0.69]) {
      loft(k.buf("trim"), [-0.005, 0.005].map((d): V3[] => [[x + d, 0.09, -1.75], [x + d, 0.285, -2.15], [x + d, 0.285, -2.2], [x + d, 0.12, -2.19], [x + d, 0.085, -2.12]]), { caps: true, color: grey(0.12), crease: 0.9 });
    }
    k.inlay(chaikin(pts(k, "rear", [[0, 0.44], [0.26, 0.44], [0.19, 0.57], [0, 0.57]]), 1, 0.15), "trim", BLACK, 0, 6, 4);
    k.exhaust(0.09, 0.5, -2.215, 0.05);

    coupeGlass(k, {
      side: [[0.46, 0.855], [-0.72, 0.885], [-1.0, 0.925], [-0.78, 1.04], [-0.5, 1.115], [-0.15, 1.12], [0.12, 1.035]],
      pillar: [-0.5, 0.06],
      drop: 0.1,
    });
    k.arches();
    k.floorAndTub(b.columns([12, 24, 40][k.detail]!), 0.2);
    k.seat(0.36, -0.1, 0.4, 1.08, true);
    if (k.detail > 0) {
      const cage = grey(0.75);
      const hoop: V3[] = [[0.64, 0.75, -0.42], [0.6, 0.95, -0.46], [0.5, 1.1, -0.48], [0.3, 1.145, -0.48], [0, 1.15, -0.48]];
      tube(k.buf("cabin"), hoop, 0.021, 8, { color: cage });
      tube(k.buf("cabin"), [[0.66, 0.75, 0.55], [0.55, 0.98, 0.2], [0.47, 1.1, -0.02], [0.49, 1.115, -0.48]], 0.019, 8, { color: cage });
      tube(k.buf("cabin"), [[0.45, 1.12, -0.48], [0.45, 0.85, -1.2]], 0.019, 6, { color: cage });
      tube(k.buf("cabin"), [[0.6, 0.95, -0.46], [0, 0.78, -0.48]], 0.016, 6, { color: cage });
      tube(k.buf("cabin"), [[0.6, 0.8, -0.1], [0.64, 0.9, 0.45]], 0.016, 6, { color: cage });
    }
    k.mirror(0.52, 0.91, 0.79, "trim");
    doors(k, [[0.66, 0.8], [0.68, 0.6], [0.64, 0.35], [0.56, 0.235], [0.4, 0.22], [-0.35, 0.225], [-0.48, 0.3], [-0.55, 0.5], [-0.6, 0.7], [-0.62, 0.84]], [[-0.42, 0.72]], true);
    hoodSeams(k, 0.6, 0.95, 1.78, 0.95);
    deckSeams(k, 0.7);

    // Swan neck wing: pylons rise from the deck and hang the blade from its upper surface.
    const wingZ = -1.8;
    const wingY = 1.205;
    wing(k, wingZ, wingY, 0.88, 0.32, carbon, 0.0, 0.14);
    if (k.detail > 0) wing(k, wingZ - 0.295, wingY + 0.068, 0.88, 0.09, carbon, 0, 0.5);
    loft(k.buf("trim"), [0.88, 0.89].map((x): V3[] => ([[0.045, -0.06], [0.03, 0.055], [-0.03, 0.09], [-0.4, 0.105], [-0.42, 0.09], [-0.42, -0.06], [-0.36, -0.13], [0.0, -0.13]] as P2[]).map(([z, y]) => [x, wingY + y, wingZ + z])), { caps: true, color: carbon, crease: 0.9 });
    loft(k.buf("trim"), [0.36, 0.374].map((x): V3[] => {
      const outer: P2[] = [[-1.62, 0.86], [-1.66, 1.05], [-1.74, 1.24], [-1.83, 1.305], [-1.98, 1.31], [-2.04, 1.28], [-2.02, 1.262], [-1.9, 1.265], [-1.84, 1.235], [-1.8, 1.08], [-1.84, 0.87]];
      return outer.map(([z, y]) => [x, y, z]);
    }), { color: carbon, crease: 0.9 });
    for (const x of [0.36, 0.374]) plateFace(k, x, x < 0.367 ? -1 : 1);
    if (k.detail === 2) tube(k.buf("trim"), [[0.42, 0.22, 2.0], [0.42, 0.22, 2.2]], 0.014, 8, { caps: true, color: [4.4, 0.35, 0.2, 1] });

    // Livery: a pair of offset stripes over hood, roof and tail, plus numbered doors.
    livery(k, top, 0.13, 0.27, ATLAS.accent);
    livery(k, top, 0.29, 0.315, ATLAS.second);
    k.doorNumber(0.06, 0.545, 0.36);
    if (k.detail > 0) k.topNumber(top, 1.12, 0.3, true);
    const flash = pts(k, "side", [[-0.55, 0.27], [-0.98, 0.3], [-0.98, 0.33], [-0.55, 0.3]]);
    decal(k, flash, ATLAS.second);
    thirdLight(k, 0.05);
    k.cockpit(0.79, 0.95, 0.68, 0.938, true);
  },
};

function plateFace(k: Kit, x: number, side: number): void {
  const strip: [P2, P2][] = [
    [[-1.62, 0.86], [-1.84, 0.87]], [[-1.66, 1.05], [-1.8, 1.08]], [[-1.74, 1.24], [-1.84, 1.235]], [[-1.83, 1.305], [-1.9, 1.265]], [[-1.98, 1.31], [-2.02, 1.262]],
  ];
  const buf = k.buf("trim");
  let prev: P2 | null = null;
  for (const [a, b] of strip) {
    const cur: P2 = [buf.vert([x, a[1], a[0]], [side, 0, 0], grey(0.12)), buf.vert([x, b[1], b[0]], [side, 0, 0], grey(0.12))];
    if (prev) buf.quad(prev[0], prev[1], cur[1], cur[0]);
    prev = cur;
  }
}

function overlayTop(k: Kit, region: Poly, color: Rgb, offset: number, name: "trim" | "paint" = "trim"): void {
  ribbonFill(k, region, color, offset + k.lift, name);
}

function ribbonFill(k: Kit, region: Poly, color: Rgb, offset: number, name: "trim" | "paint"): void {
  const top = k.body.topSurface();
  const xs = region.map((p) => p[0]);
  const zs = region.map((p) => p[1]);
  const buf = k.buf(name);
  const n = 6;
  const z0 = Math.min(...zs);
  const z1 = Math.max(...zs);
  let prev: number[] | null = null;
  for (const z of range([4, 8, 12][k.detail]!, z0 + 1e-4, z1 - 1e-4)) {
    const hits: number[] = [];
    for (let i = 0; i < region.length; i++) {
      const a = region[i]!;
      const b = region[(i + 1) % region.length]!;
      if (a[1] <= z !== b[1] <= z) hits.push(a[0] + ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]));
    }
    if (hits.length < 2) continue;
    const x0 = Math.max(Math.min(...hits), Math.min(...xs));
    const x1 = Math.min(Math.max(...hits), Math.max(...xs));
    const row = range(n, x0, x1).map((x) => buf.vert(add(top.p(x, z), top.n(x, z), offset), top.n(x, z), color));
    if (prev) for (let i = 0; i < n; i++) buf.quad(prev[i]!, prev[i + 1]!, row[i + 1]!, row[i]!);
    prev = row;
  }
}

function decal(k: Kit, region: Poly, tone: readonly [number, number], offset = 0.0018): void {
  const buf = k.buf("decal");
  const start = buf.uv.length;
  k.overlay(region, "decal", white(), offset, 12, 4);
  for (let i = start; i < buf.uv.length; i += 2) {
    buf.uv[i] = tone[0];
    buf.uv[i + 1] = tone[1];
  }
}

/** Longitudinal stripe pair from nose to tail, skipping the glass. */
function livery(k: Kit, top: ReturnType<Body["topSurface"]>, x0: number, x1: number, tone: readonly [number, number]): void {
  const buf = k.buf("decal");
  const uv = (): P2 => [tone[0], tone[1]];
  const cx = (x0 + x1) / 2;
  const width = x1 - x0;
  const front = k.gh.spec.nodes[0]!.b[1];
  const back = k.gh.spec.nodes[k.gh.spec.nodes.length - 1]!.b[1];
  const zf = k.body.p(k.body.front(cx, k.body.section(0).ySr)[0], 2)[2];
  const zb = k.body.p(k.body.rear(cx, k.body.section(1).ySr)[0], 2)[2];
  const step = [0.3, 0.09, 0.04][k.detail]!;
  strip(buf, top, cx, width, zf - 0.004, front + 0.045, step, uv, k.lift);
  strip(buf, top, cx, width, back - 0.03, zb + 0.004, step, uv, k.lift);
  const roof = {
    p: (x: number, z: number): V3 => [x, k.gh.roof(x, z), z],
    n: (): V3 => [0, 1, 0],
  };
  const rf = k.gh.spec.nodes[0]!.t[1] - k.gh.spec.fillet;
  const rb = k.gh.spec.nodes[k.gh.spec.nodes.length - 1]!.t[1] + k.gh.spec.fillet;
  const roofBuf = k.buf("decal");
  strip(roofBuf, roof, cx, width, rf - cx * 0.1, rb + cx * 0.1, step, uv);
}

function strip(buf: ReturnType<Kit["buf"]>, surf: { p(x: number, z: number): V3; n(x: number, z: number): V3 }, cx: number, width: number, z0: number, z1: number, step: number, uv: () => P2, lift = 0): void {
  const n = Math.max(2, Math.ceil(Math.abs(z1 - z0) / step));
  const lanes = step > 0.2 ? 1 : 3;
  let prev: number[] | null = null;
  for (const z of range(n, z0, z1)) {
    const row = range(lanes, cx - width / 2, cx + width / 2).map((x) => {
      const normal = surf.n(x, z);
      const [u, v] = uv();
      return buf.vert(add(surf.p(x, z), normal, 0.002 + lift), normal, white(), u, v);
    });
    if (prev) for (let i = 0; i < lanes; i++) buf.quad(prev[i]!, prev[i + 1]!, row[i + 1]!, row[i]!);
    prev = row;
  }
}

const queen: Style = {
  id: "queen-compact",
  label: "Hot hatch",
  body: {
    plan: [
      [0, 2.09], [0.3, 2.075], [0.55, 2.02], [0.73, 1.89], [0.83, 1.67], [0.875, 1.4], [0.895, 1.12], [0.89, 0.75], [0.882, 0.3],
      [0.88, -0.3], [0.885, -0.9], [0.9, -1.46], [0.885, -1.75], [0.835, -1.96], [0.7, -2.07], [0.45, -2.11], [0.2, -2.122], [0, -2.125],
    ],
    centre: [[2.1, 0.74], [1.9, 0.82], [1.5, 0.878], [1.1, 0.915], [0.85, 0.935], [0.4, 0.965], [-0.4, 0.99], [-1.2, 1.01], [-1.8, 1.02], [-2.13, 1.0]],
    edge: [[2.1, 0.73], [1.9, 0.81], [1.5, 0.882], [1.12, 0.915], [0.7, 0.93], [0.2, 0.95], [-0.5, 0.968], [-1.2, 0.992], [-1.6, 1.01], [-2.13, 0.99]],
    relief: (x, z) => {
      const hood = smooth(0.9, 1.1, z) * smooth(2.02, 1.8, z);
      return hood * 0.012 * smooth(0.5, 0.42, x - (1.5 - z) * 0.08);
    },
    bottom: [[2.1, 0.19], [1.7, 0.175], [1, 0.18], [-1, 0.185], [-1.8, 0.22], [-2.13, 0.26]],
    front: [[0, 0.05], [0.15, 0.004], [0.4, 0], [0.62, 0.012], [0.85, 0.04], [1, 0.085]],
    side: [[0, 0.065], [0.12, 0.025], [0.35, 0.02], [0.55, 0.01], [0.75, 0.01], [0.9, 0.028], [1, 0.05]],
    rear: [[0, 0.08], [0.2, 0.012], [0.38, 0], [0.55, 0.02], [0.8, 0.04], [1, 0.07]],
    frontBlend: [1.5, 2.0],
    rearBlend: [-1.72, -2.05],
    fillet: [[2.1, 0.075], [1.6, 0.075], [1.1, 0.07], [0.5, 0.045], [-0.5, 0.034], [-1.5, 0.045], [-2.13, 0.05]],
    sculpt: (z, y) => {
      const door = smooth(0.85, 0.5, z) * smooth(-1.15, -0.8, z);
      const line = 0.8 - z * 0.03;
      return 0.018 * crease(y, line, 0.1, 0.13) * smooth(1.75, 1.2, z) * smooth(-2.0, -1.6, z) - 0.024 * door * ripple(y, 0.48, 0.14) + 0.02 * door * crease(y, 0.33 - z * 0.05, 0.08, 0.1);
    },
    flare: { amp: 0.01, width: 0.022 },
    spine: [-1.8, 1.6],
    arches: [{ z: 1.118, y: 0.321, r: 0.362 }, { z: -1.462, y: 0.321, r: 0.36 }],
  },
  greenhouse: {
    nodes: [
      { b: [0, 1.0], t: [0, 0.22] }, { b: [0.35, 0.96], t: [0.3, 0.2] }, { b: [0.62, 0.83], t: [0.49, 0.14] }, { b: [0.72, 0.72], t: [0.555, 0.08] },
      { b: [0.765, 0.58], t: [0.58, 0.0] }, { b: [0.785, 0.2], t: [0.595, -0.2] }, { b: [0.795, -0.5], t: [0.6, -0.6] }, { b: [0.79, -1.3], t: [0.585, -1.2] },
      { b: [0.765, -1.74], t: [0.56, -1.52] }, { b: [0.69, -1.95], t: [0.51, -1.64] }, { b: [0.35, -2.02], t: [0.28, -1.7] }, { b: [0, -2.035], t: [0, -1.715] },
    ],
    roof: [[0.3, 1.328], [0.15, 1.366], [-0.2, 1.42], [-0.55, 1.43], [-1.05, 1.4], [-1.45, 1.352], [-1.75, 1.3]],
    crown: 0.045,
    bulge: 0.02,
    fillet: 0.06,
  },
  wheel: {
    rim: 0.74, spokes: 5, splitHub: 0.17, splitRim: 0.31, widthHub: 0.024, widthRim: 0.019, concave: 0.035,
    face: [0.16, 0.16, 0.175, 1], lip: [0.75, 0.76, 0.78, 1], centreLock: false, caliper: [0.6, 0.03, 0.02, 1], slick: false,
  },
  wheelInset: 0.0,
  ground: 0.404,
  hoodDrop: 0.17,
  build(k) {
    const b = k.body;
    k.label("headlights", "taillights", "thirdBrakeLight", "grille", "intakes", "splitter", "diffuser", "exhaust", "roofSpoiler", "fogLights", "rearDoors");
    const lamp = chaikin(pts(k, "front", [[0.42, 0.655], [0.64, 0.625]]).concat(pts(k, "side", [[1.62, 0.7], [1.42, 0.792], [1.55, 0.815]]), pts(k, "front", [[0.66, 0.755], [0.44, 0.715]])), 2, 0.18);
    if (k.detail > 0) {
      k.pocket(lamp, [0, 0, -0.09], grey(0.14), grey(0.06));
      k.overlay(lamp, "glass", LENS, -0.001, 12, 5);
      for (const [x, y] of [[0.565, 0.688], [0.7, 0.7]] as P2[]) {
        const p = b.p(...b.front(x, y));
        k.projector([x, y, p[2] - 0.07], 0.031, "head", 1);
      }
    } else k.inlay(lamp, "trim", GLOSS);
    const drl = [...pts(k, "front", [[0.45, 0.71], [0.6, 0.735], [0.72, 0.755]]), ...pts(k, "side", [[1.6, 0.795], [1.45, 0.802]])];
    k.line(drl, "head", white(), k.detail === 0 ? 0.024 : 0.012, 0.001, k.detail ? [0, 0, -0.01] : undefined);

    const upper = pts(k, "front", [[0, 0.655], [0.4, 0.652], [0.415, 0.705], [0, 0.712]]);
    k.grille(upper, [0, 0, -0.05], 2, 0, MID, grey(0.05));
    const mouth = chaikin(pts(k, "front", [[0, 0.27], [0.5, 0.27], [0.62, 0.33], [0.54, 0.5], [0, 0.505]]), 1, 0.14);
    k.grille(mouth, [0, 0, -0.07], 6, 13, DARK, grey(0.08));
    const fog = chaikin(pts(k, "front", [[0.68, 0.3], [0.79, 0.33], [0.79, 0.53], [0.65, 0.5]]), 1, 0.18);
    k.grille(fog, [0, 0, -0.05], 3, 0, DARK, grey(0.08));
    k.skirt("trim", grey(0.12), 0, b.uAt(1.52), (u) => b.section(u).yb - 0.045, [[-0.12, 0.055], [0.014, 0.055], [0.026, 0.04], [0.02, 0.01], [-0.12, 0]], 20);
    k.skirt("trim", grey(0.12), b.uAt(0.73), b.uAt(-1.07), (u) => b.section(u).yb - 0.045, [[-0.12, 0.07], [-0.03, 0.065], [0.0, 0.05], [-0.004, 0.018], [-0.12, 0]], 14);
    k.line(pts(k, "front", [[0, 0.225], [0.45, 0.225], [0.74, 0.25]]), "decal", white(), 0.012, 0.004);
    retone(k, ATLAS.accent);

    const lampR = chaikin(pts(k, "rear", [[0.42, 0.79], [0.64, 0.765]]).concat(pts(k, "side", [[-1.93, 0.775], [-1.72, 0.86], [-1.78, 0.92]]), pts(k, "rear", [[0.7, 0.915], [0.43, 0.885]])), 1, 0.16);
    k.inlay(lampR, "trim", grey(0.06), 0, 12, 6);
    const bracket = [...pts(k, "rear", [[0.45, 0.872], [0.68, 0.895]]), ...pts(k, "side", [[-1.93, 0.9], [-1.79, 0.89], [-1.9, 0.815]]), ...pts(k, "rear", [[0.7, 0.785], [0.6, 0.79]])];
    k.line(bracket, "tail", white(), 0.018, 0.004);
    k.line(pts(k, "rear", [[0.47, 0.83], [0.7, 0.84]]), "tail", white(0.85), 0.022, 0.004);
    if (k.detail > 0) {
      k.overlay(lampR, "glass", RED_LENS, 0.008, 12, 6);
      k.line(pts(k, "rear", [[0, 0.845], [0.4, 0.84]]), "trim", GLOSS, 0.03, 0.002);
    }
    const lower = chaikin(pts(k, "rear", [[0, 0.27], [0.66, 0.275], [0.78, 0.33], [0.68, 0.43], [0, 0.43]]), 1, 0.15);
    k.inlay(lower, "trim", grey(0.12), 0, 14, 4);
    k.skirt("trim", grey(0.11), b.uAt(-1.83), 1, (u) => b.section(u).yb - 0.04, [[-0.18, 0.08], [-0.015, 0.07], [-0.002, 0.05], [-0.02, 0.02], [-0.18, 0]], 12);
    if (k.detail > 0) for (const x of [0.12, 0.3]) k.box(k.buf("trim"), [x, 0.28, -2.05], [0.012, 0.09, 0.14], 0.004, grey(0.08));
    k.exhaust(0.56, 0.335, -2.1, 0.05, 1.25);
    k.line(pts(k, "rear", [[0.6, 0.46], [0.74, 0.47]]), "tail", white(0.35), 0.024, 0.003);
    k.plate(0.62, -2.13, 0.06);

    const gh = k.gh;
    const n = gh.nodeU;
    const w = n[3]! - 0.01;
    const outline: P2[] = [[0.56, 0.985], [-1.2, 1.022], [-1.62, 1.095], [-1.45, 1.21], [-1.12, 1.302], [-0.5, 1.342], [-0.1, 1.328], [0.14, 1.27]];
    const side = chaikin(outline.map(([z, y]) => gh.side(z, y)), 1, 0.1);
    k.greenhouse(
      [{ region: k.band(0, w, 0.03, 0.96), tint: 0.55 }, { region: side, tint: 0.3 }, { region: k.band(n[9]! - 0.006, 1, 0.1, 0.9), tint: 0.25 }],
      [], [10, 22, 40][k.detail]!, [1, 4, 8][k.detail]!,
    );
    const posts: [number, number, number, number, number][] = [[-0.49, 1.0, -0.455, 1.345, 0.08], [-1.2, 1.015, -1.14, 1.305, 0.06]];
    for (const [z0, y0, z1, y1, width] of posts) ribbon(k.buf("cabin"), gh, [gh.side(z0, y0), gh.side(z1, y1)], { width, offset: 0.0012, color: GLOSS, step: 0.1 });
    k.cowl(w, 0.05);
    k.wipers(w);
    dashAndWheel(k);

    // Roof spoiler with the high brake light tucked under its trailing edge.
    const zr = gh.spec.nodes[gh.spec.nodes.length - 1]!.t[1];
    const rings = range([2, 5, 12][k.detail]!, 0, 0.53).map((x): V3[] => {
      const y = gh.roof(x, zr + 0.06) + 0.004;
      const z = zr + 0.1 - x * x * 0.24;
      const len = 0.27 - x * x * 0.12;
      return [[x, y - 0.012, z + 0.02], [x, y + 0.004, z], [x, y - 0.004, z - len * 0.6], [x, y - 0.012, z - len], [x, y - 0.03, z - len], [x, y - 0.045, z - len * 0.55], [x, y - 0.05, z - 0.02]];
    });
    loft(k.buf("roof"), rings, { caps: true, color: white(), crease: 0.7 });
    const yb = gh.roof(0, zr + 0.06) - 0.018;
    k.box(k.buf("tail"), [0.09, yb, zr - 0.172], [0.18, 0.012, 0.006], 0.002, white(0.8));

    k.arches();
    k.floorAndTub(b.columns([12, 24, 40][k.detail]!), 0.14);
    k.seat(0.36, 0.05, 0.55, 1.27);
    k.seat(0.36, -0.82, 0.6, 1.22);
    k.mirror(0.6, 1.03, 0.77, "paint");
    doors(k, [[0.66, 0.93], [0.7, 0.75], [0.66, 0.45], [0.58, 0.3], [0.45, 0.275], [-0.35, 0.28], [-0.45, 0.33], [-0.47, 0.6], [-0.47, 0.96]], [[-0.3, 0.845]]);
    doors(k, [[-0.47, 0.96], [-0.47, 0.6], [-0.46, 0.34], [-0.55, 0.285], [-0.92, 0.29], [-1.04, 0.42], [-1.1, 0.68], [-1.2, 0.86], [-1.22, 0.98]], [[-1.02, 0.86]]);
    hoodSeams(k, 0.71, 1.0, 1.86, 0.94);
    // The tailgate gap runs into the lamp from above and carries on below it.
    k.seam([...pts(k, "side", [[-1.93, 0.965]]), ...pts(k, "rear", [[0.72, 0.925]])], 0.008);
    k.seam([...pts(k, "rear", [[0.705, 0.755], [0.7, 0.7], [0.66, 0.52], [0.5, 0.495], [0, 0.495]])], 0.008);
    k.seam(pts(k, "side", [[1.47, 0.765], [1.46, 0.6], [1.47, 0.4]]), 0.006);
    k.cockpit(0.955, 1.02, 0.72, 1.101, false);
  },
};

/** Points the most recent untextured decal vertices at a flat atlas colour. */
function retone(k: Kit, tone: readonly [number, number]): void {
  const uv = k.buf("decal").uv;
  for (let i = 0; i < uv.length; i += 2) {
    if (uv[i] === 0 && uv[i + 1] === 0) {
      uv[i] = tone[0];
      uv[i + 1] = tone[1];
    }
  }
}

const donValley: Style = {
  id: "don-valley-v8",
  label: "Muscle coupe",
  body: {
    plan: [
      [0, 2.35], [0.4, 2.335], [0.68, 2.275], [0.84, 2.14], [0.925, 1.9], [0.965, 1.6], [0.982, 1.32], [0.965, 0.95], [0.94, 0.5],
      [0.935, 0], [0.945, -0.5], [0.98, -1.0], [0.995, -1.5], [0.985, -1.85], [0.94, -2.12], [0.84, -2.28], [0.6, -2.355], [0.3, -2.385], [0, -2.39],
    ],
    centre: [[2.36, 0.735], [2.15, 0.775], [1.7, 0.81], [1.2, 0.835], [0.7, 0.855], [0.3, 0.885], [-0.4, 0.92], [-1.2, 0.935], [-1.7, 0.925], [-2.4, 0.885]],
    edge: [[2.36, 0.735], [2.15, 0.79], [1.8, 0.84], [1.32, 0.872], [0.9, 0.868], [0.4, 0.872], [-0.2, 0.888], [-0.7, 0.91], [-1.2, 0.94], [-1.6, 0.945], [-2.0, 0.92], [-2.4, 0.868]],
    relief: (x, z) => {
      const hood = smooth(0.68, 0.95, z) * smooth(2.32, 2.0, z);
      const w = 0.33 - (z - 0.8) * 0.06;
      return hood * (0.03 * smooth(w + 0.045, w - 0.03, x) - 0.008 * ripple(x, w + 0.12, 0.07)) + 0.045 * smooth(-2.1, -2.33, z);
    },
    bottom: [[2.36, 0.18], [1.9, 0.17], [1, 0.17], [-1, 0.175], [-2, 0.225], [-2.4, 0.285]],
    front: [[0, 0.06], [0.1, 0.012], [0.3, 0.012], [0.5, 0.022], [0.7, 0.012], [0.86, 0.008], [1, 0.03]],
    side: [[0, 0.075], [0.12, 0.03], [0.35, 0.025], [0.55, 0.014], [0.75, 0.01], [0.9, 0.022], [1, 0.045]],
    rear: [[0, 0.1], [0.16, 0.012], [0.36, 0.0], [0.47, 0.01], [0.56, 0.045], [0.8, 0.055], [1, 0.012]],
    frontBlend: [1.75, 2.26],
    rearBlend: [-1.9, -2.28],
    fillet: [[2.36, 0.045], [1.9, 0.06], [1.32, 0.08], [0.6, 0.05], [0, 0.038], [-0.8, 0.05], [-1.5, 0.095], [-2.05, 0.06], [-2.4, 0.026]],
    sculpt: (z, y) => {
      const door = smooth(1.05, 0.7, z) * smooth(-1.15, -0.85, z);
      const hip = smooth(-0.35, -1.1, z) * smooth(-2.2, -1.8, z);
      return 0.02 * crease(y, 0.745, 0.1, 0.16) * smooth(2.0, 1.4, z) * smooth(-0.9, -0.4, z) + 0.022 * hip * crease(y, 0.8, 0.12, 0.2) - 0.03 * door * ripple(y, 0.46, 0.14) + 0.022 * door * crease(y, 0.27, 0.06, 0.1);
    },
    flare: { amp: 0.012, width: 0.032 },
    spine: [-2.05, 1.85],
    arches: [{ z: 1.319, y: 0.35, r: 0.4 }, { z: -1.541, y: 0.35, r: 0.402 }],
  },
  greenhouse: {
    nodes: [
      { b: [0, 0.74], t: [0, 0.04] }, { b: [0.35, 0.705], t: [0.29, 0.02] }, { b: [0.63, 0.59], t: [0.485, -0.04] }, { b: [0.74, 0.48], t: [0.55, -0.1] },
      { b: [0.785, 0.34], t: [0.575, -0.18] }, { b: [0.805, 0], t: [0.588, -0.32] }, { b: [0.805, -0.5], t: [0.58, -0.58] }, { b: [0.785, -1.0], t: [0.545, -0.8] },
      { b: [0.75, -1.38], t: [0.51, -0.92] }, { b: [0.67, -1.6], t: [0.46, -1.0] }, { b: [0.35, -1.7], t: [0.25, -1.05] }, { b: [0, -1.72], t: [0, -1.06] },
    ],
    roof: [[0.12, 1.285], [-0.05, 1.312], [-0.35, 1.347], [-0.6, 1.345], [-0.9, 1.315], [-1.15, 1.262]],
    crown: 0.04,
    bulge: 0.02,
    fillet: 0.055,
  },
  wheel: {
    rim: 0.745, spokes: 5, splitHub: 0.0, splitRim: 0.0, widthHub: 0.05, widthRim: 0.034, concave: 0.055,
    face: [0.32, 0.33, 0.35, 1], lip: [0.68, 0.69, 0.71, 1], centreLock: false, caliper: [0.62, 0.38, 0.03, 1], slick: false,
  },
  wheelInset: 0.018,
  ground: 0.374,
  hoodDrop: 0.15,
  build(k) {
    const b = k.body;
    k.label("headlights", "taillights", "thirdBrakeLight", "grille", "intakes", "splitter", "ducktail", "diffuser", "exhaust", "quadExhaust", "hoodBulge", "hoodVents", "stripes");
    const mouth = chaikin(pts(k, "front", [[0, 0.5], [0.62, 0.5], [0.8, 0.53], [0.83, 0.66], [0.62, 0.69], [0, 0.69]]), 1, 0.12);
    if (k.detail > 0) {
      k.grille(mouth, [0, 0, -0.09], 4, 0, grey(0.3), grey(0.06), b.front(0.495, 0.6)[0]);
      for (const [x, r] of [[0.71, 0.05], [0.565, 0.042]] as P2[]) {
        const p = b.p(...b.front(x, 0.598));
        k.projector([x, 0.598, p[2] - 0.05], r, "head", 1);
        const halo = range(20).map((t): V3 => {
          const a = t * Math.PI * 2;
          return [x + Math.cos(a) * r * 1.28, 0.598 + Math.sin(a) * r * 1.28, p[2] - 0.036 - (x > 0.65 ? Math.cos(a) * r * 0.4 : 0)];
        });
        tube(k.buf("head"), halo.slice(0, 20), 0.0055, 6, { wrap: true });
      }
      k.overlay(pts(k, "front", [[0.505, 0.512], [0.79, 0.54], [0.815, 0.65], [0.505, 0.68]]), "glass", LENS, -0.002, 8, 4);
    } else {
      k.inlay(mouth, "trim", BLACK);
      for (const [x, r] of [[0.56, 0.042], [0.67, 0.048]] as P2[]) {
        const z = b.p(...b.front(x, 0.598))[2] + 0.02;
        lathe(k.buf("head"), [[r, 0], [0.001, 0.004]], 10, { origin: [x, 0.598, z], axis: "z", from: () => [x, 0.598, z - 1] });
      }
    }
    const low = chaikin(pts(k, "front", [[0, 0.24], [0.5, 0.24], [0.6, 0.29], [0.54, 0.4], [0, 0.405]]), 1, 0.16);
    k.grille(low, [0, 0, -0.07], 4, 0, DARK, grey(0.08));
    const duct = chaikin(pts(k, "front", [[0.69, 0.25], [0.86, 0.28], [0.87, 0.42], [0.72, 0.4]]), 1, 0.16);
    k.grille(duct, [0, 0, -0.06], 3, 0, DARK, grey(0.08));
    k.skirt("trim", grey(0.13), 0, b.uAt(1.76), (u) => b.section(u).yb - 0.05, [[-0.14, 0.055], [0.025, 0.055], [0.04, 0.042], [0.036, 0.02], [-0.14, 0]], 22);
    k.skirt("trim", grey(0.13), b.uAt(0.9), b.uAt(-1.12), (u) => b.section(u).yb - 0.04, [[-0.14, 0.06], [-0.045, 0.06], [-0.006, 0.045], [-0.01, 0.015], [-0.14, 0]], 14);

    const top = b.topSurface();
    if (k.detail > 0) {
      for (const [z, x] of [[1.42, 0.17], [1.42, 0.0]] as P2[]) if (x > 0) {
        ribbonFill(k, chaikin([[x, z + 0.12], [x + 0.1, z + 0.1], [x + 0.115, z - 0.1], [x, z - 0.12]], 1, 0.2), grey(0.03), 0.002, "trim");
        for (let i = 0; i < 4; i++) ribbon(k.buf("trim"), top, [[x + 0.008, z + 0.07 - i * 0.048], [x + 0.1, z + 0.06 - i * 0.048]], { width: 0.018, offset: 0.007, color: grey(0.16), step: 0.05 });
      }
    }

    const band = pts(k, "rear", [[0, 0.635], [0.6, 0.635], [0.855, 0.65], [0.875, 0.765], [0.6, 0.78], [0, 0.78]]);
    k.inlay(band, "trim", grey(0.06), 0, 18, 5);
    k.rim(band, "trim", grey(0.02), 0.01);
    for (let i = 0; i < 3; i++) {
      const x = 0.4 + i * 0.155;
      const cell = pts(k, "rear", [[x, 0.662], [x + 0.12, 0.664 + i * 0.002], [x + 0.12, 0.751], [x, 0.754]]);
      if (k.detail === 0) k.overlay(cell, "tail", white(), 0.004, 2, 2);
      else {
        k.overlay(cell, "tail", white(0.35), 0.002, 4, 3);
        k.rim(cell, "tail", white(), 0.013, 0.005);
      }
    }
    if (k.detail > 0) k.overlay(pts(k, "rear", [[0.38, 0.644], [0.85, 0.657], [0.865, 0.76], [0.38, 0.773]]), "glass", RED_LENS, 0.009, 10, 4);
    const lower = chaikin(pts(k, "rear", [[0, 0.295], [0.76, 0.3], [0.84, 0.35], [0.74, 0.435], [0, 0.435]]), 1, 0.12);
    k.inlay(lower, "trim", grey(0.12), 0, 14, 5);
    k.skirt("trim", grey(0.12), b.uAt(-1.97), 1, (u) => b.section(u).yb - 0.05, [[-0.2, 0.09], [-0.02, 0.08], [-0.005, 0.055], [-0.03, 0.025], [-0.2, 0]], 14);
    if (k.detail > 0) for (const x of [0.13, 0.29]) k.box(k.buf("trim"), [x, 0.29, -2.29], [0.014, 0.1, 0.18], 0.004, grey(0.09));
    k.exhaust(0.55, 0.362, -2.38, 0.047);
    k.exhaust(0.67, 0.364, -2.355, 0.047);
    k.plate(0.535, -2.395);

    coupeGlass(k, {
      side: [[0.3, 0.915], [-0.82, 0.945], [-0.98, 0.99], [-0.78, 1.16], [-0.55, 1.245], [-0.25, 1.25], [0.0, 1.16]],
      pillar: [-0.62, 0.05],
      drop: 0.12,
    });
    k.arches();
    k.floorAndTub(b.columns([12, 24, 40][k.detail]!), 0.16);
    k.seat(0.38, -0.2, 0.55, 1.18);
    k.mirror(0.38, 0.98, 0.81, "paint");
    doors(k, [[0.78, 0.89], [0.8, 0.72], [0.77, 0.42], [0.72, 0.29], [0.58, 0.268], [-0.5, 0.275], [-0.66, 0.33], [-0.72, 0.52], [-0.78, 0.74], [-0.8, 0.91]], [[-0.56, 0.8]]);
    hoodSeams(k, 0.76, 0.75, 2.18, 0.97);
    deckSeams(k, 0.72);
    livery(k, top, 0.055, 0.155, ATLAS.accent);
    thirdLight(k, 0.045);
    k.cockpit(0.875, 0.74, 0.74, 1.023, false);
  },
};

export const STYLES: Record<StyleId, Style> = {
  "harbor-gt": harbor,
  "lakeshore-rs": lakeshore,
  "queen-compact": queen,
  "don-valley-v8": donValley,
};

export function styleFor(carId: string): Style {
  return STYLES[carId as StyleId] ?? harbor;
}

export function makeKit(style: Style, detail: Detail): Kit {
  const body = new Body(style.body);
  const gh = new Greenhouse(style.greenhouse, body);
  body.setOpening(gh.outline(120));
  return new Kit(body, gh, detail);
}
