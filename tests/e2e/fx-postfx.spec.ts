import { expect, test, type Page } from "@playwright/test";

async function canvasStats(page: Page): Promise<{
  mean: number;
  variance: number;
  black: number;
  blown: number;
  samples: number;
}> {
  const shot = await page.locator("#view").screenshot();
  return page.evaluate(async (encoded) => {
    const image = new Image();
    image.src = `data:image/png;base64,${encoded}`;
    await image.decode();
    const copy = document.createElement("canvas");
    copy.width = 160;
    copy.height = 90;
    const ctx = copy.getContext("2d");
    if (!ctx) throw new Error("Missing 2d context");
    ctx.drawImage(image, 0, 0, copy.width, copy.height);
    const pixels = ctx.getImageData(0, 0, copy.width, copy.height).data;
    let sum = 0;
    let sumSq = 0;
    let black = 0;
    let blown = 0;
    const samples = pixels.length / 4;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i] ?? 0;
      const g = pixels[i + 1] ?? 0;
      const b = pixels[i + 2] ?? 0;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sum += luma;
      sumSq += luma * luma;
      if (luma < 3) black += 1;
      if (r > 252 && g > 252 && b > 252) blown += 1;
    }
    const mean = sum / samples;
    return { mean, variance: sumSq / samples - mean * mean, black, blown, samples };
  }, shot.toString("base64"));
}

test("postfx pipeline stays finite across time, weather, cameras, and toggles", async ({ page }) => {
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await page.waitForFunction(() => Boolean((window as unknown as { __fx?: { postfx?: unknown } }).__fx?.postfx));
  await page.getByRole("button", { name: "Free roam" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.locator(".street")).toBeVisible();
  await page.waitForTimeout(400);

  const first = await canvasStats(page);
  expect(first.mean).toBeGreaterThan(8);
  expect(first.black / first.samples).toBeLessThan(0.92);
  expect(first.blown / first.samples).toBeLessThan(0.35);

  for (const time of ["day", "dusk", "night"] as const) {
    await page.evaluate((value) => window.__RACE_TEST__!.setTimeOfDay(value), time);
    await page.waitForFunction((value) => window.__RACE_TEST__!.atmosphere()?.timeOfDay === value, time);
    await page.waitForTimeout(200);
    const stats = await canvasStats(page);
    expect(stats.mean).toBeGreaterThan(4);
    expect(stats.variance).toBeGreaterThan(4);
  }

  for (const weather of ["dry", "rain", "snow"] as const) {
    await page.evaluate((value) => window.__RACE_TEST__!.setWeather(value), weather);
    await page.waitForFunction((value) => window.__RACE_TEST__!.getRace()?.weather === value, weather);
    await page.waitForTimeout(160);
    const stats = await canvasStats(page);
    expect(stats.mean).toBeGreaterThan(4);
  }

  await page.evaluate(() => window.__RACE_TEST__!.setCamera("hood"));
  await page.waitForTimeout(120);
  expect((await canvasStats(page)).mean).toBeGreaterThan(4);
  await page.evaluate(() => window.__RACE_TEST__!.setCamera("chase"));

  await page.evaluate(() => window.__RACE_TEST__!.setTimeOfDay("night"));
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    (window as unknown as { __fx: { postfx: { setEnabled(id: string, on: boolean): void } } }).__fx.postfx.setEnabled("bloom", true);
  });
  await page.waitForTimeout(200);
  const bloomOn = await canvasStats(page);
  await page.evaluate(() => {
    (window as unknown as { __fx: { postfx: { setEnabled(id: string, on: boolean): void } } }).__fx.postfx.setEnabled("bloom", false);
  });
  await page.waitForTimeout(200);
  const bloomOff = await canvasStats(page);
  expect(Math.abs(bloomOn.mean - bloomOff.mean) + Math.abs(bloomOn.variance - bloomOff.variance)).toBeGreaterThan(0.4);

  await page.evaluate(() => {
    const fx = (window as unknown as { __fx: { postfx: { setEnabled(id: string, on: boolean): void; setLook(look: string): void; setDofMode(mode: string): void } } }).__fx.postfx;
    fx.setEnabled("bloom", true);
    fx.setLook("vivid");
    fx.setDofMode("cinematic");
    fx.setEnabled("volumetrics", false);
    fx.setEnabled("volumetrics", true);
    fx.setEnabled("grading", false);
    fx.setEnabled("grading", true);
    fx.setEnabled("dof", false);
    fx.setEnabled("dof", true);
  });

  await page.evaluate(() => window.__RACE_TEST__!.setGraphics("medium"));
  await page.waitForFunction(() => window.__RACE_TEST__!.graphics().quality === "medium");
  await page.waitForTimeout(250);
  expect((await canvasStats(page)).mean).toBeGreaterThan(4);
  await page.evaluate(() => window.__RACE_TEST__!.setGraphics("high"));
  await page.waitForFunction(() => window.__RACE_TEST__!.graphics().quality === "high");
  await page.waitForTimeout(400);
  expect((await canvasStats(page)).mean).toBeGreaterThan(4);

  await page.setViewportSize({ width: 1100, height: 720 });
  await page.waitForTimeout(250);
  expect((await canvasStats(page)).mean).toBeGreaterThan(4);

  await page.waitForTimeout(300);
  const fxStats = await page.evaluate(() => {
    return (window as unknown as { __fx: { postfx: { stats(): { hdr: boolean; lastFrameMs: number; bloomMips: number; exposure: number } } } }).__fx.postfx.stats();
  });
  expect(fxStats.hdr).toBe(true);
  expect(fxStats.bloomMips).toBeGreaterThan(2);
  expect(fxStats.exposure).toBeGreaterThan(0.4);
  expect(fxStats.exposure).toBeLessThan(2);
  expect(fxStats.lastFrameMs).toBeGreaterThan(0);
  expect(fxStats.lastFrameMs).toBeLessThan(80);

  await expect(page.getByTestId("postfx-panel")).toBeVisible();
  await expect(page.locator(".street")).toBeVisible();
  expect(errors).toEqual([]);
});

test("replay and menu keep the HUD readable with depth of field available", async ({ page }) => {
  test.setTimeout(180000);
  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await expect(page.getByTestId("main-menu")).toBeVisible();
  const menu = await canvasStats(page);
  expect(menu.mean).toBeGreaterThan(6);

  await page.getByRole("button", { name: "Time trial" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await page.evaluate(() => window.__RACE_TEST__!.drivePlayer(true));
  await page.evaluate(() => window.__RACE_TEST__!.advanceRace(8));
  await page.evaluate(() => window.__RACE_TEST__!.startReplay());
  await page.waitForTimeout(300);
  await expect(page.getByTestId("replay-screen")).toBeVisible();
  const replay = await canvasStats(page);
  expect(replay.mean).toBeGreaterThan(4);
  const focus = await page.evaluate(() => {
    return (window as unknown as { __fx: { postfx: { stats(): { focusDistance: number; dof: boolean } } } }).__fx.postfx.stats();
  });
  expect(focus.dof).toBe(true);
  expect(focus.focusDistance).toBeGreaterThan(1);
  expect(focus.focusDistance).toBeLessThan(80);
});

test("motion blur softens roadside detail at speed and preserves the chase car", async ({ page }) => {
  test.setTimeout(300000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  // Match the software renderer's native width to measure edges before upscaling.
  await page.setViewportSize({ width: 400, height: 240 });
  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready);
  const result = await page.evaluate(() => {
    const race = window.__RACE_TEST__!;
    const gl = document.querySelector<HTMLCanvasElement>("#view")!.getContext("webgl2")!;
    const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
    const fx = (window as unknown as { __fx: { postfx: {
      module: import("../../src/fx/postfx").PostfxModule;
    } } }).__fx.postfx.module;

    race.start("free-roam");
    race.setCamera("chase");
    race.setInput({ throttle: 1 });
    fx.setEnabled("grading", false); // Keep auto exposure fixed between draws.

    // Byte readbacks silently clamp NaNs. Inspect both floating-point draws
    // while their HDR framebuffers are still bound, before tone mapping.
    let hdrChecks = 0;
    const draw = gl.drawElements.bind(gl);
    gl.drawElements = (mode, count, type, offset) => {
      draw(mode, count, type, offset);
      if (count !== 6) return;
      const program = gl.getParameter(gl.CURRENT_PROGRAM);
      if (!program || !gl.getUniformLocation(program, "reprojection")) return;
      const viewport = gl.getParameter(gl.VIEWPORT);
      const values = new Float32Array(viewport[2] * viewport[3] * 4);
      gl.readPixels(0, 0, viewport[2], viewport[3], gl.RGBA, gl.FLOAT, values);
      if (!values.every(Number.isFinite)) throw new Error("Non-finite HDR motion blur output");
      hdrChecks++;
    };

    function read() {
      const pixels = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw new Error("WebGL readback failed");
      const stats = fx.stats();
      if (Object.values(stats).some((n) => typeof n === "number" && !Number.isFinite(n))) {
        throw new Error("Non-finite postfx stats");
      }
      let dark = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i]! + pixels[i + 1]! + pixels[i + 2]! < 9) dark++;
      }
      if (dark > width * height * 0.9) throw new Error("Black chase frame");
      return pixels;
    }

    function difference(a: Uint8Array, b: Uint8Array) {
      let sum = 0;
      for (let i = 0; i < a.length; i++) {
        if (i % 4 !== 3) sum += Math.abs(a[i]! - b[i]!);
      }
      return sum / (width * height * 3);
    }

    // GL rows start at the bottom. Project chase translation into the camera
    // basis to measure detail perpendicular to radial motion on both sides.
    function gradients(pixels: Uint8Array, focusX: number, focusY: number) {
      let perpendicular = 0;
      let roadX = 0;
      let roadY = 0;
      let car = 0;
      function luma(i: number) {
        return 0.2126 * pixels[i]! + 0.7152 * pixels[i + 1]! + 0.0722 * pixels[i + 2]!;
      }
      for (let y = 1; y < height; y++) {
        for (let x = 1; x < width; x++) {
          const u = Math.abs(x / width - 0.5);
          const v = y / height;
          const i = (y * width + x) * 4;
          const dx = luma(i) - luma(i - 4);
          const dy = luma(i) - luma(i - width * 4);
          if (u > 0.3 && v > 0.22 && v < 0.64) {
            roadX += dx * dx;
            roadY += dy * dy;
            const rx = x - focusX;
            const ry = y - focusY;
            perpendicular += (rx * dy - ry * dx) ** 2 / (rx * rx + ry * ry);
          }
          if (u < 0.1 && v > 0.2 && v < 0.45) {
            car += dx * dx + dy * dy;
          }
        }
      }
      return { roadX, roadY, perpendicular, car };
    }

    function compare() {
      fx.setEnabled("motionBlur", false);
      race.advanceRace(0);
      const previous = race.cameraPose();
      race.advanceRace(1 / 60);
      const current = race.cameraPose();
      const state = race.getState();
      const baseline = read();
      const dx = (state.position.x - current.x) / 8.2;
      const dz = (state.position.z - current.z) / 8.2;
      const tx = current.x - previous.x;
      const ty = current.y - previous.y;
      const tz = current.z - previous.z;
      const pitch = Math.atan2(2.1, 15.2);
      const forward = dx * tx + dz * tz;
      const depth = Math.cos(pitch) * forward - Math.sin(pitch) * ty;
      const scale = height / (2 * Math.tan(31 * Math.PI / 180) * depth);
      const focusX = width / 2 + scale * (dx * tz - dz * tx);
      const focusY = height / 2 + scale * (Math.sin(pitch) * forward + Math.cos(pitch) * ty);
      // Repeat the same camera movement on a frozen scene so toggling off
      // cannot pass just because the camera stopped or the car moved.
      function render(enabled: boolean) {
        fx.setEnabled("motionBlur", enabled);
        for (const pose of [previous, current]) {
          race.lookAt(pose.x, pose.y, pose.z, pose.x + dx * 15.2, pose.y - 2.1, pose.z + dz * 15.2);
          fx.render();
        }
        return read();
      }
      const blurred = render(true);
      const strength = fx.stats().motionBlurStrength;
      const restored = render(false);
      race.setCamera("chase");
      return {
        travel: Math.hypot(current.x - previous.x, current.z - previous.z),
        speed: state.speedKmh, strength, before: gradients(baseline, focusX, focusY), after: gradients(blurred, focusX, focusY),
        mad: difference(baseline, blurred), restored: difference(baseline, restored),
      };
    }

    race.step(2 * 120);
    const slow = compare();
    // Steer with the bend on Front Street West to stay clear of the sidewalk.
    race.step(7 * 120 - 2);
    race.setInput({ steer: 0.022 });
    race.step(120);
    race.setInput({ steer: 0 });
    race.step(6 * 120);
    const fast = compare();
    // Once the blur target is warm, toggles must reuse GPU texture storage.
    let created = 0;
    let deleted = 0;
    const create = gl.createTexture.bind(gl);
    const remove = gl.deleteTexture.bind(gl);
    gl.createTexture = () => { created++; return create(); };
    gl.deleteTexture = (texture) => { if (texture) deleted++; remove(texture); };
    for (let i = 0; i < 6; i++) {
      fx.setEnabled("motionBlur", i % 2 === 0);
      race.advanceRace(1 / 60);
      read();
    }
    gl.drawElements = draw;
    gl.createTexture = create;
    gl.deleteTexture = remove;
    return { slow, fast, created, deleted, hdrChecks };
  });

  const { slow, fast } = result;
  const perpendicularDrop = 1 - fast.after.perpendicular / fast.before.perpendicular;
  const carChange = Math.abs(fast.after.car / fast.before.car - 1);
  const evidence = JSON.stringify({ ...result, perpendicularDrop, carChange });
  console.log("Motion blur measurements", evidence);
  await test.info().attach("motion-blur-metrics", { body: evidence, contentType: "application/json" });
  await expect(page.locator(".street")).toBeVisible();
  expect(slow.speed, evidence).toBeGreaterThan(20);
  expect(slow.speed, evidence).toBeLessThan(40);
  expect(slow.strength, evidence).toBe(0);
  expect(slow.restored, evidence).toBeLessThan(1);
  expect(slow.mad, evidence).toBeLessThan(2);
  expect(fast.speed, evidence).toBeGreaterThanOrEqual(150);
  expect(fast.travel, evidence).toBeCloseTo(fast.speed / 3.6 / 60, 1);
  expect(fast.strength, evidence).toBeGreaterThan(0);
  expect(fast.after.roadX / fast.before.roadX, evidence).toBeLessThanOrEqual(0.8);
  expect(fast.after.roadY / fast.before.roadY, evidence).toBeLessThanOrEqual(0.8);
  expect(fast.before.perpendicular, evidence).toBeGreaterThan(0);
  expect(perpendicularDrop, evidence).toBeGreaterThanOrEqual(0.2);
  expect(carChange, evidence).toBeLessThan(0.05);
  expect(fast.restored, evidence).toBeLessThan(1);
  expect(result.hdrChecks, evidence).toBeGreaterThanOrEqual(2);
  expect(result.created, evidence).toBe(0);
  expect(result.deleted, evidence).toBe(0);
  expect(errors).toEqual([]);
});

test("film preserves a clear vertical sky gradient and bypass restores the original frame", async ({ page }) => {
  // Bundle this isolated shader fixture in memory, leaving the preview build intact.
  const { build } = await import("vite");
  const result = await build({
    configFile: false,
    logLevel: "error",
    build: {
      write: false,
      lib: { entry: "tests/fx/postfx/sky.ts", formats: ["iife"], name: "SkyProbe" },
    },
  });
  const output = Array.isArray(result) ? result[0] : result;
  const bundle = output && "output" in output ? output.output[0] : undefined;
  if (!bundle || bundle.type !== "chunk") throw new Error("Missing sky probe bundle");
  await page.addScriptTag({ content: bundle.code });
  const stats = await page.evaluate(() =>
    (window as unknown as { SkyProbe: typeof import("../fx/postfx/sky") }).SkyProbe.measureSky());
  console.log("Graded sky", stats);
  expect(stats.finite).toBe(true);
  expect(stats.levels).toBeGreaterThanOrEqual(64);
  expect(stats.shadow).toBeGreaterThanOrEqual(4);
  expect(stats.clipped).toBeLessThanOrEqual(0.01);
  expect(stats.difference).toBeGreaterThan(1);
  expect(stats.changed).toBeGreaterThan(1);
  expect(stats.error).toBeLessThan(0.001);
});

test("film presets switch live and grain and vignette preferences survive low quality and reload", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 640 });
  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready);
  const panel = page.getByTestId("postfx-panel");
  const control = (id: string) => panel.locator(`[data-fx="${id}"]`);
  const stats = () => page.evaluate(() =>
    (window as unknown as { __fx: { postfx: { module: import("../../src/fx/postfx").PostfxModule } } })
      .__fx.postfx.module.stats());
  await page.evaluate(() => window.__RACE_TEST__!.setGraphics("medium"));
  await control("toggle").click();
  await control("look").selectOption("film");
  for (const preset of ["day", "dusk", "night", "rain", "snow", "auto", "blueHour"]) {
    await control("filmPreset").selectOption(preset);
    expect(await stats()).toMatchObject({ filmPreset: preset, look: "film", grain: true, vignette: true });
  }
  await page.evaluate(() => window.__RACE_TEST__!.setGraphics("low"));
  expect(await stats()).toMatchObject({ quality: "low", grain: false, vignette: false });
  await page.evaluate(() => window.__RACE_TEST__!.setGraphics("medium"));
  expect(await stats()).toMatchObject({ grain: true, vignette: true });
  await control("grain").uncheck();
  expect(await stats()).toMatchObject({ grain: false, vignette: true });
  await control("vignette").uncheck();
  await page.reload();
  await page.waitForFunction(() => window.__RACE_TEST__?.ready);
  await control("toggle").click();
  await expect(control("filmPreset")).toHaveValue("blueHour");
  await expect(control("grain")).not.toBeChecked();
  await expect(control("vignette")).not.toBeChecked();
  expect(await stats()).toMatchObject({ look: "film", grain: false, vignette: false });
  const frame = await canvasStats(page);
  expect(frame.mean).toBeGreaterThan(4);
  expect(frame.variance).toBeGreaterThan(4);
});
