import { FILM_PRESETS, type FilmPreset, type DofMode, type GradeLook, type PostfxToggles } from "./types";

export function mountPanel(
  toggles: PostfxToggles,
  onChange: (next: PostfxToggles) => void,
): { root: HTMLElement; sync(next: PostfxToggles): void; dispose(): void } {
  const existing = document.getElementById("postfx-panel");
  existing?.remove();
  const styleId = "postfx-panel-style";
  if (!document.getElementById(styleId)) {
    const style = document.createElement("style");
    style.id = styleId;
    style.textContent = `
      #postfx-panel {
        position: fixed;
        max-height: calc(100vh - 32px);
        overflow: auto;
        right: 16px;
        top: 16px;
        z-index: 4;
        width: min(240px, calc(100% - 32px));
        background: rgba(12, 16, 22, 0.78);
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 14px;
        padding: 10px 12px;
        color: #f4f1ea;
        font: 13px "Avenir Next", "Segoe UI", sans-serif;
        pointer-events: auto;
      }
      #postfx-panel h2 { margin: 0 0 8px; font-size: 14px; }
      #postfx-panel label { display: flex; justify-content: space-between; gap: 8px; margin: 6px 0; }
      #postfx-panel.collapsed .postfx-body { display: none; }
      #postfx-panel button { margin-top: 4px; }
    `;
    document.head.appendChild(style);
  }

  const root = document.createElement("aside");
  root.id = "postfx-panel";
  root.dataset.testid = "postfx-panel";
  root.innerHTML = `
    <h2>Post FX</h2>
    <div class="postfx-body">
      <label><span>Screen space reflections</span><input type="checkbox" data-fx="ssr"/></label>
      <label><span>Bloom</span><input type="checkbox" data-fx="bloom"/></label>
      <label><span>Grading</span><input type="checkbox" data-fx="grading"/></label>
      <label><span>Depth of field</span><input type="checkbox" data-fx="dof"/></label>
      <label><span>Motion blur</span><input type="checkbox" data-fx="motionBlur"/></label>
      <label><span>Shutter angle</span><input type="range" min="0" max="360" data-fx="shutterAngle"/></label>
      <label><span>Volumetrics</span><input type="checkbox" data-fx="volumetrics"/></label>
      <label><span>Look</span>
        <select data-fx="look">
          <option value="natural">Natural</option>
          <option value="cinematic">Cinematic</option>
          <option value="vivid">Vivid</option>
          <option value="film">Film</option>
        </select>
      </label>
      <div data-film hidden>
        <label><span>Preset</span><select data-fx="filmPreset">
          ${Object.entries(FILM_PRESETS).map(([key, name]) => `<option value="${key}">${name}</option>`).join("")}
        </select></label>
        <label><span>Film grain</span><input type="checkbox" data-fx="grain"/></label>
        <label><span>Vignette</span><input type="checkbox" data-fx="vignette"/></label>
        <small>Grain and vignette apply on medium and high.</small>
      </div>
      <label><span>DOF mode</span>
        <select data-fx="dofMode">
          <option value="off">Off</option>
          <option value="subtle">Subtle</option>
          <option value="cinematic">Cinematic</option>
        </select>
      </label>
    </div>
    <button type="button" data-fx="toggle" tabindex="-1">Hide</button>
  `;
  root.classList.add("collapsed");
  document.body.appendChild(root);
  const hide = root.querySelector('[data-fx="toggle"]');
  if (hide) hide.textContent = "Post FX";

  const sync = (next: PostfxToggles) => {
    root.querySelector<HTMLElement>("[data-film]")!.hidden = next.look !== "film";
    root.querySelector<HTMLSelectElement>('[data-fx="filmPreset"]')!.value = next.filmPreset;
    for (const id of ["grain", "vignette"] as const) {
      root.querySelector<HTMLInputElement>(`[data-fx="${id}"]`)!.checked = next[id];
    }
    (root.querySelector('[data-fx="ssr"]') as HTMLInputElement).checked = next.ssr;
    (root.querySelector('[data-fx="bloom"]') as HTMLInputElement).checked = next.bloom;
    (root.querySelector('[data-fx="grading"]') as HTMLInputElement).checked = next.grading;
    (root.querySelector('[data-fx="dof"]') as HTMLInputElement).checked = next.dof;
    (root.querySelector('[data-fx="motionBlur"]') as HTMLInputElement).checked = next.motionBlur;
    (root.querySelector('[data-fx="shutterAngle"]') as HTMLInputElement).valueAsNumber = next.shutterAngle;
    (root.querySelector('[data-fx="volumetrics"]') as HTMLInputElement).checked = next.volumetrics;
    (root.querySelector('[data-fx="look"]') as HTMLSelectElement).value = next.look;
    (root.querySelector('[data-fx="dofMode"]') as HTMLSelectElement).value = next.dofMode;
  };
  sync(toggles);

  const read = (): PostfxToggles => ({
    filmPreset: root.querySelector<HTMLSelectElement>('[data-fx="filmPreset"]')!.value as FilmPreset,
    grain: root.querySelector<HTMLInputElement>('[data-fx="grain"]')!.checked,
    vignette: root.querySelector<HTMLInputElement>('[data-fx="vignette"]')!.checked,
    ssr: (root.querySelector('[data-fx="ssr"]') as HTMLInputElement).checked,
    bloom: (root.querySelector('[data-fx="bloom"]') as HTMLInputElement).checked,
    grading: (root.querySelector('[data-fx="grading"]') as HTMLInputElement).checked,
    dof: (root.querySelector('[data-fx="dof"]') as HTMLInputElement).checked,
    motionBlur: (root.querySelector('[data-fx="motionBlur"]') as HTMLInputElement).checked,
    shutterAngle: (root.querySelector('[data-fx="shutterAngle"]') as HTMLInputElement).valueAsNumber,
    volumetrics: (root.querySelector('[data-fx="volumetrics"]') as HTMLInputElement).checked,
    look: (root.querySelector('[data-fx="look"]') as HTMLSelectElement).value as GradeLook,
    dofMode: (root.querySelector('[data-fx="dofMode"]') as HTMLSelectElement).value as DofMode,
  });

  const onInput = () => onChange(read());
  root.addEventListener("change", onInput);
  root.querySelector('[data-fx="toggle"]')?.addEventListener("click", () => {
    root.classList.toggle("collapsed");
    const button = root.querySelector('[data-fx="toggle"]');
    if (button) button.textContent = root.classList.contains("collapsed") ? "Post FX" : "Hide";
  });

  return {
    root,
    sync,
    dispose() {
      root.removeEventListener("change", onInput);
      root.remove();
    },
  };
}
