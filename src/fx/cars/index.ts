import type { CarView } from "../../render/carMesh";
import type { FxContext, FxModule } from "./types";

export interface CarsModule extends FxModule {
  attach(views: CarView[], ghost: CarView | null): void;
}

export function createModule(_ctx: FxContext): CarsModule {
  return {
    id: "cars",
    features: [],
    attach() {},
    setEnabled() {},
    setQuality() {},
    update() {},
    resize() {},
    dispose() {},
  };
}
