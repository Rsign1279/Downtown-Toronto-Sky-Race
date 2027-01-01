// Where rain stands on the street. The road shader and the mirror laid over the road read the same mask,
// so reflections sit in the low spots and the rest stays dark damp asphalt.
import type * as THREE from "three";
import { GRID_ANGLE, MACRO_METERS, roadWearPixels } from "./roadWear";
import { LANE_METERS } from "../../render/roadSpace";
import { wearMaps } from "./wearMaps";

const f = (value: number) => value.toFixed(5);

/** The finer of the two readings that outline a puddle, in metres per tile. */
export const PUDDLE_METERS = 23;
export const PUDDLE_EDGE = [0.5, 0.66] as const;

/**
 * GLSL. Needs the uniform uRoadWear from puddleUniforms() and the vertex attribute aRoad of the roads geometry.
 * fxPuddle(world.xz, aRoad, wetness) returns 0 on damp asphalt and 1 on standing water.
 */
export const PUDDLE_GLSL = `
float fxPuddleShape(vec2 xz, float across, float halfWidth, float away, float coarse, float fine) {
  float low = (0.46 - coarse) * 1.5 + (0.46 - fine) * 1.5 + 0.24;
  if (halfWidth > 0.01 && away > 0.0) {
    float lanes = max(1.0, floor(halfWidth / ${f(LANE_METERS / 2)} + 0.5));
    float inLane = (fract((across + halfWidth) / (halfWidth * 2.0) * lanes) - 0.5) * halfWidth * 2.0 / lanes;
    float rut = (abs(inLane) - 0.83) / 0.24;
    low += exp(-rut * rut) * 0.12 + smoothstep(1.3, 0.1, halfWidth - abs(across)) * 0.3;
  }
  return low;
}
float fxPuddle(vec2 xz, vec4 road, float wet) {
  float coarse = texture2D(uRoadWear, xz / ${f(MACRO_METERS)}).a;
  float fine = texture2D(uRoadWear, mat2(${f(Math.cos(GRID_ANGLE))}, ${f(Math.sin(GRID_ANGLE))}, ${f(-Math.sin(GRID_ANGLE))}, ${f(Math.cos(GRID_ANGLE))}) * xz / ${f(PUDDLE_METERS)}).a;
  float low = fxPuddleShape(xz, road.y, road.z, road.w, coarse, fine);
  float rise = 0.12 * (1.0 - clamp(wet, 0.0, 1.0));
  return smoothstep(${f(PUDDLE_EDGE[0])} + rise, ${f(PUDDLE_EDGE[1])} + rise, low) * smoothstep(0.12, 0.4, wet);
}
`;

export function puddleUniforms(): { uRoadWear: { value: THREE.Texture | null } } {
  return { uRoadWear: { value: wearMaps().wear } };
}

const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** fxPuddle on the CPU. halfWidth 0 means open ground or a crossing. */
export function puddleAt(x: number, z: number, across: number, halfWidth: number, wet: number): number {
  const { data, size } = roadWearPixels();
  const read = (u: number, v: number) => {
    const px = Math.floor((u - Math.floor(u)) * size);
    const py = Math.floor((v - Math.floor(v)) * size);
    return data[(py * size + px) * 4 + 3]! / 255;
  };
  const coarse = read(x / MACRO_METERS, z / MACRO_METERS);
  const c = Math.cos(GRID_ANGLE);
  const s = Math.sin(GRID_ANGLE);
  const fine = read((c * x - s * z) / PUDDLE_METERS, (s * x + c * z) / PUDDLE_METERS);
  let low = (0.46 - coarse) * 1.5 + (0.46 - fine) * 1.5 + 0.24;
  if (halfWidth > 0.01) {
    const lanes = Math.max(1, Math.floor(halfWidth / (LANE_METERS / 2) + 0.5));
    const lane = ((across + halfWidth) / (halfWidth * 2)) * lanes;
    const inLane = ((lane - Math.floor(lane) - 0.5) * halfWidth * 2) / lanes;
    const rut = (Math.abs(inLane) - 0.83) / 0.24;
    low += Math.exp(-rut * rut) * 0.12 + smooth(1.3, 0.1, halfWidth - Math.abs(across)) * 0.3;
  }
  const rise = 0.12 * (1 - Math.min(1, Math.max(0, wet)));
  return smooth(PUDDLE_EDGE[0] + rise, PUDDLE_EDGE[1] + rise, low) * smooth(0.12, 0.4, wet);
}
