export interface SkylinePanelState {
  massing: boolean;
  landmarks: boolean;
  facades: boolean;
  viewpoints: boolean;
  flyover: boolean;
}

export function mountSkylinePanel(
  state: SkylinePanelState,
  onChange: (next: SkylinePanelState) => void,
  onViewpoint: (id: string | null) => void,
  viewpointIds: Array<{ id: string; label: string }>,
): HTMLElement {
  const existing = document.getElementById("skyline-fx-panel");
  if (existing) existing.remove();
  const panel = document.createElement("aside");
  panel.id = "skyline-fx-panel";
  panel.setAttribute("data-testid", "skyline-fx-panel");
  panel.style.cssText = [
    "position:fixed",
    "left:12px",
    "bottom:12px",
    "z-index:20",
    "pointer-events:auto",
    "background:rgba(12,16,22,0.82)",
    "border:1px solid rgba(255,255,255,0.12)",
    "border-radius:12px",
    "padding:10px 12px",
    "color:#f4f1ea",
    "font:12px/1.4 'Avenir Next','Segoe UI',sans-serif",
    "max-width:240px",
  ].join(";");
  const render = () => {
    panel.innerHTML = `
      <strong>Skyline</strong>
      <label><input type="checkbox" data-sky="massing" ${state.massing ? "checked" : ""}/> Massing</label><br/>
      <label><input type="checkbox" data-sky="landmarks" ${state.landmarks ? "checked" : ""}/> Landmarks</label><br/>
      <label><input type="checkbox" data-sky="facades" ${state.facades ? "checked" : ""}/> Facades</label><br/>
      <label><input type="checkbox" data-sky="viewpoints" ${state.viewpoints ? "checked" : ""}/> Viewpoints</label><br/>
      <label><input type="checkbox" data-sky="flyover" ${state.flyover ? "checked" : ""}/> Flyover</label>
      <div style="margin-top:6px">
        <select data-sky-view style="width:100%">
          <option value="">Chase camera</option>
          ${viewpointIds.map((item) => `<option value="${item.id}">${item.label}</option>`).join("")}
        </select>
      </div>
    `;
  };
  render();
  panel.addEventListener("change", (event) => {
    const target = event.target as HTMLInputElement | HTMLSelectElement;
    if (target instanceof HTMLSelectElement && target.hasAttribute("data-sky-view")) {
      onViewpoint(target.value || null);
      return;
    }
    const key = target.getAttribute("data-sky") as keyof SkylinePanelState | null;
    if (!key) return;
    state[key] = (target as HTMLInputElement).checked;
    onChange({ ...state });
  });
  document.body.appendChild(panel);
  return panel;
}
