// How each family of surface answers light. The shader text is built from the same numbers the tests read.
import { SURFACE_KIND } from "./types";

/**
 * The sky map is turned down to light shade the way a street canyon does, which also dims mirror images of the sky.
 * Polished surfaces that face open sky get that share back. Matte ones have no mirror image to restore.
 */
export const SKY_MIRROR: Record<string, number> = {
  glass: 2.6,
  carpaint: 2.3,
  metal: 2.2,
  bronze: 2,
  carbon: 1.8,
  trim: 1.3,
};

export function skyMirror(surface: string, roughness: number, upward: number): number {
  const gain = SKY_MIRROR[surface] ?? 1;
  const polish = Math.min(1, Math.max(0, (0.62 - roughness) / 0.4));
  const open = Math.min(1, Math.max(0, (upward + 0.05) / 0.3));
  return 1 + (gain - 1) * polish * open;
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
  const gain = (SKY_MIRROR[surface] ?? 1) - 1;
  return `
#if defined(USE_ENVMAP) && defined(RE_IndirectSpecular)
{
  float open = clamp((inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix).y + 0.05) / 0.3, 0.0, 1.0);
  radiance *= 1.0 + ${gain.toFixed(2)} * open * clamp((0.62 - material.roughness) / 0.4, 0.0, 1.0);
  #ifdef USE_CLEARCOAT
    open = clamp((inverseTransformDirection(reflect(-geometryViewDir, geometryClearcoatNormal), viewMatrix).y + 0.05) / 0.3, 0.0, 1.0);
    clearcoatRadiance *= 1.0 + ${gain.toFixed(2)} * open;
  #endif
}
#endif
`;
}
