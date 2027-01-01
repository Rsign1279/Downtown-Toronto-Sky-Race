import { expect, test, type Page } from "@playwright/test";
import {
  aspect, byCar, carPose, carStats, compare, expectHealthy, grab, look, open, orbit, project, setScene, settle, start, watchErrors, type FxWindow, type Region,
} from "./fx-probe";

/** Registers a smooth red shell in layered paint as the player's car, the way a glb module would. */
async function register(page: Page, units: "metres" | "blender"): Promise<void> {
  await page.evaluate((units) => {
    const { cars } = (window as unknown as FxWindow).__fx;
    cars.setPlayerCarFactory(({ THREE, quality }, opts) => {
      const shell = new THREE.SphereGeometry(1, 48, 32).scale(0.9, 0.55, 2.2);
      const node = new THREE.Matrix4();
      // Centimetres with z up, as an exporter may leave it: the node turns and shrinks the mesh into car space.
      if (units === "blender") node.makeRotationX(-Math.PI / 2).scale(new THREE.Vector3(0.01, 0.01, 0.01));
      shell.applyMatrix4(node.clone().invert());
      const paint = cars.createLayeredPaint(0xffffff, { quality, frame: opts.frame, ...(units === "blender" ? { space: node } : {}) });
      const mesh = new THREE.Mesh(shell, paint);
      mesh.applyMatrix4(node);
      mesh.userData = { kind: "car", surface: "carpaint" };
      const root = new THREE.Group();
      root.add(mesh);
      return {
        root,
        update: (dt, frame) => paint.coat.follow(dt, frame),
        dispose: () => {
          shell.dispose();
          paint.dispose();
        },
      };
    });
  }, units);
}

const wear = (page: Page, values: { dirt: number; rain: number; snow: number }): Promise<void> =>
  page.evaluate((v) => (window as unknown as FxWindow).__fx.cars.setWear(v), values);

test("an override takes over the player's car alone, in the same layered paint, and hands it back", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await start(page, { car: "harbor-gt", quality: "high" });
  await page.evaluate(() => (window as unknown as { __fx?: { herocar?: { setEnabled(on: boolean): void } } }).__fx?.herocar?.setEnabled(false));
  const car = await carPose(page);
  const pose = orbit(car, 40, 4.6, 1.7);
  await look(page, pose);
  const body: Region = project(pose, [[0.9, 0.3, 1.6], [-0.7, 0.3, 2], [-0.6, 1.0, 0], [0.7, 1.0, -1.2]].map((p) => byCar(car, p[0]!, p[1]!, p[2]!)), aspect(page));
  await settle(page, body, 0.03);
  await grab(page, "procedural");

  await register(page, "metres");
  await wear(page, { dirt: 0.12, rain: 0, snow: 0 });
  await settle(page, body, 0.03);
  await grab(page, "hero");
  await expectHealthy(page, "hero", "override");
  expect((await compare(page, "procedural", "hero", body)).delta, "the override is on screen").toBeGreaterThan(8);
  const swapped = await carStats(page);
  expect(swapped.cars.map((c) => c.procedural)).toEqual([false, ...swapped.cars.slice(1).map(() => true)]);
  expect(swapped.layers.meshes, "its paint is layered").toBeGreaterThan(0);

  await wear(page, { dirt: 0.12, rain: 0, snow: 1 });
  await settle(page, body, 0.03);
  await grab(page, "snow");
  const snow = await compare(page, "hero", "snow", body);
  expect(snow.shift, "snow lies on the override").toBeGreaterThan(8);
  await wear(page, { dirt: 0.95, rain: 0, snow: 0 });
  await settle(page, body, 0.03);
  await grab(page, "dirty");
  expect((await compare(page, "hero", "dirty", body)).delta, "dirt shows on the override").toBeGreaterThan(3);

  // The same shell with a transform on its node has to come out the same, dirt pattern and highlights included.
  await register(page, "blender");
  await settle(page, body, 0.03);
  await grab(page, "blender");
  const same = await compare(page, "dirty", "blender", body);
  console.log("override", { snow, same });
  expect(same.delta, "space matrix puts the layers in the same place").toBeLessThan(1);

  await page.evaluate(() => (window as unknown as FxWindow).__fx.cars.setPlayerCarFactory(null));
  await wear(page, { dirt: 0.12, rain: 0, snow: 0 });
  await settle(page, body, 0.03);
  await grab(page, "back");
  expect((await compare(page, "procedural", "back", body)).delta, "the procedural car is back").toBeLessThan(1.5);
  expect((await carStats(page)).cars[0]!.procedural).toBe(true);

  // A preset change rebuilds the cars. The override has to come through it.
  await register(page, "metres");
  await setScene(page, { quality: "low" });
  await settle(page, body, 0.1);
  await grab(page, "low");
  await expectHealthy(page, "low", "override on low");
  expect((await carStats(page)).cars[0]!.procedural).toBe(false);
  expect(errors).toEqual([]);
});
