import { SURFACES_FEATURES, type SurfacesFeatureId, type SurfacesToggle } from "./types";

const PANEL_ID = "toronto-fx-surfaces-panel";

export function mountSurfacesPanel(
  toggles: SurfacesToggle,
  onToggle: (id: SurfacesFeatureId, on: boolean) => void,
): HTMLElement {
  const existing = document.getElementById(PANEL_ID);
  if (existing) existing.remove();

  const panel = document.createElement("aside");
  panel.id = PANEL_ID;
  panel.dataset.testid = "surfaces-fx-panel";
  panel.style.cssText = [
    "position:fixed",
    "left:12px",
    "bottom:140px",
    "z-index:20",
    "pointer-events:auto",
    "background:rgba(12,16,22,0.82)",
    "border:1px solid rgba(255,255,255,0.14)",
    "border-radius:12px",
    "padding:8px 10px",
    "color:#f4f1ea",
    "font:12px/1.4 'Avenir Next','Segoe UI',sans-serif",
    "min-width:148px",
  ].join(";");

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.dataset.testid = "surfaces-fx-toggle";
  toggle.textContent = "Surfaces";
  toggle.style.cssText = "all:unset;cursor:pointer;font-weight:650;letter-spacing:0.04em";
  panel.appendChild(toggle);

  const body = document.createElement("div");
  body.dataset.surfacesBody = "1";
  body.style.display = "none";
  body.style.marginTop = "6px";

  for (const feature of SURFACES_FEATURES) {
    const label = document.createElement("label");
    label.style.cssText = "display:flex;gap:8px;align-items:center;margin:3px 0;cursor:pointer";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = Boolean(toggles[feature.id]);
    input.dataset.feature = feature.id;
    input.addEventListener("change", () => onToggle(feature.id, input.checked));
    const text = document.createElement("span");
    text.textContent = feature.label;
    label.append(input, text);
    body.appendChild(label);
  }

  const readout = document.createElement("div");
  readout.dataset.surfacesWeather = "1";
  readout.style.cssText = "margin-top:6px;opacity:0.85;font-variant-numeric:tabular-nums";
  readout.textContent = "wet 0.00  snow 0.00";
  body.appendChild(readout);

  panel.appendChild(body);
  toggle.addEventListener("click", () => {
    body.style.display = body.style.display === "none" ? "block" : "none";
  });

  document.body.appendChild(panel);
  return panel;
}

export function syncSurfacesPanel(toggles: SurfacesToggle): void {
  const panel = document.getElementById(PANEL_ID);
  if (!panel) return;
  for (const feature of SURFACES_FEATURES) {
    const input = panel.querySelector<HTMLInputElement>(`input[data-feature="${feature.id}"]`);
    if (input) input.checked = Boolean(toggles[feature.id]);
  }
}

export function updateSurfacesWeatherReadout(wetness: number, snowCover: number): void {
  const panel = document.getElementById(PANEL_ID);
  const readout = panel?.querySelector<HTMLElement>("[data-surfaces-weather]");
  if (!readout) return;
  readout.textContent = `wet ${wetness.toFixed(2)}  snow ${snowCover.toFixed(2)}`;
}

export function unmountSurfacesPanel(): void {
  document.getElementById(PANEL_ID)?.remove();
}
