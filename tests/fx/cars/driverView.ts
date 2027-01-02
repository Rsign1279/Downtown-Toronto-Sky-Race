// A tiny rasterizer that answers what the driver's camera sees of the car, without a GPU.
import * as THREE from "three";
import type { CarGeometry, MeshName } from "../../../src/fx/cars/factory";
import type { CarDefinition } from "../../../src/sim/types";

/** Same field of view, near plane, position and aim as `scene.ts` and `placeCamera` in `main.ts`, in the car's own frame. */
export function driverCamera(def: CarDefinition, aspect = 16 / 9): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(62, aspect, 0.1, 2000);
  camera.position.set(0, -def.cgHeight + def.rideHeight + def.height * 0.72, 0.15);
  camera.lookAt(0, 0.45, 14);
  camera.updateMatrixWorld();
  return camera;
}

export interface Pixel {
  part: MeshName | null;
  /** Index of the triangle within its mesh. */
  triangle: number;
  depth: number;
}

export interface DriverView {
  width: number;
  height: number;
  /** x and y in clip units, -1 to 1, y up. */
  at(x: number, y: number): Pixel;
  /** Screen position of the centre of a pixel. */
  spot(column: number, row: number): { x: number; y: number; pixel: Pixel };
}

/** Draws what stays visible from inside: no glass, and paint and trim cut at their `open` index. Back faces are culled as on the GPU. */
export function drawDriverView(car: CarGeometry, def: CarDefinition, width = 224, only?: MeshName[]): DriverView {
  const height = Math.round((width * 9) / 16);
  const camera = driverCamera(def, width / height);
  const toView = camera.matrixWorldInverse;
  const fy = 1 / Math.tan((camera.fov * Math.PI) / 360);
  const fx = fy / camera.aspect;
  const pixels: Pixel[] = Array.from({ length: width * height }, () => ({ part: null, triangle: -1, depth: Infinity }));
  const v = new THREE.Vector3();
  for (const [name, geometry] of car.meshes) {
    if (["glass", "damage", "tire", "rim", "brake"].includes(name) || (only && !only.includes(name))) continue;
    const position = geometry.getAttribute("position");
    const index = geometry.index!;
    const view = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) v.fromBufferAttribute(position, i).applyMatrix4(toView).toArray(view, i * 3);
    const count = Math.min(index.count, car.open.get(name) ?? Infinity);
    for (let t = 0; t < count; t += 3) {
      const corners = [0, 1, 2].map((k) => index.getX(t + k) * 3).map((o) => [view[o]!, view[o + 1]!, -view[o + 2]!]);
      const poly = clipNear(corners, camera.near).map(([x, y, d]) => [((x! * fx) / d! + 1) * 0.5 * width, (1 - (y! * fy) / d!) * 0.5 * height, 1 / d!]);
      for (let k = 1; k < poly.length - 1; k++) fill(poly[0]!, poly[k]!, poly[k + 1]!, name, t / 3);
    }
  }

  function fill(a: number[], b: number[], c: number[], part: MeshName, triangle: number): void {
    // Row 0 is at the top, so a counter clockwise triangle has a negative area here.
    const area = (b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!);
    if (area >= -1e-9) return;
    const x0 = Math.max(0, Math.ceil(Math.min(a[0]!, b[0]!, c[0]!) - 0.5));
    const x1 = Math.min(width - 1, Math.floor(Math.max(a[0]!, b[0]!, c[0]!) - 0.5));
    const y0 = Math.max(0, Math.ceil(Math.min(a[1]!, b[1]!, c[1]!) - 0.5));
    const y1 = Math.min(height - 1, Math.floor(Math.max(a[1]!, b[1]!, c[1]!) - 0.5));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const wa = ((b[0]! - px) * (c[1]! - py) - (b[1]! - py) * (c[0]! - px)) / area;
        const wb = ((c[0]! - px) * (a[1]! - py) - (c[1]! - py) * (a[0]! - px)) / area;
        const wc = 1 - wa - wb;
        if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
        const depth = 1 / (wa * a[2]! + wb * b[2]! + wc * c[2]!);
        const pixel = pixels[y * width + x]!;
        if (depth < pixel.depth) Object.assign(pixel, { part, triangle, depth });
      }
    }
  }

  const spot = (column: number, row: number): { x: number; y: number; pixel: Pixel } => ({
    x: ((column + 0.5) / width) * 2 - 1, y: 1 - ((row + 0.5) / height) * 2, pixel: pixels[row * width + column]!,
  });
  return {
    width, height, spot,
    at: (x, y) => spot(Math.min(width - 1, Math.floor((x + 1) * 0.5 * width)), Math.min(height - 1, Math.floor((1 - y) * 0.5 * height))).pixel,
  };
}

function clipNear(poly: number[][], near: number): number[][] {
  const out: number[][] = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    if (a[2]! >= near) out.push(a);
    if (a[2]! >= near !== b[2]! >= near) {
      const t = (near - a[2]!) / (b[2]! - a[2]!);
      out.push([0, 1, 2].map((k) => a[k]! + (b[k]! - a[k]!) * t));
    }
  });
  return out;
}

/**
 * Pixels where the road shows through between the cowl and the bottom of the frame. Louvres out on the hood
 * stand proud of it and may show road behind them, so only body parts within 90 cm count as the cowl.
 */
export function holes(view: DriverView): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let column = 0; column < view.width; column++) {
    let hood = false;
    for (let row = Math.floor(view.height * 0.4); row < view.height; row++) {
      const { x, y, pixel } = view.spot(column, row);
      if ((pixel.part === "paint" || pixel.part === "trim") && pixel.depth < 0.9) hood = true;
      else if (hood && pixel.part === null) out.push({ x, y });
    }
  }
  return out;
}
