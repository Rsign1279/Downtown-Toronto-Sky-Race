// Shared by the shader text and its CPU twin in sss.ts.
/**
 * What a broad leaf lets through by colour. Chlorophyll takes blue and most red, so the light comes out yellow green,
 * and more of it than the same leaf throws back from its waxy top.
 */
export const LEAF_THROUGH = [0.125, 0.32, 0.03] as const;
/** The same colour as a tint for sky light, which fills the shade without changing it much. */
export const LEAF_TINT = [1.2, 1.15, 0.35] as const;
/** Leaves scatter most of what they pass straight on, so the glow peaks looking into the sun. */
export const LEAF_FORWARD = 3;
export const LEAF_FORWARD_POWER = 3;
/** A crown is one or two leaves deep at its rim and many in the middle. */
export const LEAF_RIM = 2.2;
export const LEAF_CORE = 0.45;
/** Share of the sky light on the far side of a leaf that reaches the near side, by day. */
export const LEAF_SKY = 1;
/** The leaf textures are near twice as pale as a real leaf, which makes lamps turn trees to lime. */
export const LEAF_ALBEDO = 0.66;

export const SSS_SURFACES = ["foliage", "snow", "skin", "fabric", "plastic"] as const;

export function sssApplies(surface: string): boolean {
  return (SSS_SURFACES as readonly string[]).includes(surface);
}
