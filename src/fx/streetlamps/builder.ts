import * as THREE from "three";

type Point = readonly [number, number, number];

/** Collects smooth-shaded surface patches with a flat colour each into one indexed geometry. */
export class PartBuilder {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];
  private tint = new THREE.Color(1, 1, 1);

  color(hex: number): this {
    this.tint.setHex(hex);
    return this;
  }

  /** Colour given as plain linear channels, used by the lens parts where it scales the glow. */
  level(value: number): this {
    this.tint.setRGB(value, value, value);
    return this;
  }

  private vertex(x: number, y: number, z: number): number {
    this.positions.push(x, y, z);
    this.normals.push(0, 0, 0);
    this.colors.push(this.tint.r, this.tint.g, this.tint.b);
    return this.positions.length / 3 - 1;
  }

  private face(a: number, b: number, c: number): void {
    const p = this.positions;
    const ux = p[b * 3]! - p[a * 3]!;
    const uy = p[b * 3 + 1]! - p[a * 3 + 1]!;
    const uz = p[b * 3 + 2]! - p[a * 3 + 2]!;
    const vx = p[c * 3]! - p[a * 3]!;
    const vy = p[c * 3 + 1]! - p[a * 3 + 1]!;
    const vz = p[c * 3 + 2]! - p[a * 3 + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-16) return;
    for (const i of [a, b, c]) {
      this.normals[i * 3]! += nx;
      this.normals[i * 3 + 1]! += ny;
      this.normals[i * 3 + 2]! += nz;
    }
    this.indices.push(a, b, c);
  }

  /** Grid of points closed around u. Outward faces when u turns from +x to +z and v rises. */
  patch(nu: number, nv: number, at: (u: number, v: number) => Point, shade?: (v: number) => number): this {
    const base = this.positions.length / 3;
    const tint = this.tint.clone();
    for (let v = 0; v <= nv; v++) {
      if (shade) this.tint.copy(tint).multiplyScalar(shade(v / nv));
      for (let u = 0; u < nu; u++) this.vertex(...at(u / nu, v / nv));
    }
    this.tint.copy(tint);
    for (let v = 0; v < nv; v++) {
      for (let u = 0; u < nu; u++) {
        const a = base + v * nu + u;
        const b = base + v * nu + ((u + 1) % nu);
        this.face(a, a + nu, b);
        this.face(b, a + nu, b + nu);
      }
    }
    return this;
  }

  fan(points: readonly Point[]): this {
    const first = this.vertex(...points[0]!);
    const ids = points.slice(1).map((p) => this.vertex(...p));
    for (let i = 0; i + 1 < ids.length; i++) this.face(first, ids[i]!, ids[i + 1]!);
    return this;
  }

  /** Turned profile of [radius, y] pairs, bottom to top. Sharp bends in the profile stay sharp. */
  lathe(profile: ReadonlyArray<readonly [number, number]>, sides: number, x = 0, z = 0, flute?: { depth: number; count: number }): this {
    let start = 0;
    const bend = (i: number): boolean => {
      const [ar, ay] = profile[i - 1]!;
      const [br, by] = profile[i]!;
      const [cr, cy] = profile[i + 1]!;
      const la = Math.hypot(br - ar, by - ay) || 1;
      const lb = Math.hypot(cr - br, cy - by) || 1;
      return ((br - ar) * (cr - br) + (by - ay) * (cy - by)) / (la * lb) < 0.86;
    };
    for (let i = 1; i < profile.length; i++) {
      if (i < profile.length - 1 && !bend(i)) continue;
      const run = profile.slice(start, i + 1);
      this.patch(sides, run.length - 1, (u, v) => {
        const [r, y] = run[Math.round(v * (run.length - 1))]!;
        const a = u * Math.PI * 2;
        const rr = flute ? r - flute.depth * r * Math.abs(Math.sin((a * flute.count) / 2)) ** 0.7 : r;
        return [x + Math.cos(a) * rr, y, z + Math.sin(a) * rr];
      });
      start = i;
    }
    return this;
  }

  /** Round bar through points, with a radius per point. `side` must be square to the path. */
  tube(points: readonly Point[], radii: readonly number[], sides: number, side: Point, caps = true): this {
    const n = points.length;
    const n1 = new THREE.Vector3(...side);
    const rings = points.map((p, i) => {
      const a = points[Math.max(0, i - 1)]!;
      const b = points[Math.min(n - 1, i + 1)]!;
      const t = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      const n2 = new THREE.Vector3().crossVectors(n1, t);
      const r = radii[i] ?? radii[radii.length - 1]!;
      return (u: number): Point => {
        const c = Math.cos(u * Math.PI * 2) * r;
        const s = Math.sin(u * Math.PI * 2) * r;
        return [p[0] + n1.x * c + n2.x * s, p[1] + n1.y * c + n2.y * s, p[2] + n1.z * c + n2.z * s];
      };
    });
    this.patch(sides, n - 1, (u, v) => rings[Math.round(v * (n - 1))]!(u));
    if (caps) {
      const ring = (i: number) => Array.from({ length: sides }, (_, k) => rings[i]!(k / sides));
      this.fan(ring(0));
      this.fan(ring(n - 1).reverse());
    }
    return this;
  }

  /** Box with its edges in the fixture axes, optionally tapered towards the top and leaning in y with z. */
  box(cx: number, cy: number, cz: number, w: number, h: number, d: number, taper = 0, slope = 0): this {
    const p = (sx: number, sy: number, sz: number): Point => {
      const inset = sy > 0 ? taper : 0;
      const z = sz * (d / 2 - inset);
      return [cx + sx * (w / 2 - inset), cy + (sy * h) / 2 + z * slope, cz + z];
    };
    this.fan([p(-1, 1, -1), p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1)]);
    this.fan([p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)]);
    this.fan([p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)]);
    this.fan([p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1)]);
    this.fan([p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1)]);
    this.fan([p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)]);
    return this;
  }

  /** Moulded shell along z. Each section is [z, half width, top y, bottom y]. */
  shell(sections: ReadonlyArray<readonly [number, number, number, number]>, sides: number, square = 0.7): this {
    const round = (v: number) => Math.sign(v) * Math.abs(v) ** square;
    const n = sections.length;
    const at = (u: number, i: number): Point => {
      const [z, half, top, bottom] = sections[i]!;
      const a = u * Math.PI * 2;
      const mid = (top + bottom) / 2;
      return [round(Math.cos(a)) * half, mid - round(Math.sin(a)) * (top - mid), z];
    };
    this.patch(sides, n - 1, (u, v) => at(u, Math.round(v * (n - 1))));
    this.fan(Array.from({ length: sides }, (_, k) => at(k / sides, 0)));
    this.fan(Array.from({ length: sides }, (_, k) => at(1 - (k + 1) / sides, n - 1)));
    return this;
  }

  build(): THREE.BufferGeometry {
    const n = this.normals;
    for (let i = 0; i < n.length; i += 3) {
      const len = Math.hypot(n[i]!, n[i + 1]!, n[i + 2]!) || 1;
      n[i]! /= len;
      n[i + 1]! /= len;
      n[i + 2]! /= len;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(n, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setIndex(this.indices);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}
