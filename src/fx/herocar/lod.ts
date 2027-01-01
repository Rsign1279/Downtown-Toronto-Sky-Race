export type HeroLod = 0 | 1 | 2;

export const HERO_LOD2_DISTANCE = 78;

export function pickHeroLod(isPlayer: boolean, distance: number): HeroLod {
  if (isPlayer) return 0;
  if (distance < HERO_LOD2_DISTANCE) return 1;
  return 2;
}

export function lodUrl(lod: HeroLod): string {
  return `/models/herocar/lod${lod}.glb`;
}
