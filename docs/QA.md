# QA log

Stage 1 covers the proving ground, vehicle physics, input, and the automated harness. Downtown streets, racing, and later realism systems are not in this build.

## How this was tested

- `npm test`: 16 Vitest checks
- `npm run build`: TypeScript and production bundle
- `npm run test:e2e`: 1 Playwright check that loads the page and drives with real key presses
- `npm run measure`: 0-100 km/h, 100-0 km/h braking distance, top speed, and skidpad lateral g

## Measured car performance

| Car | 0-100 km/h (s) | 100-0 km/h (m) | Top speed (km/h) | Skidpad (g) |
| --- | ---: | ---: | ---: | ---: |
| Harbor GT | 5.375 | 34.67 | 283.46 | 1.037 |
| Lakeshore RS | 3.333 | 32.36 | 319.15 | 1.128 |
| Queen Compact | 7.375 | 42.36 | 254.76 | 0.832 |
| Don Valley V8 | 5.650 | 35.03 | 277.57 | 1.019 |

Class ranges used by the tests:

| Car | 0-100 km/h | Braking | Top speed | Skidpad |
| --- | --- | --- | --- | --- |
| Harbor GT | 3.6-5.4 s | 32-46 m | 250-310 km/h | 0.9-1.2 g |
| Lakeshore RS | 2.8-4.2 s | 28-40 m | 270-330 km/h | 1.1-1.45 g |
| Queen Compact | 5.4-7.8 s | 34-50 m | 210-255 km/h | 0.82-1.12 g |
| Don Valley V8 | 3.8-5.8 s | 34-50 m | 240-300 km/h | 0.82-1.15 g |

Queen Compact top speed and skidpad sit close to the edge of those ranges.

## Assists, grip, and load transfer

Harbor GT stop from a long full-throttle run, stability control off:

- ABS on: 95.61 m, 15 locked-wheel samples
- ABS off: 132.27 m, 658 locked-wheel samples

Harbor GT mean driven-wheel slip over the first second of a hard launch:

- Traction control on: 0.148
- Traction control off: 0.724

Don Valley V8 peak yaw rate after a sudden steer near 90 km/h:

- Stability control on: 0.243 rad/s
- Stability control off: 0.512 rad/s

Queen Compact mean braking force with assists off:

- Dry asphalt: 8754 N
- Ice: 1611 N

The weight-transfer test checks that acceleration unloads the front axle and braking loads the front axle more than the rear.

A Harbor GT coast test accelerates past 60 km/h, lifts off for 6 seconds, and requires the speed to fall by more than 12 km/h. The measured drop was 14.15 km/h, from 76.41 to 62.26 km/h.

## Stability

- Same inputs and seed repeat the same position, speed, yaw rate, and rpm.
- A 2 s drive advanced at 30 Hz and 60 Hz stays within 1.5 km/h and 1.2 m.
- Random inputs at uneven frame times stay finite and under 420 km/h.
- A high-speed hit into the crash barrier does not pass z = 112.
- A forced flip stays finite, under 40 m of height, and under 420 km/h.

## Browser

The Playwright test loads the proving ground, confirms Harbor GT, holds W until speed rises, holds A until the car steers, and fails on console or page errors.

A separate browser pass held W, steered with A, switched to the hood camera, changed cars, and reset. After 2 seconds of throttle the Harbor GT reached about 39 km/h. Backspace returned the car to the spawn point. If the throttle is still held, the car starts moving again, which is expected. Chase and hood cameras were checked on all four cars. No console errors or warnings were recorded in that pass.

## Known gaps

- Cars are stylized procedural bodies, not detailed production models.
- The world is a flat proving ground. Downtown Toronto streets are stage 2.
- There is no race loop, AI, damage, weather, or audio yet.
- Gamepad support is implemented from the standard mapping and was not exercised on a physical controller in this run.
- Queen Compact is close to its top-speed and skidpad limits.
- The production JavaScript chunk is about 580 kB because Three.js is bundled with the game.
