import { expect, test, type Page } from "@playwright/test";

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function countPreviewPaint(page: Page, shot: Uint8Array, paint: "yellow" | "green"): Promise<number> {
  return page.evaluate(async ({ encoded, paintName }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${encoded}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Missing 2d context");
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let count = 0;
    const minX = Math.max(0, canvas.width - 460);
    const maxY = Math.min(canvas.height, 820);
    for (let y = 480; y < maxY; y++) {
      for (let x = minX; x < canvas.width; x++) {
        const i = (y * canvas.width + x) * 4;
        const r = pixels[i] ?? 0;
        const g = pixels[i + 1] ?? 0;
        const b = pixels[i + 2] ?? 0;
        if (paintName === "yellow" && r > 140 && g > 100 && b < 90 && r > b + 40) count += 1;
        if (paintName === "green" && g > r + 12 && g > b + 8 && g > 40) count += 1;
      }
    }
    return count;
  }, { encoded: toBase64(shot), paintName: paint });
}

async function countLitPixels(page: Page, shot: Uint8Array): Promise<number> {
  return page.evaluate(async (encoded) => {
    const image = new Image();
    image.src = `data:image/png;base64,${encoded}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Missing 2d context");
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let lit = 0;
    for (let i = 0; i < pixels.length; i += 16) {
      const r = pixels[i] ?? 0;
      const g = pixels[i + 1] ?? 0;
      const b = pixels[i + 2] ?? 0;
      if (r + g + b > 40) lit += 1;
    }
    return lit;
  }, toBase64(shot));
}

async function previewRegionChanged(page: Page, before: Uint8Array, after: Uint8Array): Promise<number> {
  return page.evaluate(async ({ first, second }) => {
    const load = async (encoded: string) => {
      const image = new Image();
      image.src = `data:image/png;base64,${encoded}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Missing 2d context");
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, canvas.width, canvas.height);
    };
    const a = await load(first);
    const b = await load(second);
    let changed = 0;
    const maxX = Math.min(a.width, b.width);
    const maxY = Math.min(a.height, b.height);
    for (let y = 40; y < maxY; y += 2) {
      for (let x = 0; x < maxX; x += 2) {
        const i = (y * a.width + x) * 4;
        const j = (y * b.width + x) * 4;
        if (a.data[i] !== b.data[j] || a.data[i + 1] !== b.data[j + 1] || a.data[i + 2] !== b.data[j + 2]) changed += 1;
      }
    }
    return changed;
  }, { first: toBase64(before), second: toBase64(after) });
}

test("settings checkboxes, menu preview, focus loss, and quit audio", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);

  const harborShot = await page.screenshot();
  await page.locator("select[data-field='carId']").selectOption("queen-compact");
  await page.waitForFunction(() => window.__RACE_TEST__!.preview().carId === "queen-compact");
  await page.waitForTimeout(1500);
  const queenShot = await page.screenshot();
  const queenPixels = await countPreviewPaint(page, queenShot, "yellow");
  const harborYellow = await countPreviewPaint(page, harborShot, "yellow");
  expect(queenPixels).toBeGreaterThan(harborYellow + 40);

  await page.locator("select[data-field='carId']").selectOption("don-valley-v8");
  await page.waitForFunction(() => window.__RACE_TEST__!.preview().carId === "don-valley-v8");
  await page.waitForTimeout(1500);
  const donShot = await page.screenshot();
  const donPixels = await countPreviewPaint(page, donShot, "green");
  const queenGreen = await countPreviewPaint(page, queenShot, "green");
  expect(donPixels).toBeGreaterThan(queenGreen + 40);

  const financialShot = await page.screenshot();
  await page.locator("select[data-field='circuitId']").selectOption("waterfront-loop");
  await page.waitForFunction(() => window.__RACE_TEST__!.preview().circuitId === "waterfront-loop");
  await page.waitForTimeout(1500);
  const waterfrontShot = await page.screenshot();
  expect(await previewRegionChanged(page, financialShot, waterfrontShot)).toBeGreaterThan(800);

  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByTestId("settings-menu")).toBeVisible();
  await page.locator("input[data-setting='abs']").click();
  await expect(page.locator("input[data-setting='abs']")).not.toBeChecked();
  const savedAbs = await page.evaluate(() => JSON.parse(localStorage.getItem("toronto-sky-race-v1") || "{}").settings?.abs);
  expect(savedAbs).toBe(false);
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.locator("body")).toContainText("ABS off");

  await page.getByRole("button", { name: "Settings" }).click();
  await page.locator("select[data-setting='graphics']").selectOption("low");
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByRole("button", { name: "Free roam" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.locator(".street")).toBeVisible();
  await page.waitForTimeout(1200);
  const raceShot = await page.screenshot();
  expect(await countLitPixels(page, raceShot)).toBeGreaterThan(2000);
  await page.waitForFunction(() => window.__RACE_TEST__!.audio().started === true);
  await page.keyboard.down("KeyW");
  await page.waitForTimeout(400);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.waitForTimeout(250);
  const released = await page.evaluate(() => window.__RACE_TEST__!.getState().throttle);
  expect(released).toBe(0);
  await page.keyboard.up("KeyW");

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("pause-menu")).toBeVisible();
  await page.getByRole("button", { name: "Quit to menu" }).click();
  await expect(page.getByTestId("main-menu")).toBeVisible();
  const audio = await page.evaluate(() => window.__RACE_TEST__!.audio());
  expect(audio.muted).toBe(true);
  expect(errors).toEqual([]);
});

test("results show the penalty once and replay returns to results", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await page.locator("select[data-field='laps']").selectOption("1");
  await page.locator("select[data-field='difficulty']").selectOption("easy");
  await page.getByRole("button", { name: "Start" }).click();
  await page.waitForFunction(() => window.__RACE_TEST__?.getRace()?.phase === "racing");
  await page.evaluate(() => {
    window.__RACE_TEST__!.reset();
    window.__RACE_TEST__!.drivePlayer(true);
    window.__RACE_TEST__!.advanceRace(180);
  });
  await expect(page.getByTestId("results-screen")).toBeVisible();
  const race = await page.evaluate(() => {
    const snap = window.__RACE_TEST__!.getRace()!;
    const player = snap.racers.find((racer) => racer.id === "player")!;
    return { finish: player.finishTime!, penalty: player.penalty };
  });
  expect(race.penalty).toBeGreaterThanOrEqual(3);
  const classified = race.finish + race.penalty;
  const minutes = Math.floor(classified / 60);
  const rest = (classified - minutes * 60).toFixed(3).padStart(6, "0");
  const label = `${minutes}:${rest} includes ${race.penalty.toFixed(0)} s penalty`;
  await expect(page.getByTestId("results-screen")).toContainText(label);
  await expect(page.getByTestId("results-screen")).not.toContainText(`+${race.penalty.toFixed(0)} s`);
  await page.getByRole("button", { name: "Watch replay" }).click();
  await expect(page.getByTestId("replay-screen")).toBeVisible();
  const replayButton = page.getByRole("button", { name: "Back to results" });
  await expect(replayButton).toBeVisible();
  await replayButton.click();
  await expect(page.getByTestId("results-screen")).toBeVisible();
});

test("missing WebGL shows a readable message", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext.bind(HTMLCanvasElement.prototype);
    HTMLCanvasElement.prototype.getContext = ((type: string, ...args: unknown[]) => {
      if (String(type).includes("webgl")) return null;
      return original(type as "2d", ...(args as []));
    }) as typeof HTMLCanvasElement.prototype.getContext;
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(page.getByTestId("webgl-error")).toBeVisible();
  await expect(page.getByTestId("webgl-error")).toContainText("WebGL unavailable");
  expect(errors).toEqual([]);
  await context.close();
});

test("chase camera stays behind the player after the car moves", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await page.getByRole("button", { name: "Free roam" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await page.waitForFunction(() => window.__RACE_TEST__?.getRace()?.phase === "racing");
  await page.evaluate(() => window.__RACE_TEST__!.setCamera("chase"));
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => window.__RACE_TEST__!.getState().speedKmh > 28, null, { timeout: 25000 });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const sample = await page.evaluate(() => {
    const state = window.__RACE_TEST__!.getState();
    const camera = window.__RACE_TEST__!.cameraPose();
    const q = state.orientation;
    const ix = q.y;
    const iy = -q.x;
    const iz = q.w;
    const iw = -q.z;
    const forwardX = ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y;
    const forwardZ = iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x;
    const yaw = Math.atan2(forwardX, forwardZ);
    const behindX = state.position.x - Math.sin(yaw) * 8.2;
    const behindZ = state.position.z - Math.cos(yaw) * 8.2;
    return {
      speed: state.speedKmh,
      err: Math.hypot(camera.x - behindX, camera.z - behindZ),
      gap: Math.hypot(camera.x - state.position.x, camera.z - state.position.z),
    };
  });
  await page.keyboard.up("KeyW");
  expect(sample.speed).toBeGreaterThan(28);
  expect(sample.err).toBeLessThan(3);
  expect(sample.gap).toBeGreaterThan(6);
  expect(sample.gap).toBeLessThan(14);
});

test("a long frame stall lets the race clock catch up", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await page.getByRole("button", { name: "Free roam" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await page.waitForFunction(() => window.__RACE_TEST__?.getRace()?.phase === "racing");
  const before = await page.evaluate(() => ({
    wall: performance.now(),
    race: window.__RACE_TEST__!.getRace()!.raceTime,
  }));
  await page.evaluate(() => {
    const start = performance.now();
    while (performance.now() - start < 1200) {
      /* block the main thread */
    }
  });
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => ({
    wall: performance.now(),
    race: window.__RACE_TEST__!.getRace()!.raceTime,
  }));
  const wall = (after.wall - before.wall) / 1000;
  const raced = after.race - before.race;
  expect(wall).toBeGreaterThan(1.2);
  expect(raced).toBeGreaterThan(wall - 0.45);
  expect(raced).toBeLessThan(wall + 0.35);
});

test("gamepad disconnect drops a held throttle", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await page.getByRole("button", { name: "Free roam" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await page.waitForFunction(() => window.__RACE_TEST__?.getRace()?.phase === "racing");
  await page.evaluate(() => {
    const buttons = Array.from({ length: 8 }, (_, index) => ({
      pressed: index === 7,
      touched: index === 7,
      value: index === 7 ? 1 : 0,
    }));
    const pad = { axes: [0, 0, 0, 0], buttons, connected: true, id: "test-pad", index: 0, mapping: "standard", timestamp: 0 };
    navigator.getGamepads = () => [pad as unknown as Gamepad];
  });
  await page.waitForFunction(() => window.__RACE_TEST__!.getState().throttle > 0.5);
  await page.evaluate(() => window.dispatchEvent(new Event("gamepaddisconnected")));
  await page.waitForFunction(() => window.__RACE_TEST__!.getState().throttle === 0);
});

test("volume sliders change the saved mix", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.locator("input[data-setting='masterVolume']").fill("0.25");
  await page.locator("input[data-setting='masterVolume']").dispatchEvent("change");
  await page.locator("input[data-setting='engineVolume']").fill("0.15");
  await page.locator("input[data-setting='engineVolume']").dispatchEvent("change");
  await page.locator("input[data-setting='effectsVolume']").fill("0.05");
  await page.locator("input[data-setting='effectsVolume']").dispatchEvent("change");
  const audio = await page.evaluate(() => window.__RACE_TEST__!.audio());
  expect(audio.master).toBe(0.25);
  expect(audio.engine).toBe(0.15);
  expect(audio.effects).toBe(0.05);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("toronto-sky-race-v1") || "{}").settings);
  expect(saved.masterVolume).toBe(0.25);
  expect(saved.engineVolume).toBe(0.15);
  expect(saved.effectsVolume).toBe(0.05);
});

test("menu weather and night change the preview", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  expect(await page.evaluate(() => window.__RACE_TEST__!.effects()?.particles ?? 0)).toBe(0);

  await page.locator("select[data-setting='weather']").selectOption("rain");
  await page.waitForFunction(() => window.__RACE_TEST__!.atmosphere()?.weather === "rain", null, { timeout: 15000 });
  await page.waitForFunction(() => (window.__RACE_TEST__!.effects()?.particles ?? 0) > 20, null, { timeout: 15000 });

  await page.locator("select[data-setting='timeOfDay']").selectOption("night");
  await page.waitForFunction(() => window.__RACE_TEST__!.atmosphere()?.timeOfDay === "night", null, { timeout: 15000 });
  const night = await page.evaluate(() => window.__RACE_TEST__!.atmosphere());
  expect(night?.windowGlow ?? 0).toBeGreaterThan(0.5);
  expect(night?.headlight ?? 0).toBeGreaterThan(0.5);

  await page.evaluate(() => window.__RACE_TEST__!.setWeather("snow"));
  await page.waitForFunction(() => window.__RACE_TEST__!.atmosphere()?.weather === "snow", null, { timeout: 15000 });
  await page.waitForFunction(() => (window.__RACE_TEST__!.effects()?.particles ?? 0) > 20, null, { timeout: 15000 });
});

test("a hidden tab releases a held throttle", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await page.getByRole("button", { name: "Free roam" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await page.waitForFunction(() => window.__RACE_TEST__?.getRace()?.phase === "racing");
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => window.__RACE_TEST__!.getState().throttle > 0.5);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForFunction(() => window.__RACE_TEST__!.getState().throttle === 0);
  await page.keyboard.up("KeyW");
});

test("blocked storage still opens the menu", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new Error("blocked");
      },
    });
  });
  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await expect(page.getByTestId("main-menu")).toBeVisible();
});
