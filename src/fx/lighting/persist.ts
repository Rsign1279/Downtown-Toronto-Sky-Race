import { LIGHTING_FEATURES, type LightingFeatureId } from "./types";

export const LIGHTING_STORAGE_KEY = "toronto-fx-lighting";

export type LightingToggles = Record<LightingFeatureId, boolean>;

export function defaultToggles(): LightingToggles {
  return {
    shadows: true,
    gi: true,
    reflections: true,
    sky: true,
  };
}

export function loadToggles(storage: Pick<Storage, "getItem"> | null): LightingToggles {
  const defaults = defaultToggles();
  if (!storage) return defaults;
  try {
    const raw = storage.getItem(LIGHTING_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<string, unknown>>;
    const next = { ...defaults };
    for (const feature of LIGHTING_FEATURES) {
      const value = parsed[feature.id];
      if (typeof value === "boolean") next[feature.id] = value;
    }
    return next;
  } catch {
    return defaults;
  }
}

export function saveToggles(storage: Pick<Storage, "setItem"> | null, toggles: LightingToggles): void {
  if (!storage) return;
  try {
    storage.setItem(LIGHTING_STORAGE_KEY, JSON.stringify(toggles));
  } catch {
    // Private mode can reject writes. The session still keeps the in-memory toggles.
  }
}
