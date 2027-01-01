// Retain the current mesh through an eight percent band on either side.
export function isNear(distance: number, cutoff: number, previous?: boolean): boolean {
  return distance < cutoff * (previous === undefined ? 1 : previous ? 1.08 : 0.92);
}
