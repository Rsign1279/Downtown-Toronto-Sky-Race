import cityJson from "../../data/toronto/city.json";

export interface CityRoad {
  id: number;
  name: string;
  kind: string;
  width: number;
  oneway: boolean;
  tram: boolean;
  pts: number[];
}

export interface CityBuilding {
  id: number;
  kind: string;
  height: number;
  pts: number[];
}

export interface CityLandmark {
  id: string;
  name: string;
  lat: number;
  lon: number;
  x: number;
  z: number;
  height: number;
}

export interface CityCheckpoint {
  x: number;
  z: number;
  heading: number;
  index: number;
}

export interface CityCircuit {
  id: string;
  name: string;
  character: string;
  streets: string[];
  cornerGaps: number[];
  width: number;
  length: number;
  line: number[];
  checkpoints: CityCheckpoint[];
  start: { x: number; z: number; heading: number };
}

export interface CitySign {
  x: number;
  z: number;
  a: string;
  b: string;
}

export interface CityData {
  source: {
    name: string;
    license: string;
    attribution: string;
    bbox: { south: number; north: number; west: number; east: number };
    origin: { lat: number; lon: number };
    projection: string;
  };
  spawn: { x: number; z: number; yaw: number };
  roads: CityRoad[];
  buildings: CityBuilding[];
  water: { shoreline: number[]; slips: number[][] };
  landmarks: CityLandmark[];
  gardiner: number[][];
  circuits: CityCircuit[];
  signs: CitySign[];
}

export const CITY = cityJson as CityData;

export function projectLatLon(lat: number, lon: number): { x: number; z: number } {
  const origin = CITY.source.origin;
  const metersPerDegLat = 111320;
  const metersPerDegLon = 111320 * Math.cos((origin.lat * Math.PI) / 180);
  return {
    x: (lon - origin.lon) * metersPerDegLon,
    z: (lat - origin.lat) * metersPerDegLat,
  };
}

export function landmarkById(id: string): CityLandmark {
  const landmark = CITY.landmarks.find((item) => item.id === id);
  if (!landmark) throw new Error(`Missing landmark ${id}`);
  return landmark;
}

export function circuitById(id: string): CityCircuit {
  const circuit = CITY.circuits.find((item) => item.id === id);
  if (!circuit) throw new Error(`Missing circuit ${id}`);
  return circuit;
}
