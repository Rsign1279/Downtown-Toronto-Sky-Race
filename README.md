# Downtown Toronto Sky Race

Stage 2 is a drivable downtown Toronto at real-world scale. Streets, buildings, the harbour, and street names come from a baked OpenStreetMap extract. Three closed street circuits sit on real roads, and free roam covers the same core.

Stage 1 physics still runs on the proving ground in the automated tests. The game itself opens in Toronto.

## Run

```bash
npm install
npm run dev
```

Open the local Vite URL. The production build is `npm run build`, then `npm run preview`.

## Controls

Keyboard:

- W or Up: throttle
- S or Down: brake
- A D or Left Right: steer
- Space: handbrake
- Q and E: shift down and up in manual
- X: clutch
- R: reverse when nearly stopped
- N: neutral
- G: toggle automatic and manual
- 1, 2, 3: toggle ABS, traction control, and stability control
- C: chase or hood camera
- O: overhead camera
- 0: free roam
- 4: Financial District Loop
- 5: Waterfront Loop
- 6: Old Town Loop
- `[` and `]`: previous or next car
- Backspace: reset

Gamepad: left stick steers, right trigger is throttle, left trigger is brake, A is handbrake, bumpers shift.

## City

The playable core covers the waterfront, Financial District, City Hall, and Old Town. The origin is near Union Station. Local +x is east and +z is north, in meters.

Landmarks placed from the baked extract include the CN Tower, Rogers Centre, Union Station, Toronto City Hall, Nathan Phillips Square, the Gooderham Building, the Gardiner Expressway, and Lake Ontario.

Street detail includes lane markings, streetcar tracks on the streetcar streets, sidewalks, curbs, traffic lights, and signs with real street names. Building facades vary by height and use.

Circuits:

- Financial District Loop: Bay Street, Front Street West, York Street, King Street West
- Waterfront Loop: Queens Quay West, York Street, Bremner Boulevard, Lower Simcoe Street
- Old Town Loop: Front Street East, Jarvis Street, King Street East, Church Street

Each circuit stores a racing line and checkpoints for the next stage. Free roam has no circuit barriers. Buildings, the shoreline, and the map edge still collide.

## Cars

All cars are fictional. No real manufacturer or sponsor marks are used.

- Harbor GT: rear drive grand tourer
- Lakeshore RS: all wheel drive track coupe
- Queen Compact: front drive hot hatch
- Don Valley V8: rear drive muscle coupe

## Simulation

Physics runs on a fixed 1/120 s step, independent of render frame rate. The Toronto world uses oriented wall segments and a spatial hash. Ground stays flat, so markings, tracks, and curbs do not upset the car.

A headless `Simulation` can run without a browser. In the page, `window.__RACE_TEST__` exposes state, input, stepping, car selection, teleport, assists, course selection, and camera placement.

## Tests

```bash
npm test
npm run build
npm run test:e2e
npm run measure
```

`npm test` keeps the Stage 1 physics checks and adds landmark, circuit, automated-driver, collision, and render-budget checks. The browser test loads downtown Toronto and drives with real key presses.

## Credits

Map data (c) OpenStreetMap contributors, ODbL.

See `docs/CREDITS.md`, `docs/QA.md`, and `roadmap.md`.
