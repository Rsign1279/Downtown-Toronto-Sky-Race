# Hero car stream

Photoreal race car meshes for Downtown Toronto Sky Race. The module lives in `src/fx/herocar/` and wraps `createCarView` from `src/main.ts`. The original box car in `src/render/carMesh.ts` stays as the fallback while the glbs load, or when the toggle is off.

Shared files touched: `src/main.ts` (factory wrap, runtime bind, per-frame update), `src/fx/materials/apply.ts` (skip meshes tagged `userData.herocar` so the city material pass does not replace clearcoat paint or transmission glass), `docs/CREDITS.md`, and `.gitignore`. `src/fx/cars/` and `src/render/carMesh.ts` are unchanged.

## Assets

The loader reads:

- `public/models/herocar/lod0.glb`
- `public/models/herocar/lod1.glb`
- `public/models/herocar/lod2.glb`

glTF contract:

- Root origin at ground center between the axles
- `+Z` forward, `+Y` up, `+X` right (FL is `-X`, FR is `+X`)
- Nodes `wheel_FL`, `wheel_FR`, `wheel_RL`, `wheel_RR` steer on Y and spin on X, rotation order YXZ
- Optional `steer_FL` / `steer_FR` parents for calipers that steer without spinning. Rear `steer_RL` / `steer_RR` parents are used the same way when present
- Material named `paint` takes the runtime `CarDefinition.paint` color
- Materials `light_front` / `headlight` and `light_rear` / `brakelight` / `taillight` are emissive
- Glass uses transmission

`telemetry.position` is the CG. The hero root is offset by `y = -cgHeight` so the ground origin sits on the road.

If a file is missing or fails to decode, the loader fails soft and the box car stays visible.

## Runtime

LOD0 is reserved for the player car, including the menu preview. AI cars use LOD1 nearby and LOD2 past 78 m. The exported stance matches Harbor GT: length 4.6 m, width 1.98 m, height 1.26 m, wheelbase 2.72 m, and track 1.60 m. Wheel pivots follow the physics hubs so the tires stay in the arches and steer with the car.

Headlight intensity follows `0.25 + headlight * 1.4`. Tail intensity is `1.6` while braking and `0.35` otherwise.

Hero meshes are tagged `userData.herocar = true`. The city materials pass skips those meshes so clearcoat paint and glass stay intact. Paint and metal use the scene environment map from the sky PMREM, with clearcoat on the body and metal wheels. Player LOD0 casts into the near shadow cascade only. A soft contact shadow under each car keeps the body grounded. Software rasterizers call `blendTransmission` on glass.

The files use Draco mesh compression. The decoder lives at `/models/herocar/draco/`. KTX2 textures use the dressing Basis transcoder at `/fx/dressing/basis/`. Meshopt is enabled on the GLTF loader.

## Toggle

The feature defaults on and persists under `toronto-fx-herocar`. Runtime access is `window.__fx.herocar`:

- `setEnabled(on)`
- `stats()` with `ready`, `lod`, `triangles`, and `usingFallback`

## Credits

Rebuild from source with `python3 tools/blender/fetch_sources.py`, `python3 tools/blender/make_flake.py`, then `blender -b -P tools/blender/build_herocar.py -- --src tools/blender/cache/CarConcept.glb --tire tools/blender/cache/tire_sidewall_clean.png`, then `python3 tools/blender/pack_glb.py public/models/herocar/lod0.glb public/models/herocar/lod1.glb public/models/herocar/lod2.glb`.

The hero car is a cleaned and re-rigged CC-BY 4.0 base model, not a from-scratch build. See `docs/CREDITS.md` for libraries, original work, and the full attribution.

## Tests

- `tests/fx/herocar/herocar.test.ts`
