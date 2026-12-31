import dressingJson from "../../../data/toronto/dressing.json";

export interface DressingRail {
  id: number;
  kind: string;
  name: string;
  usage: string;
  service: string;
  pts: number[];
}

export interface DressingPark {
  id: number;
  kind: string;
  name: string;
  pts: number[];
}

export interface DressingPitch {
  id: number;
  sport: string;
  pts: number[];
}

export interface DressingWood {
  id: number;
  kind: string;
  pts: number[];
}

export interface DressingPier {
  id: number;
  name: string;
  pts: number[];
  closed: boolean;
}

export interface DressingMarina {
  id: number;
  name: string;
  pts: number[];
}

export interface DressingCycleway {
  id: number;
  name: string;
  side: string;
  pts: number[];
}

export interface DressingData {
  source: {
    name: string;
    license: string;
    attribution: string;
    bbox: { south: number; north: number; west: number; east: number };
    origin: { lat: number; lon: number };
    projection: string;
  };
  rail: DressingRail[];
  parks: DressingPark[];
  pitches: DressingPitch[];
  woods: DressingWood[];
  piers: DressingPier[];
  marinas: DressingMarina[];
  breakwaters: Array<{ id: number; pts: number[] }>;
  cycleways: DressingCycleway[];
  bikeStreets: Array<{ name: string; side: string }>;
}

export const DRESSING = dressingJson as DressingData;
