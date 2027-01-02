# Post FX stream

Shared HDR pipeline for Downtown Toronto Sky Race. Order: scene, volumetrics, depth of field, motion blur, bloom, tone mapping and grading. The HUD stays a DOM overlay. Antialiasing stays on through MSAA render targets that follow the existing graphics quality setting.

## Features

- Emissive bloom: mip-chain dual filter, soft threshold, hue-preserving extract, Karis firefly suppression. Headlights, brake lights, streetlights, signals, signs, lit windows, and CN Tower bands are boosted into HDR. Strength follows time of day and weather. Day stays restrained. Night and rain are richer.
- Color grading: ACES filmic tone mapping, HDR auto exposure, 16^3 LUTs for day, dusk, night, rain, and snow, split shadow and highlight tint, Natural / Cinematic / Vivid looks, and dither. Day is more saturated, dusk keeps cooler shadows, night lifts blue midtones, and rain stays flatter.
- Depth of field: thin-lens signed circle of confusion, aligned with `signedCircleOfConfusion()` in `math.ts`. A focus slab keeps the subject depth sharp. Near-field CoC is dilated by the near blur radius, then near and far gathers run separately and composite. Far samples reject nearer sharp geometry so the background does not bleed onto the car. Near blur may cover nearby background, which is physically correct, and leaves the in-focus car sharp. Autofocus prefers objects tagged `userData.kind === "car"` that sit near the center of the frame, then the nearest car-like group with wheels, cabin, and metal paint, then a center view ray when the camera is looking at architecture, then the camera-mode default. Menus and replays keep the car as the subject. Chase focus lands near 8.2 m while the car stays in frame. Overhead and scenic skyline views stop down so towers stay sharp. Close architectural views keep a wider aperture so the near facade stays sharp and the background softens. Camera cuts and large camera jumps snap focus. Gameplay default `dofMode` is `subtle`, so driving stays sharp and road, car, and signs remain readable. Low quality driving can skip DoF. Menus, replays, and results use stronger cinematic bokeh with autofocus on the player car. Close cameras use a milder cinematic aperture so the hood stays readable. Cinematic mode during driving is allowed when selected.
- Volumetric light: low-res raymarch with soft shadowed sun shafts, height fog, aerial perspective, and a budgeted set of headlight and streetlight cones. Stronger in rain. Depth-aware upsample. Reads sun direction and the scene shadow map. Near-camera cone fade keeps the cockpit readable.

## Motion blur

The pass reprojects each visible pixel into the previous camera using HDR scene depth. A centered gather samples only the current frame and rejects samples at different depths. A full-resolution resolve checks depth again, preserving nearby silhouettes. The maximum radius is 16 internal pixels. A depth-limited screen mask protects the chase car. Wheels and opponents use camera motion only.

The pass skips stationary cameras, menus, pauses, overhead views, camera cuts, and speeds up to 60 km/h. Strength rises linearly to 250 km/h. Cockpit strength is 22% of normal. Shutter angle ranges from 0 to 360 degrees at a 24 fps reference rate, with a default of 180. Zero skips both draws. Use the Post FX panel or `window.__fx.postfx.setShutterAngle(90)` and `window.__fx.postfx.setEnabled("motionBlur", true)`.

## Controls

Toggles persist in `localStorage` key `toronto-fx-postfx` and are exposed at `window.__fx.postfx`. A self-contained panel mounts on the page.

Quality follows the game graphics setting:

| Level | Bloom mips | Volume steps | Light cones | MSAA samples | Blur samples | Blur scale per axis |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| low | 4 | 12 | 2 | 0 | 8 | 50% |
| medium | 5 | 20 | 4 | 2 | 12 | 65% |
| high | 6 | 28 | 8 | 4 | 16 | 80% |

## Tests

- `tests/fx/postfx/math.test.ts` covers LUT identity, filmic response, exposure adaptation, bloom threshold, signed CoC, blur radius, driving versus cinematic DoF tune, fog, grades, and quality budgets.
- `tests/fx/postfx/dof.test.ts` covers tagged-car autofocus, car-like fallback, and chase or cockpit defaults.
- `tests/fx/postfx/motionblur.test.ts` and `settings.test.ts` check reprojection, shutter timing, cuts, quality budgets and persistence.
- `tests/e2e/fx-postfx.spec.ts` covers finite frames across time, weather, cameras, toggles, resize, and quality, plus replay HUD. A fixed-step free drive repeats the same chase movement with motion blur off, on and off again. It checks roadside and car gradients, low-speed differences and live WebGL texture counts.

## Driving captures

Run `node scripts/capture-motionblur.mjs /tmp/blur stills` with Chrome installed. The private Vite server advances a chase drive at 30 fps and reads only the game canvas. Each pair holds the camera, scene and exposure fixed. The script uses a small steering correction to follow Front Street West.

Use `clip` instead of `stills` for 120 PNG frames, with the toggle changing after two seconds. Encode from the output directory with `ffmpeg -framerate 30 -i frame_%04d.png -c:v libx264 -pix_fmt yuv420p clip.mp4`. Keep images and video outside Git.

Use `perf` for per-preset driving samples. A one-pixel readback before and after the pass synchronizes SwiftShader. The timed pass includes the second readback. Four frames warm each quality level, followed by eleven measured frames. The reported percentage divides median pass time by median full frame time. This measures software rendering at 1280 by 720 with a 400 by 225 internal target. Hardware GPU cost will differ.

## Credits

Original shaders and grading LUTs written for this project. three.js is MIT licensed. Reference frames from the Toronto skyline video are visual targets only and are not shipped.

## Known gaps

Building geometry, sky color, and water shading belong to other streams. Dusk sky stays the lighting stream's orange clear color, so the grade only cools shadows and lowers warmth. Shadowed shafts need the scene shadow map; without shadows the volume pass still applies height fog and unshadowed shafts. Auto exposure uses a GPU reduction and is not a full histogram. Night window grids stay bright because the current facade texture lights whole faces.
