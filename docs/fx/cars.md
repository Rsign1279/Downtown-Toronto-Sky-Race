# Cars (`src/fx/cars`)

Procedural bodies for the four cars. Physics, collision sizes and cameras are untouched: the base car keeps running underneath, and its meshes are only hidden.

| Car id | Body style |
| --- | --- |
| `harbor-gt` | Front engine grand tourer coupe |
| `lakeshore-rs` | GT race car: splitter, dive planes, swan neck wing, diffuser, roll cage, livery and race number |
| `queen-compact` | Five door hot hatch with roof spoiler |
| `don-valley-v8` | Muscle coupe: long bulged hood, ducktail, quad exhaust |

All shapes, plates, numbers and stripes are fictional. No external assets are used.

## Features

Saved in `localStorage["toronto-fx-cars"]`, exposed at `window.__fx.cars`.

- `bodies`: the detailed cars. Off restores the base meshes exactly.
- `reflections`: a small procedural street canyon (sky, rooftops, horizon, lamps) matched to time and weather, mirrored by paint, glass, rims, lamps and decals. At dusk and night it holds soft vertical glows and one long, thin and bright lamp streak per side, which is what makes the coat read as gloss in the dark, instead of windows and lamp dots, which the curved hood turned into blotches. Off, those parts fall back to `scene.environment`, which is the plain dim sky of the lighting stream.
- `layeredPaint`: everything in the section below. Off, paint, glass, trim and tires look as they did before it.
- `contactShadow`: the soft shadow under each car. See below for who draws it.

## Working next to the other streams

- **Reflections.** A material's own map wins over `scene.environment`, so scene lighting is not touched. The street map is much brighter than the scene's fill, so `tameFill` scales down the diffuse light it adds, and for paint also what the layer under the clear coat mirrors. The materials module replaces the paint with a fresh copy on every refresh, and hands CPU renderers its low preset, so map, finish and patch are checked on whatever each mesh carries. `stats().env` lists the map in use and how many meshes carry it.
- **Contact shadows.** The lighting stream draws one per car while a race runs with its shadows on. Ours shows only when that one is hidden: in the menu, or with lighting shadows off. The toggle covers both, by hiding theirs through its layer mask. `stats().contact` says `lighting`, `cars` or `off`. With `bodies` off the lighting shadow always stays.
- **Lamps.** Post-processing multiplies emissive intensities every frame, on the hidden base car too. `carMesh.sync` therefore records plain values in `rig.lights`, and the cars read those. The menu and replays never call `sync`, so there the headlights follow the time of day. In a replay the brake lights come from the recorded speed in `rig.replaySpeed`, compared over fifth of a second samples.
- **Shadow maps.** The lighting scan makes everything of kind `car` cast. Only paint, tires and high detail trim should, so all other parts carry `userData.distant`, the mark that scan skips. Hidden base meshes have layer mask 0 and do not cast.

## Layered paint

`layers.ts` chains onto the material each mesh carries, in this order from the metal outwards:

1. Base coat. `harbor-gt` and `don-valley-v8` are metallic, `queen-compact` is pearl, `lakeshore-rs` is a solid race colour. Metallic paint is brightest face on and sinks towards the edges of each panel. Pearl lightens there.
2. Flake, 1.2 mm grains that tilt the base coat only, so they glint under a smooth lacquer. Most lie nearly flat and a few stand up and flash. They fade before a grain gets smaller than a pixel, which is within about a metre at 720p and further at higher resolutions.
3. Clear coat with a faint orange peel, readable from about a metre.
4. Scratches. Fine wash marks circle the highlights, and a few long ones show primer. Gone beyond 9 m.
5. Road dirt along the sills, behind the wheels and on the tail, plus a thin film on top. It lands as specks that merge into a crust, and it dulls the lacquer.
6. Rain. Beads on top, each with a hot spot and a dark rim, rivulets that run down the sides and clean the dirt as they go. The wipers keep the middle of the windshield clear.
7. Snow on the roof, hood and trunk, with a ragged edge that creeps down the shoulders. None on the wiped glass.

Panel gaps, plates and race numbers are decals with their own dirt, and they vanish under snow.

The same file gives the wing, endplates and splitter of `lakeshore-rs` a 2x2 carbon twill, and the tires moulded lettering, a slight sheen on the sidewall and matte tread. Brake dust collects in the rims. The tire names are made up.

Dirt follows the distance each car covers, so a parked car stays clean: 12% at the start, about 50% after 3.5 km in the dry, faster in rain and snow. Water builds in about 3 s and dries in about 14 s. Snow settles in about 18 s and lies thinner at speed. `restart()` washes the cars when a race starts over on the same scene. `setWear({ dirt, rain, snow }, index)` sets them by hand, `stats().cars[i].wear` reads them.

All patterns live in one 512 px array texture with five layers (`layerMaps.ts`), built once per page in about 0.25 s. It costs one texture unit, about 7 MB of GPU memory with mipmaps, and no draw calls. Mipmaps average every pattern to flat, which keeps them from sparkling at a distance. The low preset keeps dirt, snow, carbon and the base coat, and drops the rest.

Glass, trim, tires and rims are shared by all cars, so they wear what the player's car wears. Only paint differs per car. If the surfaces stream reports paint scratches of its own at `window.__fx.surfaces.toggles()`, ours drop to 30%.

## Swapping the player's car

Every car comes from one of two functions in `carFactory.ts`: `createPlayerCar(ctx, opts)` for grid slot 0, `createTrafficCar(ctx, opts)` for opponents and the ghost. Both return the procedural car. Another module can replace the first one, and only that one, without editing this folder:

```ts
import { createLayeredPaint, setPlayerCarFactory } from "../cars";

const undo = setPlayerCarFactory((ctx, opts) => {
  if (!model) return null; // still loading: the procedural car stands in
  const root = model.scene.clone();
  const paint = createLayeredPaint(opts.view.rig.def.paint, { quality: opts.quality, frame: opts.frame });
  root.traverse((node) => { if (isBodyPanel(node)) node.material = paint; });
  return {
    root,
    update(dt, frame) {
      paint.coat.follow(dt, frame);
      // place wheels from frame.wheels, lamps from frame.headlights and frame.braking, hide glass on frame.interior
    },
    dispose() { paint.dispose(); },
  };
});
```

- Registering swaps a car that is already on the road and keeps its dirt. A model that loads late returns null first and registers again when it is ready. `setPlayerCarFactory(null)` or the returned `undo` brings the procedural car back. `undo` leaves a later registration alone.
- The factory runs again for every race, car change and preset change, so share loaded geometry between calls and free only what each call made.
- `opts`: `view` (base car, sizes in `view.rig.def`), `index`, `quality`, `ghost`, `frame` (road height and axles) and `standard()`, which builds the procedural car for wrapping.
- The model returns `root`, `update(dt, frame)` and `dispose()`. This module adds and removes `root`. Car space is metres, +x left, +y up, +z ahead, origin at the centre of gravity, which sits `opts.frame.ground` above the road.
- `frame`: game state, body colour with damage, wear, the layered paint switch, scratch strength, four wheel poses (front right, front left, rear right, rear left; also right in replays), headlights, braking, damage, interior, camera distance and the street reflection. The types in `carFactory.ts` document each field.
- This module still does the contact shadow, wear, hiding the box car, and the `bodies` switch for an override. Levels of detail, lamp halos, the inside view and the hood camera's sinking shell are up to the model.
- Tag meshes `userData.kind = "car"` and `userData.surface`, and set `userData.distant = true` on glass and other parts that should cast no shadow.
- If the factory throws, a warning is logged and the procedural car is used.
- The ghost is always procedural, even when it follows an overridden player.
- `stats().cars[i].procedural` tells who drew a car. Both functions are also on `window.__fx.cars` for the console.

## Layered paint on other models

`createLayeredPaint(color, options)` in `paint.ts` returns a three.js material with every layer listed under Layered paint, plus `coat` to drive it.

| Option | Default | Meaning |
| --- | --- | --- |
| `quality` | `"high"` | `"low"` drops flake, scratches, peel and rain |
| `finish` | `"metallic"` | `"metallic"`, `"pearl"`, `"solid"`, or `{ flake, pearl, flop }` from 0 to 1 |
| `frame` | average car | Road height under the origin and axle positions, for dirt and spray. Pass `opts.frame` |
| `wear` | clean and dry | `{ dirt, rain, snow }`, 0 to 1 each |
| `scratches` | 1 | 0 to 1 |
| `space` | none | Matrix from the mesh to car space |
| `reflection` | none | Map to mirror. Without one the paint uses `scene.environment` |

- Inside an override, `paint.coat.follow(dt, frame)` once per frame is enough. Elsewhere use `setWear`, `setScratches`, `setReflection`, `setEnabled` and `update(dt, speedKmh)`.
- `paint.coat.extend(material, "glass")` puts the same dirt, rain and snow on glass, and `"trim"` or `"decal"` on plastic and plates. `"tire"`, `"rim"` and the carbon in `"trim"` rely on marks in our own vertex colours.
- **Patterns are placed by position in metres, not by UV.** Meshes need normals and have to be in car space. If the glb keeps a transform on the node, or quantized positions, pass it as `space`: the matrix from the mesh up to the model's `root`. Meshes with different transforms need a paint each. Baking the transforms is simpler.
- All paints share one pattern texture, freed with the last `dispose()`.
- Do not clone the material, the copy would have no `coat`. Call the function again.
- The materials stream replaces car paint with its own copy. For an override this module puts the layered paint back each frame.

## Driver's view

- The `cockpit` mesh is drawn only for the player's inside camera, in place of roof, cabin and glass. It holds dash, instruments, steering wheel, and a cabin frame: pillars, windshield header and mirror, or cage tubes and a switch panel in `lakeshore-rs`.
- The cockpit camera in `main.ts` sits ahead of the real roof. `Kit.cabinFrame` therefore stages the frame for that camera, in screen slopes, and takes the camera height as `eye` from each style. If the camera or the car height changes, change `eye` too.
- The front edge of the dash follows the base of the glass and runs 12 cm under the hood. Paint is invisible from below, so a shorter overlap shows a slit of road.
- The inside cameras trail the car by up to a metre at top speed. `chooseInterior` moves the visible shell by the same amount, so pillars and dash stay put in the frame. The physics body, the contact shadow and outside views are not affected.

## Contract

- A small panel with the toggles sits at the right edge of the screen.
- `createModule(ctx)` returns the usual `FxModule` plus `attach(views, ghost)`, `toggles()` and `stats()`. `main.ts` calls `attach` after building the cars and disposes this module before them.
- Base meshes are hidden with `layers.mask = 0`, never through `visible`, because the base code drives `visible` itself.
- `views[0]` is the player and keeps `def.paint`. Others take a fixed colour by index, stepping over any that is close to the player's. The ghost stays translucent and casts no shadow.
- Every level of detail is built once per car and switched by visibility. No mesh, geometry or material is swapped or added while driving, because the materials module restores the first one it saw.
- Paint colour and lamp intensity are written to this module's own materials. Reflections are applied to whichever material a mesh carries at that moment. Panel gaps are decals whose shader works out how much of each pixel the gap covers (`evenGaps`), so they stay even lines when thinner than a pixel and do not twinkle as the springs settle.
- Each mesh has `userData.surface`, `userData.kind = "car"` and `userData.part`.

## What comes from PR #4 (`src/fx/materials`)

`materialsAdapter.ts` is the only file that calls it.

- `getMaterial`: base for the clear coat paint, glass, metal, rubber, trim and emissive materials. Each is copied, then patched again with `patchMaterialShader` and `createUniforms`. Maps are skipped because the bodies have no texture coordinates for them, and glass transmission is set to 0 because it would draw the city twice.
- `bevelBox` and `canBevelDimensions`: box shaped parts. Parts under 5.5 cm stay square, which today means every box except the steering wheel hub.
- `applyWeightedNormals`: mirror housings and seats.

If the library throws or returns nothing, the adapter uses plain three.js materials and `BoxGeometry`. `stats().materials` reports which source was used.

The lofted body surfaces, glass, lamps, wheels, decals, reflection map and contact shadow belong to this module.

## Detail levels

Triangles per car with four wheels. Draw calls count the contact shadow and exclude shadow passes. The lamp glow at night or under braking adds one, and so does damage.

| Level | harbor-gt | lakeshore-rs | queen-compact | don-valley-v8 | Draw calls |
| --- | --- | --- | --- | --- | --- |
| high | 46.0k | 49.4k | 44.8k | 45.1k | 11 |
| medium | 16.4k | 19.2k | 15.8k | 16.6k | 10 |
| low | 5.1k | 5.9k | 5.0k | 4.9k | 9 |

The cockpit adds 2.0k to 3.0k triangles in the player's car, only while the camera is inside. Its one draw call replaces the glass.

The preset caps the level. On high, opponents drop to medium at 16 m and to low at 55 m; on medium they drop to low at 42 m. The player's car holds each level 1.7 times further, and a 15% margin stops flicker.

Whole frame, six car quick race from a fixed camera beside the grid, every stream on, detailed bodies against the base cars. Shadow and mirror passes are included:

| Preset | Draw calls | Base draw calls | Triangles | Base triangles |
| --- | --- | --- | --- | --- |
| high | 1444 | 1829 | 4.38M | 3.95M |
| medium | 1043 | 1384 | 2.25M | 2.12M |
| low | 321 | 426 | 580k | 563k |

The race moves a little between the two captures, so treat these as single samples. Five rounds of menu to time trial held at 568 geometries, 120 textures and 125 shader programs from the second round on.

## Tests

`tests/fx/cars/cars.test.ts` covers budgets, valid geometry, size against the physics body, parts, hiding and restoring, detail switching, inside cameras, damage, lamps, wheels, the ghost, tags, storage, reapplied library materials and reference counts. It also runs the module next to the real contact shadows, shadow scan, emitter boost and materials pass from the other streams. `tests/fx/cars/layers.test.ts` covers the paint layers, dirt growth, weather, the toggle, restarts, replay wheels and brake lights, and the opacity of the ghost. `tests/fx/cars/materialsAdapter.test.ts` covers the library path and three fallback paths. `tests/fx/cars/carFactory.test.ts` covers the override, that it reaches only the player's car, late registration, failures and what a model is told. `tests/fx/cars/paint.test.ts` covers the standalone paint.

`tests/fx/cars/cockpit.test.ts` draws the driver's view of every car with a small rasterizer (`driverView.ts`) and checks that no road shows between hood and dash, that pillars, header and mirror are in the 16:9 frame, and that the road ahead is clear. It also checks that the shell follows the trailing camera, and that the dusk and night reflection settings stay soft.

Browser tests: `tests/e2e/fx-cars.spec.ts` covers toggles, brake lights, budgets per car and preset, a six car grid, frame health in every hour, weather and seat, GPU memory, storage and unchanged physics. `tests/e2e/fx-cars-layers.spec.ts` covers highlights, flake, dirt, rain, snow, the toggle, memory and the panel. `tests/e2e/fx-cars-swap.spec.ts` puts a stand-in model in layered paint on the road, with and without a node transform, and takes it off again. All use `tests/e2e/fx-probe.ts`.

## Known gaps

- Every level is above its first triangle target for some cars: medium aimed for 8k to 12k and low for 2k to 3k.
- Building all levels of a style takes roughly 0.2 to 0.8 s the first time, during race loading. Later races reuse it.
- On low, grilles and lamps are flat panels and wheel arches look faceted up close.
- The hood camera is fixed close to the cowl, so the shell sinks 13 to 17 cm for that view only. A dark strip of cowl still shows along the bottom.
- Reflections show a generic street fixed to the compass, not the buildings around the car.
- Instruments and the picture in the mirror are fixed and do not follow speed, revs or traffic.
- On low, the hood edge at the base of the windshield looks stepped from the driver's seat.
- In replays, wheel spin, steering and brake lights are worked out from the recorded pose and speed, because replays store no pedals or wheel angles. Locked or spinning wheels do not show.
- Snow and dirt are colour, gloss and shading. They add no thickness to the outline.
- Rain on the inside view is not drawn, because the glass is hidden there.
- On a CPU renderer the large skyline ground plane can cover the road and the bottom of the wheels when the camera is low. Hiding `skyline-surround-ground` clears it. That plane belongs to the skyline stream.
- Tires do not deform, and damage is a scuff on the front corner without dents.
- Frame time was not measured on a real GPU.
