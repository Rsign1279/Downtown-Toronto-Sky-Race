// Shared by the shader text and its CPU twin in sss.ts.
/** Light that crosses a leaf loses blue first, so it comes out yellow green. */
export const LEAF_TINT = [1.3, 1.18, 0.3] as const;
/** Leaves scatter most of what they pass straight on, so the glow peaks looking into the sun. */
export const LEAF_FORWARD = 2.4;
export const LEAF_FORWARD_POWER = 3;

export const SSS_SURFACES = ["foliage", "snow", "skin", "fabric", "plastic"] as const;

export function sssApplies(surface: string): boolean {
  return (SSS_SURFACES as readonly string[]).includes(surface);
}
