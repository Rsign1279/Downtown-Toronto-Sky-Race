import type * as THREE from "three";
import { PartBuilder } from "./builder";
import type { LampType } from "./placement";

export type Lod = 0 | 1 | 2;

export interface FixtureParts {
  metal: THREE.BufferGeometry;
  /** Missing on the far level, where the lens is baked into the metal part. */
  lens: THREE.BufferGeometry | null;
}

const STEEL = 0xc2b3a3;
const STEEL_DARK = 0x857d72;
const CONCRETE = 0xb8a993;
const HOUSING = 0xa09890;
const LED_HOUSING = 0x6c6760;
const BLACK = 0x15191b;
const RUBBER = 0x22282f;
const BOLT = 0x6b665f;
const PALE_LENS = 0xd8d6cc;
const TAG = 0xd9b43a;

type Profile = Array<readonly [number, number]>;

const pick = <T>(lod: Lod, high: T, medium: T, low: T): T => (lod === 0 ? high : lod === 1 ? medium : low);

function anchorBase(b: PartBuilder, half: number, bolt: number): void {
  b.color(STEEL_DARK).box(0, 0.005, 0, half * 2, 0.07, half * 2, 0.006);
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
    b.color(BOLT).lathe([[0.03, 0.04], [0.03, 0.075], [0.014, 0.076], [0.014, 0.125], [0, 0.13]], 6, sx * bolt, sz * bolt);
  }
}

function led(lod: Lod): FixtureParts {
  const metal = new PartBuilder();
  const sides = pick(lod, 16, 8, 4);
  if (lod === 2) {
    metal.color(CONCRETE).lathe([[0.13, -0.05], [0.09, 7.7]], 4);
    metal.tube([[0, 7.7, 0], [0, 8.62, 0.2], [0, 9.08, 1.05], [0, 9.17, 2.45]], [0.088, 0.07, 0.055, 0.042], 3, [1, 0, 0], false);
    metal.color(LED_HOUSING).box(0, 9.17, 2.76, 0.33, 0.075, 0.68, 0.02);
    return { metal: metal.build(), lens: null };
  }
  const high = lod === 0;
  if (high) anchorBase(metal, 0.21, 0.155);
  metal.color(CONCRETE);
  metal.lathe(high ? [[0.185, 0.04], [0.185, 0.1], [0.15, 0.2], [0.133, 0.24]] : [[0.18, -0.05], [0.18, 0.12], [0.132, 0.24]], sides);
  metal.lathe([[0.131, 0.24], [0.11, 4], [0.09, 7.62]], sides);
  metal.color(STEEL_DARK).lathe([[0.09, 7.56], [0.1, 7.58], [0.1, 7.68], [0.088, 7.7]], sides);
  metal.color(STEEL);
  const davit: Array<readonly [number, number, number]> = high
    ? [[0, 7.62, 0], [0, 8, 0.015], [0, 8.32, 0.085], [0, 8.6, 0.23], [0, 8.82, 0.46], [0, 8.97, 0.78], [0, 9.07, 1.18], [0, 9.13, 1.62], [0, 9.165, 2.1], [0, 9.172, 2.45]]
    : [[0, 7.62, 0], [0, 8.2, 0.05], [0, 8.65, 0.27], [0, 8.95, 0.72], [0, 9.1, 1.4], [0, 9.172, 2.45]];
  metal.tube(davit, davit.map((_, i) => 0.087 - 0.048 * (i / (davit.length - 1))), high ? 12 : 6, [1, 0, 0]);
  metal.color(LED_HOUSING);
  metal.shell(
    high
      ? [[2.3, 0.045, 9.215, 9.13], [2.38, 0.06, 9.222, 9.132], [2.43, 0.13, 9.222, 9.136], [2.47, 0.162, 9.22, 9.137], [3.04, 0.166, 9.2, 9.137], [3.1, 0.15, 9.19, 9.142], [3.12, 0.12, 9.18, 9.15]]
      : [[2.34, 0.05, 9.22, 9.132], [2.45, 0.16, 9.222, 9.137], [3.05, 0.166, 9.2, 9.137], [3.12, 0.12, 9.18, 9.15]],
    high ? 16 : 8,
    0.32,
  );
  if (high) {
    for (let i = -3; i <= 3; i++) metal.box(i * 0.036, 9.222, 2.76, 0.009, 0.05, 0.46);
    metal.color(STEEL_DARK).box(0.104, 0.62, 0, 0.06, 0.26, 0.1, 0.008);
    metal.color(BOLT).box(0.138, 0.71, 0, 0.006, 0.016, 0.016).box(0.138, 0.53, 0, 0.006, 0.016, 0.016);
    metal.color(TAG).box(0.116, 1.95, 0, 0.014, 0.16, 0.07);
  }
  metal.color(RUBBER).lathe([[0.04, 9.2], [0.04, 9.265], [0.03, 9.28], [0, 9.283]], high ? 12 : 6, 0, 2.48);

  const lens = new PartBuilder();
  lens.level(high ? 0.62 : 0.9);
  const [x, y, z0, z1] = [0.128, 9.133, 2.51, 3.02];
  lens.fan([[-x, y, z0], [x, y, z0], [x, y, z1], [-x, y, z1]]);
  lens.fan([[-x, y, z1], [x, y, z1], [x, y + 0.01, z1 + 0.004], [-x, y + 0.01, z1 + 0.004]]);
  if (high) {
    lens.level(1.15);
    for (let i = 0; i < 4; i++) {
      for (let k = 0; k < 8; k++) {
        const cx = (i - 1.5) * 0.058;
        const cz = 2.545 + k * 0.063;
        lens.lathe([[0, y - 0.011], [0.013, y - 0.009], [0.02, y - 0.001]], 5, cx, cz);
      }
    }
  }
  return { metal: metal.build(), lens: lens.build() };
}

function cobra(lod: Lod): FixtureParts {
  const metal = new PartBuilder();
  const sides = pick(lod, 16, 8, 4);
  const arm: Array<readonly [number, number, number]> = [[0, 8.2, 0.05], [0, 8.5, 0.32], [0, 8.8, 0.78], [0, 9.03, 1.32], [0, 9.18, 1.85], [0, 9.24, 2.3]];
  if (lod === 2) {
    metal.color(STEEL).lathe([[0.12, -0.05], [0.075, 8.95]], 4);
    metal.tube([arm[0]!, arm[2]!, arm[5]!], [0.04, 0.036, 0.034], 3, [1, 0, 0], false);
    metal.color(HOUSING).shell([[2.2, 0.05, 9.3, 9.19], [2.55, 0.175, 9.37, 9.16], [2.98, 0.08, 9.27, 9.17]], 5, 1);
    metal.color(PALE_LENS).fan([[-0.12, 9.1, 2.55], [0.12, 9.1, 2.55], [0.1, 9.1, 2.88], [-0.1, 9.1, 2.88]]);
    return { metal: metal.build(), lens: null };
  }
  const high = lod === 0;
  if (high) anchorBase(metal, 0.2, 0.15);
  metal.color(STEEL);
  metal.lathe(high ? [[0.16, 0.04], [0.16, 0.13], [0.124, 0.17]] : [[0.17, -0.05], [0.16, 0.13], [0.124, 0.17]], sides);
  metal.lathe([[0.122, 0.17], [0.1, 4.4], [0.078, 8.86], [0.05, 8.92], [0, 8.94]], sides);
  metal.tube(arm, [0.04, 0.038, 0.036, 0.034, 0.033, 0.032], high ? 10 : 5, [1, 0, 0]);
  metal.tube([[0, 8.72, 0.05], [0, 8.92, 0.72], [0, 9.1, 1.36], [0, 9.2, 1.9]], [0.025, 0.024, 0.023, 0.022], high ? 8 : 4, [1, 0, 0]);
  if (high) {
    metal.tube([[0, 8.62, 0.5], [0, 8.86, 0.52]], [0.016, 0.016], 6, [1, 0, 0], false);
    metal.color(STEEL_DARK);
    for (const y of [8.2, 8.72]) {
      metal.lathe([[0.08, y - 0.06], [0.094, y - 0.055], [0.094, y + 0.055], [0.08, y + 0.06]], 16);
      metal.box(0, y, 0.095, 0.09, 0.13, 0.07, 0.01);
      metal.color(BOLT).box(0.1, y, 0, 0.05, 0.03, 0.03).box(-0.1, y, 0, 0.05, 0.03, 0.03).color(STEEL_DARK);
    }
    metal.box(0.1, 0.6, 0, 0.05, 0.24, 0.1, 0.008);
    metal.color(BOLT).box(0.128, 0.69, 0, 0.006, 0.016, 0.016).box(0.128, 0.51, 0, 0.006, 0.016, 0.016);
    metal.color(TAG).box(0.107, 2.05, 0, 0.014, 0.16, 0.07);
  }
  metal.color(HOUSING).shell(
    high
      ? [[2.16, 0.04, 9.28, 9.2], [2.24, 0.052, 9.295, 9.19], [2.32, 0.09, 9.32, 9.18], [2.42, 0.138, 9.352, 9.17], [2.55, 0.17, 9.374, 9.163], [2.72, 0.18, 9.372, 9.162], [2.86, 0.158, 9.342, 9.164], [2.95, 0.108, 9.3, 9.17], [2.995, 0.05, 9.255, 9.185]]
      : [[2.18, 0.045, 9.29, 9.195], [2.36, 0.115, 9.335, 9.175], [2.6, 0.176, 9.376, 9.162], [2.86, 0.158, 9.342, 9.164], [2.99, 0.055, 9.26, 9.18]],
    high ? 18 : 8,
    0.78,
  );
  if (high) metal.color(STEEL_DARK).shell([[2.45, 0.1, 9.172, 9.15], [2.48, 0.15, 9.172, 9.148], [2.86, 0.15, 9.172, 9.148], [2.91, 0.09, 9.172, 9.15]], 14, 0.8);
  metal.color(RUBBER).lathe([[0.042, 9.34], [0.042, 9.42], [0.03, 9.435], [0, 9.44]], high ? 12 : 6, 0, 2.47);

  const lens = new PartBuilder().level(1);
  const nv = high ? 5 : 3;
  lens.patch(high ? 18 : 8, nv, (u, v) => {
    const a = u * Math.PI * 2;
    const e = (v * Math.PI) / 2;
    const r = Math.sin(e) ** 0.75;
    return [Math.cos(a) * 0.132 * r, 9.156 - 0.1 * Math.cos(e), 2.68 + Math.sin(a) * 0.2 * r];
  }, (v) => 1.1 - 0.4 * v * v);
  return { metal: metal.build(), lens: lens.build() };
}

const ACORN: Profile = [[0.1, 3.72], [0.142, 3.76], [0.178, 3.84], [0.197, 3.93], [0.2, 4.01], [0.189, 4.1], [0.165, 4.19], [0.14, 4.255]];

function heritage(lod: Lod): FixtureParts {
  const metal = new PartBuilder().color(BLACK);
  if (lod === 2) {
    metal.lathe([[0.21, -0.05], [0.18, 0.35], [0.12, 0.8], [0.07, 1], [0.052, 3.45], [0.13, 3.7]], 5);
    metal.color(PALE_LENS).lathe([[0.1, 3.72], [0.2, 3.98], [0.14, 4.255]], 5);
    metal.color(BLACK).lathe([[0.21, 4.25], [0.06, 4.46], [0, 4.72]], 5);
    return { metal: metal.build(), lens: null };
  }
  const high = lod === 0;
  metal.lathe(high ? [[0.245, -0.05], [0.245, 0.11], [0.215, 0.145], [0.215, 0.21], [0.18, 0.21]] : [[0.24, -0.05], [0.23, 0.15], [0.19, 0.21]], 8);
  const base: Profile = high
    ? [[0.186, 0.21], [0.186, 0.27], [0.17, 0.31], [0.152, 0.4], [0.145, 0.55], [0.147, 0.63], [0.166, 0.655], [0.172, 0.685], [0.166, 0.715], [0.14, 0.735], [0.122, 0.79], [0.104, 0.88], [0.083, 0.95], [0.096, 0.965], [0.102, 0.99], [0.096, 1.015], [0.074, 1.03]]
    : [[0.186, 0.21], [0.15, 0.42], [0.147, 0.63], [0.172, 0.685], [0.13, 0.76], [0.085, 0.95], [0.1, 0.99], [0.074, 1.03]];
  metal.lathe(base, high ? 20 : 8);
  if (high) metal.lathe([[0.076, 1.03], [0.066, 2.1], [0.052, 3.3]], 48, 0, 0, { depth: 0.17, count: 12 });
  else metal.lathe([[0.072, 1.03], [0.049, 3.3]], 8);
  const neck: Profile = high
    ? [[0.052, 3.28], [0.07, 3.3], [0.074, 3.325], [0.07, 3.35], [0.052, 3.365], [0.047, 3.44], [0.05, 3.5], [0.068, 3.52], [0.068, 3.545], [0.058, 3.56], [0.075, 3.61], [0.112, 3.655], [0.142, 3.675], [0.142, 3.71], [0.12, 3.725], [0, 3.725]]
    : [[0.052, 3.28], [0.073, 3.325], [0.05, 3.37], [0.05, 3.5], [0.075, 3.61], [0.142, 3.68], [0.13, 3.725], [0, 3.725]];
  metal.lathe(neck, high ? 20 : 8);
  metal.tube([[-0.3, 3.18, 0], [0.3, 3.18, 0]], [0.013, 0.013], high ? 8 : 4, [0, 0, 1]);
  const roof: Profile = high
    ? [[0, 4.25], [0.214, 4.25], [0.222, 4.262], [0.214, 4.28], [0.198, 4.32], [0.165, 4.37], [0.115, 4.41], [0.07, 4.432], [0.056, 4.455], [0.062, 4.475], [0.05, 4.495], [0.022, 4.52], [0.02, 4.54], [0.038, 4.565], [0.042, 4.59], [0.034, 4.615], [0.012, 4.64], [0.008, 4.7], [0, 4.74]]
    : [[0, 4.25], [0.218, 4.255], [0.19, 4.33], [0.115, 4.41], [0.055, 4.46], [0.025, 4.53], [0.04, 4.59], [0, 4.73]];
  metal.lathe(roof, high ? 20 : 8);
  if (high) {
    for (const x of [-0.31, 0.31]) metal.lathe([[0, 3.155], [0.018, 3.162], [0.025, 3.18], [0.018, 3.198], [0, 3.205]], 8, x, 0);
    metal.lathe([[0.199, 3.955], [0.21, 3.955], [0.21, 3.985], [0.199, 3.985]], 24);
    metal.box(0, 0.5, 0.149, 0.09, 0.2, 0.02, 0.008);
  }
  const ribs = high ? 6 : 4;
  for (let i = 0; i < ribs; i++) {
    const a = ((i + 0.5) / ribs) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const path = (high ? ACORN : [ACORN[0]!, ACORN[2]!, ACORN[4]!, ACORN[7]!]).map(([r, y]) => [c * (r + 0.006), y, s * (r + 0.006)] as const);
    metal.tube(path, [high ? 0.0075 : 0.009], high ? 5 : 3, [-s, 0, c], false);
  }

  const lens = new PartBuilder().level(1);
  const glass: Profile = high ? ACORN : [ACORN[0]!, ACORN[2]!, ACORN[4]!, ACORN[6]!, ACORN[7]!];
  // Brightest around the lamp in the middle, falling off towards the neck and the hood.
  lens.patch(high ? 20 : 8, glass.length - 1, (u, v) => {
    const [r, y] = glass[Math.round(v * (glass.length - 1))]!;
    const a = u * Math.PI * 2;
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  }, (v) => 0.62 + 0.55 * Math.sin(Math.PI * Math.min(1, v * 0.92 + 0.1)) ** 1.4);
  return { metal: metal.build(), lens: lens.build() };
}

export function buildFixture(type: LampType, lod: Lod): FixtureParts {
  return type === "led" ? led(lod) : type === "cobra" ? cobra(lod) : heritage(lod);
}

export function triangleCount(geometry: THREE.BufferGeometry | null): number {
  return (geometry?.getIndex()?.count ?? 0) / 3;
}
