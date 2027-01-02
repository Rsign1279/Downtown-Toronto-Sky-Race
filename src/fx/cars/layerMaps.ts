import * as THREE from "three";

/** Everything the paint layers read, stacked in one array texture so the whole feature costs one texture unit. */
export const LAYER = { wear: 0, drops: 1, runs: 2, weave: 3, flake: 4 } as const;
export const LAYER_SIZE = 512;
const S = LAYER_SIZE;
const COUNT = 5;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const byte = (v: number): number => Math.round(clamp01(v) * 255);

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

/** Value noise that repeats after `cells` cells, summed over octaves. Mean stays near 0.5. */
function clouds(cells: number, octaves: number, seed: number): Float32Array {
  const out = new Float32Array(S * S);
  let gain = 0.5;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const n = cells * 2 ** o;
    const rand = random(seed + o * 977);
    const grid = Float32Array.from({ length: n * n }, rand);
    for (let y = 0; y < S; y++) {
      const gy = (y / S) * n;
      const y0 = Math.floor(gy);
      const fy = (gy - y0) ** 2 * (3 - 2 * (gy - y0));
      const top = y0 * n;
      const low = ((y0 + 1) % n) * n;
      for (let x = 0; x < S; x++) {
        const gx = (x / S) * n;
        const x0 = Math.floor(gx);
        const fx = (gx - x0) ** 2 * (3 - 2 * (gx - x0));
        const x1 = (x0 + 1) % n;
        const a = grid[top + x0]! + (grid[top + x1]! - grid[top + x0]!) * fx;
        const b = grid[low + x0]! + (grid[low + x1]! - grid[low + x0]!) * fx;
        out[y * S + x]! += (a + (b - a) * fy) * gain;
      }
    }
    total += gain;
    gain *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i]! /= total;
  return out;
}

const at = (x: number, y: number): number => (((Math.floor(y) % S) + S) % S) * S + (((Math.floor(x) % S) + S) % S);

/** Hairline arcs left by washing plus a few longer straight scratches. */
function scratches(): Float32Array {
  const out = new Float32Array(S * S);
  const rand = random(90210);
  const stroke = (x: number, y: number, angle: number, bend: number, length: number, strength: number): void => {
    for (let i = 0; i < length; i += 0.7) {
      const fade = Math.sin((i / length) * Math.PI) ** 0.5;
      const k = at(x, y);
      out[k] = Math.max(out[k]!, strength * fade);
      x += Math.cos(angle) * 0.7;
      y += Math.sin(angle) * 0.7;
      angle += bend * 0.7;
    }
  };
  for (let i = 0; i < 620; i++) stroke(rand() * S, rand() * S, rand() * Math.PI * 2, (rand() - 0.5) * 0.03, 40 + rand() * 90, 0.18 + rand() * 0.3);
  for (let i = 0; i < 16; i++) stroke(rand() * S, rand() * S, (rand() - 0.5) * 0.7, (rand() - 0.5) * 0.002, 50 + rand() * 150, 0.7 + rand() * 0.3);
  return out;
}

/** Water beads: slope in r and g, height in b, and a random id in a so density can follow the rain. */
function drops(data: Uint8Array, offset: number): void {
  const height = new Float32Array(S * S);
  const id = new Float32Array(S * S).fill(1);
  const rand = random(4242);
  for (let i = 0; i < 1500; i++) {
    const cx = rand() * S;
    const cy = rand() * S;
    const r = 3 + 11 * rand() ** 3.2;
    const tag = rand();
    const squash = 0.82 + rand() * 0.3;
    for (let y = -Math.ceil(r * 1.3); y <= r * 1.3; y++) {
      for (let x = -Math.ceil(r * 1.3); x <= r * 1.3; x++) {
        const d = Math.hypot(x / squash, y * squash) / r;
        if (d >= 1) continue;
        const h = Math.sqrt(1 - d * d);
        const k = at(cx + x, cy + y);
        if (h > height[k]!) {
          height[k] = h;
          id[k] = tag;
        }
      }
    }
  }
  slopes(data, offset, height, 1.5, (k) => [height[k]! > 0 ? 0.35 + 0.65 * height[k]! : 0, id[k]!]);
}

/** Rivulets down the sides: slope, water, and an uneven grain the snow uses for its crust. */
function runs(data: Uint8Array, offset: number): void {
  const height = new Float32Array(S * S);
  const rand = random(1717);
  for (let i = 0; i < 46; i++) {
    let x = rand() * S;
    const y0 = rand() * S;
    const length = 90 + rand() * 330;
    const width = 2 + rand() * 3.4;
    let drift = 0;
    for (let j = 0; j < length; j++) {
      drift = drift * 0.94 + (rand() - 0.5) * 0.35;
      x += drift;
      // The head of a rivulet is a full bead, its tail thins out above it.
      const t = j / length;
      const w = width * (t < 0.04 ? 1.45 : 1 - t * 0.55);
      for (let q = -Math.ceil(w); q <= w; q++) {
        const d = Math.abs(q) / w;
        if (d >= 1) continue;
        const k = at(x + q, y0 + j);
        height[k] = Math.max(height[k]!, Math.sqrt(1 - d * d) * (1 - t * 0.75));
      }
    }
  }
  const grain = clouds(48, 3, 55);
  slopes(data, offset, height, 1.4, (k) => [height[k]!, grain[k]!]);
}

function slopes(data: Uint8Array, offset: number, height: Float32Array, scale: number, rest: (k: number) => [number, number]): void {
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const k = y * S + x;
      const o = offset + k * 4;
      const [b, a] = rest(k);
      data[o] = byte(0.5 + (height[at(x - 1, y)]! - height[at(x + 1, y)]!) * scale * 0.5);
      data[o + 1] = byte(0.5 + (height[at(x, y - 1)]! - height[at(x, y + 1)]!) * scale * 0.5);
      data[o + 2] = byte(b);
      data[o + 3] = byte(a);
    }
  }
}

/** Moulded text for the tire sidewall. Empty outside a browser. */
function lettering(): Uint8ClampedArray | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = S;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.fillStyle = "#000";
  g.fillRect(0, 0, S, S);
  g.fillStyle = "#fff";
  g.textBaseline = "middle";
  // One texture wraps a third of the tire, so the letters are drawn narrow and tall.
  g.setTransform(0.62, 0, 0, 4.1, 0, S * 0.52);
  g.font = "italic 900 74px Arial, sans-serif";
  g.fillText("LAKE ONTARIO", 20, 0);
  g.font = "700 30px Arial, sans-serif";
  g.fillText("SPORT 305/30", 600, 0);
  return g.getImageData(0, 0, S, S).data;
}

/** 2x2 twill: tow brightness in r, tow direction in g, tire lettering in b, height between tows in a. */
function weave(data: Uint8Array, offset: number): void {
  const text = lettering();
  const tow = S / 64;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const o = offset + (y * S + x) * 4;
      const tx = Math.floor(x / tow);
      const ty = Math.floor(y / tow);
      const warp = (((tx - ty) % 4) + 4) % 4 < 2;
      const across = ((warp ? x : y) % tow) / tow;
      const round = Math.sin((across + 0.5 / tow) * Math.PI);
      data[o] = byte(0.25 + 0.75 * round);
      data[o + 1] = warp ? 255 : 0;
      data[o + 2] = text ? text[(y * S + x) * 4]! : 0;
      data[o + 3] = byte(round);
    }
  }
}

let cached: Uint8Array | null = null;

/** The pixels are built once per page and shared by every later texture. */
export function layerPixels(): Uint8Array {
  if (cached) return cached;
  const plane = S * S * 4;
  const data = new Uint8Array(plane * COUNT);
  const hair = scratches();
  const dust = clouds(5, 5, 11);
  const peel = clouds(64, 2, 23);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const k = y * S + x;
      const o = k * 4;
      data[o] = byte(hair[k]!);
      data[o + 1] = byte((dust[k]! - 0.5) * 1.7 + 0.5);
      data[o + 2] = byte(0.5 + (peel[at(x - 1, y)]! - peel[at(x + 1, y)]!) * 2.4);
      data[o + 3] = byte(0.5 + (peel[at(x, y - 1)]! - peel[at(x, y + 1)]!) * 2.4);
    }
  }
  drops(data, plane * LAYER.drops);
  runs(data, plane * LAYER.runs);
  weave(data, plane * LAYER.weave);
  const rand = random(777);
  for (let o = plane * LAYER.flake; o < plane * (LAYER.flake + 1); o += 4) {
    data[o] = byte(rand());
    data[o + 1] = byte(rand());
    data[o + 2] = byte(rand());
    data[o + 3] = 255;
  }
  cached = data;
  return data;
}

export function layerTexture(): THREE.DataArrayTexture {
  const texture = new THREE.DataArrayTexture(layerPixels() as Uint8Array<ArrayBuffer>, S, S, COUNT);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  // Mipmaps average every pattern back to flat, which is what keeps scratches and flake from sparkling at a distance.
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

let common: THREE.DataArrayTexture | null = null;
let users = 0;

/** The one pattern texture all layered paint shares. Every take needs one release, and the last one frees it. */
export function takeLayerTexture(): THREE.DataArrayTexture {
  users += 1;
  return (common ??= layerTexture());
}

export function releaseLayerTexture(): void {
  if (users === 0) return;
  users -= 1;
  if (users > 0) return;
  common?.dispose();
  common = null;
}
