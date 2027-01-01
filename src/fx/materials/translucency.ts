// Shared by the shader text and its CPU twin in sss.ts.
/** Light that crosses a leaf loses blue first, so it comes out yellow green. */
export const LEAF_TINT = [1.3, 1.18, 0.3] as const;
/** Leaves scatter most of what they pass straight on, so the glow peaks looking into the sun. */
export const LEAF_FORWARD = 2.6;
export const LEAF_FORWARD_POWER = 3;
/** A crown is one or two leaves deep at its rim and many in the middle. */
export const LEAF_RIM = 1.5;
export const LEAF_CORE = 0.5;
/** Share of the sky light on the far side of a leaf that reaches the near side, by day. */
export const LEAF_SKY = 0.75;
/** The leaf textures are near twice as pale as a real leaf, which makes lamps turn trees to lime. */
export const LEAF_ALBEDO = 0.66;

export const SSS_SURFACES = ["foliage", "snow", "skin", "fabric", "plastic"] as const;

export function sssApplies(surface: string): boolean {
  return (SSS_SURFACES as readonly string[]).includes(surface);
}
