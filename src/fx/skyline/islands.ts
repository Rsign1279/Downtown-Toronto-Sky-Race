import * as THREE from "three";
import { tag } from "./geom";
import { ISLANDS, type IslandShape } from "./islandData";
import { footprintFrame, pointInRing, rngFrom, type Ring } from "./towers";
import type { SkylineQuality } from "./types";

/** Ground to keep clear of trunks: x, z and radius of each mapped building. */
export type Clearing = [number, number, number];

export interface TreeSpot {
  x: number;
  y: number;
  z: number;
  /** Canopy radius and total height in metres. */
  radius: number;
  height: number;
  yaw: number;
  variant: number;
  tint: number;
  shade: number;
  near: boolean;
}

const VARIANTS = 3;
const CONIFER = VARIANTS;

interface Density {
  edge: number;
  interior: number;
  nearDetail: number;
  farDetail: number;
}

/** Spacing in metres and icosphere detail. Sparser presets use wider crowns, so the treeline stays closed. */
const DENSITY: Record<SkylineQuality, Density> = {
  high: { edge: 12, interior: 25, nearDetail: 5, farDetail: 1 },
  medium: { edge: 17, interior: 34, nearDetail: 3, farDetail: 1 },
  low: { edge: 27, interior: 48, nearDetail: 2, farDetail: 0 },
};

function noise2(x: number, z: number): number {
  const hash = (ix: number, iz: number) => {
    let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz) * (1 - sx) + hash(ix + 1, iz) * sx;
  const b = hash(ix, iz + 1) * (1 - sx) + hash(ix + 1, iz + 1) * sx;
  return a * (1 - sz) + b * sz;
}

function signedArea(ring: Ring): number {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area / 2;
}

/** Rounds the drawn corners and roughens the shore, so the edge reads as worn by water. */
export function shoreRing(island: IslandShape): Ring {
  let ring: Ring = island.outline.map(([x, z]) => [x, z]);
  if (signedArea(ring) < 0) ring.reverse();
  for (let pass = 0; pass < 2; pass++) {
    const next: Ring = [];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    ring = next;
  }
  const even: Ring = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const steps = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 34));
    for (let s = 0; s < steps; s++) even.push([a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps]);
  }
  return offsetRing(even, (x, z) => (noise2(x / 46, z / 46) - 0.5) * 15 + (noise2(x / 17, z / 17) - 0.5) * 6);
}

/** Positive moves the ring outwards. The ring runs counter-clockwise in x and z. */
function offsetRing(ring: Ring, amount: (x: number, z: number, nx: number, nz: number) => number): Ring {
  return ring.map(([x, z], i) => {
    const a = ring[(i + ring.length - 1) % ring.length]!;
    const b = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = (b[1] - a[1]) / len;
    const nz = -(b[0] - a[0]) / len;
    const d = amount(x, z, nx, nz);
    return [x + nx * d, z + nz * d] as [number, number];
  });
}

/** Hangars, terminal and tower on the island airport: x, z, width, depth, height, colour. */
const AIRPORT_SHEDS: Array<[number, number, number, number, number, number]> = [
  [-1180, -1500, 46, 34, 10, 0xd5d8d8],
  [-1250, -1560, 52, 36, 11, 0xbfc5c7],
  [-1330, -1625, 48, 40, 12, 0xdcdcd6],
  [-1415, -1690, 44, 34, 9, 0xaeb6ba],
  [-1120, -1440, 70, 20, 7, 0xc9ced0],
  [-1075, -1480, 8, 8, 24, 0xe2e2dc],
];

function groundGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const grass = new THREE.Color(0x4a6638);
  const meadow = new THREE.Color(0x66774a);
  const sand = new THREE.Color(0xcdbd99);
  const stone = new THREE.Color(0x77736a);
  const wet = new THREE.Color(0x55534a);
  const color = new THREE.Color();
  const point = (x: number, y: number, z: number, tone: THREE.Color) => {
    positions.push(x, y, z);
    colors.push(tone.r, tone.g, tone.b);
    return positions.length / 3 - 1;
  };
  const block = (x: number, z: number, wide: number, deep: number, tall: number, tone: number, floor: number) => {
    const wall = new THREE.Color(tone);
    const roof = wall.clone().multiplyScalar(0.82);
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz]) => [x + sx! * wide * 0.5, z + sz! * deep * 0.5]);
    const top = corners.map(([px, pz]) => point(px!, floor + tall, pz!, roof));
    indices.push(top[0]!, top[2]!, top[1]!, top[0]!, top[3]!, top[2]!);
    for (let i = 0; i < 4; i++) {
      const a = corners[i]!;
      const b = corners[(i + 1) % 4]!;
      const low = [point(a[0]!, floor - 0.5, a[1]!, wall), point(b[0]!, floor - 0.5, b[1]!, wall)];
      const high = [point(b[0]!, floor + tall, b[1]!, wall), point(a[0]!, floor + tall, a[1]!, wall)];
      indices.push(low[0]!, high[0]!, low[1]!, low[0]!, high[1]!, high[0]!);
    }
  };
  for (const island of ISLANDS) {
    const shore = shoreRing(island);
    // The open lake is to the south and south west. Sand gathers there, armour stone holds the harbour side.
    const beachy = (nz: number) => THREE.MathUtils.smoothstep(-nz, 0.05, 0.6);
    const width = (nz: number) => 2.4 + island.beach * beachy(nz);
    const skirt = offsetRing(shore, () => 14);
    const bank = offsetRing(shore, (_x, _z, _nx, nz) => -width(nz));
    const inner = offsetRing(shore, (_x, _z, _nx, nz) => -width(nz) - 9);
    const normals = shore.map((_, i) => {
      const a = shore[(i + shore.length - 1) % shore.length]!;
      const b = shore[(i + 1) % shore.length]!;
      return -(b[0] - a[0]) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1);
    });
    const rows: number[][] = [[], [], [], []];
    for (let i = 0; i < shore.length; i++) {
      const s = beachy(normals[i]!) * Math.min(1, island.beach / 8);
      rows[0]!.push(point(skirt[i]![0], -1.6, skirt[i]![1], wet));
      rows[1]!.push(point(shore[i]![0], 0.32, shore[i]![1], color.copy(wet).lerp(sand, s * 0.75)));
      rows[2]!.push(point(bank[i]![0], island.rise * 0.72, bank[i]![1], color.copy(stone).lerp(sand, s)));
      const [x, z] = inner[i]!;
      rows[3]!.push(point(x, island.rise, z, color.copy(grass).lerp(meadow, noise2(x / 60, z / 60))));
    }
    for (let r = 0; r < 3; r++) {
      for (let i = 0; i < shore.length; i++) {
        const n = (i + 1) % shore.length;
        const a = rows[r]![i]!;
        const b = rows[r]![n]!;
        const c = rows[r + 1]![n]!;
        const d = rows[r + 1]![i]!;
        indices.push(a, c, b, a, d, c);
      }
    }
    for (const face of THREE.ShapeUtils.triangulateShape(inner.map(([x, z]) => new THREE.Vector2(x, z)), [])) {
      indices.push(rows[3]![face[0]!]!, rows[3]![face[2]!]!, rows[3]![face[1]!]!);
    }
    if (island.id === "airport") for (const shed of AIRPORT_SHEDS) block(...shed, island.rise);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(positions.flatMap((_, i) => (i % 3 === 0 ? [positions[i]! * 0.05, positions[i + 2]! * 0.05] : [])), 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Runways, aprons and lawns stay open on the airport. */
function airfield(x: number, z: number): boolean {
  return Math.abs(z + 1900) < 120 || (x > -1600 && x < -1030 && z < -1420 && z > -1800);
}

export function treeSpots(quality: SkylineQuality, clearings: Clearing[] = []): TreeSpot[] {
  const density = DENSITY[quality];
  const spots: TreeSpot[] = [];
  const grid = new Map<string, Clearing[]>();
  for (const item of clearings) {
    const key = `${Math.floor(item[0] / 80)},${Math.floor(item[1] / 80)}`;
    const list = grid.get(key);
    if (list) list.push(item);
    else grid.set(key, [item]);
  }
  const blocked = (x: number, z: number, radius: number): boolean => {
    const ix = Math.floor(x / 80);
    const iz = Math.floor(z / 80);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (const item of grid.get(`${ix + dx},${iz + dz}`) ?? []) {
          if (Math.hypot(item[0] - x, item[1] - z) < item[2] + radius * 0.62) return true;
        }
      }
    }
    return false;
  };
  ISLANDS.forEach((island, index) => {
    const random = rngFrom(index * 977 + 41);
    const shore = shoreRing(island);
    const near = island.id === "harbour-point";
    const add = (x: number, z: number, spacing: number, edge: boolean) => {
      const conifer = random() < 0.075;
      // Crown size follows spacing, and a few old cottonwoods and willows break the top line.
      const giant = random() < 0.12 ? 1.3 : 1;
      const radius = (conifer ? 3.1 + random() * 1.8 : spacing * (0.52 + random() * 0.24) * giant) * (near ? 1 : 1.04);
      const stretch = spacing > 20 ? 0.62 : 0.86;
      const height = conifer ? 11 + random() * 8 : Math.min(23, Math.max(6.5, (5 + radius * 1.15 * stretch) * (0.66 + random() * 0.7) * (0.8 + noise2(x / 70, z / 70 + 40) * 0.45))) * (edge ? 0.92 : 1.06);
      if (blocked(x, z, radius)) return;
      spots.push({
        x,
        y: island.rise - 0.35,
        z,
        radius,
        height,
        yaw: random() * Math.PI * 2,
        variant: conifer ? CONIFER : Math.floor(random() * VARIANTS) % VARIANTS,
        tint: random(),
        shade: 0.86 + random() * 0.28,
        near,
      });
    };
    // A close row along the shore carries the treeline seen from the water.
    const edgeSpacing = near ? Math.min(density.edge, 9) : density.edge * (island.mainland ? 1.7 : 1);
    let carry = 0;
    for (let i = 0; i < shore.length; i++) {
      const a = shore[i]!;
      const b = shore[(i + 1) % shore.length]!;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = (b[1] - a[1]) / len;
      const nz = -(b[0] - a[0]) / len;
      const back = 9 + island.beach * THREE.MathUtils.smoothstep(-nz, 0.05, 0.6);
      for (; carry < len; carry += edgeSpacing * (0.7 + random() * 0.6)) {
        const depth = back + random() * edgeSpacing;
        const x = a[0] + ((b[0] - a[0]) * carry) / len - nx * depth;
        const z = a[1] + ((b[1] - a[1]) * carry) / len - nz * depth;
        const open = noise2(x / 85 + 9, z / 85) > 0.28 + island.woods * 0.72;
        if (open || !pointInRing(x, z, shore)) continue;
        if (island.id === "airport" && (airfield(x, z) || random() < 0.25)) continue;
        if (island.mainland && nz > 0.2) continue;
        add(x, z, edgeSpacing, true);
      }
      carry -= len;
    }
    const spacing = near ? Math.min(density.interior, 13) : density.interior;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of shore) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    const inner = offsetRing(shore, (_x, _z, _nx, nz) => -(spacing * 0.9 + 6 + island.beach * THREE.MathUtils.smoothstep(-nz, 0.05, 0.6)));
    for (let gx = minX; gx < maxX; gx += spacing) {
      for (let gz = minZ; gz < maxZ; gz += spacing) {
        const x = gx + (random() - 0.5) * spacing * 0.95;
        const z = gz + (random() - 0.5) * spacing * 0.95;
        const cover = noise2(x / 120 + 31, z / 120 + 7) * 0.7 + noise2(x / 44, z / 44) * 0.3;
        if (cover > 0.16 + island.woods * 0.72) continue;
        if (!pointInRing(x, z, shore) || !pointInRing(x, z, inner)) continue;
        if (island.id === "airport") continue;
        add(x, z, spacing, false);
      }
    }
  });
  return spots;
}

interface Lobe {
  x: number;
  y: number;
  z: number;
  r: number;
}

/**
 * One crown: the outer skin of several overlapping leaf masses, pulled onto an icosphere.
 * Base at y 0, top at y 1, about one unit in radius. Vertex colour holds the shade between the masses.
 */
export function canopyGeometry(variant: number, detail: number): THREE.BufferGeometry {
  const random = rngFrom(variant * 131 + 7);
  const lobes: Lobe[] = [{ x: 0, y: 0.1, z: 0, r: 0.58 }];
  const count = 7 + variant * 2;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 * 2.4 + random() * 0.9;
    const up = -0.42 + (i / (count - 1)) * 1.06;
    const out = Math.sqrt(Math.max(0.05, 1 - up * up)) * (0.42 + random() * 0.24);
    lobes.push({ x: Math.cos(angle) * out, y: up * 0.72, z: Math.sin(angle) * out, r: 0.34 + random() * 0.2 });
  }
  const skin = (x: number, y: number, z: number) => {
    let best = 0;
    let total = 0;
    for (const lobe of lobes) {
      const along = x * lobe.x + y * lobe.y + z * lobe.z;
      const gap = lobe.r * lobe.r - (lobe.x * lobe.x + lobe.y * lobe.y + lobe.z * lobe.z) + along * along;
      if (gap <= 0) continue;
      const reach = along + Math.sqrt(gap);
      best = Math.max(best, reach);
      total += reach;
    }
    return { reach: Math.max(0.34, best), total };
  };
  const source = new THREE.IcosahedronGeometry(1, detail);
  const from = source.getAttribute("position");
  const positions: number[] = [];
  const indices: number[] = [];
  const seen = new Map<string, number>();
  const at = (i: number) => {
    const x = from.getX(i);
    const y = from.getY(i);
    const z = from.getZ(i);
    const key = `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
    let id = seen.get(key);
    if (id === undefined) {
      const { reach } = skin(x, y, z);
      id = positions.length / 3;
      positions.push(x * reach, y < -0.2 ? Math.max(y * reach, -0.62) : y * reach, z * reach);
      seen.set(key, id);
    }
    return id;
  };
  for (let i = 0; i < from.count; i += 3) {
    // Nobody sees the underside at this range.
    if (from.getY(i) + from.getY(i + 1) + from.getY(i + 2) < -2.15) continue;
    indices.push(at(i), at(i + 1), at(i + 2));
  }
  source.dispose();
  let top = 0;
  let wide = 0;
  for (let i = 0; i < positions.length; i += 3) {
    top = Math.max(top, positions[i + 1]!);
    wide = Math.max(wide, Math.hypot(positions[i]!, positions[i + 2]!));
  }
  const colors: number[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    const reach = Math.hypot(positions[i]!, positions[i + 1]!, positions[i + 2]!);
    positions[i] = positions[i]! / wide;
    positions[i + 2] = positions[i + 2]! / wide;
    positions[i + 1] = (positions[i + 1]! + 0.62) / (top + 0.62);
    const open = THREE.MathUtils.clamp((reach - 0.5) / 0.45, 0, 1);
    const shade = (0.5 + 0.5 * open) * (0.42 + 0.72 * THREE.MathUtils.smoothstep(positions[i + 1]!, 0.05, 0.92));
    colors.push(shade, shade, shade);
  }
  return finish(positions, colors, indices);
}

/** Spruce and pine: ragged skirts on a narrow spire. */
export function coniferGeometry(detail: number): THREE.BufferGeometry {
  const random = rngFrom(5);
  const sides = detail > 1 ? 11 : 7;
  const tiers = detail > 1 ? 7 : 4;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (let t = 0; t < tiers; t++) {
    const low = t / tiers;
    const high = Math.min(1, (t + 1.55) / tiers);
    const skirt = (1 - low) * 0.95 + 0.06;
    const neck = (1 - high) * 0.5;
    const base = positions.length / 3;
    for (let i = 0; i < sides; i++) {
      const angle = ((i + t * 0.5) / sides) * Math.PI * 2;
      const ragged = skirt * (0.78 + random() * 0.36);
      positions.push(Math.cos(angle) * ragged, low + random() * 0.05, Math.sin(angle) * ragged);
      colors.push(0.92, 0.92, 0.92);
    }
    for (let i = 0; i < sides; i++) {
      const angle = ((i + t * 0.5) / sides) * Math.PI * 2;
      positions.push(Math.cos(angle) * neck, high, Math.sin(angle) * neck);
      colors.push(0.55, 0.55, 0.55);
    }
    for (let i = 0; i < sides; i++) {
      const n = (i + 1) % sides;
      indices.push(base + i, base + sides + n, base + n, base + i, base + sides + i, base + sides + n);
    }
  }
  return finish(positions, colors, indices);
}

function finish(positions: number[], colors: number[], indices: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

const LEAF_PARS = `
varying vec3 vLeafWorld;
vec3 leafHash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
vec3 leafNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec3 a = mix(mix(leafHash(i), leafHash(i + vec3(1, 0, 0)), f.x), mix(leafHash(i + vec3(0, 1, 0)), leafHash(i + vec3(1, 1, 0)), f.x), f.y);
  vec3 b = mix(mix(leafHash(i + vec3(0, 0, 1)), leafHash(i + vec3(1, 0, 1)), f.x), mix(leafHash(i + vec3(0, 1, 1)), leafHash(i + vec3(1, 1, 1)), f.x), f.y);
  return mix(a, b, f.z);
}
`;

// The lake mirror is drawn with a strong depth bias. Low ground kilometres away needs a slightly stronger one to stay
// on top, and the trees a stronger one again, or the lawn behind would cover their lower half.
const ABOVE_WATER = { polygonOffset: true, polygonOffsetFactor: -2.4, polygonOffsetUnits: -40 };
const ABOVE_LAWN = { polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -76 };

/** Lambert has no roughness, so the surface pass leaves this leaf shader alone. */
function leafMaterial(quality: SkylineQuality): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, ...ABOVE_LAWN });
  material.name = "skyline-island-leaves";
  const fine = quality !== "low";
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vLeafWorld;")
      .replace("#include <project_vertex>", `#include <project_vertex>
        vec4 leafWorld = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          leafWorld = instanceMatrix * leafWorld;
        #endif
        vLeafWorld = (modelMatrix * leafWorld).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${LEAF_PARS}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        float leafRange = distance(cameraPosition, vLeafWorld);
        vec3 leafBig = leafNoise(vLeafWorld * 0.42);
        vec3 leafFine = ${fine ? "leafNoise(vLeafWorld * 1.35)" : "vec3(0.5)"};
        float leafKeep = 1.0 - smoothstep(500.0, 1500.0, leafRange);
        float leafClump = leafBig.x * 0.62 + mix(0.5, leafFine.x, leafKeep) * 0.38;
        diffuseColor.rgb *= 0.62 + 0.72 * smoothstep(0.24, 0.78, leafClump);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(1.14, 1.02, 0.84), smoothstep(0.5, 0.9, leafBig.y));`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        // Gaps between leaves open up along the outline.
        float leafEdge = abs(dot(normal, normalize(vViewPosition)));
        if (leafEdge < (0.16 + 0.34 * leafFine.y) * smoothstep(0.35, 0.75, leafBig.z + leafFine.z * 0.35) * leafKeep) discard;
        vec3 leafTilt = (leafBig - 0.5) * 0.8 + (leafFine - 0.5) * 0.9 * leafKeep;
        normal = normalize(normal + (viewMatrix * vec4(leafTilt, 0.0)).xyz);`);
  };
  material.customProgramCacheKey = () => `skyline-leaves-v1-${fine ? "fine" : "plain"}`;
  return material;
}

function groundMaterial(): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, ...ABOVE_WATER });
  material.name = "skyline-island-ground";
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vLeafWorld;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvLeafWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${LEAF_PARS}
        float strip(vec2 p, vec2 a, vec2 b, float halfWide) {
          vec2 ab = b - a;
          float t = dot(p - a, ab) / dot(ab, ab);
          float off = abs(dot(p - a, vec2(-ab.y, ab.x))) / length(ab);
          float soft = max(fwidth(off), 0.01);
          return step(0.0, t) * step(t, 1.0) * clamp((halfWide - off) / soft + 0.5, 0.0, 1.0) * clamp(2.0 * halfWide / soft, 0.0, 1.0);
        }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        vec3 turfBig = leafNoise(vec3(vLeafWorld.xz * 0.021, 2.0));
        vec3 turfFine = leafNoise(vec3(vLeafWorld.xz * 0.22, 5.0));
        diffuseColor.rgb *= (0.78 + 0.44 * turfBig.x) * (0.88 + 0.24 * turfFine.x);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(1.1, 1.0, 0.86), turfBig.y);
        // Runways and the apron are painted on, so nothing has to sit a few centimetres above the grass.
        float pave = max(strip(vLeafWorld.xz, vec2(-1880.0, -1912.0), vec2(-560.0, -1888.0), 23.0),
          max(strip(vLeafWorld.xz, vec2(-1500.0, -1752.0), vec2(-1110.0, -1508.0), 26.0),
            max(strip(vLeafWorld.xz, vec2(-1440.0, -1710.0), vec2(-1560.0, -1905.0), 9.0),
              strip(vLeafWorld.xz, vec2(-1150.0, -1535.0), vec2(-960.0, -1895.0), 9.0))));
        pave *= step(1.5, vLeafWorld.y) * step(vLeafWorld.y, 2.1);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.134, 0.14) * (0.85 + 0.3 * turfFine.y), pave);
        float along = (vLeafWorld.x + 1880.0) / 60.0;
        float line = strip(vLeafWorld.xz, vec2(-1830.0, -1911.1), vec2(-610.0, -1888.9), 1.1) * step(0.45, fract(along));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62), line * step(vLeafWorld.y, 2.1));`);
  };
  material.customProgramCacheKey = () => "skyline-island-ground-v2";
  return material;
}

const GREENS = [0x5b7a43, 0x4d6c3a, 0x68844c, 0x456338, 0x768f55, 0x507348].map((hex) => new THREE.Color(hex));
const SPRUCE = new THREE.Color(0x36533f);

export function buildIslands(quality: SkylineQuality, clearings: Clearing[] = []): THREE.Group {
  const density = DENSITY[quality];
  const group = new THREE.Group();
  group.name = "skyline-islands";
  const ground = new THREE.Mesh(
    groundGeometry(),
    groundMaterial(),
  );
  ground.name = "skyline-island-ground";
  ground.userData.distant = true;
  ground.receiveShadow = true;
  tag(ground, "grass", "ground");
  group.add(ground);

  const spots = treeSpots(quality, clearings);
  const leaves = leafMaterial(quality);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  // Islands east and west of the harbour cull apart.
  const sets = new Map<string, TreeSpot[]>();
  for (const spot of spots) {
    const key = spot.near ? `near-${spot.variant}` : `${spot.variant}`;
    const list = sets.get(key);
    if (list) list.push(spot);
    else sets.set(key, [spot]);
  }
  for (const [key, list] of sets) {
    const variant = list[0]!.variant;
    const detail = list[0]!.near ? density.nearDetail : density.farDetail;
    const geometry = variant === CONIFER ? coniferGeometry(detail) : canopyGeometry(variant, detail);
    const trees = new THREE.InstancedMesh(geometry, leaves, list.length);
    trees.name = `skyline-island-tree-${key}`;
    list.forEach((spot, i) => {
      dummy.position.set(spot.x, spot.y + (spot.near ? spot.height * 0.13 : 0), spot.z);
      dummy.rotation.set(0, spot.yaw, 0);
      dummy.scale.set(spot.radius, spot.height * (spot.near ? 0.87 : 1), spot.radius * (0.86 + spot.tint * 0.28));
      dummy.updateMatrix();
      trees.setMatrixAt(i, dummy.matrix);
      if (variant === CONIFER) color.copy(SPRUCE);
      else {
        const pick = spot.tint * (GREENS.length - 1);
        color.copy(GREENS[Math.floor(pick)]!).lerp(GREENS[Math.ceil(pick)]!, pick % 1);
      }
      trees.setColorAt(i, color.multiplyScalar(spot.shade));
    });
    trees.userData.distant = true;
    tag(trees, "grass", "ground");
    trees.computeBoundingSphere();
    group.add(trees);
  }

  const close = spots.filter((spot) => spot.near && spot.variant !== CONIFER);
  const trunks = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.55, 1, 1, 5, 1, true),
    new THREE.MeshLambertMaterial({ color: 0x4c4136 }),
    close.length,
  );
  trunks.name = "skyline-island-trunks";
  close.forEach((spot, i) => {
    dummy.position.set(spot.x, spot.y + spot.height * 0.22, spot.z);
    dummy.rotation.set((spot.tint - 0.5) * 0.16, spot.yaw, (spot.shade - 1) * 0.4);
    dummy.scale.set(spot.radius * 0.055, spot.height * 0.5, spot.radius * 0.055);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
  });
  trunks.userData.distant = true;
  tag(trunks, "grass", "ground");
  trunks.computeBoundingSphere();
  group.add(trunks);
  return group;
}

/** Clearing that keeps trees off one building outline. */
export function clearingFor(ring: Ring): Clearing {
  const frame = footprintFrame(ring);
  return [frame.cx, frame.cz, Math.hypot(frame.halfL, frame.halfW)];
}
