# Downtown Toronto Sky Race

Stage 3 is a playable race loop on the downtown Toronto streets from Stage 2. The main menu chooses the car, circuit, lap count, and difficulty. Quick race, time trial, and free roam all run from that menu through pause and, for races, a results screen.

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
- C: chase or hood camera
- O: overhead camera
- Backspace: reset to the track, with a 3 s penalty in a race
- Esc: pause

Gamepad: left stick steers, right trigger is throttle, left trigger is brake, A is handbrake, bumpers shift.

Settings cover ABS, traction control, stability control, steer sensitivity, throttle and brake keys, and graphics quality. Settings and best laps are stored in the browser.

## Race rules

Checkpoints must be taken in order. Skipping a checkpoint or leaving the track invalidates the lap. Leaving the track also adds a 2 s penalty. Driving the wrong way shows a warning. The HUD shows speed in km/h, gear, RPM, position, gap, lap, sector times, and a minimap.

## Cars

All cars are fictional. No real manufacturer or sponsor marks are used.

- Harbor GT: rear drive grand tourer
- Lakeshore RS: all wheel drive track coupe
- Queen Compact: front drive hot hatch
- Don Valley V8: rear drive muscle coupe

## Simulation

Physics runs on a fixed 1/120 s step. The Toronto world uses oriented wall segments and a spatial hash. AI cars use that same vehicle simulation.

A headless `RaceSession` can run a full grid without a browser. In the page, `window.__RACE_TEST__` exposes race state, input, stepping, and camera placement.

## Tests

```bash
npm test
npm run build
npm run test:e2e
npm run measure
```

`npm test` keeps the Stage 1 and Stage 2 checks and adds race rules, saved data, ghost replay, and full-grid races. The browser test plays the menus into each mode and reaches the results screen.

## Credits

Map data (c) OpenStreetMap contributors, ODbL.

See `docs/CREDITS.md`, `docs/QA.md`, and `roadmap.md`.
