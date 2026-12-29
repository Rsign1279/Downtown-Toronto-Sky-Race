# Downtown Toronto Sky Race

Stage 1 is a browser racing prototype: a drivable proving ground, four fictional cars, and a deterministic vehicle simulation.

The downtown Toronto circuit, race loop, and later realism work come in later stages. This build is the physics and test foundation those stages sit on.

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
- `[` and `]`: previous or next car
- Backspace: reset

Gamepad: left stick steers, right trigger is throttle, left trigger is brake, A is handbrake, bumpers shift.

## Cars

All cars are fictional. No real manufacturer or sponsor marks are used.

- Harbor GT: rear drive grand tourer
- Lakeshore RS: all wheel drive track coupe
- Queen Compact: front drive hot hatch
- Don Valley V8: rear drive muscle coupe

## Simulation

Physics runs on a fixed 1/120 s step, independent of render frame rate. The model includes per-wheel suspension and anti-roll bars, load transfer, combined tire slip, an engine torque curve, automatic and manual gears plus reverse, a differential, brakes, aero drag and downforce, speed-sensitive steering, surface grip, and wall contact.

A headless `Simulation` can run without a browser. In the page, `window.__RACE_TEST__` exposes state, input, stepping, car selection, teleport, and assists.

## Tests

```bash
npm test
npm run build
npm run test:e2e
npm run measure
```

`npm test` checks class performance ranges, assists, surface grip, weight transfer, manual and reverse, determinism, frame-rate independence, random inputs, wall contact, and flips. The browser test loads the game and drives with real key presses.

## Credits

- Three.js, MIT license, used for rendering
- Vite, Vitest, Playwright, and TypeScript, used for the app and tests
- Car shapes, proving ground, HUD, and favicon are original procedural work for this project

See `docs/QA.md` for measured results and known gaps, and `roadmap.md` for the staged plan.
