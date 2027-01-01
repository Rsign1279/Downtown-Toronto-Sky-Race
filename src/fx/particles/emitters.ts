import { PARTICLE_CAPS, type ParticlesQuality } from "./types";

export function sprayRate(weather: "dry" | "rain" | "snow", speedKmh: number, wetness: number, slip: number): number {
  if (speedKmh < 8) return 0;
  const speed = Math.min(1, (speedKmh - 8) / 70);
  if (weather === "rain") return speed * (0.35 + wetness * 0.65) * 48;
  if (weather === "snow") return speedKmh < 40 ? speed * 8 : speed * (0.55 + wetness * 0.45) * 64;
  if (slip > 0.22) return speed * slip * 18;
  return speed * 0.08 * 10;
}

export function weatherRate(weather: "dry" | "rain" | "snow", quality: ParticlesQuality, inMenu: boolean): number {
  if (weather === "dry") return 0;
  const cap = PARTICLE_CAPS[quality];
  const floor = inMenu ? 28 : 0;
  if (weather === "rain") return Math.max(floor, Math.floor(cap * 0.45));
  return Math.max(floor, Math.floor(cap * 0.38));
}

export function particleLife(kind: "rain" | "snow" | "spray" | "powder" | "smoke"): number {
  if (kind === "rain") return 0.7;
  if (kind === "snow") return 2.4;
  if (kind === "spray") return 1.2;
  if (kind === "powder") return 1.6;
  return 1.1;
}

export function rainAspectRatio(): number {
  return 4.2;
}
