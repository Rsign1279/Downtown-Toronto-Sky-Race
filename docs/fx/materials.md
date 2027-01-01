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
3. Subsurface scattering. Backlit transmission for foliage, snow, skin, fabric, and plastic cones. Transmission falls with thickness and is multiplied by the sun shadow term.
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
