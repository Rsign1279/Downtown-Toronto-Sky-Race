import type { FeatureId, Quality } from "./types";

const STORAGE_KEY = "toronto-fx-materials";

export interface MaterialsToggles {
  pbr: boolean;
  imperfections: boolean;
  sss: boolean;
  bevels: boolean;
  quality: Quality;
}

export function defaultToggles(quality: Quality): MaterialsToggles {
  return { pbr: true, imperfections: true, sss: true, bevels: true, quality };
}

export function loadToggles(quality: Quality): MaterialsToggles {
  const fallback = defaultToggles(quality);
  try {
    if (typeof localStorage === "undefined") return fallback;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<MaterialsToggles>;
    return {
      pbr: parsed.pbr ?? true,
      imperfections: parsed.imperfections ?? true,
      sss: parsed.sss ?? true,
      bevels: parsed.bevels ?? true,
      quality: parsed.quality === "low" || parsed.quality === "medium" || parsed.quality === "high" ? parsed.quality : quality,
    };
  } catch {
    return fallback;
  }
}

export function saveToggles(toggles: MaterialsToggles): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toggles));
  } catch {
    /* storage may be blocked */
  }
}

export function mountPanel(
  toggles: MaterialsToggles,
  onChange: (next: MaterialsToggles) => void,
): HTMLElement {
  const existing = document.getElementById("fx-materials-panel");
  existing?.remove();
  const panel = document.createElement("aside");
  panel.id = "fx-materials-panel";
  panel.dataset.testid = "fx-materials-panel";
  panel.style.cssText = [
    "position:fixed",
    "right:16px",
    "top:118px",
    "z-index:20",
    "pointer-events:auto",
    "background:rgba(12,16,22,0.82)",
    "border:1px solid rgba(255,255,255,0.12)",
    "border-radius:12px",
    "padding:10px 12px",
    "color:#f4f1ea",
    "font:13px 'Avenir Next','Segoe UI',sans-serif",
    "display:flex",
    "flex-direction:column",
    "gap:6px",
    "min-width:180px",
  ].join(";");
  const title = document.createElement("strong");
  title.textContent = "Materials";
  panel.appendChild(title);
  const features: Array<[FeatureId, string]> = [
    ["pbr", "PBR materials"],
    ["imperfections", "Surface wear"],
    ["sss", "Subsurface"],
    ["bevels", "Beveled edges"],
  ];
  for (const [id, label] of features) {
    const row = document.createElement("label");
    row.style.cssText = "display:flex;justify-content:space-between;gap:10px;align-items:center";
    const text = document.createElement("span");
    text.textContent = label;
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = toggles[id];
    input.dataset.feature = id;
    input.addEventListener("change", () => {
      const next = { ...toggles, [id]: input.checked };
      Object.assign(toggles, next);
      saveToggles(toggles);
      onChange(toggles);
    });
    row.append(text, input);
    panel.appendChild(row);
  }
  document.body.appendChild(panel);
  return panel;
}
