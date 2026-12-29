export function followBlend(dt: number, rate: number): number {
  if (!(dt > 0) || !(rate > 0)) return 0;
  return 1 - Math.exp(-rate * dt);
}

export const CHASE_FOLLOW_RATE = 10.5;
export const CAMERA_FOLLOW_RATE = 48;
