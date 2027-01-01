# Street lamps

`src/fx/streetlamps` replaces the globe lamps of the base city with three fixtures:

| Type | Where | Fixture |
| --- | --- | --- |
| `led` | Bay, King W, Queens Quay, University, Yonge | 9.2 m concrete pole, one piece curved davit, slim finned LED head |
| `cobra` | every other street | 9.4 m galvanized pole on a bolted base plate, two pipe bracket arm, cobra head with a drop lens |
| `heritage` | Old Town: Front E, King E, Church, Jarvis south of King, Wellington E, Colborne, Market, Scott, Toronto, Court, The Esplanade | 4.7 m black fluted post, stepped octagonal base, ladder rest, caged acorn globe with a finial |

Minor streets use the same cobra fixture at 0.86 scale. Poles beside or under the Gardiner deck are 0.74 scale so they do not poke through it.

## Features

Toggles are saved under `toronto-fx-streetlamps` and available at `window.__fx.streetlamps` and in a small panel at the right edge of the screen.

- `fixtures`: the lamps. Turning it off brings back the base globe lamps.
- `glow`: light pools on the ground and halos around the heads. Needs `fixtures`.

`stats()` reports counts, instances per level, draw calls and triangles. `nearest(count, x, z)` lists fixtures around a point with foot and head positions, type and street.

## Placement

`placement.ts` works out the plan from `city.json` alone (plus the traffic light posts, passed in), so it is the same every time. It is computed once per page load, about 50 to 140 ms in Node on the shared build machine, and reused by later scene builds.

- Spacing is 34 to 35 m per side on main streets, staggered, and 21 m in facing pairs for heritage lamps. Quiet streets light one side.
- Poles stand 0.75 m behind the curb. If that spot is taken they may step back to 2.5 m.
- A pole is at least 0.55 m from any asphalt, 2.6 m from the edge of a crossing street, 0.55 m from buildings, and clear of water, Gardiner columns, street signs and traffic light posts.
- A pole is at least 7.1 m from the centre line of all three circuits, which is behind the barriers and the concrete blocks the dressing stream puts next to them.
- Divided streets get lamps on the outer sides only. Motorways and unnamed ramps get none.
- The poles have no collision, like the base lamps.

## How it works with the rest of the scene

- The base `street-lamps` mesh stays in the scene, hidden, as the anchor that the atmosphere, lighting and postfx code read. Its instance matrices are swapped for the heads within 150 m of the camera. The original attribute and count return on disable and dispose.
- Exactly one set of lamps is drawn for every mix of toggles: ours while `fixtures` is on, otherwise whatever the dressing stream's own toggle picks. The base lamps, `dressing-streetlights` and `dressing-lamps` are veiled (`handover.ts`): while veiled they read as invisible to every camera and pass, and whatever the dressing stream writes to `visible` is remembered and applied when the veil lifts. Dressing replaces its groups when scanned props load, so its few direct children are checked every frame before drawing.
- Glow follows the street level the atmosphere asked for, passed in by `main.ts` as `streetGlow`: 0 by day in all weather, about 0.6 at dusk, 1 at night. Without it, the module reads the original lamp material and undoes the post-processing boost.
- `userData.lampCores = false` on the anchor tells `postfx/emitters.ts` not to draw its glow spheres at our heads. The lens materials are tagged as lamps, so the same pass boosts them enough to bloom.
- Our meshes keep their own materials. The materials module would replace the poles with a mirror-like metal that reflects the blue sky. Steel and concrete are matte with a slightly warm base colour, which comes out neutral grey under the blue shade light.
- Only the detailed posts on high cast shadows. Everything else is marked `userData.distant`, because the lighting scan turns shadows on for every prop.
- The base point lights are raised to the head height, tinted per type and rescaled each frame. A light with no lamp of its own moves to a free fixture within 22 m. Everything is handed back on disable.
- Poles and lenses compress very strong direct light, because the point light hangs 0.35 m under the head it belongs to.

- Ground pools are additive quads 6 cm above the ground with normal depth testing, so barriers, cars and walls hide them. Heritage pools reach 11 m across the street, because the posts stand behind the race barriers. LED pools reach 15 m along it, less than half the gap between lamps on one side, so the row does not merge into an even wash. Low has fewer lit walls, so its pools are 1.5 times as strong as on high, and 1.25 times on medium.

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
| Triangles, same view | 3,800 | 25,300 | 49,600 |
| Whole frame against dressing's lamps, same view | -9 calls, -25,000 tris | -5 calls, -25,000 tris | -12 calls, -47,000 tris |

The old town loop chase view costs 6, 9 and 9 draw calls and 13,500, 39,500 and 68,100 triangles. High adds one shadow draw call per lamp type in view for each shadow map. The worst view in Old Town at high is about 67,000 triangles and 12 draw calls with shadows. An update with a still camera takes 0.001 to 0.015 ms.

## Tests

`tests/fx/streetlamps/streetlamps.test.ts` checks placement against the raw map data, geometry per level, the anchor swap and restore, glow by time of day, budgets per preset, refill thresholds, that no lamp inside the frustum is missing, light scaling, the dressing handover, disposal and storage. A second group covers the other streams: one set of lamps for every order of the toggles, scanned props arriving late, the postfx cores and boost, glow with a boosted or reset base material, the materials pass, the shadow scan, stray lights, poles against the dressing barriers, and repeated rebuilds on one city. Pool reach, peak strength per preset and depth testing have their own test. `tests/e2e/fx-streetlamps.spec.ts` checks lit heads, both toggles, lamp types by street, budgets, GPU memory and storage in the browser.

## Known gaps

- Lit walls and cars come from the 6 (high) or 3 (medium) base point lights. Further away, only the ground pools show light.
- On Church Street, and at some other low camera positions, the pools and the painted road lines can vanish from the near ground. The lamps are not the cause. `skyline-surround-ground` is an 18 km plane made of two triangles, 15 cm below the road, and it draws over the road, the pools and the feet of the barriers. Seen in Chrome with SwiftShader (24 bit depth), not checked on a real GPU. From the same camera, hiding that mesh, or only splitting it into 96 by 96 segments, brings back both the lines and the pools, and lifting the pools' depth test shows they were drawn all along. The likely reason is lost depth precision across triangles that large. No offset on our side is safe: one big enough to beat the plane would also show pools through barriers. The fix belongs in `src/fx/skyline/ground.ts`.
- From the sidewalk on King Street East the pools look broken up because barriers and concrete blocks stand in front of them. Hiding the surround plane changes nothing there.
- Pools are additive, so they brighten dark asphalt and pale sidewalk by the same amount.
- With `fixtures` off after a circuit change, the base lamps stay at their day glow, because the atmosphere writes to a copy of their material that the materials module resets. That is the base game's behaviour. Traffic lights are affected too.
- The spot lights that cast lamp shadows at night still sit at 5.45 m, under the tall heads and just above the heritage ones.
- There is no light cone in rain or snow, only a larger halo, and no streak reflections on wet roads.
- LOD steps are immediate. The silhouettes match, so they are hard to spot.
- Long building fronts that touch the road in the map data leave no room for a pole, so some blocks are lit from one side.
