# QA log

Stage 3 adds the race loop, AI opponents, menus, HUD, settings, and saved best laps. Stage 1 physics checks still run on the proving ground. Stage 2 city checks still run on the Toronto world.

## How this was tested

- `npm test`: 45 Vitest checks, 27 from Stages 1 and 2 and 18 for the race loop
- `npm run build`: TypeScript and production bundle
- `npm run test:e2e`: 1 Playwright check that plays the menu into free roam, time trial, settings, and a quick race, then returns to the menu from the results screen
- Browser pass: main menu, settings, free roam, countdown, pause, quick race HUD, and results

## Stage 1 physics, still measured on the proving ground

| Car | 0-100 km/h (s) | 100-0 km/h (m) | Top speed (km/h) | Skidpad (g) |
| --- | ---: | ---: | ---: | ---: |
| Harbor GT | 5.375 | 34.67 | 283.46 | 1.037 |
| Lakeshore RS | 3.333 | 32.36 | 319.15 | 1.128 |
| Queen Compact | 7.375 | 42.36 | 254.76 | 0.832 |
| Don Valley V8 | 5.650 | 35.03 | 277.57 | 1.019 |

Those Stage 1 numbers were not remeasured in this stage. The Stage 1 tests still pass.

## Race rules

Headless checks cover:

- Skipping a nearby checkpoint invalidates the lap and leaves the next required checkpoint unchanged
- Driving forward while facing backward raises the wrong-way warning
- Reset to track returns the player to the last checkpoint and adds a 3 s penalty
- A photo finish is ordered by exact finish time when two cars finish within 0.05 s
- Restarting mid-race returns the field to the grid and countdown
- Crossing the start line keeps positions and gaps continuous
- A time trial records a best lap and replays it as a ghost
- Corrupted saved data falls back to defaults, and out-of-range settings are clamped

Cutting the track adds a 2 s penalty and invalidates the lap. The results screen waits until every car has finished, then shows the order.

## Full grid races

Each race is 1 lap, 6 cars, seed 4. The player car is driven by the hard AI so the whole field can finish. Times below are the five AI opponents, in seconds. Every car finished, and no car needed a reset.

| Circuit | Difficulty | AI lap times (s) | Race time (s) |
| --- | --- | --- | ---: |
| Financial District Loop | easy | 116.7, 126.6, 121.3, 125.0, 123.2 | 126.6 |
| Financial District Loop | medium | 99.7, 108.1, 106.3, 106.3, 103.7 | 108.1 |
| Financial District Loop | hard | 90.9, 97.2, 96.5, 96.3, 94.2 | 97.2 |
| Waterfront Loop | easy | 109.1, 114.3, 114.4, 116.1, 116.3 | 116.3 |
| Waterfront Loop | medium | 93.6, 98.7, 98.7, 99.9, 99.5 | 99.9 |
| Waterfront Loop | hard | 87.7, 90.5, 92.1, 97.1, 94.5 | 97.1 |
| Old Town Loop | easy | 83.9, 89.1, 89.3, 90.9, 91.1 | 91.1 |
| Old Town Loop | medium | 72.2, 77.3, 77.1, 78.4, 77.9 | 78.4 |
| Old Town Loop | hard | 68.6, 71.1, 70.9, 72.0, 71.6 | 72.0 |

Hard opponents are faster than easy opponents because they brake later, carry more corner speed, and make fewer steering mistakes. They use the same vehicle physics as the player. A separate check requires the hard Old Town average to be at least 4 s faster than easy.

A solo hard time trial on Old Town Loop finished in 67.1 s with no reset.

These pack times are slower than the Stage 2 solo driver because the cars start behind the first corner and race in traffic.

## Browser

The Playwright test opens the main menu, drives free roam with W and A, pauses, starts a time trial, changes graphics to low, starts a quick race, reaches the results screen, and returns to the menu.

A separate browser pass opened the menu, settings, free roam, time trial countdown, pause, and a quick race. After the start-line position fix, the HUD stayed at P1 to P3 with gaps of a few tens of meters. Holding throttle without steering still runs into the first corner barrier, which is expected for a street circuit.

## Known gaps

- Building shapes follow simplified OSM footprints. Facades are procedural, not surveyed elevations.
- Landmark hero meshes are simplified stand-ins placed at the baked coordinates.
- The ground is flat. The Gardiner is an elevated visual deck, and the circuits stay on surface streets.
- Curbs, markings, and tracks are visual. They do not change ride height.
- There are no pedestrians or spectators yet.
- Circuit driving is closed to traffic, including on streets that are one-way in the source data.
- Red circuit barriers are easy to hit if the driver does not steer for the corner.
- The city scene is heavy on a software renderer. Low graphics reduces pixel ratio, shadows, and fog.
- Damage, weather, tire wear, and audio are later stages.
- Raw OSM tiles are not in the repository. Rebaking needs those tiles locally.
