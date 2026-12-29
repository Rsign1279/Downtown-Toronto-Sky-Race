export const EPS = 1e-9;
export const G = 9.81;
export const AIR_DENSITY = 1.225;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function clone3(v: Vec3): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

export function set3(out: Vec3, x: number, y: number, z: number): Vec3 {
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

export function copy3(out: Vec3, v: Vec3): Vec3 {
  out.x = v.x;
  out.y = v.y;
  out.z = v.z;
  return out;
}

export function add3(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  out.x = a.x + b.x;
  out.y = a.y + b.y;
  out.z = a.z + b.z;
  return out;
}

export function sub3(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  out.x = a.x - b.x;
  out.y = a.y - b.y;
  out.z = a.z - b.z;
  return out;
}

export function scale3(out: Vec3, v: Vec3, s: number): Vec3 {
  out.x = v.x * s;
  out.y = v.y * s;
  out.z = v.z * s;
  return out;
}

export function addScaled3(out: Vec3, a: Vec3, b: Vec3, s: number): Vec3 {
  out.x = a.x + b.x * s;
  out.y = a.y + b.y * s;
  out.z = a.z + b.z * s;
  return out;
}

export function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross3(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  const x = a.y * b.z - a.z * b.y;
  const y = a.z * b.x - a.x * b.z;
  const z = a.x * b.y - a.y * b.x;
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

export function length3(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

export function lengthSq3(v: Vec3): number {
  return v.x * v.x + v.y * v.y + v.z * v.z;
}

export function normalize3(out: Vec3, v: Vec3): Vec3 {
  const len = length3(v);
  if (len < EPS) {
    out.x = 0;
    out.y = 1;
    out.z = 0;
    return out;
  }
  const inv = 1 / len;
  out.x = v.x * inv;
  out.y = v.y * inv;
  out.z = v.z * inv;
  return out;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function saturate(v: number): number {
  return clamp(v, 0, 1);
}

export function sign(v: number): number {
  return v < 0 ? -1 : 1;
}

export function moveTowards(current: number, target: number, maxDelta: number): number {
  const d = target - current;
  if (Math.abs(d) <= maxDelta) return target;
  return current + Math.sign(d) * maxDelta;
}

export function quatIdentity(): Quat {
  return { x: 0, y: 0, z: 0, w: 1 };
}

export function quatCopy(out: Quat, q: Quat): Quat {
  out.x = q.x;
  out.y = q.y;
  out.z = q.z;
  out.w = q.w;
  return out;
}

export function quatNormalize(out: Quat, q: Quat): Quat {
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  if (len < EPS) {
    out.x = 0;
    out.y = 0;
    out.z = 0;
    out.w = 1;
    return out;
  }
  const inv = 1 / len;
  out.x = q.x * inv;
  out.y = q.y * inv;
  out.z = q.z * inv;
  out.w = q.w * inv;
  return out;
}

export function quatFromAxisAngle(out: Quat, axis: Vec3, angle: number): Quat {
  const half = angle * 0.5;
  const s = Math.sin(half);
  const n = normalize3(vec3(), axis);
  out.x = n.x * s;
  out.y = n.y * s;
  out.z = n.z * s;
  out.w = Math.cos(half);
  return out;
}

export function quatMul(out: Quat, a: Quat, b: Quat): Quat {
  const x = a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y;
  const y = a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x;
  const z = a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w;
  const w = a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z;
  out.x = x;
  out.y = y;
  out.z = z;
  out.w = w;
  return out;
}

export function quatRotate(out: Vec3, q: Quat, v: Vec3): Vec3 {
  const ix = q.w * v.x + q.y * v.z - q.z * v.y;
  const iy = q.w * v.y + q.z * v.x - q.x * v.z;
  const iz = q.w * v.z + q.x * v.y - q.y * v.x;
  const iw = -q.x * v.x - q.y * v.y - q.z * v.z;
  out.x = ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y;
  out.y = iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z;
  out.z = iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x;
  return out;
}

export function quatIntegrate(out: Quat, q: Quat, omega: Vec3, dt: number): Quat {
  const wx = omega.x;
  const wy = omega.y;
  const wz = omega.z;
  const hx = 0.5 * dt;
  const dx = (q.w * wx + q.z * wy - q.y * wz) * hx;
  const dy = (q.w * wy + q.x * wz - q.z * wx) * hx;
  const dz = (q.w * wz + q.y * wx - q.x * wy) * hx;
  const dw = (-q.x * wx - q.y * wy - q.z * wz) * hx;
  out.x = q.x + dx;
  out.y = q.y + dy;
  out.z = q.z + dz;
  out.w = q.w + dw;
  return quatNormalize(out, out);
}

export function yawFromQuat(q: Quat): number {
  const f = quatRotate(vec3(), q, vec3(0, 0, 1));
  return Math.atan2(f.x, f.z);
}

export function isFiniteNumber(v: number): boolean {
  return Number.isFinite(v);
}

export function isFiniteVec3(v: Vec3): boolean {
  return isFiniteNumber(v.x) && isFiniteNumber(v.y) && isFiniteNumber(v.z);
}

export function isFiniteQuat(q: Quat): boolean {
  return isFiniteNumber(q.x) && isFiniteNumber(q.y) && isFiniteNumber(q.z) && isFiniteNumber(q.w);
}

export function kmhToMs(kmh: number): number {
  return kmh / 3.6;
}

export function msToKmh(ms: number): number {
  return ms * 3.6;
}

export function rpmToRad(rpm: number): number {
  return (rpm * Math.PI) / 30;
}

export function radToRpm(rad: number): number {
  return (rad * 30) / Math.PI;
}

export function interpolateCurve(xs: number[], ys: number[], x: number): number {
  if (xs.length === 0 || ys.length === 0) return 0;
  if (x <= xs[0]!) return ys[0]!;
  const last = xs.length - 1;
  if (x >= xs[last]!) return ys[last]!;
  for (let i = 0; i < last; i++) {
    const x0 = xs[i]!;
    const x1 = xs[i + 1]!;
    if (x >= x0 && x <= x1) {
      const t = (x - x0) / Math.max(EPS, x1 - x0);
      return lerp(ys[i]!, ys[i + 1]!, t);
    }
  }
  return ys[last]!;
}
