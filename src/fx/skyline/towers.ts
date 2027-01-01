import { openRing, ringArea } from "./geom";

/** Turns one map footprint into the volumes people expect of a Toronto tower: street wall, shaft, setbacks, crown. */

export type Ring = Array<[number, number]>;
export type VolumePart = "podium" | "shaft" | "crown" | "screen" | "fin";

export interface TowerVolume {
  ring: Ring;
  y0: number;
  y1: number;
  part: VolumePart;
  /** Extra roof height per metre along x and z, measured from the volume centre. */
  slope?: [number, number];
}

export interface TowerPlan {
  volumes: TowerVolume[];
  /** Tower shafts standing on the footprint, tallest first. */
  shafts: TowerVolume[];
}

export interface TowerInput {
  id: number;
  height: number;
  minHeight: number;
  pts: number[];
  /** The height was guessed from the footprint, so the block may be redrawn as separate towers. */
  estimated: boolean;
  office: boolean;
  /** Mapped building parts already describe the shape, so they only get a crown. */
  part: boolean;
}

interface Frame {
  cx: number;
  cz: number;
  ux: number;
  uz: number;
  halfL: number;
  halfW: number;
}

export function rngFrom(seed: number): () => number {
  let state = (Math.imul(seed | 0, 2654435761) ^ 0x9e3779b9) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pointInRing(x: number, z: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1] || 1e-9) + a[0]) inside = !inside;
  }
  return inside;
}

/** Drops points that sit within `tolerance` metres of the wall they lie on. */
export function simplifyRing(ring: Ring, tolerance: number): Ring {
  if (ring.length <= 4) return ring;
  const out = ring.slice();
  let changed = true;
  while (changed && out.length > 4) {
    changed = false;
    let best = tolerance;
    let at = -1;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i + out.length - 1) % out.length]!;
      const b = out[(i + 1) % out.length]!;
      const p = out[i]!;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const off = len < 1e-6 ? 0 : Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / len;
      if (off < best) {
        best = off;
        at = i;
      }
    }
    if (at >= 0) {
      out.splice(at, 1);
      changed = true;
    }
  }
  return out;
}

/** Box lined up with the longest walls. */
export function footprintFrame(ring: Ring): Frame {
  let sumC = 0;
  let sumS = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]) * 4;
    sumC += Math.cos(angle) * len * len;
    sumS += Math.sin(angle) * len * len;
  }
  const yaw = Math.atan2(sumS, sumC) / 4;
  let ux = Math.cos(yaw);
  let uz = Math.sin(yaw);
  const extent = (ax: number, az: number) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const [x, z] of ring) {
      const d = x * ax + z * az;
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
    return [lo, hi] as const;
  };
  let [l0, l1] = extent(ux, uz);
  let [w0, w1] = extent(-uz, ux);
  if (w1 - w0 > l1 - l0) {
    [ux, uz] = [-uz, ux];
    [l0, l1] = extent(ux, uz);
    [w0, w1] = extent(-uz, ux);
  }
  const l = (l0 + l1) / 2;
  const w = (w0 + w1) / 2;
  return { cx: l * ux - w * uz, cz: l * uz + w * ux, ux, uz, halfL: (l1 - l0) / 2, halfW: (w1 - w0) / 2 };
}

/** Plan shapes: 0 box, 1 cut corners, 2 rounded ends, 3 bow front. Counter-clockwise in x and z. */
function plate(cx: number, cz: number, ux: number, uz: number, halfL: number, halfW: number, shape: number): Ring {
  const local: Ring = [];
  const c = Math.min(halfL, halfW) * 0.34;
  if (shape === 1) {
    local.push([-halfL + c, -halfW], [halfL - c, -halfW], [halfL, -halfW + c], [halfL, halfW - c], [halfL - c, halfW], [-halfL + c, halfW], [-halfL, halfW - c], [-halfL, -halfW + c]);
  } else if (shape === 2) {
    for (let i = 0; i < 16; i++) {
      const angle = ((i + 0.5) / 16) * Math.PI * 2;
      const power = (value: number) => Math.sign(value) * Math.pow(Math.abs(value), 0.62);
      local.push([power(Math.cos(angle)) * halfL, power(Math.sin(angle)) * halfW]);
    }
  } else if (shape === 3) {
    local.push([halfL, halfW * 0.62], [-halfL, halfW * 0.62]);
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      local.push([-halfL + 2 * halfL * t, -halfW * (0.55 + 0.45 * Math.sin(t * Math.PI))]);
    }
  } else {
    local.push([-halfL, -halfW], [halfL, -halfW], [halfL, halfW], [-halfL, halfW]);
  }
  return local.map(([a, b]) => [cx + a * ux - b * uz, cz + a * uz + b * ux] as [number, number]);
}

export function scaleRing(ring: Ring, amount: number): Ring {
  let cx = 0;
  let cz = 0;
  for (const [x, z] of ring) {
    cx += x;
    cz += z;
  }
  cx /= ring.length;
  cz /= ring.length;
  return ring.map(([x, z]) => [cx + (x - cx) * amount, cz + (z - cz) * amount] as [number, number]);
}

function fits(candidate: Ring, outline: Ring): boolean {
  for (let i = 0; i < candidate.length; i++) {
    const a = candidate[i]!;
    const b = candidate[(i + 1) % candidate.length]!;
    for (const t of [0, 0.33, 0.67]) {
      if (!pointInRing(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, outline)) return false;
    }
  }
  return true;
}

/** Pulls an outline in, or keeps it when a bent plan would poke out of itself. */
function inset(ring: Ring, amount: number): Ring {
  const pulled = scaleRing(ring, amount);
  return fits(pulled, ring) ? pulled : ring;
}

const clampTop = (top: number, limit: number) => Math.min(top, limit);

/** Roof shapes stay below `limit`, so cameras cleared against the map heights stay clear. */
function crown(volumes: TowerVolume[], ring: Ring, y0: number, top: number, limit: number, random: () => number, office: boolean): void {
  const frame = footprintFrame(ring);
  const pick = random();
  const span = top - y0;
  const shaft = (y1: number, slope?: [number, number]) => {
    const volume: TowerVolume = { ring, y0, y1, part: "shaft" };
    if (slope) volume.slope = slope;
    volumes.push(volume);
  };
  const screen = (bottom: number, height: number, l: number, w: number, offset = 0) => {
    const y1 = clampTop(bottom + height, limit);
    if (y1 - bottom < 1) return;
    // On an L or U shaped plan the middle can be open air, so shrink until the box stands on roof or leave it out.
    for (const scale of [1, 0.75, 0.5]) {
      const box = plate(frame.cx + frame.ux * offset, frame.cz + frame.uz * offset, frame.ux, frame.uz, frame.halfL * l * scale, frame.halfW * w * scale, 0);
      if (!fits(box, ring)) continue;
      volumes.push({ ring: box, y0: bottom, y1, part: "screen" });
      return;
    }
  };
  if (span < 30 || frame.halfW < 5) {
    shaft(top - 3.4);
    screen(top - 3.4, 3.4, 0.46, 0.5);
    return;
  }
  if (office ? pick < 0.3 : pick < 0.34) {
    // Mechanical penthouse behind a louvred screen.
    const box = 5 + random() * 4;
    shaft(top - box);
    screen(top - box, box, 0.7, 0.68);
  } else if (pick < 0.56) {
    // Stepped top.
    const step = Math.min(span * 0.16, 9 + random() * 9);
    shaft(top - step - 5);
    volumes.push({ ring: inset(ring, 0.84), y0: top - step - 5, y1: top - 5, part: "crown" });
    screen(top - 5, 5, 0.46, 0.5);
  } else if (pick < 0.7) {
    // Single pitch roof.
    const rise = Math.min(14, 5 + random() * 11);
    const sign = random() < 0.5 ? -1 : 1;
    const perMetre = (sign * rise) / Math.max(8, 2 * frame.halfL);
    shaft(top - rise * 0.5, [frame.ux * perMetre, frame.uz * perMetre]);
  } else if (pick < 0.87) {
    // Frame walls that run past the roof on both long sides.
    const rise = 5 + random() * 4.5;
    shaft(top - rise);
    for (const side of [-1, 1]) {
      const across = frame.halfW * 0.88 - 0.6;
      const wall = plate(frame.cx - frame.uz * across * side, frame.cz + frame.ux * across * side, frame.ux, frame.uz, frame.halfL * 0.8, 0.55, 0);
      if (fits(wall, ring)) volumes.push({ ring: wall, y0: top - rise, y1: top, part: "fin" });
    }
    screen(top - rise, rise - 1.4, 0.5, 0.42);
  } else {
    // Off-centre slab core that rises above the roof.
    const rise = 7 + random() * 6;
    shaft(top - rise);
    screen(top - rise, rise, 0.24, 0.86, frame.halfL * 0.5 * (random() < 0.5 ? -1 : 1));
    screen(top - rise, 3.2, 0.62, 0.5, 0);
  }
}

function tower(ring: Ring, y0: number, top: number, limit: number, random: () => number, office: boolean): TowerVolume[] {
  const volumes: TowerVolume[] = [];
  const span = top - y0;
  // Long shafts step in once or twice on the way up, as the city's tower guidelines ask.
  if (span > 84 && random() < (office ? 0.5 : 0.38) && ring.length <= 16) {
    const at = y0 + span * (0.5 + random() * 0.32);
    volumes.push({ ring, y0, y1: at, part: "shaft" });
    crown(volumes, inset(ring, 0.87), at, top, limit, random, office);
  } else {
    crown(volumes, ring, y0, top, limit, random, office);
  }
  return volumes;
}

const WIDE_AREA = 1050;

/**
 * Every volume stays inside the mapped outline and under the mapped height. Streets, circuits,
 * collision and saved cameras all rely on those limits.
 */
export function planTower(input: TowerInput, tolerance = 0.35): TowerPlan {
  const raw = openRing(input.pts);
  const ring = simplifyRing(raw, tolerance);
  if (ringArea(ring) < 0) ring.reverse();
  const area = Math.abs(ringArea(ring));
  const random = rngFrom(input.id);
  const { height, minHeight } = input;
  const base = Math.max(0, minHeight);

  if (height - base < 28) {
    const only: TowerVolume = { ring, y0: base, y1: height, part: "shaft" };
    return { volumes: [only], shafts: [only] };
  }
  if (input.part) {
    const volumes = tower(ring, base, height, height, random, input.office);
    return { volumes, shafts: [volumes[0]!] };
  }

  // Guessed heights share a few caps, which is what gave the skyline one flat top.
  const spread = input.estimated ? 0.58 + 0.42 * random() : 1;
  const top = Math.max(base + 26, height * spread);
  const frame = footprintFrame(ring);

  if (input.estimated && area > WIDE_AREA && height > 44) {
    const podium = Math.min(height * 0.3, 9 + Math.floor(random() * 4) * 3.4);
    const wanted = Math.min(3, Math.max(1, Math.round(area / 1500)));
    const placed: Array<{ ring: Ring; x: number; z: number; r: number }> = [];
    const shape = input.office ? (random() < 0.3 ? 1 : 0) : Math.floor(random() * 4.99) % 5;
    for (const scale of [1, 0.84, 0.7, 0.58]) {
      const halfL = (input.office ? 20 + random() * 4 : 14 + random() * 4.5) * scale;
      const halfW = (input.office ? 16 + random() * 3 : 11.5 + random() * 3) * scale;
      const columns = Math.max(1, Math.min(9, Math.round((frame.halfL * 2) / 14)));
      const rows = Math.max(1, Math.min(7, Math.round((frame.halfW * 2) / 12)));
      const spots: Array<[number, number, number]> = [];
      for (let i = 0; i < columns; i++) {
        for (let j = 0; j < rows; j++) {
          const l = (((i + 0.5) / columns) * 2 - 1) * Math.max(0, frame.halfL - halfL - 1.2);
          const w = (((j + 0.5) / rows) * 2 - 1) * Math.max(0, frame.halfW - halfW - 1.2);
          // Ends first, so towers on one podium keep the sky between them.
          spots.push([l, w, -Math.abs(l) - Math.abs(w) * 0.4 + random() * 6]);
        }
      }
      spots.sort((a, b) => a[2] - b[2]);
      for (const [l, w] of spots) {
        if (placed.length >= wanted) break;
        const x = frame.cx + l * frame.ux - w * frame.uz;
        const z = frame.cz + l * frame.uz + w * frame.ux;
        const turn = !input.office && frame.halfW > halfL + 2 && random() < 0.4;
        const candidate = plate(x, z, turn ? -frame.uz : frame.ux, turn ? frame.ux : frame.uz, halfL, halfW, shape === 4 ? 0 : shape);
        const r = Math.hypot(halfL, halfW) * 0.8;
        if (placed.some((other) => Math.hypot(other.x - x, other.z - z) < other.r + r + 15)) continue;
        if (!fits(candidate, ring)) continue;
        placed.push({ ring: candidate, x, z, r });
      }
      if (placed.length >= Math.min(2, wanted)) break;
    }
    if (placed.length > 0) {
      const volumes: TowerVolume[] = [{ ring, y0: base, y1: podium, part: "podium" }];
      const shafts: TowerVolume[] = [];
      placed.forEach((spot, index) => {
        const own = index === 0 ? top : Math.max(podium + 32, top * (0.56 + 0.36 * random()));
        const parts = tower(spot.ring, podium, own, height, random, input.office);
        shafts.push(parts[0]!);
        volumes.push(...parts);
      });
      return { volumes, shafts };
    }
  }

  // Podium street wall, then the mapped outline pulled back from the kerb.
  const podium = Math.min(height * 0.3, 6 + (Math.abs(input.id) % 5) * 1.7);
  const back = area > 620 && ring.length <= 14 ? 0.9 : 1;
  const volumes: TowerVolume[] = [{ ring, y0: base, y1: podium, part: "podium" }];
  const parts = tower(back < 1 ? inset(ring, back) : ring, podium, top, height, random, input.office);
  volumes.push(...parts);
  return { volumes, shafts: [parts[0]!] };
}
