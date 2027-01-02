import * as THREE from "three";
import { GradePass } from "../../../src/fx/postfx/grading";

// A clear sky from deep blue to a bright horizon. Black and HDR white
// strips sit outside the sky so the two ends of the curve are measurable.
export function measureSky() {
  const height = 512;
  const source = new Float32Array(height * 4);
  for (let y = 0; y < height; y++) {
    const t = (y - 16) / (height - 33);
    const sky = [0.025 + t * 0.82, 0.08 + t * 0.86, 0.24 + t * 0.9];
    source.set([...(t < 0 ? [0, 0, 0] : t > 1 ? [12, 12, 12] : sky), 1], y * 4);
  }
  const renderer = new THREE.WebGLRenderer();
  const input = new THREE.DataTexture(source, 1, height, THREE.RGBAFormat, THREE.FloatType);
  input.needsUpdate = true;
  const target = new THREE.WebGLRenderTarget(1, height, { type: THREE.FloatType });
  const pass = new GradePass("high");
  pass.resize(1, height);
  function frame() {
    pass.apply(renderer, input, target, 10);
    const rgba = new Float32Array(source.length);
    renderer.readRenderTargetPixels(target, 0, 0, 1, height, rgba);
    return Array.from({ length: height }, (_, y) => {
      const i = 4 * y;
      return 255 * (0.2126 * rgba[i]! + 0.7152 * rgba[i + 1]! + 0.0722 * rgba[i + 2]!);
    });
  }
  pass.enabled = false;
  const baseline = frame();
  pass.enabled = true;
  pass.setLook("film");
  pass.grain = false;
  pass.vignette = false;
  const day = frame();
  pass.setConditions("dusk", "dry");
  const dusk = frame();
  pass.setConditions("blueHour", "dry");
  const blue = frame();
  pass.grain = pass.vignette = true;
  pass.enabled = false;
  const restored = frame();
  pass.dispose();
  target.dispose();
  input.dispose();
  renderer.dispose();
  return {
    finite: [day, dusk, blue].every(values => values.every(Number.isFinite)),
    levels: new Set(day.slice(16, -16).map(Math.round)).size,
    shadow: day.slice(0, 16).reduce((a, b) => a + b) / 16,
    clipped: day.slice(-16).filter(l => l >= 254.5).length / 16,
    difference: Math.max(...dusk.map((l, i) => Math.abs(l - blue[i]!))),
    changed: Math.max(...day.map((l, i) => Math.abs(l - baseline[i]!))),
    error: Math.max(...restored.map((l, i) => Math.abs(l - baseline[i]!))),
  };
}
