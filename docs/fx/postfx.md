# Post FX stream

Shared HDR pipeline for Downtown Toronto Sky Race. Order: scene, volumetrics, depth of field, bloom, tone mapping and grading. The HUD stays a DOM overlay. Antialiasing stays on through MSAA render targets that follow the existing graphics quality setting.

## Features

- Emissive bloom: mip-chain dual filter, soft threshold, hue-preserving extract, Karis firefly suppression. Headlights, brake lights, streetlights, signals, signs, lit windows, and CN Tower bands are boosted into HDR. Strength follows time of day and weather. Day stays restrained. Night and rain are richer.
- Color grading: ACES filmic tone mapping, HDR auto exposure, 16^3 LUTs for day, dusk, night, rain, and snow, split shadow and highlight tint, Natural / Cinematic / Vivid looks, and dither. Day is more saturated, dusk keeps cooler shadows, night lifts blue midtones, and rain stays flatter.
- Depth of field: thin-lens signed circle of confusion, aligned with `signedCircleOfConfusion()` in `math.ts`. A focus slab keeps the subject depth sharp. Near-field CoC is dilated by the near blur radius, then near and far gathers run separately and composite. Far samples reject nearer sharp geometry so the background does not bleed onto the car. Near blur may cover nearby background, which is physically correct, and leaves the in-focus car sharp. Autofocus prefers objects tagged `userData.kind === "car"` that sit near the center of the frame, then the nearest car-like group with wheels, cabin, and metal paint, then a center view ray when the camera is looking at architecture, then the camera-mode default. Menus and replays keep the car as the subject. Chase focus lands near 8.2 m while the car stays in frame. Overhead and scenic skyline views stop down so towers stay sharp. Close architectural views keep a wider aperture so the near facade stays sharp and the background softens. Camera cuts and large camera jumps snap focus. Gameplay default `dofMode` is `subtle`, so driving stays sharp and road, car, and signs remain readable. Low quality driving can skip DoF. Menus, replays, and results use stronger cinematic bokeh with autofocus on the player car. Close cameras use a milder cinematic aperture so the hood stays readable. Cinematic mode during driving is allowed when selected.
- Volumetric light: low-res raymarch with soft shadowed sun shafts, height fog, aerial perspective, and a budgeted set of headlight and streetlight cones. Stronger in rain. Depth-aware upsample. Reads sun direction and the scene shadow map. Near-camera cone fade keeps the cockpit readable.

## Controls

Toggles persist in `localStorage` key `toronto-fx-postfx` and are exposed at `window.__fx.postfx`. A self-contained panel mounts on the page.

Quality follows the game graphics setting:

| Level | Bloom mips | Volume steps | Light cones | MSAA samples |
| low | 4 | 12 | 2 | 0 |
| medium | 5 | 20 | 4 | 2 |
| high | 6 | 28 | 8 | 4 |

## Tests

- `tests/fx/postfx/math.test.ts` covers LUT identity, filmic response, exposure adaptation, bloom threshold, signed CoC, blur radius, driving versus cinematic DoF tune, fog, grades, and quality budgets.
- `tests/fx/postfx/dof.test.ts` covers tagged-car autofocus, car-like fallback, and chase or cockpit defaults.
- `tests/e2e/fx-postfx.spec.ts` covers finite frames across time, weather, cameras, toggles, resize, and quality, plus replay HUD.

## Credits

Original shaders and grading LUTs written for this project. three.js is MIT licensed. Reference frames from the Toronto skyline video are visual targets only and are not shipped.

## Known gaps

Building geometry, sky color, and water shading belong to other streams. Dusk sky stays the lighting stream's orange clear color, so the grade only cools shadows and lowers warmth. Shadowed shafts need the scene shadow map; without shadows the volume pass still applies height fog and unshadowed shafts. Auto exposure uses a GPU reduction and is not a full histogram. Night window grids stay bright because the current facade texture lights whole faces.
