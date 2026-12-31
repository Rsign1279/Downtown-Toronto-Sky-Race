# Cars (`src/fx/cars`)

Procedural bodies for the four cars. Physics, collision sizes and cameras are untouched: the base car keeps running underneath, and its meshes are only hidden.

| Car id | Body style |
| --- | --- |
| `harbor-gt` | Front engine grand tourer coupe |
| `lakeshore-rs` | GT race car: splitter, dive planes, swan neck wing, diffuser, roll cage, livery and race number |
| `queen-compact` | Five door hot hatch with roof spoiler |
| `don-valley-v8` | Muscle coupe: long bulged hood, ducktail, quad exhaust |

All shapes, plates, numbers and stripes are fictional. No external assets are used.

## Features

Saved in `localStorage["toronto-fx-cars"]`, exposed at `window.__fx.cars`.

- `bodies`: the detailed cars. Off restores the base meshes exactly.
- `reflections`: a small procedural sky and street reflection map matched to time and weather. It is only built while `scene.environment` is empty; when the lighting stream sets one, the cars use that.
- `contactShadow`: a soft shadow under each car that stays flat on the road.

## Contract

- `createModule(ctx)` returns the usual `FxModule` plus `attach(views, ghost)`, `toggles()` and `stats()`. `main.ts` calls `attach` after building the cars and disposes this module before them.
- Base meshes are hidden with `layers.mask = 0`, never through `visible`, because the base code drives `visible` itself.
- `views[0]` is the player and keeps `def.paint`. Others take a fixed colour by index. The ghost stays translucent and casts no shadow.
- Every level of detail is built once per car and switched by visibility. No mesh, geometry or material is swapped or added while driving, because the materials module restores the first one it saw.
- Paint colour and lamp intensity are written to this module's own materials. Reflections are applied to whichever material a mesh carries at that moment.
- Each mesh has `userData.surface`, `userData.kind = "car"` and `userData.part`.

## What comes from PR #4 (`src/fx/materials`)

`materialsAdapter.ts` is the only file that calls it.

- `getMaterial`: base for the clear coat paint, glass, metal, rubber, trim and emissive materials. Each is copied, then patched again with `patchMaterialShader` and `createUniforms`. Maps are skipped because the bodies have no texture coordinates for them, and glass transmission is set to 0 because it would draw the city twice.
- `bevelBox` and `canBevelDimensions`: box shaped parts. Parts under 5.5 cm stay square, which today means every box except the steering wheel hub.
- `applyWeightedNormals`: mirror housings and seats.

If the library throws or returns nothing, the adapter uses plain three.js materials and `BoxGeometry`. `stats().materials` reports which source was used.

The lofted body surfaces, glass, lamps, wheels, decals, reflection map and contact shadow belong to this module.

## Detail levels

Triangles per car with four wheels. Draw calls count the contact shadow and exclude shadow passes. The lamp glow at night or under braking adds one, and so does damage.

| Level | harbor-gt | lakeshore-rs | queen-compact | don-valley-v8 | Draw calls |
| --- | --- | --- | --- | --- | --- |
| high | 45.2k | 48.7k | 43.9k | 44.4k | 11 |
| medium | 16.2k | 19.0k | 15.6k | 16.5k | 10 |
| low | 5.1k | 5.9k | 4.9k | 4.9k | 9 |

The preset caps the level. On high, opponents drop to medium at 16 m and to low at 55 m; on medium they drop to low at 42 m. The player's car holds each level 1.7 times further, and a 15% margin stops flicker.

Whole frame, six car quick race seen from the chase camera, detailed bodies against the base cars:

| Preset | Draw calls | Base draw calls | Triangles | Base triangles |
| --- | --- | --- | --- | --- |
| high | 182 | 309 | 477k | 196k |
| medium | 116 | 138 | 156k | 128k |
| low | 110 | 135 | 112k | 103k |

The race moves between the two captures, so treat these as single samples.

## Tests

`tests/fx/cars/cars.test.ts` covers budgets, valid geometry, size against the physics body, parts, hiding and restoring, detail switching, inside cameras, damage, lamps, wheels, the ghost, tags, storage, reapplied library materials and reference counts. `tests/fx/cars/materialsAdapter.test.ts` covers the library path and three fallback paths.

## Known gaps

- Every level is above its first triangle target for some cars: medium aimed for 8k to 12k and low for 2k to 3k.
- Building all levels of a style takes roughly 0.2 to 0.8 s the first time, during race loading. Later races reuse it.
- On low, grilles and lamps are flat panels and wheel arches look faceted up close.
- The hood camera is fixed close to the cowl, so the shell sinks 13 to 17 cm for that view only. The hatch still shows a dark strip of cowl.
- Reflections show a generic street, not the buildings around the car.
- Tires do not deform, and damage is a scuff on the front corner without dents.
- Frame time was not measured on a real GPU.
