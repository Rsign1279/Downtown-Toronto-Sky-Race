import { CITY, projectLatLon, type CityBuilding } from "../../world/cityData";
import skylineJson from "../../../data/toronto/skyline.json";
import viewpointsJson from "../../../data/toronto/viewpoints.json";
import type { FacadeKind, SkylineBuilding, SkylineData, Viewpoint } from "./types";

export const SKYLINE = skylineJson as SkylineData;
export const VIEWPOINTS = viewpointsJson as Viewpoint[];

export interface HeroSpec {
  id: string;
  name: string;
  lat: number;
  lon: number;
  height: number;
  style: string;
  color: number;
  width: number;
  depth: number;
  osmId?: number;
}

export const HERO_SPECS: HeroSpec[] = [
  { id: "cn-tower", name: "CN Tower", lat: 43.642566, lon: -79.387057, height: 553.3, style: "cn-tower", color: 0xd5dbe1, width: 18, depth: 18, osmId: 32742038 },
  { id: "rogers-centre", name: "Rogers Centre", lat: 43.6414, lon: -79.3894, height: 86, style: "rogers", color: 0xdde4ea, width: 160, depth: 140, osmId: 7969701 },
  { id: "first-canadian", name: "First Canadian Place", lat: 43.648766, lon: -79.381692, height: 298.1, style: "slab-crown", color: 0xe8e4dc, width: 52, depth: 36, osmId: 27767627 },
  { id: "scotia-plaza", name: "Scotia Plaza", lat: 43.64905, lon: -79.3793, height: 274.9, style: "step-crown", color: 0x7a3030, width: 48, depth: 40, osmId: 366234303 },
  { id: "commerce-west", name: "Commerce Court West", lat: 43.648178, lon: -79.379529, height: 239, style: "steel-slab", color: 0xcfd6d4, width: 46, depth: 34, osmId: 27767628 },
  { id: "td-bank", name: "Toronto Dominion Bank Tower", lat: 43.647528, lon: -79.381071, height: 222.9, style: "mies", color: 0x1c2428, width: 44, depth: 32, osmId: 141693728 },
  { id: "td-north", name: "TD North Tower", lat: 43.647899, lon: -79.381998, height: 182.9, style: "mies", color: 0x1a2226, width: 40, depth: 30, osmId: 141693739 },
  { id: "td-terrace", name: "TD Terrace", lat: 43.645347, lon: -79.384615, height: 240, style: "glass-condo", color: 0x6f93a8, width: 38, depth: 32, osmId: 686163960 },
  { id: "st-regis", name: "The St. Regis", lat: 43.649768, lon: -79.380322, height: 276.9, style: "slender", color: 0x8aa0ae, width: 32, depth: 28, osmId: 25108216 },
  { id: "shangri-la", name: "Shangri-La", lat: 43.649162, lon: -79.386294, height: 214, style: "glass-condo", color: 0x7f9aab, width: 36, depth: 30, osmId: 25491342 },
  { id: "aura", name: "Aura", lat: 43.659346, lon: -79.382817, height: 272, style: "glass-condo", color: 0x8eacbe, width: 42, depth: 28, osmId: 261802899 },
  { id: "l-tower", name: "L Tower", lat: 43.646234, lon: -79.37631, height: 205, style: "curved", color: 0x9bb4c2, width: 34, depth: 26, osmId: 238264282 },
  { id: "massey", name: "Massey Tower", lat: 43.653416, lon: -79.379217, height: 208, style: "slender", color: 0x6d8796, width: 28, depth: 24, osmId: 104934501 },
  { id: "ey-tower", name: "EY Tower", lat: 43.650006, lon: -79.382617, height: 188, style: "diagrid", color: 0x4d6d7c, width: 40, depth: 34, osmId: 367347131 },
  { id: "cibc-square", name: "CIBC Square", lat: 43.64455, lon: -79.37855, height: 241, style: "diagrid", color: 0x3f5d6c, width: 46, depth: 38 },
  { id: "ten-york", name: "Ten York", lat: 43.641104, lon: -79.381496, height: 224, style: "curved", color: 0xa9c0cc, width: 36, depth: 28, osmId: 301418954 },
  { id: "bay-adelaide-west", name: "Bay Adelaide Centre West Tower", lat: 43.650326, lon: -79.380489, height: 218, style: "glass-office", color: 0x5d7f90, width: 44, depth: 34, osmId: 25108215 },
  { id: "one-bloor-west", name: "One Bloor West", lat: 43.669873, lon: -79.386998, height: 306, style: "construction", color: 0x8b9096, width: 40, depth: 34, osmId: 1384489351 },
  { id: "skytower", name: "SkyTower at Pinnacle One Yonge", lat: 43.64364, lon: -79.37412, height: 312, style: "construction", color: 0x7f868c, width: 38, depth: 32, osmId: 990612883 },
  { id: "queens-park", name: "Ontario Legislative Building", lat: 43.662632, lon: -79.391693, height: 56, style: "legislative", color: 0xc4a48a, width: 92, depth: 48, osmId: 15089986 },
  { id: "rom", name: "Royal Ontario Museum", lat: 43.667718, lon: -79.394724, height: 36, style: "rom", color: 0xd9dde2, width: 70, depth: 54, osmId: 4942687 },
  { id: "royal-york", name: "Fairmont Royal York", lat: 43.645907, lon: -79.381512, height: 124, style: "masonry-hotel", color: 0xcbb89a, width: 70, depth: 36, osmId: 31728160 },
];

export function heroWorld(spec: HeroSpec): { x: number; z: number } {
  return projectLatLon(spec.lat, spec.lon);
}

export function facadeKindFor(building: { id: number; kind: string; height: number; name?: string }): FacadeKind {
  const name = (building.name ?? "").toLowerCase();
  if (name.includes("td ") || name.includes("toronto dominion") || name.includes("scotia")) return "glass";
  if (building.height >= 70 || building.kind === "office" || building.kind === "hotel") return "glass";
  if (["apartments", "residential"].includes(building.kind) || building.height >= 36) return "condo";
  if (["civic", "government", "university", "church", "cathedral", "train_station", "public"].includes(building.kind)) return "masonry";
  if (["house", "detached", "semidetached_house", "terrace"].includes(building.kind)) return "brick";
  if (building.kind === "construction") return "concrete";
  return building.id % 3 === 0 ? "brick" : "concrete";
}

export function facadeColor(kind: FacadeKind, id: number): { wall: [number, number, number]; roof: [number, number, number] } {
  if (kind === "glass") {
    const l = 0.34 + (id % 7) * 0.018;
    return { wall: [0.28, 0.4 + l * 0.2, 0.48 + l * 0.15], roof: [0.22, 0.24, 0.26] };
  }
  if (kind === "condo") {
    return { wall: [0.62 + (id % 5) * 0.03, 0.66, 0.7], roof: [0.35, 0.36, 0.37] };
  }
  if (kind === "brick") {
    return { wall: [0.48 + (id % 4) * 0.03, 0.28, 0.22], roof: [0.28, 0.22, 0.18] };
  }
  if (kind === "masonry") {
    return { wall: [0.72, 0.68, 0.6], roof: [0.4, 0.38, 0.34] };
  }
  return { wall: [0.58, 0.57, 0.54], roof: [0.32, 0.32, 0.31] };
}

export function floorHeight(kind: FacadeKind): number {
  if (kind === "glass") return 3.7;
  if (kind === "condo") return 3.05;
  if (kind === "brick") return 3.2;
  return 3.4;
}

export function coreBuildings(): CityBuilding[] {
  return CITY.buildings.filter((building) => building.kind !== "bridge" && building.kind !== "roof");
}

export function extraBuildings(): SkylineBuilding[] {
  return SKYLINE.buildings;
}

export function nearCircuit(x: number, z: number, radius = 90): boolean {
  for (const circuit of CITY.circuits) {
    for (let i = 0; i < circuit.line.length; i += 8) {
      const dx = circuit.line[i]! - x;
      const dz = circuit.line[i + 1]! - z;
      if (dx * dx + dz * dz < radius * radius) return true;
    }
  }
  return false;
}

export function heroSkip(x: number, z: number): boolean {
  for (const spec of HERO_SPECS) {
    const world = heroWorld(spec);
    const radius = spec.style === "rogers" ? 90 : spec.style === "cn-tower" ? 28 : 26;
    if (Math.hypot(world.x - x, world.z - z) < radius) return true;
  }
  return false;
}
