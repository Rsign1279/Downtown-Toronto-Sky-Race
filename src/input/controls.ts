import type { DriveInput, GearboxMode } from "../sim/types";
import type { ControlSettings } from "../game/storage";
import { DEFAULT_SETTINGS } from "../game/storage";

export interface ControlState {
  input: DriveInput;
  reset: boolean;
  pause: boolean;
  cycleCar: number;
  toggleCamera: boolean;
  cycleCamera: boolean;
  toggleOverhead: boolean;
  course: "free" | "financial-loop" | "waterfront-loop" | "old-town-loop" | null;
  assistToggle: { abs: boolean; tractionControl: boolean; stabilityControl: boolean };
}

const keys = new Set<string>();
const pressed = new Set<string>();
const latched = new Set<string>();
let padShiftUp = false;
let padShiftDown = false;
let padIgnored = false;
let settings: ControlSettings = { ...DEFAULT_SETTINGS.controls };

export function releaseControls(): void {
  keys.clear();
  pressed.clear();
  latched.clear();
  padShiftUp = false;
  padShiftDown = false;
}

export function bindControls(): void {
  window.addEventListener("keydown", (event) => {
    keys.add(event.code);
    latched.add(event.code);
    if (!event.repeat) pressed.add(event.code);
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.code)) event.preventDefault();
  });
  window.addEventListener("keyup", (event) => {
    keys.delete(event.code);
    latched.delete(event.code);
  });
  window.addEventListener("blur", () => releaseControls());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) releaseControls();
  });
  window.addEventListener("gamepaddisconnected", () => {
    releaseControls();
    padIgnored = true;
  });
  window.addEventListener("gamepadconnected", () => {
    padIgnored = false;
  });
}

export function setControlSettings(next: ControlSettings): void {
  settings = { ...next };
}

function axis(negative: string[], positive: string[]): number {
  const neg = negative.some((code) => keys.has(code) || latched.has(code)) ? 1 : 0;
  const pos = positive.some((code) => keys.has(code) || latched.has(code)) ? 1 : 0;
  return pos - neg;
}

export function sampleControls(mode: GearboxMode): ControlState {
  const livePad = navigator.getGamepads?.()[0] ?? null;
  if (!livePad) padIgnored = false;
  const pad = padIgnored ? null : livePad;
  const steerKeys = axis(["ArrowLeft", settings.leftKey], ["ArrowRight", settings.rightKey]);
  const throttleKeys = keys.has("ArrowUp") || keys.has(settings.throttleKey) || latched.has("ArrowUp") || latched.has(settings.throttleKey) ? 1 : 0;
  const brakeKeys = keys.has("ArrowDown") || keys.has(settings.brakeKey) || latched.has("ArrowDown") || latched.has(settings.brakeKey) ? 1 : 0;
  const padSteer = pad ? pad.axes[0] ?? 0 : 0;
  const padThrottle = pad ? pad.buttons[7]?.value ?? 0 : 0;
  const padBrake = pad ? pad.buttons[6]?.value ?? 0 : 0;
  const cameraEdge = consumeEdge("KeyC");
  const handbrake = keys.has("Space") || latched.has("Space") || Boolean(pad?.buttons[0]?.pressed) ? 1 : 0;
  const padUp = Boolean(pad?.buttons[5]?.pressed);
  const padDown = Boolean(pad?.buttons[4]?.pressed);
  const shiftUp = consumeEdge("KeyE") || (padUp && !padShiftUp);
  const shiftDown = consumeEdge("KeyQ") || (padDown && !padShiftDown);
  padShiftUp = padUp;
  padShiftDown = padDown;
  const sensitivity = settings.steerSensitivity;

  const input: DriveInput = {
    throttle: Math.max(throttleKeys, padThrottle),
    brake: Math.max(brakeKeys, padBrake),
    steer: Math.max(-1, Math.min(1, (steerKeys !== 0 ? steerKeys : padSteer) * sensitivity)),
    handbrake,
    clutch: keys.has("KeyX") || latched.has("KeyX") ? 1 : 0,
    shiftUp,
    shiftDown,
    requestReverse: consumeEdge("KeyR"),
    requestNeutral: consumeEdge("KeyN"),
    gearboxMode: consumeEdge("KeyG") ? (mode === "automatic" ? "manual" : "automatic") : null,
  };

  const state: ControlState = {
    input,
    reset: consumeEdge("Backspace"),
    pause: consumeEdge("Escape"),
    cycleCar: consumeEdge("BracketRight") ? 1 : consumeEdge("BracketLeft") ? -1 : 0,
    toggleCamera: cameraEdge,
    cycleCamera: cameraEdge,
    toggleOverhead: consumeEdge("KeyO"),
    course: null,
    assistToggle: {
      abs: false,
      tractionControl: false,
      stabilityControl: false,
    },
  };
  latched.clear();
  return state;
}

export function consumeEdge(code: string): boolean {
  if (!pressed.has(code)) return false;
  pressed.delete(code);
  return true;
}
