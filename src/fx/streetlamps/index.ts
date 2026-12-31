import type { FxContext, FxModule } from "./types";

export function createModule(_ctx: FxContext): FxModule {
  return {
    id: "streetlamps",
    features: [],
    setEnabled() {},
    setQuality() {},
    update() {},
    resize() {},
    dispose() {},
  };
}
