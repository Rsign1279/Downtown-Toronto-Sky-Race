import type { CarDefinition } from "../sim/types";
import type { VehicleTelemetry } from "../sim/types";

export interface HudInfo {
  street: string;
  course: string;
  attribution: string;
}

export function renderHud(
  root: HTMLElement,
  car: CarDefinition,
  telemetry: VehicleTelemetry,
  cameraMode: string,
  info: HudInfo,
): void {
  const gear = telemetry.gear < 0 ? "R" : telemetry.gear === 0 ? "N" : String(telemetry.gear);
  root.innerHTML = `
    <section class="panel top-left">
      <h1>${car.name}</h1>
      <div class="muted">${car.className}. ${car.blurb}</div>
      <div class="muted">${info.course}</div>
      <div class="street">${info.street}</div>
      <div class="row">
        <span class="chip ${telemetry.assists.abs ? "on" : ""}">ABS ${telemetry.absActive ? "active" : telemetry.assists.abs ? "on" : "off"}</span>
        <span class="chip ${telemetry.assists.tractionControl ? "on" : ""}">TC ${telemetry.tcActive ? "active" : telemetry.assists.tractionControl ? "on" : "off"}</span>
        <span class="chip ${telemetry.assists.stabilityControl ? "on" : ""}">ESC ${telemetry.escActive ? "active" : telemetry.assists.stabilityControl ? "on" : "off"}</span>
      </div>
    </section>
    <section class="panel top-right">
      <div class="speed">${telemetry.speedKmh.toFixed(0)} <span class="muted">km/h</span></div>
      <div class="muted">${Math.round(telemetry.rpm)} rpm · gear ${gear} · ${telemetry.gearboxMode}</div>
      <div class="muted">${telemetry.surface} · ${cameraMode} camera</div>
    </section>
    <section class="panel bottom">
      <div>
        <div class="muted">W throttle, S brake, A D steer, Space handbrake, Q E shift, X clutch, R reverse, G gearbox, 1 2 3 assists, C camera, O overhead, 0 free roam, 4 5 6 circuits, [ ] car, Backspace reset</div>
        <div class="muted">${telemetry.lateralG.toFixed(2)} g lateral · ${telemetry.longitudinalG.toFixed(2)} g longitudinal</div>
      </div>
      <div class="muted attribution">${info.attribution}</div>
    </section>
  `;
}
