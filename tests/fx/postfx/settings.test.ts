import { expect, it, vi } from "vitest";
import { createModule, STORAGE_KEY, type FxContext } from "../../../src/fx/postfx";

vi.mock("../../../src/fx/postfx/pipeline", () => ({
  PostfxPipeline: class {
    setToggles = vi.fn();
    dispose = vi.fn();
  },
}));
vi.mock("../../../src/fx/postfx/panel", () => ({
  mountPanel: () => ({ sync: vi.fn(), dispose: vi.fn() }),
}));

it("upgrades saved options and restores the motion toggle and shutter on reload", () => {
  const store = new Map([[STORAGE_KEY, JSON.stringify({ bloom: false })]]);
  vi.stubGlobal("window", { localStorage: {
    getItem: (key: string) => store.get(key),
    setItem: (key: string, value: string) => store.set(key, value),
  } });
  try {
    const first = createModule({} as FxContext);
    expect(first.getToggles()).toMatchObject({ bloom: false, motionBlur: true, shutterAngle: 180 });
    first.setEnabled("motionBlur", false);
    first.setShutterAngle(90);
    first.dispose();
    const second = createModule({} as FxContext);
    expect(second.getToggles()).toMatchObject({ bloom: false, motionBlur: false, shutterAngle: 90 });
    second.setShutterAngle(999);
    expect(second.getToggles().shutterAngle).toBe(360);
    second.dispose();
  } finally {
    vi.unstubAllGlobals();
  }
});
