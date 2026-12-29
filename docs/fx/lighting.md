# Lighting stream

Soft shadows, global illumination, planar reflections, sky, fog, and lake water for Downtown Toronto Sky Race.

## Features

| Id | What it does |
| --- | --- |
| shadows | Cascaded sun shadows with texel snapping, blended cascades, contact-hardening softness, softer overcast filtering, and a small night budget of shadowed local lights |
| gi | Probe or baked sky occlusion and color bleed, with light ratios kept near the existing scene exposure |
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

## Known gaps

- Planar wet-road reflections are visible but weaker than the blue-hour street reference.
- Lake glitter and ripple contrast are milder than the harbour reference.
- GI uses a baked heightfield and camera-local occlusion rather than a full per-pixel probe volume.
- Night sky is very dark after the sun drops below the horizon.
- Some reference camera poses land inside the current blocky city massing, which the skyline stream owns.
- Aerial comparison shots are limited by the current building mesh, not only by lighting.
