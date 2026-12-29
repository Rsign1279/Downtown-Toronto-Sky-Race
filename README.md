# Downtown Toronto Sky Race

Stage 4 is the realism pass on the downtown Toronto street circuits. Weather, time of day, tires, fuel, drafting, damage, audio, cameras, and graphics presets all run in the browser.

Stage 1 physics still runs on the proving ground in the automated tests. The game itself opens in Toronto.

## Run

```bash
npm install
npm run dev
```

Open the local Vite URL. The production build is `npm run build`, then `npm run preview`.

## Modes

- Quick race: six cars, starting grid, countdown, live positions, and a results screen
- Time trial: one car, lap timing, and a translucent ghost of the saved best lap
- Free roam: open downtown streets with no circuit barriers

Circuits:

- Financial District Loop: Bay Street, Front Street West, York Street, King Street West
- Waterfront Loop: Queens Quay West, York Street, Bremner Boulevard, Lower Simcoe Street
- Old Town Loop: Front Street East, Jarvis Street, King Street East, Church Street

Laps can be set from 1 to 5. Difficulty changes how the AI drives. It does not change the car physics or pull the AI toward the player.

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
- Esc: pause

Gamepad: left stick steers, right trigger is throttle, left trigger is brake, A is handbrake, bumpers shift.

## Realism

The menu chooses dry, rain, or snow, and day, dusk, or night. Rain wets the track and then dries after the weather clears. Snow covers the road. Grip, braking, spray, and AI pace all change with the surface.

Settings can switch weather effects, tire temperature and wear, fuel burn, drafting, and damage on or off. Those switches apply to the player and to AI cars. Volume sliders cover master, engine, and effects.

Night and dusk turn on headlights, street lights, and lit windows. The cockpit camera shows a dashboard with speed, RPM, gear, fuel, tire temperature, wear, and damage. After a race, Watch replay plays the recorded cars back.

Graphics presets change pixel ratio, shadows, particles, street lights, skid marks, smoke, and spray. Low turns those extras off.

## Race rules

Checkpoints must be taken in order. Skipping a checkpoint or leaving the track invalidates the lap. Leaving the track also adds a 2 s penalty. Driving the wrong way shows a warning. The HUD shows speed in km/h, gear, RPM, position, gap, lap, sector times, weather, and a minimap.

## Cars

All cars are fictional. No real manufacturer or sponsor marks are used.

- Harbor GT: rear drive grand tourer
- Lakeshore RS: all wheel drive track coupe
- Queen Compact: front drive hot hatch
- Don Valley V8: rear drive muscle coupe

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

`npm test` keeps the Stage 1, Stage 2, and Stage 3 checks and adds weather, tires, fuel, drafting, damage, lighting, audio, quality budgets, and AI races in rain and snow. The browser tests play the menus and cycle every camera, weather, time of day, and graphics preset.

## Credits

Map data (c) OpenStreetMap contributors, ODbL.

See `docs/CREDITS.md`, `docs/QA.md`, and `roadmap.md`.
