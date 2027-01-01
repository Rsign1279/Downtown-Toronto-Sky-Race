# Materials stream

This folder owns the PBR library, surface wear, subsurface scattering, and beveled geometry for Downtown Toronto Sky Race.

## Exports

`src/fx/materials/index.ts` exports:

- `createModule(ctx)` for the shared FX hook
- `getMaterial(surface, opts)` for tagged buildings and street props
- `bevelBox(w, h, d, radius)` for car parts, street shelters, and landmark blocks

## What the apply pass does

The module walks the live scene and upgrades meshes from `userData.surface`. Untagged meshes are inferred from name, material, and kind. Water is left to the lighting stream. Building facades keep their existing window maps and only receive subtle large-scale grime.

Wetness and snow are shader layers on the upgraded materials. They darken and smooth wet horizontal surfaces and lay snow on upward faces.

## Features

1. PBR materials. Procedural canvas maps, sRGB albedo, linear normal and roughness maps, anisotropic filtering, world-scale detail sampling, distance fade, and calibrated ranges for asphalt, concrete, brick, stone, metal, rubber, road paint, grass, snow, clear-coat car paint, carbon fiber, glass, and interior trim. The apply pass rescans the scene so meshes added later are upgraded.
2. Surface imperfections. Road wear (see below), facade streaks, and edge wear. No extra coplanar decals, so there is no z-fighting. Car dirt builds during a race and resets in the menu.
3. Subsurface scattering. Snow, skin, fabric, and plastic pass a little light. Leaves have their own model, described below.
4. Beveled geometry. `bevelBox` keeps the original outer size and clamps radius on thin parts. Nearby cars, small props, and traffic signal heads get weighted-normal bevels. Nearby curb and barrier ribbons are rebuilt as beveled solids with real thickness, while far quads stay as the original faces. The camera rechecks nearby bevels after moving about 6 m. Collision stays in the simulation.

## Road wear

`src/render/roadSpace.ts` gives roads and lane marks two vertex attributes. `aRoad` holds metres along the street, metres across it, half the street width, and the distance to the next intersection. `aRoadDir` holds the street direction and the position inside a painted mark. Map ways that continue the same street share one running distance, and bends are mitred.

`roadWear.ts` bakes three textures once at startup, in about 0.3 s: a 12.6 m crack tile (open cracks, tar seals, alligator net, tone noise) whose joints fall on lane joints, a 1.6 m stone grain tile, and a sheet of cast iron covers. `roadShader.ts` combines them with utility cuts and cover positions hashed per stretch of street, wheel paths, oil, rubber near stop lines, and chipped paint. Where streets cross, every ribbon switches to one world-space pattern aligned with the downtown grid, so overlapping asphalt draws the same pixels and cannot flicker.

| Preset | Texture reads per road pixel | Samplers | Extra |
| --- | --- | --- | --- |
| Low, and CPU rasterizers | 4 | 3 | One crack reading, no valves |
| Medium | 5 | 3 | Two crack readings blended by area |
| High | 7 | 3 | Crack and tar relief |

Paint adds one read. The previous road used seven samplers and layered noise on all presets. `window.__fx.materials.stats().road` reports the active row. The functions in `imperfections.ts` mirror the same maths on the CPU for tests.

Rain adds two reads for the puddle mask in `puddles.ts`. `PUDDLE_GLSL` and `puddleUniforms()` give any other shader the same mask, so a mirror over the road can stay inside the low spots. It needs the `aRoad` attribute of the `roads` geometry.

## Leaves

Street tree cards are shaded with a round crown normal instead of their own flat one, and a card seen along its edge is dropped, because it squeezes its leaves into a dark vertical streak. Sun behind a crown passes through as yellow green light, strongest at the rim, and only when the camera looks toward the sun. The shadow lookup reaches 30 m up the ray, so a tree does not hide itself or its neighbour but a building still does. By day, leaves in shade also pass sky light. At night the whole step is off. `leafGlow` in `sss.ts` mirrors the sum.

## How surfaces answer light

`response.ts` holds the differences. The sky map has no buildings in it, so polished paint, glass, and metal mirror a dark wall for low reflections and the sky for steep ones. That keeps car paint its own colour and lights its rounded edges. Surfaces tagged metal with a strong or very dark colour count as painted steel and lose their metalness. Car glass is a dark pane. Car panels round off over 16 percent of their thinnest side, up to 7.5 cm, and kerbs over 5 cm with a pale, smooth nose above a grimy face.

## Toggles

Settings live in a self-contained panel and persist under `toronto-fx-materials`. Runtime access is `window.__fx.materials`.

## Credits

- Three.js, MIT license, including `RoundedBoxGeometry` from the Three.js examples.
- Procedural detail maps generated at runtime. Asphalt wear is procedural too, so no photo textures ship with this stream.
- Reference frames from the Downtown Toronto flyover are visual reference only and are not shipped.

## Tests

- `tests/fx/materials/*.test.ts`
- `tests/e2e/fx-materials.spec.ts`

## Known gaps

- Facade window patterns stay with the skyline stream.
- Water shading stays with the lighting stream.
- Nearby curb and circuit barrier ribbons are rebuilt as beveled solids. Far ribbons stay as the original vertical faces.
- Live car paint now uses the clear-coat library material while copying the original paint color each frame.
- Node unit tests cannot rasterize canvas maps, so map generation is covered in the browser.
- Reflections, sky, and water shading belong to the lighting and postfx streams, so wet streets darken without full mirror reflections.
