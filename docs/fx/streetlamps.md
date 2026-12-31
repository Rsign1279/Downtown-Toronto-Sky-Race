# Street lamps

`src/fx/streetlamps` replaces the globe lamps of the base city with three fixtures:

| Type | Where | Fixture |
| --- | --- | --- |
| `led` | Bay, King W, Queens Quay, University, Yonge | 9.2 m concrete pole, one piece curved davit, slim finned LED head |
| `cobra` | every other street | 9.4 m galvanized pole on a bolted base plate, two pipe bracket arm, cobra head with a drop lens |
| `heritage` | Old Town: Front E, King E, Church, Jarvis south of King, Wellington E, Colborne, Market, Scott, Toronto, Court, The Esplanade | 4.7 m black fluted post, stepped octagonal base, ladder rest, caged acorn globe with a finial |

Minor streets use the same cobra fixture at 0.86 scale. Poles beside or under the Gardiner deck are 0.74 scale so they do not poke through it.

## Features

Toggles are saved under `toronto-fx-streetlamps` and available at `window.__fx.streetlamps`.

- `fixtures`: the lamps. Turning it off brings back the base globe lamps.
- `glow`: light pools on the ground and halos around the heads. Needs `fixtures`.

`stats()` reports counts, instances per level, draw calls and triangles. `nearest(count, x, z)` lists fixtures around a point with foot and head positions, type and street.

## Placement

`placement.ts` works out the plan from `city.json` alone (plus the traffic light posts, passed in), so it is the same every time. It is computed once per page load, about 50 to 140 ms in Node on the shared build machine, and reused by later scene builds.

- Spacing is 34 to 35 m per side on main streets, staggered, and 21 m in facing pairs for heritage lamps. Quiet streets light one side.
- Poles stand 0.75 m behind the curb. If that spot is taken they may step back to 2.0 m.
- A pole is at least 0.55 m from any asphalt, 2.6 m from the edge of a crossing street, 0.55 m from buildings, and clear of water, Gardiner columns, street signs and traffic light posts.
- A pole is at least 6.6 m from the centre line of all three circuits, which is behind the barriers.
- Divided streets get lamps on the outer sides only. Motorways and unnamed ramps get none.
- The poles have no collision, like the base lamps.

## How it works with the rest of the scene

- The base `street-lamps` mesh stays in the scene, hidden, as the anchor that the atmosphere, lighting and postfx code read. Its instance matrices are swapped for the heads within 150 m of the camera. The original attribute and count return on disable and dispose.
- Glow follows that mesh's `emissiveIntensity`: off by day, about 0.6 at dusk, 1 at night.
- The base point lights are raised to the head height, tinted per type and rescaled each frame.
- `dressing-streetlights` and `dressing-lamps` are hidden while `fixtures` is on.

## Presets

Instance buffers are refilled only when the camera moves 6 m or turns 10 degrees. Chunks outside the view cone are skipped.

| | Low | Medium | High |
| --- | --- | --- | --- |
| Detailed model | none | 24 m | 42 m |
| Medium model | 40 m | 110 m | 170 m |
| Far model | 260 m | 460 m | 720 m |
| Ground pools | 130 m | 260 m | 420 m |
| Halos | 420 m | 800 m | 1300 m |
| Cast shadows | no | no | detailed model |
| Draw calls, financial loop chase, night | 6 | 9 | 11 |
| Triangles, same view | 3,800 | 25,300 | 49,700 |

The worst view in Old Town at high is about 82,000 triangles. The base lamps they replace drew every lamp in the city, so the financial loop view at high renders about 500,000 fewer triangles with this module on than off, for 10 more draw calls.

## Tests

`tests/fx/streetlamps/streetlamps.test.ts` checks placement against the raw map data, geometry per level, the anchor swap and restore, glow by time of day, budgets per preset, refill thresholds, that no lamp inside the frustum is missing, light scaling, the dressing handover, disposal and storage.

## Known gaps

- Lit walls and cars come from the 6 (high) or 3 (medium) base point lights. Further away, only the ground pools show light.
- Pools are additive, so they brighten dark asphalt and pale sidewalk by the same amount.
- There is no light cone in rain or snow, only a larger halo, and no streak reflections on wet roads.
- LOD steps are immediate. The silhouettes match, so they are hard to spot.
- Long building fronts that touch the road in the map data has no room for a pole, so some blocks are lit from one side.
