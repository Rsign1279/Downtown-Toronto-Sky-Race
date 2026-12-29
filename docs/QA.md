# QA log

Stage 2 adds the downtown Toronto world. Stage 1 physics checks still run on the proving ground.

## How this was tested

- `npm test`: 27 Vitest checks, 16 from Stage 1 and 11 for the city
- `npm run build`: TypeScript and production bundle
- `npm run test:e2e`: 1 Playwright check that loads downtown Toronto and drives with real key presses
- Browser pass: free roam on Front Street West, circuit barriers, landmark views, and an overhead view

## Stage 1 physics, still measured on the proving ground

| Car | 0-100 km/h (s) | 100-0 km/h (m) | Top speed (km/h) | Skidpad (g) |
| --- | ---: | ---: | ---: | ---: |
| Harbor GT | 5.375 | 34.67 | 283.46 | 1.037 |
| Lakeshore RS | 3.333 | 32.36 | 319.15 | 1.128 |
| Queen Compact | 7.375 | 42.36 | 254.76 | 0.832 |
| Don Valley V8 | 5.650 | 35.03 | 277.57 | 1.019 |

Those Stage 1 numbers were not remeasured in this stage. The Stage 1 tests still pass.

## Map bake

- Source: OpenStreetMap, baked into `data/toronto/city.json`
- File size: 859941 bytes
- Roads: 1377
- Buildings: 3046
- Street signs: 180
- Shoreline points: 119
- Origin: 43.6453, -79.3806
- Free roam spawn: Front Street West

## Landmark checks

Independent published coordinates are projected with the same local frame and compared with the baked landmark positions. Position tolerance is 40 m. Pairwise distance tolerance is 25 m.

Measured position deltas against those published coordinates:

| Landmark | Delta (m) |
| --- | ---: |
| CN Tower | 5.3 |
| Rogers Centre | 29.0 |
| Union Station | 31.7 |
| Toronto City Hall | 27.1 |
| Nathan Phillips Square | 25.1 |
| Gooderham Building | 2.2 |

Measured distance deltas:

| Pair | Real (m) | Baked (m) | Delta (m) |
| --- | ---: | ---: | ---: |
| CN Tower to Rogers Centre | 215.0 | 198.7 | 16.3 |
| CN Tower to Union Station | 584.2 | 593.8 | 9.6 |
| Union Station to City Hall | 1031.5 | 1026.6 | 4.8 |
| City Hall to Nathan Phillips Square | 95.1 | 103.6 | 8.5 |
| Union Station to Gooderham | 651.4 | 635.7 | 15.7 |
| CN Tower to Gooderham | 1214.5 | 1217.5 | 3.1 |
| Rogers Centre to City Hall | 1395.6 | 1394.1 | 1.4 |

## Circuits

| Circuit | Streets | Length (m) | Checkpoints | Driver time (s) | Checkpoints hit |
| --- | --- | ---: | ---: | ---: | ---: |
| Financial District Loop | Bay, Front West, York, King West | 1182.2 | 25 | 64.48 | 25 |
| Waterfront Loop | Queens Quay West, York, Bremner, Lower Simcoe | 1088.5 | 23 | 60.32 | 23 |
| Old Town Loop | Front East, Jarvis, King East, Church | 725.5 | 16 | 41.99 | 16 |

Each racing line is closed, with corner gaps of 0.0 m. A car-sized box sampled along every line hits no wall. The automated driver stayed finite, held a nearly constant ride height of about 0.356 m, and returned to the start.

## Collision abuse

A fast car driven into a waterfront barrier, the shoreline, the west map edge, and the CN Tower stayed finite and did not fall through the world. The shoreline test kept the car north of the sampled shore point. The tower test kept the car more than 6 m from the tower centre.

## Render budget

Measured from the merged city scene in Node:

- Free roam: 306 draw calls, 152735 triangles
- Financial District Loop: 307 draw calls, 153919 triangles

Measured in Chrome on the free-roam spawn view:

- 247 draw calls, 121026 triangles

Building shadows are off in the city. The production JavaScript chunk is about 1.43 MB because Three.js and the baked city data are bundled together.

## Browser

The Playwright test loads downtown Toronto, confirms Harbor GT, Front Street, free roam, and the OpenStreetMap attribution, then drives with W and A.

A separate browser pass drove Front Street West, switched to the Waterfront Loop, and captured the CN Tower and Rogers Centre, Union Station, City Hall and Nathan Phillips Square, the Gooderham Building, the Gardiner Expressway, Lake Ontario, King Street streetcar tracks, a Spadina Avenue and Front Street West sign, and an overhead view. No page errors were recorded.

## Known gaps

- Building shapes follow simplified OSM footprints. Facades are procedural, not surveyed elevations.
- Landmark hero meshes are simplified stand-ins placed at the baked coordinates.
- The ground is flat. The Gardiner is an elevated visual deck, and the circuits stay on surface streets.
- Curbs, markings, and tracks are visual. They do not change ride height.
- There are no pedestrians or spectators yet.
- Circuit driving is closed to traffic, including on streets that are one-way in the source data.
- The race loop, AI, damage, weather, and audio are later stages.
- Raw OSM tiles are not in the repository. Rebaking needs those tiles locally.
