import { CITY } from "../../world/cityData";

/** Hand-drawn outlines in world metres (+x east, +z north), checked against the mapped island buildings. */
export interface IslandShape {
  id: string;
  outline: Array<[number, number]>;
  /** Share of the ground under canopy, from 0 to 1. */
  woods: number;
  /** Ground height in metres above the lake. */
  rise: number;
  /** Sandy edge width on the side that faces the open lake. */
  beach: number;
  /** Mainland flats east and west of the surveyed shoreline use the same builder. */
  mainland?: boolean;
}

export const ISLANDS: IslandShape[] = [
  {
    // A wooded point in the inner harbour that frames the harbour cameras.
    id: "harbour-point",
    outline: [[-262, -1402], [-330, -1366], [-430, -1372], [-540, -1402], [-660, -1450], [-700, -1496], [-610, -1520], [-480, -1492], [-370, -1462], [-290, -1440]],
    woods: 1,
    rise: 2.2,
    beach: 3,
  },
  {
    id: "airport",
    outline: [[-1100, -1285], [-1250, -1352], [-1380, -1448], [-1560, -1592], [-1720, -1722], [-2010, -1830], [-2010, -1990], [-1620, -2090], [-1290, -2130], [-1010, -2160], [-700, -2110], [-490, -1975], [-480, -1830], [-700, -1735], [-870, -1590], [-985, -1420]],
    woods: 0.06,
    rise: 1.8,
    beach: 2,
  },
  {
    // Hanlan's Point and Gibraltar Point, then the long spine past Centre Island to Ward's.
    id: "centre",
    outline: [
      [-1180, -2190], [-1290, -2420], [-1310, -2760], [-1240, -3100], [-1060, -3420], [-800, -3640], [-560, -3740], [-280, -3660], [60, -3480],
      [420, -3300], [820, -3120], [1200, -2880], [1560, -2600], [1880, -2310], [2140, -1980], [2260, -1660], [2260, -1420], [2150, -1310], [1960, -1310],
      [1890, -1420], [1880, -1560], [1950, -1690], [1960, -1850], [1900, -2040], [1700, -2210], [1440, -2330], [1180, -2420], [900, -2330], [760, -2420],
      [620, -2590], [380, -2610], [190, -2680], [60, -2860], [-120, -2960], [-380, -3020], [-640, -3000], [-800, -2860], [-860, -2640], [-850, -2380], [-930, -2210],
    ],
    woods: 0.74,
    rise: 2.4,
    beach: 20,
  },
  {
    id: "algonquin",
    outline: [[1830, -1660], [1870, -1760], [1840, -1900], [1740, -2030], [1610, -2070], [1490, -2050], [1480, -1980], [1570, -1870], [1660, -1760], [1750, -1680]],
    woods: 0.62,
    rise: 2.1,
    beach: 3,
  },
  {
    id: "olympic",
    outline: [[560, -2380], [500, -2490], [330, -2540], [120, -2570], [0, -2700], [-120, -2760], [-220, -2700], [-210, -2560], [-120, -2420], [40, -2320], [260, -2270], [460, -2290]],
    woods: 0.72,
    rise: 2.3,
    beach: 4,
  },
  {
    id: "muggs",
    outline: [[-250, -2260], [-290, -2420], [-420, -2560], [-570, -2620], [-720, -2580], [-760, -2420], [-700, -2260], [-560, -2180], [-380, -2170]],
    woods: 0.94,
    rise: 2.2,
    beach: 3,
  },
  {
    id: "snake",
    outline: [[1280, -2110], [1230, -2200], [1090, -2230], [940, -2200], [890, -2130], [980, -2060], [1130, -2040]],
    woods: 0.96,
    rise: 1.9,
    beach: 2,
  },
  {
    id: "ontario-place",
    outline: [[-2290, -1700], [-2290, -1880], [-2470, -2000], [-2720, -2110], [-2960, -2120], [-3130, -2010], [-3140, -1820], [-3020, -1710], [-2820, -1690], [-2640, -1660], [-2450, -1650]],
    woods: 0.45,
    rise: 2.2,
    beach: 3,
  },
  {
    id: "west-shore",
    outline: [[-1950, -1260], [-1955, -1400], [-2120, -1500], [-2500, -1560], [-2900, -1580], [-3200, -1560], [-3420, -1680], [-3600, -1600], [-3960, -1620], [-4300, -1440], [-4800, -1330], [-5600, -1310], [-5600, -1240]],
    woods: 0.34,
    rise: 1.5,
    beach: 4,
    mainland: true,
  },
  {
    // Port Lands from the ship channel to Ashbridges Bay. The lake mesh covers this ground.
    id: "port-lands",
    outline: [[1930, 260], [1925, -240], [1990, -700], [2070, -1060], [2260, -1230], [2620, -1260], [2980, -1110], [3500, -960], [3980, -1020], [4250, -900], [4700, -620], [5600, -470], [5600, 260]],
    woods: 0.16,
    rise: 1.5,
    beach: 5,
    mainland: true,
  },
  {
    id: "leslie-spit",
    outline: [[3080, -1060], [3200, -1480], [3420, -1980], [3390, -2560], [3120, -3080], [2830, -3480], [2900, -3640], [3090, -3600], [3340, -3200], [3620, -2640], [3680, -1980], [3450, -1420], [3320, -1040]],
    woods: 0.5,
    rise: 2.3,
    beach: 6,
  },
];

function inside(x: number, z: number, ring: ArrayLike<readonly [number, number]>): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1] || 1e-9) + a[0]) hit = !hit;
  }
  return hit;
}

export function islandAt(x: number, z: number): IslandShape | null {
  if (z > 300 || (z > -900 && x < 1900)) return null;
  for (const island of ISLANDS) if (inside(x, z, island.outline)) return island;
  return null;
}

/** On one of the Toronto Islands, not the mainland flats. */
export function onIsland(x: number, z: number): boolean {
  const island = islandAt(x, z);
  return island !== null && !island.mainland;
}

/** How far the lake runs past the last surveyed point of the shore, and out to the horizon. */
export const LAKE_REACH = 26000;

let lakeRing: Array<[number, number]> | null = null;

/** Surveyed shore closed far out on the lake. The lake mesh and the land around the city share this line. */
export function lakeOutline(): Array<[number, number]> {
  if (lakeRing) return lakeRing;
  const shore: Array<[number, number]> = [];
  const pts = CITY.water.shoreline;
  for (let i = 0; i < pts.length - 1; i += 2) shore.push([pts[i]!, pts[i + 1]!]);
  const west = shore[0]!;
  const east = shore[shore.length - 1]!;
  lakeRing = [...shore, [LAKE_REACH, east[1]], [LAKE_REACH, -LAKE_REACH], [-LAKE_REACH, -LAKE_REACH], [-LAKE_REACH, west[1]]];
  return lakeRing;
}

export function inLake(x: number, z: number): boolean {
  return z < 260 && inside(x, z, lakeOutline());
}

export function inOpenWater(x: number, z: number): boolean {
  return inLake(x, z) && islandAt(x, z) === null;
}
