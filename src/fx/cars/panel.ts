/** Small collapsible box with the toggles of one module. Street lamps and cars share the look, not the code of other streams. */
export function mountPanel(
  id: string,
  title: string,
  place: string,
  features: { id: string; label: string }[],
  toggles: () => Record<string, boolean>,
  set: (feature: string, on: boolean) => void,
): { sync(): void; dispose(): void } {
  if (typeof document === "undefined" || !document.body) return { sync() {}, dispose() {} };
  document.getElementById(id)?.remove();
  const panel = document.createElement("aside");
  panel.id = id;
  panel.dataset.testid = id;
  panel.style.cssText =
    `position:fixed;${place};z-index:20;background:rgba(12,16,22,0.82);color:#f4f1ea;padding:8px 12px;border-radius:10px;` +
    "font:12px/1.5 sans-serif;pointer-events:auto";
  const head = document.createElement("button");
  head.type = "button";
  head.textContent = title;
  head.setAttribute("aria-expanded", "false");
  head.style.cssText = "all:unset;cursor:pointer;font-weight:650";
  const body = document.createElement("div");
  body.hidden = true;
  const inputs = features.map((feature) => {
    const label = document.createElement("label");
    label.style.cssText = "display:flex;gap:8px;align-items:center;cursor:pointer;white-space:nowrap";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.dataset.feature = feature.id;
    input.addEventListener("change", () => set(feature.id, input.checked));
    label.append(input, feature.label);
    body.append(label);
    return input;
  });
  head.addEventListener("click", () => {
    body.hidden = !body.hidden;
    head.setAttribute("aria-expanded", String(!body.hidden));
    // Otherwise the space bar would work the panel instead of the handbrake.
    head.blur();
  });
  panel.append(head, body);
  document.body.append(panel);
  const sync = (): void => {
    const now = toggles();
    for (const input of inputs) input.checked = Boolean(now[input.dataset.feature!]);
  };
  sync();
  return { sync, dispose: () => panel.remove() };
}
