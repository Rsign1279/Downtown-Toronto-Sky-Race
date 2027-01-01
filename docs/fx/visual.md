# Visual regression

The visual workflow runs each Monday at 06:17 UTC, on manual dispatch and on pull requests changing the capture tools, workflow or goldens. The existing CI workflow is independent. No game settings or rendering code change.

## Run locally

Use Node 24 and the lockfile version of Playwright on Linux. The capture script starts a private Vite preview and one Chromium instance with ANGLE SwiftShader. It always uses the Playwright Chromium channel, including outside CI.

```sh
npm ci
npx playwright install --with-deps chromium
npm test -- tests/fx/visual
npm run build
node scripts/visual-regression.mjs
```

Inspect the game captures under `test-results/visual/`. A mismatch adds `expected-` and `diff-` files beside the actual PNG. Red marks changed pixels. The workflow uploads this directory as `visual-comparison` for seven days, including on comparison failure.

Review intentional changes before running `node scripts/visual-regression.mjs --update`. Inspect the resulting pairs under `tests/visual/goldens/` and run the comparison again. Only commit game captures. The optional `--proof` command uses local ffmpeg to encode four seconds of a driving time trial at 30 fps, with the crowd enabled halfway through. Its frames and MP4 stay in `test-results/visual-proof/`.

## Coverage and limits

The shot list must match the boolean switches discovered on `window.__fx`. Add a shot whenever a new switch lands. The legacy dressing panel, crowd API and skyline flyover have separate adapters. Preset selectors are outside this boolean inventory.

The Financial Loop time trial uses high quality, daytime, dry weather and the chase camera unless a shot specifies its own pose or conditions. Viewpoint and flyover switches change the camera by design. The browser holds simulation time fixed, seeds randomness and waits for completed presentations. Capturing the game canvas directly excludes the HUD and settings panels. Cinematic depth of field makes focus changes easier to see. Grading is tested separately so auto exposure cannot carry over between views.

The comparison decodes PNGs with the codec bundled inside Playwright. Recheck that internal import when upgrading Playwright. A pixel counts when any channel changes by more than 8 out of 255. More than 0.1% changed pixels or any resize fails. The same threshold must distinguish off from on before updating goldens. At 480 by 270 that means 130 changed pixels. This check covers selected views on the software renderer. It does not measure frame rate, animation smoothness or hardware GPU output.
