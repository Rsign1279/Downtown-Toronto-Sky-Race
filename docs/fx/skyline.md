# Skyline stream

Extended downtown massing, hero landmarks, facade detail, and reference viewpoints for Downtown Toronto Sky Race.

The city mesh `lake-ontario` follows the surveyed shore and includes the slips. Open water beyond the harbour is a coarse grid that runs past the far plane, so the lake meets the sky at the horizon. Lighting uses that geometry for both the deep blue lake material and the planar reflection of the live scene. Skyline supplies the shore, islands and trees. The surrounding ground is generated in code. Materials retains each facade shader and applies surface wear to it.

## Features

| Feature | Toggle | What it does |
| --- | --- | --- |
| Massing | `massing` | Extra OSM buildings for downtown, Yonge and Bloor, and a cheap surround. Rebuilds core footprints with skyline facades while enabled. |
| Landmarks | `landmarks` | CN Tower, segmented Rogers Centre roof, signature towers, Queen's Park, ROM crystal, construction cranes. Hides the old stand-ins. |
| Facades | `facades` | Curtain walls, condo slab edges and balcony bays, punched windows, brick, shopfronts and night windows, all drawn in one shader and averaged exactly with distance. |
| Viewpoints | `viewpoints` | Saved cameras matched to the reference frames, plus an optional flyover. |

Quality levels change balcony geometry, crane count, far-building sampling, and facade shader detail.

## Towers

`towers.ts` turns a map outline into a building. Where the height was only guessed and the outline is a whole block, it becomes a low podium with one to three slender towers. Every volume stays inside the mapped outline and under the mapped height, so collision, streets and saved cameras are unaffected. Roofs vary between penthouse screens, steps, slopes, raised frames and off-centre cores. Raised map parts reach down to whatever holds them up. `towerLook` in `massing.ts` picks wall colour and facade style from the building id.

Landmark shafts use the same facade through `heroes/skin.ts`, with floor lines and bays set to match their modelled piers, slabs and balconies. Roof plant on flat roofs is partly drawn by the facade shader, so bare podiums cost no extra triangles. The facade photographs once kept in `public/skyline` are no longer used or shipped.

## Toronto Islands

`islandData.ts` holds simplified outlines for Ward's and Algonquin, Centre Island, Hanlan's Point, the smaller islands, the airport and the far shore. `islands.ts` builds the banks, lawns, beaches and an instanced treeline of several broadleaf crowns and a spruce. Buildings that would stand in open water are dropped. About 2,100 trees on low, 3,900 on medium and 6,700 on high, costing roughly 85k, 325k and 585k triangles.

## Data

- `data/toronto/skyline.json` uses the same origin and projection as `city.json`.
- Roads, circuits, and the original city extract are unchanged.
- `data/toronto/viewpoints.json` stores the matched cameras.
- Bake with `python3 scripts/bake-skyline.py` after placing a Toronto OSM extract at `/tmp/toronto-osm/Toronto.osm.pbf`.

## Credits

- Map data (c) OpenStreetMap contributors, ODbL.
- Building heights and landmark positions come from OSM tags, with published heights for signature towers where OSM is incomplete.
- City of Toronto 3D Massing 2026 heights, Open Government Licence - Toronto.
- Poly Haven CC0 sky HDRI.
- Three.js for rendering.

## Known gaps

- Island outlines are simplified and have no paths, bridges or houses beyond what the map lists.
- Towers split from a guessed block are plausible, not surveyed.
- Surround buildings are simplified boxes, not full footprints.
- Rogers Centre roof panels are a closed segmented dome, not an animated retractable roof.
- Construction cranes are placed from OSM sites plus the two signature supertalls.
- Reference frames stay out of the repo. Side-by-side comparisons are run artifacts only.
