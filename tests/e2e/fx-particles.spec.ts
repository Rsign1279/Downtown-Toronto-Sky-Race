import { expect, test } from "@playwright/test";

test.describe("FX Particles Module", () => {
  test("particles module mounts and toggles without console errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.goto("/");
    await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
    await page.getByRole("button", { name: "Free roam" }).click();
    await page.getByRole("button", { name: "Start" }).click();
    await expect(page.locator(".street")).toBeVisible();

    const stats = await page.evaluate(() => {
      const fx = (window as unknown as { __fx?: { particles?: { stats: () => Record<string, unknown> } } }).__fx?.particles;
      return fx?.stats() ?? null;
    });
    expect(stats).not.toBeNull();
    expect(stats?.sprayOn).toBe(true);

    await page.evaluate(() => {
      const fx = (window as unknown as { __fx: { particles: { setEnabled: (id: string, on: boolean) => void } } }).__fx.particles;
      fx.setEnabled("wheelSpray", false);
      fx.setEnabled("weatherParticles", false);
    });
    await page.waitForTimeout(80);
    const off = await page.evaluate(() => {
      const fx = (window as unknown as { __fx: { particles: { stats: () => Record<string, unknown>; toggles: () => Record<string, boolean> } } }).__fx.particles;
      return { stats: fx.stats(), toggles: fx.toggles() };
    });
    expect(off.toggles.wheelSpray).toBe(false);
    // The mounted FX module keeps the older Points hidden, even with toggles off.
    expect(off.stats.hidesBase).toBe(true);

    await page.evaluate(() => {
      const fx = (window as unknown as { __fx: { particles: { setEnabled: (id: string, on: boolean) => void } } }).__fx.particles;
      fx.setEnabled("wheelSpray", true);
      fx.setEnabled("weatherParticles", true);
    });
    expect(errors).toEqual([]);
  });
});
