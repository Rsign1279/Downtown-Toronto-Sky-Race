/** Mulberry32. Same algorithm as the sim RNG so dressing stays deterministic. */
export class DressingRng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
    if (this.state === 0) this.state = 0x9e3779b9;
  }

  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  signed(): number {
    return this.next() * 2 - 1;
  }

  int(min: number, maxInclusive: number): number {
    return Math.floor(this.range(min, maxInclusive + 1));
  }
}

export function hashPlacements(items: Array<{ x: number; z: number; yaw: number; scale: number }>): string {
  let h = 2166136261;
  for (const item of items) {
    const packed = `${item.x.toFixed(2)},${item.z.toFixed(2)},${item.yaw.toFixed(3)},${item.scale.toFixed(3)}`;
    for (let i = 0; i < packed.length; i++) {
      h ^= packed.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
