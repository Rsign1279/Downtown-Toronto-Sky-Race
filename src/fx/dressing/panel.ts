import { FEATURES, type FeatureId } from "./types";

const STORAGE_KEY = "toronto-fx-dressing";

export interface DressingToggles {
  enabled: Record<FeatureId, boolean>;
}

export function defaultToggles(): DressingToggles {
  return {
    enabled: {
      instancing: true,
      streets: true,
      vegetation: true,
      rail: true,
      waterfront: true,
      traffic: true,
    },
  };
}

export function loadToggles(): DressingToggles {
  const fallback = defaultToggles();
  try {
    if (typeof localStorage === "undefined") return fallback;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<DressingToggles>;
    return {
      enabled: { ...fallback.enabled, ...(parsed.enabled ?? {}) },
    };
  } catch {
    return fallback;
  }
}

export function saveToggles(toggles: DressingToggles): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toggles));
  } catch {
    /* storage may be blocked */
  }
}

export function mountPanel(
  toggles: DressingToggles,
  onChange: (feature: FeatureId, on: boolean) => void,
): HTMLElement {
  if (typeof document === "undefined") {
    return { remove() {} } as unknown as HTMLElement;
  }
  const existing = document.getElementById("fx-dressing-panel");
  existing?.remove();
  const panel = document.createElement("aside");
  panel.id = "fx-dressing-panel";
  panel.setAttribute("data-testid", "fx-dressing-panel");
  panel.style.cssText =
    "position:fixed;left:12px;top:148px;z-index:20;background:rgba(12,16,22,0.82);color:#f4f1ea;padding:10px 12px;border-radius:10px;font:12px/1.4 sans-serif;pointer-events:auto;max-width:180px;";
  const title = document.createElement("strong");
  title.textContent = "Dressing";
  panel.append(title);
  for (const feature of FEATURES) {
    const label = document.createElement("label");
    label.style.display = "block";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = toggles.enabled[feature.id];
    input.dataset.feature = feature.id;
    input.addEventListener("change", () => onChange(feature.id, input.checked));
    label.append(input, ` ${feature.label}`);
    panel.append(label);
  }
  document.body.append(panel);
  return panel;
}
