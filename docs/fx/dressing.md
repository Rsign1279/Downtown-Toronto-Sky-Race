# Dressing stream

Procedural street furniture, street paint, vegetation, rail, parks, and waterfront for Downtown Toronto Sky Race.

## Features

| Toggle | What it adds |
| --- | --- |
| Street props | Seeded streetlights, signals, hydrants, benches, bins, shelters, barriers, cones, fencing, and spectators behind circuit barriers |
| Street detail | Red transit lanes on King Street, extra tram rails, overhead wires, crosswalks, and bike lanes from OSM cycleway tags |
| Trees and parks | Varied trees on sidewalks, parks, and woods, plus lawns, paths, and sports fields |
| Rail corridor | Multi-track ballast and rails from OSM, with moving trains on mainline tracks |
| Waterfront | Quays along the shoreline, OSM piers and breakwaters, marina water, and harbour boats |
| Ambient traffic | Simple cars on streets outside the active closed circuit |

Quality presets change spacing, wire density, park draw limits, train count, boat count, and traffic count.

## Data

`data/toronto/dressing.json` is baked by `scripts/bake-dressing.py` from OpenStreetMap. It uses the same origin and local equirectangular projection as `data/toronto/city.json`.

Credits: map data (c) OpenStreetMap contributors, ODbL. Three.js for rendering.

## Runtime

The module lives in `src/fx/dressing/` and mounts from `src/main.ts`. Toggles persist under `toronto-fx-dressing` and are exposed at `window.__fx.dressing`. Solid props are visual only and stay off the racing surface. Existing collision walls are unchanged.

## Tests

- `tests/fx/dressing/dressing.test.ts`
- `tests/e2e/fx-dressing.spec.ts`
