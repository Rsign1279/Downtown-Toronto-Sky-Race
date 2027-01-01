# Chase view performance budget

Run `npm run perf` after `npm ci`. The script builds the production bundle and starts a private Vite preview on a free port. It uses installed Chrome locally or Playwright Chromium with `CI=true` after `npx playwright install chromium`. Both use ANGLE SwiftShader.

A fresh browser profile starts a Financial Loop time trial at 1280 by 720, high quality, daytime, dry weather. The car stays on the grid with the chase camera active. Dressing, skyline, lighting, materials, post-processing and crowd use their enabled defaults. Flyover stays off to preserve the camera.

The script checks `window.__fx` and samples `window.__RACE_TEST__.renderStats()`. Each new stats object represents a completed scene presentation, including lighting and post-processing passes. Software rendering rests for one animation callback between presentations. Counting only new objects keeps that rest in the frame interval. Six renders warm up the scene, then 20 intervals supply the median and nearest-rank p95. Counts are maxima over the same 20 frames.

## Local baseline

Chrome 157 on a shared eight-vCPU Intel Xeon Linux workspace with the browser suite running concurrently gave these results.

| Metric | Run 1 | Run 2 | Limit |
| --- | ---: | ---: | ---: |
| Median frame interval (ms) | 727.35 | 791.15 | 1,200 |
| p95 interval (ms) | 1,275.6 | 1,347.7 | Report only |
| Draw calls | 1,261 | 1,261 | 1,450 |
| Triangles | 3,004,502 | 3,004,502 | 3,450,000 |

The crowd contributed 314 spectators and 334 pedestrians in three instanced draws with 90,720 triangles per scene pass. The whole-frame budgets allow about 15% growth in geometry and calls and 52% over the slower median for CPU scheduling variability. The script exits unsuccessfully on invalid or excessive values. Compare timing on similar software renderers. Hardware GPUs use different render scales and effects, so these times cannot predict player frame rates.

## Round 2 feature measurements

Keep running `npm run perf` as the whole-scene gate. It retains the limits above. After a production build, run the additional browser checks from the repository root.

```sh
node scripts/perf-features.mjs
node scripts/perf-features.mjs --scenario all --feature none --quality all
node scripts/perf-features.mjs --scenario rain,snow --feature crowd.enabled,postfx.bloom
node scripts/perf-features.mjs --native --quality high --scenario drive
```

- The default sweep uses stationary high quality and all discovered boolean switches. Each row includes off, on, and on minus off. JSON lines precede a summary table. Errors and budget overruns produce a nonzero exit after reporting. Use `--feature none` for baseline measurements only.
- Select one or more comma-separated values or `all`. Quality accepts `low,medium,high`. Scenarios are `stationary` (grid), `drive` (dry day), `rain`, `snow` (both daytime), `night` and `dusk` (both dry). Moving runs use the AI driver and check race settings, speed and displacement. In this runner only, the simulation advances four physics ticks per presentation (1/30 s). Frame intervals still use real elapsed time. The runner rejects moving pairs with different median speeds or displacement. Baseline-only runs report measurements without enforcing incremental limits.
- Each trial normally starts a fresh browser context to isolate storage and renderer caches. Use `--reuse` for a faster diagnostic sweep with shared caches. Counts for textures and shader programs reflect resident Three.js resources, including cached assets. A zero change can mean the asset stays allocated when hidden. Use fresh contexts for acceptance. By default, `--warmup 6` presentations precede `--samples 20` measured intervals. Shorter runs are useful for smoke checks.
- The default browser uses SwiftShader. `--native` leaves graphics backend selection to Chrome. Verify hardware acceleration on the target laptop before interpreting results. The runner requests WebGL developer extensions and opts into timer queries before navigation. Queries span lighting prepasses through the final scene or post-processing draw. They exclude DOM, simulation and the software readback. GPU milliseconds are the median of valid samples attributed to their submitting frames. Disjoint or unavailable results are discarded. If either side has no valid samples, the GPU delta is null and the interval budget still applies. SwiftShader query times describe software execution only. The JSON output includes the WebGL renderer and extension support. Built-in GPU targets apply only with `--native` when the renderer is identifiable and does not report SwiftShader, llvmpipe or softpipe. An explicit custom GPU limit applies on either backend.

### Incremental budgets

The following are proposed integration limits per new boolean toggle at every preset. The original 23 switches are calibration controls. They report all deltas and enforce only explicit overrides. The original whole-scene check remains independent. No round 2 visual switch has merged at the initial baseline 17c25ea. The explicit IDs below reserve budgets for planned or in-progress controls. Every other new ID automatically uses the shared row until given its own entry in `scripts/perf-budgets.json`.

| Toggle | Median interval ms | GPU ms | Calls | Triangles | Textures | Programs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Each unlisted toggle, including dressing and crowd additions | 100 | 1.0 | 30 | 75,000 | 8 | 6 |
| surfaces.noise | 100 | 0.5 | 4 | 10,000 | 4 | 4 |
| cars.bodies | 100 | 1.0 | 30 | 75,000 | 8 | 6 |
| cars.reflections | 100 | 0.8 | 6 | 10,000 | 3 | 3 |
| cars.contactShadow | 100 | 0.3 | 6 | 500 | 2 | 2 |
| streetlamps.fixtures | 100 | 0.6 | 12 | 50,000 | 4 | 3 |
| streetlamps.glow | 100 | 0.5 | 6 | 10,000 | 2 | 2 |
| postfx.motionBlur | 100 | 0.8 | 3 | 6 | 3 | 3 |
| postfx.ssr | 100 | 2.0 | 6 | 12 | 6 | 6 |
| postfx.filmGrade | 100 | 0.3 | 1 | 2 | 3 | 1 |

These targets allocate a fraction of the available frame headroom per feature. Their sum can exceed the remaining capacity, so the combined build must still pass the whole-scene gate. A custom `--budgets path.json` supplies partial overrides by metric. File-wide `*` overrides apply first, followed by exact `lane.id` overrides. Limits must be finite and nonnegative. Equality passes. Run `node scripts/check-perf-budget.mjs` after building to exercise a zero-call crowd limit. The check requires both exit status 1 and a positive draw-call overrun for the intended feature. A browser failure alone fails the check.
