# Downtown Toronto Sky Race

A browser racing game on closed street circuits in downtown Toronto. Stage 5 is the hardening pass: the same cars, circuits, weather, and race rules, with the bugs found in the stress test fixed.

The game runs in the browser. It needs no account, paid service, or runtime key. Stage 1 physics checks still use the proving ground. The game itself opens in Toronto.

## Run

```bash
npm install
npm run dev
```

Open the local Vite URL. For the production build:

```bash
npm run build
npm run preview
```

Then open `http://127.0.0.1:4173/`.

## How to play

The menu chooses the mode, car, circuit, laps, difficulty, weather, and time of day. The car beside the menu is the selected car. Quick race and time trial also show the selected circuit. Free roam opens the downtown streets and turns the circuit, lap, and difficulty choices off.

- Quick race: six cars, a starting grid, a countdown, live positions, and a results screen
- Time trial: one car, lap timing, and a translucent ghost of the saved best lap
- Free roam: open downtown streets with no circuit barriers

Circuits:

- Financial District Loop: Bay Street, Front Street West, York Street, King Street West
- Waterfront Loop: Queens Quay West, York Street, Bremner Boulevard, Lower Simcoe Street
- Old Town Loop: Front Street East, Jarvis Street, King Street East, Church Street

Laps can be set from 1 to 5. Difficulty changes how the AI drives. It does not change the car physics or pull the AI toward the player.

Checkpoints must be taken in order. Skipping a checkpoint or leaving the track invalidates the lap. Leaving the track also adds a 2 s penalty. A reset adds a 3 s penalty. The results screen shows the classified time once and says how many penalty seconds are included.

After a race, Race again starts the same event, Watch replay plays the recorded cars, and Back to menu returns to the menu.

## Controls

Keyboard:

- W or the chosen throttle key: throttle
- S or the chosen brake key: brake
- A D or Left Right: steer
- Space: handbrake
- Q and E: shift down and up in manual
- X: clutch
- R: reverse when nearly stopped
- N: neutral
- G: toggle automatic and manual
- C: cycle chase, hood, cockpit, and bumper cameras
- O: overhead camera
- Backspace: reset to the track, with a 3 s penalty in a race
- Esc: pause, or leave the replay

Gamepad: left stick steers, right trigger is throttle, left trigger is brake, A is handbrake, bumpers shift. Disconnecting the gamepad releases those inputs. Losing window focus or hiding the tab also releases held keys.

Settings can change ABS, traction control, stability control, steering sensitivity, throttle and brake keys, graphics quality, weather, time of day, the realism switches, and the three volume sliders.

## Cars

All cars are fictional. No real manufacturer or sponsor marks are used.

- Harbor GT: rear drive grand tourer
- Lakeshore RS: all wheel drive track coupe
- Queen Compact: front drive hot hatch
- Don Valley V8: rear drive muscle coupe

## Realism

Rain wets the track and then dries after the weather clears. Snow covers the road. Grip, braking, spray, and AI pace change with the surface.

Settings can switch weather effects, tire temperature and wear, fuel burn, drafting, and damage on or off. Those switches apply to the player and to AI cars.

Night and dusk turn on headlights, street lights, and lit windows. The cockpit camera shows a dashboard with speed, RPM, gear, fuel, tire temperature, wear, and damage.

Graphics presets change pixel ratio, shadows, particles, street lights, skid marks, smoke, and spray. Low turns those extras off. Switching between low and the higher presets rebuilds the drawing surface so the race stays visible.

If the browser cannot start WebGL, the page shows a WebGL unavailable message. If storage is blocked, the menu still opens and the race uses in-memory settings.

## Simulation

Physics runs on a fixed 1/120 s step. The Toronto world uses oriented wall segments and a spatial hash. AI cars use that same vehicle simulation, including weather grip, tire state, fuel mass, drafting, and damage.

A headless `RaceSession` can run a full grid without a browser. In the page, `window.__RACE_TEST__` exposes race state, input, stepping, cameras, weather, time of day, and graphics.

## Tests

```bash
npm test
npm run build
npm run test:e2e
npm run measure
npx tsx scripts/measure-realism.ts
```

`npm test` keeps the Stage 1 to Stage 4 checks and adds the hardening checks for classified results, standing order, track limits, replay yaw, and camera follow. The browser tests play the menus, cycle cameras and conditions, and cover the Stage 5 fixes, including chase camera follow, stall catch-up, gamepad disconnect, volume sliders, menu rain and night, and a hidden tab.

The race clock follows real time. After a long frame stall it catches up by at most 1 second. The chase camera stays behind the player car even when frames are slow.

## Credits

Map data (c) OpenStreetMap contributors, ODbL.

See `docs/CREDITS.md`, `docs/QA.md`, `docs/REQUIREMENTS.md`, and `roadmap.md`.
