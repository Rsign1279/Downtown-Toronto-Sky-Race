import { expect, test } from "@playwright/test";

test("hero car is present in the chase view with the HUD hidden", async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await page.goto("/");
  await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
  await page.evaluate(() => window.__RACE_TEST__!.start("time-trial"));
  await page.waitForFunction(() => window.__RACE_TEST__!.camera() === "chase");
  await page.waitForFunction(() => {
    const fx = (window as unknown as { __fx?: { herocar?: { stats: () => { ready: boolean; usingFallback: boolean } } } }).__fx;
    return Boolean(fx?.herocar?.stats().ready) && fx?.herocar?.stats().usingFallback === false;
  }, null, { timeout: 60000 });

  await page.evaluate(() => {
    const hud = document.querySelector<HTMLElement>("#hud");
    if (hud) hud.style.visibility = "hidden";
    for (const node of Array.from(document.body.children)) {
      if (node.id === "view" || node.querySelector("#view")) continue;
      (node as HTMLElement).style.visibility = "hidden";
    }
  });

  const stats = await page.evaluate(() => {
    const fx = (window as unknown as { __fx?: { herocar?: { stats: () => { ready: boolean; lod: number; triangles: number; usingFallback: boolean } } } }).__fx;
    return fx?.herocar?.stats() ?? null;
  });
  expect(stats?.ready).toBe(true);
  expect(stats?.usingFallback).toBe(false);
  expect(stats?.lod).toBe(0);
  expect(stats?.triangles ?? 0).toBeGreaterThan(100000);

  await page.locator("#view").screenshot({ path: testInfo.outputPath("ingame_chase_herocar.png") });

  await page.evaluate(() => {
    const fx = (window as unknown as { __fx?: { herocar?: { setEnabled: (on: boolean) => void } } }).__fx;
    fx?.herocar?.setEnabled(false);
  });
  await page.waitForFunction(() => {
    const fx = (window as unknown as { __fx?: { herocar?: { stats: () => { usingFallback: boolean } } } }).__fx;
    return fx?.herocar?.stats().usingFallback === true;
  });
  await page.locator("#view").screenshot({ path: testInfo.outputPath("ingame_chase_oldcar.png") });

  expect(errors, errors.join("\n")).toEqual([]);
});
