import * as THREE from "three";

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

function alphaTexture(w: number, h: number, sample: (x: number, y: number) => [number, number, number, number]): THREE.DataTexture {
  const data = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const c = sample((i + 0.5) / w, (j + 0.5) / h);
      for (let k = 0; k < 4; k++) data[(j * w + i) * 4 + k] = Math.round(clamp01(c[k]!) * 255);
    }
  }
  const texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** Soft footprint shadow: a rounded body core, a wide penumbra and darker tire contact spots. */
export function contactTexture(): THREE.DataTexture {
  return alphaTexture(64, 128, (u, v) => {
    const x = Math.abs(u - 0.5) * 2;
    const z = Math.abs(v - 0.5) * 2;
    const box = (hx: number, hz: number, soft: number): number => {
      const dx = Math.max(0, x - hx);
      const dz = Math.max(0, (z - hz) * 1.9);
      const t = clamp01(1 - Math.hypot(dx, dz) / soft);
      return t * t * (3 - 2 * t);
    };
    const spot = Math.exp(-(((x - 0.64) / 0.16) ** 2) - ((z - 0.5) / 0.09) ** 2);
    const edge = clamp01((1 - x) * 8) * clamp01((1 - z) * 12);
    return [0, 0, 0, (0.62 * box(0.5, 0.68, 0.42) + 0.28 * box(0.62, 0.76, 0.2) + 0.22 * spot) * edge];
  });
}

export function glowTexture(): THREE.DataTexture {
  return alphaTexture(64, 64, (u, v) => {
    const r = Math.hypot(u - 0.5, v - 0.5) * 2;
    const f = clamp01(1 - r);
    const g = f * f * f * 0.8 + Math.exp(-r * r * 26) * 0.5;
    const e = g * clamp01((1 - r) * 5);
    return [e, e, e, 1];
  });
}

export function scratchTexture(): THREE.DataTexture {
  const w = 128;
  const field = new Float32Array(w * w);
  let seed = 4711;
  const rand = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let k = 0; k < 90; k++) {
    let x = rand() * w;
    let y = rand() * w;
    const a = -0.25 + rand() * 0.5;
    const len = 10 + rand() * 60;
    const strength = 0.3 + rand() * 0.7;
    for (let i = 0; i < len; i++) {
      const at = (Math.floor(y) % w) * w + (Math.floor(x) % w);
      if (at >= 0) field[at] = Math.max(field[at]!, strength);
      x = (x + Math.cos(a) + w) % w;
      y = (y + Math.sin(a) + (rand() - 0.5) * 0.4 + w) % w;
    }
  }
  return alphaTexture(w, w, (u, v) => {
    const s = field[Math.floor(v * w) * w + Math.floor(u * w)]!;
    const r = Math.hypot(u - 0.5, v - 0.5) * 2;
    const fade = clamp01((1 - r) * 2.2);
    const scuff = clamp01(0.55 + 0.45 * Math.sin(u * 19 + Math.sin(v * 13) * 2) * Math.sin(v * 23)) * 0.55;
    const tone = 0.1 + s * 0.45;
    return [tone, tone * 0.97, tone * 0.93, clamp01(s * 0.9 + scuff) * fade];
  });
}

/** Per car decal atlas: race number, licence plate, accent and secondary colours. Needs a DOM canvas. */
export function decalAtlas(number: string, plate: string, accent: string, second: string): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.clearRect(0, 0, 512, 512);
  g.fillStyle = accent;
  g.fillRect(256, 256, 256, 256);
  g.fillStyle = second;
  g.fillRect(256, 128, 256, 128);
  const gap = g.createLinearGradient(116, 0, 140, 0);
  for (const [at, alpha] of [[0, 0], [0.3, 0.2], [0.38, 0.94], [0.6, 0.94], [0.66, 0.2]] as const) gap.addColorStop(at, `rgba(4,5,7,${alpha})`);
  // The folded edge of the next panel catches a thread of light.
  for (const [at, alpha] of [[0.67, 0.12], [0.74, 0.17], [0.86, 0]] as const) gap.addColorStop(at, `rgba(235,240,246,${alpha})`);
  g.fillStyle = gap;
  g.fillRect(0, 256, 256, 256);

  g.fillStyle = "#f4f4f1";
  g.beginPath();
  g.roundRect(10, 10, 236, 236, 26);
  g.fill();
  g.fillStyle = "#101215";
  g.font = "italic 900 170px 'Arial Narrow', Arial, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(number, 122, 126, 200);
  g.fillRect(24, 206, 208, 22);
  g.fillStyle = "#f4f4f1";
  g.font = "700 17px Arial, sans-serif";
  g.fillText("SKY RACE TORONTO", 128, 218, 196);

  g.fillStyle = "#f2f4f6";
  g.fillRect(256, 0, 256, 128);
  g.strokeStyle = "#23406e";
  g.lineWidth = 5;
  g.strokeRect(261, 5, 246, 118);
  g.fillStyle = "#23406e";
  g.font = "700 20px Arial, sans-serif";
  g.fillText("SKY RACE CITY", 384, 24, 200);
  g.font = "700 62px 'Arial Narrow', Arial, sans-serif";
  g.fillText(plate, 384, 74, 226);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  // Flat swatch decals reuse a single UV point, where anisotropic filtering corrupts tiles on Mesa llvmpipe.
  texture.anisotropy = 1;
  return texture;
}
