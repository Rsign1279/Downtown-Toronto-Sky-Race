# QA log

Stage 5 is the hardening pass. Stage 1 physics checks still run on the proving ground with the realism switches off. Stage 2 city checks, Stage 3 race checks, and Stage 4 realism checks still run.

## How this was tested

- `npm test`: 70 Vitest checks
- `npm run build`: TypeScript and production bundle
- `npm run test:e2e`: 12 Playwright checks in Chrome against the production preview
- Headless stress: 27 full races, a 5 lap snow soak, 40 s of fuzzed input, and 12 pause, resume, and restart cycles
- Browser pass on the production preview at `http://127.0.0.1:4173/`
- Clean install: a fresh copy with no `node_modules`, `dist`, or `.git` ran `npm ci`, `npm test` with 70 passed, and `npm run build`. The clean build wrote the same `index-C55CQLdD.js` script, 1,497,366 bytes.

## Stage 5 bugs found and fixed

- Results added the penalty twice. The classified time already included the penalty, and the screen also printed `+N s`. The results line now shows the classified time once and says the penalty is included.
- Settings checkboxes were rebuilt on click before the change stuck. A click on ABS left it checked. Checkboxes now stay on the value that was clicked and save it.
- A missed keyup or a lost focus left the throttle held. Blur, a hidden tab, and keyup now release the held controls. After a hidden-tab event with W still down, throttle measured 0.
- A missing WebGL context left the page blank and threw. The page now shows `WebGL unavailable`.
- Quit left race audio started. Quit now mutes the race audio.
- Changing the menu car or circuit rebuilt the scene, but the canvas kept the first frame because each rebuild created a new renderer on the same canvas. The menu now keeps one renderer. The selected car and circuit are visible beside the menu.
- The menu camera ignored the car heading, so the circuit preview did not show the car. The camera now sits behind the car.
- Switching graphics from high to low and then starting a race left a black canvas, because the new context could not replace the old one. That switch now replaces the canvas and starts a new renderer. The race view stayed visible.
- Replay yaw interpolated the long way around. It now uses the short turn.
- The replay HUD was rebuilt every frame, so Back to results could not be clicked. The replay clock now updates in place.
- Street lights that left the local set were removed without dispose. They are disposed now.
- Scene rebuilds added a resize listener each time and left old car meshes undisposed. Rebuilds now dispose the old scene and use one resize listener.
- The assists test hook saved the setting without applying it to the live cars. It now updates the session.
- The chase camera moved a fixed fraction each render frame. On this software renderer, frames took about 0.5 s to 1.7 s, so the camera fell behind and the view showed another car or empty road while the HUD still named the player car. Camera follow now uses elapsed time. A browser check requires the chase camera to stay within 3 m of the point 8.2 m behind the player while speed is above 28 km/h. Restoring the old per-frame lerp made that check fail with a 49.7 m error.
- The race loop advanced 1/30 s on each timer tick, even when the tick was late. A 1.2 s main-thread stall advanced race time by only 0.43 s. The loop now advances by elapsed wall time, capped at 1 s. The stall check requires race time to stay within 0.45 s of wall time.
- Gamepad disconnect cleared only the shift flags. Disconnect now releases held controls and ignores a stale pad until it reconnects or disappears. A mock pad throttle went from held to 0 after disconnect.
- Changing graphics quality now rebuilds the view so a low to high switch can replace the drawing surface.
- The menu weather choice updated the saved setting, but rain and snow particles stayed at 0 on the menu. The menu loop now updates weather particles. A browser check requires rain and snow particles above 20 on the menu, and night window glow above 0.5. Forcing the menu particles to stay dry made that check fail.
- The photo-finish test used ids that already sorted in finish order. The ids now sort the other way, and removing classified-time order made that test fail.
- Leaving the track adds a 2 s penalty. A new race test covers that penalty. Disabling the penalty made the test fail.
- A hidden tab now has a browser check that a held throttle returns to 0.

## Mutation checks

- Removing classified-time order from `rankStandings` made both the photo-finish test and the hardening standings test fail.
- Forcing `weatherGrip` to 1 made the rain and snow braking test fail.
- Disabling checkpoint skip invalidation made the skipped-checkpoint test fail.
- Restoring the old chase lerp made the chase camera browser test fail.
- Restoring the fixed 1/30 s race tick made the stall catch-up test fail.

## Stress results

27 of 27 one-lap quick races finished with finite state. The set covered every circuit, dry, rain, and snow, and easy, medium, and hard, while rotating all four cars and day, dusk, and night.

A 5 lap Old Town snow race at dusk finished in 592.3 s of race time. All six cars completed 5 laps.

40 s of fuzzed throttle, brake, steer, handbrake, and shifts stayed finite. Final speed was 2.9 km/h and damage stayed 0.

Twelve pause, resume, and restart cycles left the session finite. The last restart returned the race to countdown.

In the browser, six Escape presses alternated paused and racing. Resize set the canvas to 1440 by 900. Remapping throttle to ArrowUp made W apply 0 throttle and ArrowUp apply full throttle. Turning fuel burn off left fuel at 50.32 kg after 1.5 s of throttle. Free roam disabled the circuit selector.

## Performance on this machine

This VM uses a software renderer. Pixel ratio stayed 1 on every preset because the device pixel ratio is 1. These frame times are not a MacBook Air measurement. The low preset was not consistently faster than medium in this sample.

| Preset | Average frame (ms) | Median (ms) | p95 (ms) | Draw calls | Triangles |
| --- | ---: | ---: | ---: | ---: | ---: |
| Low | 714.3 | 516.7 | 1683.2 | 68 | 640636 |
| Medium | 547.6 | 616.6 | 783.2 | 69 | 640636 |
| High | 761.9 | 783.2 | 1033.4 | 102 | 649250 |

One production load reached the test hook in 6603 ms on this VM. The production script is `dist/assets/index-C55CQLdD.js`, 1,497,366 bytes, and the stylesheet is 2,341 bytes. The build reported the script gzip size as 426.85 kB.

Eight race start and quit cycles kept menu draw calls at 47 and triangles at 636437. Used JS heap samples were 111, 93, 101, 84, 124, 52, 67, and 68 MB.

## Stage 1 physics, still measured on the proving ground

| Car | 0-100 km/h (s) | 100-0 km/h (m) | Top speed (km/h) | Skidpad (g) |
| --- | ---: | ---: | ---: | ---: |
| Harbor GT | 5.375 | 34.67 | 283.46 | 1.037 |
| Lakeshore RS | 3.333 | 32.36 | 319.15 | 1.128 |
| Queen Compact | 7.375 | 42.36 | 254.76 | 0.832 |
| Don Valley V8 | 5.650 | 35.03 | 277.57 | 1.019 |

Those Stage 1 numbers were not remeasured in this stage. The Stage 1 tests still pass. Headless `Simulation` keeps weather, tires, fuel, drafting, and damage off so those benchmarks stay comparable.

## Measured simulation effects

Harbor GT, weather effects on, tire and fuel models off for the weather stops.

| Condition | 100-0 km/h (m) | Grip scale |
| --- | ---: | ---: |
| Dry | 34.68 | 1.000 |
| Rain, wetness 1 | 50.36 | 0.660 |
| Snow, cover 1 | 63.93 | 0.539 |

Rain adds 15.68 m to the stop. Snow adds another 13.57 m. With weather effects switched off, a wet track keeps grip at 1.000 and the stop stays within 1.5 m of dry.

The track wets in rain and dries after the weather returns to dry. Spray at 20 m/s on a fully wet track is 0.636. Spray on a dry track is 0.

| Tire state | 100-0 km/h (m) |
| --- | ---: |
| Warm, 86 C, fresh | 34.68 |
| Cold, 28 C, fresh | 40.05 |
| Warm, 86 C, wear 0.85 | 45.33 |

Cold tires add 5.37 m. Worn tires add 10.65 m. Eight seconds of throttle, steer, and handbrake raise tire temperature by more than 8 C and add measurable wear.

Fuel: Harbor GT starts with 50.2 kg of fuel on top of dry mass. Twelve seconds of full throttle burns 0.992 kg and lowers mass by the same amount. An empty tank holds the car at 0 km/h after 2 s of throttle. With fuel switched off, mass stays constant.

Drafting: after 14 s of full throttle, an undrafted car reaches 184.90 km/h and a car held in a full wake reaches 189.01 km/h. A car beside the leader gets no draft. With drafting switched off, the draft value stays 0.

Damage: 0 to 80 km/h takes 4.208 s on a healthy car and 5.258 s at damage 0.70. A wall hit above 5.5 m/s adds damage. With damage switched off, the same hit leaves damage at 0.

AI cars use the same vehicle model. After 8 s of an Old Town rain race, an AI car has burned fuel, warmed its tires above 30 C, and dropped grip below 0.92. With weather effects off, that AI grip stays more than 0.04 higher. A player car placed 12 m behind an AI car records draft above 0.3. With drafting off, that draft stays 0.

## AI races in weather

Each race is 1 lap, 6 cars, seed 4, medium difficulty, player driven by the hard AI. Average lap is the mean of all six cars.

| Weather | Finished | Average lap (s) | Race time (s) |
| --- | --- | ---: | ---: |
| Dry | yes | 75.60 | 79.04 |
| Rain | yes | 107.18 | 115.87 |
| Snow | yes | 121.45 | 126.26 |

Snow is 45.85 s slower than dry on the average lap. Separate checks finish easy AI races on Old Town Loop in dry, rain, and snow, and on Financial District Loop and Waterfront Loop in rain and snow.

## Time of day, audio, cameras, and quality

Day window glow is 0.04. Night window glow is 0.85. Night also raises street glow and headlight output. The browser check requires a headlight beam above intensity 20 and nearby street lights at night. The menu preview switches to night lighting when Time of day is set to night.

Engine frequency rises with RPM. Engine gain rises with throttle. Engine output is multiplied by the engine volume slider, and a volume of 0 silences it. Tire squeal stays off below the slip threshold. Master, engine, and effects volumes clamp to 0 through 1. The browser check set the sliders to 0.25, 0.15, and 0.05 and read those values back from the audio state and the save.

Cameras cycle through chase, hood, cockpit, and bumper. O switches to overhead. The cockpit shows a dashboard with speed, RPM, gear, fuel, tire temperature, wear, and damage. A finished race can be replayed, and the replay records at least 20 frames.

| Preset | Pixel ratio cap | Shadows | Particles | Street lights | Skid marks |
| --- | ---: | --- | ---: | ---: | ---: |
| Low | 1.00 | off | 0 | 0 | 16 |
| Medium | 1.25 | off | 180 | 3 | 80 |
| High | 1.75 | on | 460 | 6 | 220 |

Low also turns off tire smoke, spray, reflections, and antialias. Switching from low back to high restores the high particle budget. On this VM the measured pixel ratio stayed 1 for every preset.

## Known gaps

- Building shapes follow simplified OSM footprints. Facades are procedural, not surveyed elevations.
- Landmark hero meshes are simplified stand-ins placed at the baked coordinates.
- The ground is flat. The Gardiner is an elevated visual deck, and the circuits stay on surface streets.
- Curbs, markings, and tracks are visual. They do not change ride height.
- There are no pedestrians or spectators yet.
- Circuit driving is closed to traffic, including on streets that are one-way in the source data.
- Cars are procedural low-poly meshes with moving wheels, brake lights, and a damage panel. They are not scanned models.
- Wet reflections are a roughness and metalness change on the road. There is no cubemap or planar reflection pass.
- Shadows run only on the high preset.
- Audio is procedural Web Audio synthesis, not recorded engine samples.
- The cockpit camera hides the cabin and shows the dashboard. It does not model a full interior.
- Replay stores car poses, not the full telemetry stream.
- Tire smoke and skid marks are simple particles and decals.
- After a stall longer than 1 s, the race clock catches up by at most 1 s.
- Turning weather effects off restores dry grip. Rain and snow visuals and rain audio still follow the selected weather.
- Frame time on a MacBook Air was not measured here. This run used a software renderer, and frames stayed well below 60 fps.
- Raw OSM tiles are not in the repository. Rebaking needs those tiles locally.
- The race HUD rebuilds its DOM every frame. That cost is small next to the software renderer on this VM, and it was not reworked in this pass.
