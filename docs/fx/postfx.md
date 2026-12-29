# Post FX stream

Shared HDR pipeline for Downtown Toronto Sky Race. Order: scene, volumetrics, depth of field, bloom, tone mapping and grading. The HUD stays a DOM overlay. Antialiasing stays on through MSAA render targets that follow the existing graphics quality setting.

## Features

- Emissive bloom: mip-chain dual filter, soft threshold, hue-preserving extract, Karis firefly suppression. Headlights, brake lights, streetlights, signals, signs, lit windows, and CN Tower bands are boosted into HDR. Strength follows time of day and weather. Day stays restrained. Night and rain are richer.
- Color grading: ACES filmic tone mapping, HDR auto exposure, 16^3 LUTs for day, dusk, night, rain, and snow, split shadow and highlight tint, Natural / Cinematic / Vivid looks, and dither. Day is more saturated, dusk keeps cooler shadows, night lifts blue midtones, and rain stays flatter.
- Depth of field: thin-lens circle of confusion with separate near dilation and far gather. Autofocus tracks the player car. Subtle or off while driving, stronger in menus, replays, and results. User selectable.
- Volumetric light: low-res raymarch with soft shadowed sun shafts, height fog, aerial perspective, and a budgeted set of headlight and streetlight cones. Stronger in rain. Depth-aware upsample. Reads sun direction and the scene shadow map. Near-camera cone fade keeps the cockpit readable.

## Controls

Toggles persist in `localStorage` key `toronto-fx-postfx` and are exposed at `window.__fx.postfx`. A self-contained panel mounts on the page.

Quality follows the game graphics setting:

| Level | Bloom mips | Volume steps | Light cones | MSAA samples |
| low | 4 | 12 | 2 | 0 |
| medium | 5 | 20 | 4 | 2 |
| high | 6 | 28 | 8 | 4 |

## Tests

- `tests/fx/postfx/math.test.ts` covers LUT identity, filmic response, exposure adaptation, bloom threshold, CoC, fog, grades, and quality budgets.
- `tests/e2e/fx-postfx.spec.ts` covers finite frames across time, weather, cameras, toggles, resize, and quality, plus replay HUD.

## Credits

Original shaders and grading LUTs written for this project. three.js is MIT licensed. Reference frames from the Toronto skyline video are visual targets only and are not shipped.

## Known gaps

Building geometry, sky color, and water shading belong to other streams. Dusk sky stays the lighting stream's orange clear color, so the grade only cools shadows and lowers warmth. Shadowed shafts need the scene shadow map; without shadows the volume pass still applies height fog and unshadowed shafts. Auto exposure uses a GPU reduction and is not a full histogram. Night window grids stay bright because the current facade texture lights whole faces.
