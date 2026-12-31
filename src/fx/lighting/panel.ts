import { LIGHTING_FEATURES, type LightingFeatureId } from "./types";
import type { LightingToggles } from "./persist";

const PANEL_ID = "toronto-fx-lighting-panel";

export function mountLightingPanel(
  toggles: LightingToggles,
  onToggle: (id: LightingFeatureId, on: boolean) => void,
): HTMLElement {
  const existing = document.getElementById(PANEL_ID);
  if (existing) existing.remove();

  const panel = document.createElement("aside");
  panel.id = PANEL_ID;
  panel.dataset.testid = "lighting-fx-panel";
  panel.style.cssText = [
    "position:fixed",
    "left:12px",
    "bottom:256px",
    "z-index:20",
    "pointer-events:auto",
    "background:rgba(12,16,22,0.82)",
    "border:1px solid rgba(255,255,255,0.14)",
    "border-radius:12px",
    "padding:8px 10px",
    "color:#f4f1ea",
    "font:12px/1.4 'Avenir Next','Segoe UI',sans-serif",
    "min-width:132px",
  ].join(";");

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.dataset.testid = "lighting-fx-toggle";
  toggle.textContent = "Lighting";
  toggle.style.cssText = "all:unset;cursor:pointer;font-weight:650;letter-spacing:0.04em";
  panel.appendChild(toggle);

  const body = document.createElement("div");
  body.dataset.lightingBody = "1";
  body.style.display = "none";
  body.style.marginTop = "6px";

  for (const feature of LIGHTING_FEATURES) {
    const label = document.createElement("label");
    label.style.cssText = "display:flex;gap:8px;align-items:center;margin:3px 0;cursor:pointer";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = toggles[feature.id];
    input.dataset.feature = feature.id;
    input.addEventListener("change", () => onToggle(feature.id, input.checked));
    const text = document.createElement("span");
    text.textContent = feature.label;
    label.append(input, text);
    body.appendChild(label);
  }
  panel.appendChild(body);

  toggle.addEventListener("click", () => {
    body.style.display = body.style.display === "none" ? "block" : "none";
  });

  document.body.appendChild(panel);
  return panel;
}

export function syncLightingPanel(toggles: LightingToggles): void {
  const panel = document.getElementById(PANEL_ID);
  if (!panel) return;
  for (const feature of LIGHTING_FEATURES) {
    const input = panel.querySelector<HTMLInputElement>(`input[data-feature="${feature.id}"]`);
    if (input) input.checked = toggles[feature.id];
  }
}

export function unmountLightingPanel(): void {
  document.getElementById(PANEL_ID)?.remove();
}
