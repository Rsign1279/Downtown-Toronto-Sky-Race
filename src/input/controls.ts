import type { DriveInput, GearboxMode } from "../sim/types";

export interface ControlState {
  input: DriveInput;
  reset: boolean;
  cycleCar: number;
  toggleCamera: boolean;
  toggleOverhead: boolean;
  course: "free" | "financial-loop" | "waterfront-loop" | "old-town-loop" | null;
  assistToggle: { abs: boolean; tractionControl: boolean; stabilityControl: boolean };
}

const keys = new Set<string>();
const pressed = new Set<string>();
let padShiftUp = false;
let padShiftDown = false;

export function bindControls(): void {
  window.addEventListener("keydown", (event) => {
    keys.add(event.code);
    if (!event.repeat) pressed.add(event.code);
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.code)) event.preventDefault();
  });
  window.addEventListener("keyup", (event) => {
    keys.delete(event.code);
  });
}

function axis(negative: string[], positive: string[]): number {
  const neg = negative.some((code) => keys.has(code)) ? 1 : 0;
  const pos = positive.some((code) => keys.has(code)) ? 1 : 0;
  return pos - neg;
}

export function sampleControls(mode: GearboxMode): ControlState {
  const pad = navigator.getGamepads?.()[0] ?? null;
  const steerKeys = axis(["ArrowLeft", "KeyA"], ["ArrowRight", "KeyD"]);
  const throttleKeys = keys.has("ArrowUp") || keys.has("KeyW") ? 1 : 0;
  const brakeKeys = keys.has("ArrowDown") || keys.has("KeyS") ? 1 : 0;
  const padSteer = pad ? pad.axes[0] ?? 0 : 0;
  const padThrottle = pad ? pad.buttons[7]?.value ?? 0 : 0;
  const padBrake = pad ? pad.buttons[6]?.value ?? 0 : 0;
  const handbrake = keys.has("Space") || Boolean(pad?.buttons[0]?.pressed) ? 1 : 0;
  const padUp = Boolean(pad?.buttons[5]?.pressed);
  const padDown = Boolean(pad?.buttons[4]?.pressed);
  const shiftUp = consumeEdge("KeyE") || (padUp && !padShiftUp);
  const shiftDown = consumeEdge("KeyQ") || (padDown && !padShiftDown);
  padShiftUp = padUp;
  padShiftDown = padDown;

  const input: DriveInput = {
    throttle: Math.max(throttleKeys, padThrottle),
    brake: Math.max(brakeKeys, padBrake),
    steer: Math.max(-1, Math.min(1, steerKeys !== 0 ? steerKeys : padSteer)),
    handbrake,
    clutch: keys.has("KeyX") ? 1 : 0,
    shiftUp,
    shiftDown,
    requestReverse: consumeEdge("KeyR"),
    requestNeutral: consumeEdge("KeyN"),
    gearboxMode: consumeEdge("KeyG") ? (mode === "automatic" ? "manual" : "automatic") : null,
  };

  return {
    input,
    reset: consumeEdge("Backspace"),
    cycleCar: consumeEdge("BracketRight") ? 1 : consumeEdge("BracketLeft") ? -1 : 0,
    toggleCamera: consumeEdge("KeyC"),
    toggleOverhead: consumeEdge("KeyO"),
    course: consumeEdge("Digit0")
      ? "free"
      : consumeEdge("Digit4")
        ? "financial-loop"
        : consumeEdge("Digit5")
          ? "waterfront-loop"
          : consumeEdge("Digit6")
            ? "old-town-loop"
            : null,
    assistToggle: {
      abs: consumeEdge("Digit1"),
      tractionControl: consumeEdge("Digit2"),
      stabilityControl: consumeEdge("Digit3"),
    },
  };
}

export function consumeEdge(code: string): boolean {
  if (!pressed.has(code)) return false;
  pressed.delete(code);
  return true;
}
