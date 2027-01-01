# Lighting stream

Soft shadows, global illumination, planar reflections, sky, fog, and lake water for Downtown Toronto Sky Race.

## Features

| Id | What it does |
| --- | --- |
| shadows | Cascaded sun shadows with texel snapping, blended cascades, contact-hardening softness, softer overcast filtering, and a small night budget of shadowed local lights |
| gi | Light bounced between walls and street. Rays over a 5 m height map find which walls and ground the sun reaches, 16 fixed street probes light the ground, and each pixel picks its share by the way it faces. No extra textures |
| reflections | Planar reflections on wet roads, puddles, and the lake, with oblique clipping, Fresnel, roughness blur, and ripple distortion |
| sky | Physical sky, weather clouds, Toronto sun angles, environment map, deep blue lake water, and a farther fog and camera plane |

Each feature has a toggle in the Lighting panel, low/medium/high cost from the graphics preset, and persistence under `toronto-fx-lighting`. Runtime access is `window.__fx.lighting`.

## Integration

`src/fx/lighting/index.ts` exports `createModule(ctx)`. `src/main.ts` creates the module after the scene exists, calls `update` after atmosphere, `preRender` before the main draw, and `resize` / `dispose` with the view.

Tone mapping and post-processing stay in the postfx stream. Light intensities stay near the values in `lightingFor`.

## Tests

- `tests/fx/lighting/*.test.ts`
- `tests/e2e/fx-lighting.spec.ts`

## Credits

- three.js Sky, CSM, PMREMGenerator, and related addons (MIT)
- OpenStreetMap city data already credited by the game
- Reference frames from the owner video are visual reference only and are not shipped

## Measured results

- Unit tests: `tests/fx/lighting` 21 passed.
- Lighting e2e: 3 passed, covering toggles, time and weather, finite frames, reflection math, and Cornell/occlusion checks.
- Existing e2e stayed green after the lighting panel was moved off the replay controls.
- Headless Chrome on this VM: about 1.7 fps with lighting on and 2.3 fps with lighting off at 1280x720. The city baseline is already slow in this environment. High quality uses 1024 shadow maps, half-rate reflections, and a 0.3 reflection scale.

## Review fix pass

Daytime sun is stronger than ambient so cars, lamps, and buildings cast readable shadows. Night ambient and window emission are reduced so the street is lit by lamps and headlights. The black aerial horizon came from a lake reflection overlay drawn without a valid reflection target. Water is deeper blue with finer ripples, clouds are tighter on clear days, and dusk rain fog is cooler. The lighting panel starts collapsed. Comparison captures hide the HUD. Shadow, GI, and reflection scans honor `userData.kind` and `userData.surface`.

## Sky, atmosphere, and water pass

The sky dome keeps the three.js physical sky and grades it per time and weather. Day dry sky is deeper blue, dusk warms the horizon, overcast keeps a gray cloud deck, and night stays dark without a pure black void. Lake water uses fragment ripples and a deep blue body. Fog near planes sit farther out so the skyline stays readable.

Measured sky samples on the HUD-hidden aerial poses:

- 07:00 game sky mean RGB (136.3, 181.0, 241.0), saturation 0.422, blown 0
- 07:31 game sky mean RGB (139.8, 140.2, 132.6), luma 139.6
- 03:18 game sky mean RGB (173.6, 184.4, 195.8), luma 182.9, blown 0
- 09:30 game water mean RGB (7.6, 23.1, 43.2), luma 21.3

## Known gaps

- Planar wet-road reflections are visible but weaker than the blue-hour street reference.
- Lake glitter and ripple contrast are milder than the harbour reference.
- GI describes the blocks around the car. Beyond 320 m and above 110 m surfaces keep plain sky light.
- Night sky is very dark after the sun drops below the horizon.
- Some reference camera poses land inside the current blocky city massing, which the skyline stream owns.
- Aerial comparison shots are limited by the current building mesh, not only by lighting.
