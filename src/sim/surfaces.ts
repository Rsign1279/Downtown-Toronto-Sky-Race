import type { SurfaceId } from "./types";

export interface SurfaceProperties {
  id: SurfaceId;
  mu: number;
  rolling: number;
  label: string;
}

export const SURFACES: Record<SurfaceId, SurfaceProperties> = {
  asphalt: { id: "asphalt", mu: 1.0, rolling: 1.0, label: "Dry asphalt" },
  paint: { id: "paint", mu: 0.96, rolling: 1.0, label: "Painted asphalt" },
  wet: { id: "wet", mu: 0.7, rolling: 1.08, label: "Wet asphalt" },
  gravel: { id: "gravel", mu: 0.55, rolling: 1.45, label: "Gravel" },
  grass: { id: "grass", mu: 0.42, rolling: 1.7, label: "Grass" },
  ice: { id: "ice", mu: 0.18, rolling: 0.85, label: "Ice" },
  concrete: { id: "concrete", mu: 0.92, rolling: 1.05, label: "Sidewalk" },
};

export function surfaceMu(id: SurfaceId, tirePeakMu: number): number {
  return SURFACES[id].mu * tirePeakMu;
}
