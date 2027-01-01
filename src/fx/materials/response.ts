// How each family of surface answers light. The shader text is built from the same numbers the tests read.
import { SURFACE_KIND } from "./types";

/**
 * The sky map holds no buildings, but a street does. A polished surface that mirrors anything low sees walls,
 * and only what it throws steeply upwards is sky. Without this every bonnet and roof turns the white of the horizon.
 * The open sky is then given back part of what the map lost when it was turned down to light shade.
 */
export const SKY_MIRROR: Record<string, number> = {
  glass: 1.7,
  carpaint: 1.6,
  metal: 2,
  bronze: 1.9,
  carbon: 1.4,
  trim: 1.2,
};
export const WALL_MIRROR = 0.22;
export const MIRROR_RISE = [0.25, 0.8] as const;

export function skyMirror(surface: string, roughness: number, upward: number): number {
  const gain = SKY_MIRROR[surface];
  if (gain === undefined) return 1;
  const polish = Math.min(1, Math.max(0, (0.7 - roughness) / 0.4));
  const t = Math.min(1, Math.max(0, (upward - MIRROR_RISE[0]) / (MIRROR_RISE[1] - MIRROR_RISE[0])));
  const open = t * t * (3 - 2 * t);
  return 1 + (WALL_MIRROR + (gain - WALL_MIRROR) * open - 1) * polish;
}

/**
 * Street furniture tagged metal is mostly painted: hydrants, boats, trains, signal boxes. Paint is not a conductor.
 * Bare steel is pale and has almost no hue of its own, so colour tells them apart. 1 is fully painted.
 */
export function paintCover(r: number, g: number, b: number): number {
  const high = Math.max(r, g, b);
  const hue = (high - Math.min(r, g, b)) / Math.max(high, 0.001);
  const step = (from: number, to: number, x: number) => Math.min(1, Math.max(0, (x - from) / (to - from)));
  return Math.max(step(0.28, 0.5, hue), 1 - step(0.06, 0.16, high));
}

export const PAINTED_METALNESS = 0.06;
export const PAINTED_ROUGHNESS = 0.4;

export const RESPONSE_PARS = `
float fxPaintCover = 0.0;
float fxPaintCoverOf(vec3 c) {
  float high = max(c.r, max(c.g, c.b));
  float hue = (high - min(c.r, min(c.g, c.b))) / max(high, 0.001);
  return max(clamp((hue - 0.28) / 0.22, 0.0, 1.0), 1.0 - clamp((high - 0.06) / 0.1, 0.0, 1.0));
}
`;

/** Runs after the vertex colour, which is where most painted props keep their paint. */
export const PAINT_COVER_STEP = "fxPaintCover = fxPaintCoverOf(diffuseColor.rgb);";

export const PAINTED_ROUGHNESS_STEP = `roughnessFactor = mix(roughnessFactor, max(roughnessFactor, ${PAINTED_ROUGHNESS.toFixed(2)}), fxPaintCover);`;
export const PAINTED_METALNESS_STEP = `metalnessFactor = mix(metalnessFactor, ${PAINTED_METALNESS.toFixed(2)}, fxPaintCover);`;

export function hasSkyMirror(surface: string): boolean {
  return surface in SKY_MIRROR && surface in SURFACE_KIND;
}

export function skyMirrorStep(surface: string): string {
  const gain = (SKY_MIRROR[surface] ?? 1).toFixed(2);
  const open = (normal: string) =>
    `mix(${WALL_MIRROR.toFixed(2)}, ${gain}, smoothstep(${MIRROR_RISE[0].toFixed(2)}, ${MIRROR_RISE[1].toFixed(2)}, inverseTransformDirection(reflect(-geometryViewDir, ${normal}), viewMatrix).y))`;
  return `
#if defined(USE_ENVMAP) && defined(RE_IndirectSpecular)
  radiance *= mix(1.0, ${open("geometryNormal")}, clamp((0.7 - material.roughness) / 0.4, 0.0, 1.0));
  #ifdef USE_CLEARCOAT
    clearcoatRadiance *= ${open("geometryClearcoatNormal")};
  #endif
#endif
`;
}
