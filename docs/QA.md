# QA log

Stage 4 adds weather, time of day, tire temperature and wear, fuel burn, drafting, damage, audio, cameras, replay, and graphics presets. Stage 1 physics checks still run on the proving ground with the realism switches off. Stage 2 city checks and Stage 3 race checks still run.

## How this was tested

- `npm test`: 65 Vitest checks, 45 from Stages 1 to 3 and 20 for the realism pass
- `npm run build`: TypeScript and production bundle
- `npm run test:e2e`: 2 Playwright checks. The Stage 3 check still plays the menu into free roam, time trial, settings, and a quick race. The Stage 4 check cycles every camera, weather, time of day, and graphics preset, and fails on a console error
- `npx tsx scripts/measure-realism.ts`: braking, tire, fuel, draft, and AI pace numbers below
- Browser pass: menu, settings, chase, hood, cockpit dashboard, bumper, rain, snow, dusk, night, low preset, race pack, and replay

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

Day window glow is 0.04. Night window glow is 0.85. Night also raises street glow and headlight output. The browser check requires a headlight beam above intensity 20 and nearby street lights at night.

Engine frequency rises with RPM. Engine gain rises with throttle. Engine output is multiplied by the engine volume slider, and a volume of 0 silences it. Tire squeal stays off below the slip threshold. Master, engine, and effects volumes clamp to 0 through 1.

Cameras cycle through chase, hood, cockpit, and bumper. The cockpit shows a dashboard with speed, RPM, gear, fuel, tire temperature, wear, and damage. A finished race can be replayed, and the replay records at least 20 frames.

| Preset | Pixel ratio cap | Shadows | Particles | Street lights | Skid marks |
| --- | ---: | --- | ---: | ---: | ---: |
| Low | 1.00 | off | 0 | 0 | 16 |
| Medium | 1.25 | off | 180 | 3 | 80 |
| High | 1.75 | on | 460 | 6 | 220 |

Low also turns off tire smoke, spray, reflections, and antialias. Switching from low back to high restores the high particle budget.

## Browser

The realism Playwright check opens free roam, starts audio, cycles chase, hood, cockpit, and bumper, switches dry, rain, and snow, switches day, dusk, and night, and switches low, medium, and high. Rain and snow must show more than 20 weather particles. Night must light windows, headlights, and nearby street lights. The check then opens the replay screen and requires no page or console errors.

A separate capture drove the car for screenshots in those conditions and recorded a short Old Town race and replay.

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
- This run measured the game on a software renderer. Frame time on a MacBook Air was not measured here.
- Raw OSM tiles are not in the repository. Rebaking needs those tiles locally.
