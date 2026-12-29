# Dressing stream

Procedural street furniture, street paint, vegetation, rail, parks, and waterfront for Downtown Toronto Sky Race.

## Features

| Toggle | What it adds |
| --- | --- |
| Street props | Seeded streetlights, signals, hydrants, benches, bins, shelters, barriers, cones, fencing, and spectators behind circuit barriers |
| Street detail | Worn red transit paint on King Street, tram rails, overhead wires, crosswalks, and asphalt bike lanes with painted edges |
| Trees and parks | Broadleaf trees in several species, with clustered park planting, lawns, paths, and sports fields |
| Rail corridor | Multi-track ballast, sleepers, and rails from OSM, road overpasses at corridor crossings, and moving trains |
| Waterfront | Quays, piers, breakwaters, marina water, motorboats, and sailboats |
| Ambient traffic | Cars and red-and-white streetcars on tram streets outside the active closed circuit |

Quality presets change spacing, wire density, park draw limits, train count, boat count, and traffic count.

## Data

`data/toronto/dressing.json` is baked by `scripts/bake-dressing.py` from OpenStreetMap. It uses the same origin and local equirectangular projection as `data/toronto/city.json`.

Credits: map data (c) OpenStreetMap contributors, ODbL. Three.js for rendering.

## Scanned assets

Close street views use compressed glTF models and photo textures. Farther instances fall back to cheaper LODs, impostors, or the procedural meshes.

| Asset | Source | License | Use |
| --- | --- | --- | --- |
| Island Tree 02 | Poly Haven, https://polyhaven.com/a/island_tree_02 | CC0 | Close and mid street trees |
| Jacaranda Tree | Poly Haven, https://polyhaven.com/a/jacaranda_tree | CC0 | A few close trees only |
| Shrub 03 | Poly Haven, https://polyhaven.com/a/shrub_03 | CC0 | Park edges |
| Grass 001 | ambientCG, https://ambientcg.com/view?id=Grass001 | CC0 | Park lawns and fields |
| Street Lamp 02 | Poly Haven, https://polyhaven.com/a/street_lamp_02 | CC0 | Close streetlights |
| Fire Hydrant | Poly Haven, https://polyhaven.com/a/fire_hydrant | CC0 | Close hydrants |
| Painted Wooden Bench | Poly Haven, https://polyhaven.com/a/painted_wooden_bench | CC0 | Close benches |
| Metal Trash Can | Poly Haven, https://polyhaven.com/a/metal_trash_can | CC0 | Close bins |
| Family Sedan | tevy, https://tevy.dev/models/family-sedan | CC0 | Ambient traffic cars |

Models were simplified and textures resized for laptop play. No reference video frames are shipped.

## Runtime

The module lives in `src/fx/dressing/` and mounts from `src/main.ts`. Toggles persist under `toronto-fx-dressing` and are exposed at `window.__fx.dressing`. Solid props are visual only and stay off the racing surface. Existing collision walls are unchanged.

## Tests

- `tests/fx/dressing/dressing.test.ts`
- `tests/fx/dressing/props.test.ts`
- `tests/fx/dressing/trees.test.ts`
- `tests/fx/dressing/streets.test.ts`
- `tests/fx/dressing/rail.test.ts`
- `tests/fx/dressing/waterfront.test.ts`
- `tests/e2e/fx-dressing.spec.ts`
