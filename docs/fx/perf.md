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
