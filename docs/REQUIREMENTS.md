# Requirements matrix

Stage 5 audit of the Stage 1 to Stage 4 requirements. Each item is pass, partial, or fail, with the evidence used.

## Standing rules

| Requirement | Status | Evidence |
| --- | --- | --- |
| Browser game, no paid service or runtime key | pass | Production preview opens the menu with no network key. `npm run build` emits a static bundle. |
| Original or licensed assets, no real car or sponsor marks | pass | Cars are fictional. Credits list Three.js, Vite, and OpenStreetMap. |
| Closed street circuits | pass | City tests keep three closed circuits. Barriers stop a fast car. |
| Spectators and pedestrians stay behind barriers | pass | Instanced fans and sidewalk pedestrians stay outside roads, circuit barriers and chase corridors. See `tests/fx/crowd`, `window.__fx.crowd.stats()` and `window.__fx.crowd.setEnabled(false)` (saved as `toronto-fx-crowd`). |
| Tests fail if the feature breaks | pass | Mutation checks caught weather grip, checkpoint skips, classified-time order, the 2 s track-limit penalty, menu rain particles, chase camera lag, and stall catch-up. |
| Full suite, production build, and a real browser before the stage ends | pass | `npm test` 70 passed. `npm run build` succeeded. `npm run test:e2e` 12 passed in Chrome. |
| QA log | pass | `docs/QA.md` |
| Do not publish until asked | pass | The production preview is local. Nothing was published. |

## Stage 1

| Requirement | Status | Evidence |
| --- | --- | --- |
| Fixed-step vehicle physics in SI units | pass | `SIM_DT` is 1/120. Determinism and 30 Hz versus 60 Hz checks pass. |
| Four cars with distinct performance | pass | Performance tests keep each car inside its class range. |
| ABS, traction control, and stability control | pass | Dynamics tests measure shorter stops, less wheelspin, and lower yaw rate. |
| Surfaces change grip | pass | Ice braking is weaker than dry asphalt. |
| Load transfer, coasting, manual shift, and reverse | pass | Dynamics tests cover those cases. |
| Finite state under abuse | pass | Stability tests cover random input, wall tunneling, and flips. Stage 5 fuzz stayed finite for 40 s. |

## Stage 2

| Requirement | Status | Evidence |
| --- | --- | --- |
| Downtown world from baked OpenStreetMap data | pass | City tests check landmarks, shoreline, Gardiner, and street names. |
| Landmark positions and distances | pass | Independent coordinate checks pass within 40 m and 25 m. |
| Three circuits on real streets | pass | Circuit tests and automated drivers complete each loop. |
| Collision with barriers, buildings, shoreline, and map edge | pass | City collision abuse test passes. |
| Render budget | pass | City render budget test passes. |

## Stage 3

| Requirement | Status | Evidence |
| --- | --- | --- |
| Quick race, time trial, and free roam | pass | Browser drive test plays each mode and returns to the menu. |
| Grid, countdown, checkpoints, wrong way, reset penalty | pass | Race rule tests pass, including the 2 s track-limit penalty. |
| AI opponents and difficulty | pass | Full-grid races finish on each circuit and difficulty. Hard AI is faster than easy AI. |
| Ghost lap and saved best lap | pass | Time trial ghost test passes. Corrupt saves fall back to defaults. |
| Menus, HUD, pause, and results | pass | Drive test and hardening tests cover menu, pause, results, and replay return. |
| Results show the classified time once | pass | Browser check requires `includes 3 s penalty` and rejects a second `+3 s`. |

## Stage 4

| Requirement | Status | Evidence |
| --- | --- | --- |
| Rain and snow change grip and braking | pass | Realism tests measure longer stops. Turning weather effects off restores dry braking. Forcing grip to 1 made the braking test fail. |
| Track wetness and drying | pass | Wetness test passes. |
| Tire temperature and wear | pass | Cold and worn tires lengthen the stop. |
| Fuel burn and empty tank | pass | Fuel test passes. Browser check with fuel burn off left fuel at 50.32 kg. |
| Drafting | pass | Wake test passes. |
| Damage | pass | Damage slows the car unless the switch is off. |
| Day, dusk, and night lighting | pass | Lighting test and browser night check pass. The menu night check requires window glow above 0.5. Rain and snow on the menu require more than 20 particles. |
| Procedural audio and volume sliders | pass | Audio unit test covers pitch, load, and volume. Browser check reads master 0.25, engine 0.15, effects 0.05 after the sliders move. |
| Chase, hood, cockpit, bumper, and overhead cameras | pass | Browser cycle returned hood, cockpit, bumper, chase, overhead. Chase follow check keeps the camera behind the player car. |
| Replay | pass | Replay opens and Back to results works. Yaw interpolation uses the short turn. |
| Quality presets | pass | Low, medium, and high change the measured budgets. Starting after a switch to low still draws the race. |

## Stage 5 hardening

| Requirement | Status | Evidence |
| --- | --- | --- |
| Menu car and circuit preview match the selection | pass | Browser pixels: Queen Compact adds yellow, Don Valley V8 adds green, and Waterfront Loop changes the street view. Fresh screenshots show Harbor GT and Queen Compact on the chosen circuits. |
| Settings checkboxes stick and save | pass | ABS click leaves the box unchecked and saves `abs: false`. Traction control, fuel, throttle key, and steer sensitivity also saved. |
| Held keys release on focus loss | pass | After blur, throttle is 0. The hidden-tab browser check requires throttle to return to 0 while W is still held. |
| Gamepad disconnect releases throttle | pass | Mock pad throttle went from held to 0 after disconnect, including when the mock pad stayed listed. |
| Missing WebGL shows a message | pass | Browser test sees `WebGL unavailable` and no page error. |
| Blocked storage still opens the menu | pass | Browser test passes. |
| Quit silences race audio | pass | After quit, `audio().muted` is true. |
| Chase camera stays behind the player | pass | While speed was above 28 km/h, the camera stayed within 3 m of the chase point. The old per-frame lerp failed the same check by 49.7 m. |
| Race clock survives a long frame stall | pass | After a 1.2 s stall, race time stayed within 0.45 s of wall time. The old fixed tick advanced only 0.43 s while 1.78 s of wall time passed. |
| Repeated race restarts do not grow draw calls | pass | Eight start and quit cycles stayed at 47 calls and 636437 triangles. Heap moved between 52 MB and 124 MB and did not climb steadily. |
| Production build from a clean install | pass | Fresh copy, `npm ci`, 70 tests passed, and `npm run build` wrote `index-C55CQLdD.js`. |
| Menu weather preview shows rain and snow | pass | After rain or snow is selected on the menu, particle count is above 20. Night also raises window glow above 0.5. |
| Smooth play on an ordinary laptop | partial | This VM is software rendered. Measured frames were about 0.5 s to 1.7 s. A MacBook Air frame time was not measured. |
