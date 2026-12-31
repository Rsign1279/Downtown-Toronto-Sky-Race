import type { CarDefinition, VehicleTelemetry } from "../sim/types";
import type { RaceSnapshot } from "../game/race";
import type { GameSettings } from "../game/storage";
import { CARS } from "../sim/cars";
import { CITY } from "../world/cityData";

export type Screen = "menu" | "settings" | "race" | "pause" | "results" | "replay";

export interface MenuSelection {
  mode: "quick" | "time-trial" | "free-roam";
  carId: string;
  circuitId: string;
  laps: number;
  difficulty: GameSettings["difficulty"];
}

function formatTime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "--:--.---";
  const clamped = Math.max(0, seconds);
  const minutes = Math.floor(clamped / 60);
  const rest = clamped - minutes * 60;
  return `${minutes}:${rest.toFixed(3).padStart(6, "0")}`;
}

export function formatRaceResult(rawFinish: number | null, penalty: number, finished: boolean): string {
  if (!finished || rawFinish === null || !Number.isFinite(rawFinish)) return "DNF";
  const classified = rawFinish + Math.max(0, penalty);
  const clock = formatTime(classified);
  if (penalty > 0) return `${clock} includes ${penalty.toFixed(0)} s penalty`;
  return clock;
}

function gearLabel(gear: number): string {
  return gear < 0 ? "R" : gear === 0 ? "N" : String(gear);
}

export function renderMenu(root: HTMLElement, selection: MenuSelection, settings: GameSettings): void {
  const cars = CARS.map(
    (car) => `<option value="${car.id}" ${car.id === selection.carId ? "selected" : ""}>${car.name}</option>`,
  ).join("");
  const circuits = CITY.circuits
    .map((circuit) => `<option value="${circuit.id}" ${circuit.id === selection.circuitId ? "selected" : ""}>${circuit.name}</option>`)
    .join("");
  root.innerHTML = `
    <section class="menu" data-testid="main-menu">
      <p class="eyebrow">Downtown Toronto</p>
      <h1>Sky Race</h1>
      <p class="muted">Closed street circuits through the financial district, waterfront, and old town.</p>
      <div class="mode-row">
        <button data-mode="quick" class="${selection.mode === "quick" ? "active" : ""}">Quick race</button>
        <button data-mode="time-trial" class="${selection.mode === "time-trial" ? "active" : ""}">Time trial</button>
        <button data-mode="free-roam" class="${selection.mode === "free-roam" ? "active" : ""}">Free roam</button>
      </div>
      <label>Car <select data-field="carId">${cars}</select></label>
      <label>Circuit <select data-field="circuitId" ${selection.mode === "free-roam" ? "disabled" : ""}>${circuits}</select></label>
      <label>Laps <select data-field="laps" ${selection.mode === "free-roam" ? "disabled" : ""}>
        ${[1, 2, 3, 4, 5].map((laps) => `<option value="${laps}" ${laps === selection.laps ? "selected" : ""}>${laps}</option>`).join("")}
      </select></label>
      <label>Difficulty <select data-field="difficulty" ${selection.mode !== "quick" ? "disabled" : ""}>
        ${["easy", "medium", "hard"].map((level) => `<option value="${level}" ${level === selection.difficulty ? "selected" : ""}>${level}</option>`).join("")}
      </select></label>
      <label>Weather <select data-setting="weather">
        ${["dry", "rain", "snow"].map((level) => `<option value="${level}" ${settings.weather === level ? "selected" : ""}>${level}</option>`).join("")}
      </select></label>
      <label>Time of day <select data-setting="timeOfDay">
        ${["morning", "day", "dusk", "night"].map((level) => `<option value="${level}" ${settings.timeOfDay === level ? "selected" : ""}>${level}</option>`).join("")}
      </select></label>
      <div class="menu-actions">
        <button class="primary" data-action="start">Start</button>
        <button data-action="settings">Settings</button>
      </div>
      <p class="muted attribution">${CITY.source.attribution}</p>
      <p class="muted">Assists ${settings.abs ? "ABS" : "ABS off"}, graphics ${settings.graphics}, ${settings.weather}, ${settings.timeOfDay}.</p>
    </section>
  `;
}

export function renderSettings(root: HTMLElement, settings: GameSettings): void {
  root.innerHTML = `
    <section class="menu" data-testid="settings-menu">
      <h1>Settings</h1>
      <label><input type="checkbox" data-setting="abs" ${settings.abs ? "checked" : ""}/> ABS</label>
      <label><input type="checkbox" data-setting="tractionControl" ${settings.tractionControl ? "checked" : ""}/> Traction control</label>
      <label><input type="checkbox" data-setting="stabilityControl" ${settings.stabilityControl ? "checked" : ""}/> Stability control</label>
      <label>Steer sensitivity
        <input type="range" min="0.4" max="1.6" step="0.1" data-setting="steerSensitivity" value="${settings.controls.steerSensitivity}"/>
        <span>${settings.controls.steerSensitivity.toFixed(1)}</span>
      </label>
      <label>Throttle key
        <select data-setting="throttleKey">
          ${["KeyW", "ArrowUp"].map((key) => `<option value="${key}" ${settings.controls.throttleKey === key ? "selected" : ""}>${key}</option>`).join("")}
        </select>
      </label>
      <label>Brake key
        <select data-setting="brakeKey">
          ${["KeyS", "ArrowDown"].map((key) => `<option value="${key}" ${settings.controls.brakeKey === key ? "selected" : ""}>${key}</option>`).join("")}
        </select>
      </label>
      <label>Graphics
        <select data-setting="graphics">
          ${["low", "medium", "high"].map((level) => `<option value="${level}" ${settings.graphics === level ? "selected" : ""}>${level}</option>`).join("")}
        </select>
      </label>
      <label>Weather
        <select data-setting="weather">
          ${["dry", "rain", "snow"].map((level) => `<option value="${level}" ${settings.weather === level ? "selected" : ""}>${level}</option>`).join("")}
        </select>
      </label>
      <label>Time of day
        <select data-setting="timeOfDay">
          ${["morning", "day", "dusk", "night"].map((level) => `<option value="${level}" ${settings.timeOfDay === level ? "selected" : ""}>${level}</option>`).join("")}
        </select>
      </label>
      <label><input type="checkbox" data-setting="weatherEffects" ${settings.weatherEffects ? "checked" : ""}/> Weather effects</label>
      <label><input type="checkbox" data-setting="tires" ${settings.tires ? "checked" : ""}/> Tire temperature and wear</label>
      <label><input type="checkbox" data-setting="fuel" ${settings.fuel ? "checked" : ""}/> Fuel burn</label>
      <label><input type="checkbox" data-setting="drafting" ${settings.drafting ? "checked" : ""}/> Drafting</label>
      <label><input type="checkbox" data-setting="damage" ${settings.damage ? "checked" : ""}/> Damage</label>
      <label>Master volume
        <input type="range" min="0" max="1" step="0.05" data-setting="masterVolume" value="${settings.masterVolume}"/>
      </label>
      <label>Engine volume
        <input type="range" min="0" max="1" step="0.05" data-setting="engineVolume" value="${settings.engineVolume}"/>
      </label>
      <label>Effects volume
        <input type="range" min="0" max="1" step="0.05" data-setting="effectsVolume" value="${settings.effectsVolume}"/>
      </label>
      <div class="menu-actions">
        <button class="primary" data-action="back">Back</button>
      </div>
    </section>
  `;
}

export function renderRaceHud(
  root: HTMLElement,
  car: CarDefinition,
  telemetry: VehicleTelemetry,
  snapshot: RaceSnapshot,
  cameraMode: string,
): void {
  const position = snapshot.standings.find((item) => item.id === "player")?.position ?? 1;
  const gap = snapshot.standings.find((item) => item.id === "player")?.gap ?? 0;
  const gapLabel = snapshot.player.finished ? `${gap.toFixed(2)} s` : `${gap.toFixed(0)} m`;
  const sectors = snapshot.player.sectorTimes
    .map((time, index) => (time === null ? `S${index + 1} --` : `S${index + 1} ${time.toFixed(2)}`))
    .join(" · ");
  const countdown = snapshot.phase === "countdown" ? Math.max(1, Math.ceil(snapshot.countdown)) : snapshot.raceTime < 0.7 ? "GO" : "";
  root.innerHTML = `
    <section class="panel top-left">
      <h1>${car.name}</h1>
      <div class="muted">${snapshot.circuitName}</div>
      <div class="street">${snapshot.street}</div>
      <div class="muted">${snapshot.mode === "free-roam" ? "Free roam" : `Lap ${snapshot.player.lap} / ${snapshot.laps}`}</div>
      ${snapshot.mode === "quick" ? `<div class="place">P${position}</div>` : ""}
      ${snapshot.mode === "quick" ? `<div class="muted">Gap ${gapLabel}</div>` : ""}
      ${snapshot.mode === "free-roam" ? "" : `<div class="muted">${sectors}</div>`}
      ${snapshot.player.penalty > 0 ? `<div class="muted">Penalty ${snapshot.player.penalty.toFixed(0)} s</div>` : ""}
      ${snapshot.player.lapInvalid ? `<div class="muted">Lap invalidated</div>` : ""}
    </section>
    <section class="panel top-right">
      <div class="speed">${telemetry.speedKmh.toFixed(0)} <span class="muted">km/h</span></div>
      <div class="muted">${Math.round(telemetry.rpm)} rpm · gear ${gearLabel(telemetry.gear)}</div>
      <div class="muted">${formatTime(snapshot.player.lapTime)} · best ${formatTime(snapshot.player.bestLap)}</div>
      <div class="muted">S${snapshot.player.sector + 1} · ${cameraMode}</div>
      <div class="muted">${snapshot.weather} · ${snapshot.timeOfDay} · wet ${snapshot.wetness.toFixed(2)}</div>
    </section>
    ${cameraMode === "cockpit" ? dashboard(telemetry) : ""}
    <canvas id="minimap" width="180" height="180" aria-label="Minimap"></canvas>
    ${countdown !== "" ? `<div class="countdown" data-testid="countdown">${countdown}</div>` : ""}
    ${snapshot.warning ? `<div class="warning" data-testid="warning">${snapshot.warning}</div>` : ""}
    <section class="panel bottom">
      <div class="muted">W throttle, S brake, A D steer, Space handbrake, Backspace reset, Esc pause, C camera</div>
      <div class="muted attribution">${CITY.source.attribution}</div>
    </section>
  `;
  drawMinimap(snapshot);
}

export function renderPause(root: HTMLElement): void {
  root.innerHTML = `
    <section class="menu" data-testid="pause-menu">
      <h1>Paused</h1>
      <div class="menu-actions">
        <button class="primary" data-action="resume">Resume</button>
        <button data-action="restart">Restart</button>
        <button data-action="quit">Quit to menu</button>
      </div>
    </section>
  `;
}

export function renderResults(root: HTMLElement, snapshot: RaceSnapshot): void {
  const rows = snapshot.standings
    .map((row) => {
      const racer = snapshot.racers.find((item) => item.id === row.id);
      const time = formatRaceResult(racer?.finishTime ?? null, racer?.penalty ?? 0, row.finished);
      const note = row.photoFinish ? " photo finish" : "";
      return `<li><span>P${row.position} ${row.name}</span><span>${time}${note}</span><span>${racer?.bestLap ? formatTime(racer.bestLap) : ""}</span></li>`;
    })
    .join("");
  root.innerHTML = `
    <section class="menu" data-testid="results-screen">
      <h1>Results</h1>
      <p class="muted">${snapshot.circuitName}</p>
      <ol class="results">${rows}</ol>
      <p class="muted">Best lap ${formatTime(snapshot.player.bestLap)}${snapshot.bestLap ? ` · saved ${formatTime(snapshot.bestLap.time)}` : ""}</p>
      <div class="menu-actions">
        <button class="primary" data-action="again">Race again</button>
        <button data-action="replay">Watch replay</button>
        <button data-action="quit">Back to menu</button>
      </div>
    </section>
  `;
}

export function renderReplay(root: HTMLElement, snapshot: RaceSnapshot, time: number, cameraMode: string): void {
  root.innerHTML = `
    <section class="panel top-left" data-testid="replay-screen">
      <h1>Replay</h1>
      <div class="muted">${snapshot.circuitName}</div>
      <div class="muted" data-replay-time>${time.toFixed(1)} s · ${cameraMode}</div>
    </section>
    <section class="panel bottom">
      <div class="muted">C cycles the camera. Esc returns to the results.</div>
      <button data-action="results">Back to results</button>
    </section>
  `;
}

function dashboard(telemetry: VehicleTelemetry): string {
  return `
    <section class="dashboard" data-testid="dashboard">
      <div>${telemetry.speedKmh.toFixed(0)} km/h</div>
      <div>${Math.round(telemetry.rpm)} rpm</div>
      <div>Gear ${gearLabel(telemetry.gear)}</div>
      <div>Fuel ${telemetry.fuelKg.toFixed(1)} kg</div>
      <div>Tires ${telemetry.tireTempC.toFixed(0)} C</div>
      <div>Wear ${(telemetry.tireWear * 100).toFixed(0)}%</div>
      <div>Damage ${(telemetry.damage * 100).toFixed(0)}%</div>
    </section>
  `;
}

function nearbyRoadPoints(x: number, z: number): number[] {
  const points: number[] = [];
  for (const road of CITY.roads) {
    for (let i = 0; i < road.pts.length; i += 2) {
      const px = road.pts[i]!;
      const pz = road.pts[i + 1]!;
      if (Math.hypot(px - x, pz - z) <= 220) points.push(px, pz);
    }
  }
  return points.length > 0 ? points : [x, z];
}

function drawMinimap(snapshot: RaceSnapshot): void {
  const canvas = document.querySelector<HTMLCanvasElement>("#minimap");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "rgba(12,16,22,0.72)";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const circuit = snapshot.mode === "free-roam" ? undefined : CITY.circuits.find((item) => item.id === snapshot.circuitId);
  const points = circuit ? circuit.line : nearbyRoadPoints(snapshot.player.x, snapshot.player.z);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    minX = Math.min(minX, points[i]!);
    maxX = Math.max(maxX, points[i]!);
    minZ = Math.min(minZ, points[i + 1]!);
    maxZ = Math.max(maxZ, points[i + 1]!);
  }
  for (const racer of snapshot.racers) {
    minX = Math.min(minX, racer.x);
    maxX = Math.max(maxX, racer.x);
    minZ = Math.min(minZ, racer.z);
    maxZ = Math.max(maxZ, racer.z);
  }
  const pad = 16;
  const scale = Math.min((canvas.width - pad * 2) / Math.max(1, maxX - minX), (canvas.height - pad * 2) / Math.max(1, maxZ - minZ));
  const mapX = (x: number) => pad + (x - minX) * scale;
  const mapZ = (z: number) => canvas.height - (pad + (z - minZ) * scale);
  ctx.strokeStyle = "#d7a441";
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (circuit) {
    for (let i = 0; i < points.length; i += 2) {
      const x = mapX(points[i]!);
      const z = mapZ(points[i + 1]!);
      if (i === 0) ctx.moveTo(x, z);
      else ctx.lineTo(x, z);
    }
    ctx.closePath();
  } else {
    let drawing = false;
    for (const road of CITY.roads) {
      drawing = false;
      for (let i = 0; i < road.pts.length; i += 2) {
        const x = road.pts[i]!;
        const z = road.pts[i + 1]!;
        if (Math.hypot(x - snapshot.player.x, z - snapshot.player.z) > 220) {
          drawing = false;
          continue;
        }
        if (!drawing) {
          ctx.moveTo(mapX(x), mapZ(z));
          drawing = true;
        } else ctx.lineTo(mapX(x), mapZ(z));
      }
    }
  }
  ctx.stroke();
  for (const racer of snapshot.racers) {
    ctx.fillStyle = racer.isPlayer ? "#f4f1ea" : "#7eb6d9";
    ctx.beginPath();
    ctx.arc(mapX(racer.x), mapZ(racer.z), racer.isPlayer ? 4 : 3, 0, Math.PI * 2);
    ctx.fill();
  }
}
