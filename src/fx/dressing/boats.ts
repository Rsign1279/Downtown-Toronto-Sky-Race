import * as THREE from "three";

function paint(geometry: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const count = geometry.getAttribute("position").count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = new THREE.BufferGeometry();
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let offset = 0;
  for (const part of parts) {
    const pos = part.getAttribute("position");
    const nor = part.getAttribute("normal");
    const col = part.getAttribute("color");
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      normals.push(nor.getX(i), nor.getY(i), nor.getZ(i));
      if (col) colors.push(col.getX(i), col.getY(i), col.getZ(i));
      else colors.push(1, 1, 1);
    }
    const index = part.getIndex();
    if (index) {
      for (let i = 0; i < index.count; i++) indices.push(index.getX(i) + offset);
    } else {
      for (let i = 0; i < pos.count; i++) indices.push(offset + i);
    }
    offset += pos.count;
    part.dispose();
  }
  merged.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  merged.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  merged.setIndex(indices);
  merged.computeBoundingSphere();
  return merged;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, color: number): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(w, h, d);
  geometry.translate(x, y, z);
  return paint(geometry, new THREE.Color(color));
}

function cyl(rTop: number, rBot: number, h: number, x: number, y: number, z: number, color: number, segs = 8): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(rTop, rBot, h, segs);
  geometry.translate(x, y, z);
  return paint(geometry, new THREE.Color(color));
}

function hullGeometry(
  length: number,
  beam: number,
  draft: number,
  freeboard: number,
  color: number,
  stripe: number,
): THREE.BufferGeometry {
  const stations = 9;
  const positions: number[] = [];
  const indices: number[] = [];
  const half = beam * 0.5;
  const stern = -length * 0.5;

  const station = (t: number): { z: number; w: number; keel: number; deck: number } => {
    const z = stern + t * length;
    let w: number;
    if (t < 0.18) w = half * (0.78 + t * 0.9);
    else if (t < 0.72) w = half;
    else w = half * Math.max(0.04, 1 - (t - 0.72) / 0.28);
    const keel = t > 0.86 ? draft * (1 - (t - 0.86) / 0.14) * 0.35 : 0;
    const deck = draft + freeboard + (t > 0.7 ? (t - 0.7) * 0.35 : 0);
    return { z, w, keel, deck };
  };

  for (let i = 0; i <= stations; i++) {
    const s = station(i / stations);
    positions.push(-s.w, s.deck, s.z);
    positions.push(s.w, s.deck, s.z);
    positions.push(s.w * 0.92, draft * 0.42, s.z);
    positions.push(s.w * 0.55, s.keel, s.z);
    positions.push(-s.w * 0.55, s.keel, s.z);
    positions.push(-s.w * 0.92, draft * 0.42, s.z);
  }

  const ring = 6;
  for (let i = 0; i < stations; i++) {
    for (let k = 0; k < ring; k++) {
      const a = i * ring + k;
      const b = i * ring + ((k + 1) % ring);
      const c = (i + 1) * ring + ((k + 1) % ring);
      const d = (i + 1) * ring + k;
      indices.push(a, d, b, b, d, c);
    }
  }
  const bowBase = stations * ring;
  indices.push(bowBase, bowBase + 1, bowBase + 2, bowBase, bowBase + 2, bowBase + 3, bowBase, bowBase + 3, bowBase + 4, bowBase, bowBase + 4, bowBase + 5);
  indices.push(0, 5, 4, 0, 4, 3, 0, 3, 2, 0, 2, 1);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  paint(geometry, new THREE.Color(color));

  const stripeGeom = new THREE.BufferGeometry();
  const stripePos: number[] = [];
  const stripeIdx: number[] = [];
  for (let i = 0; i <= stations; i++) {
    const s = station(i / stations);
    stripePos.push(-s.w * 0.98, draft * 0.38, s.z, -s.w * 1.01, draft * 0.52, s.z);
    stripePos.push(s.w * 0.98, draft * 0.38, s.z, s.w * 1.01, draft * 0.52, s.z);
  }
  for (let i = 0; i < stations; i++) {
    const a = i * 4;
    stripeIdx.push(a, a + 4, a + 1, a + 1, a + 4, a + 5);
    stripeIdx.push(a + 2, a + 3, a + 6, a + 3, a + 7, a + 6);
  }
  stripeGeom.setAttribute("position", new THREE.Float32BufferAttribute(stripePos, 3));
  stripeGeom.setIndex(stripeIdx);
  stripeGeom.computeVertexNormals();
  paint(stripeGeom, new THREE.Color(stripe));
  return merge([geometry, stripeGeom]);
}

function sailCloth(points: number[], indices: number[], color: number): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const pos = geometry.getAttribute("position");
  const normals = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const side = pos.getX(i) >= 0 ? 1 : -1;
    const len = Math.hypot(side * 0.55, 0.78, 0.12);
    normals[i * 3] = (side * 0.55) / len;
    normals[i * 3 + 1] = 0.78 / len;
    normals[i * 3 + 2] = 0.12 / len;
  }
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  return paint(geometry, new THREE.Color(color));
}

function mainsail(color: number): THREE.BufferGeometry {
  return sailCloth(
    [
      0.05, 8.2, -0.1,
      0.05, 1.52, -0.1,
      0.62, 1.58, -3.55,
      0.22, 4.9, -1.7,
      -0.05, 8.2, -0.1,
      -0.05, 1.52, -0.1,
      -0.62, 1.58, -3.55,
      -0.22, 4.9, -1.7,
    ],
    [0, 1, 3, 0, 3, 2, 1, 2, 3, 4, 7, 5, 4, 6, 7, 5, 7, 6],
    color,
  );
}

function jibSail(color: number): THREE.BufferGeometry {
  return sailCloth(
    [
      0.04, 7.4, -0.06,
      0.04, 1.7, -0.06,
      0.04, 1.76, 4.35,
      -0.04, 7.4, -0.06,
      -0.04, 1.7, -0.06,
      -0.04, 1.76, 4.35,
    ],
    [0, 1, 2, 3, 5, 4],
    color,
  );
}

export function boatGeometry(): THREE.BufferGeometry {
  return merge([
    hullGeometry(10.6, 3.35, 0.78, 0.62, 0xf2eee4, 0x1f4f73),
    box(2.85, 0.1, 7.4, 0, 1.42, -0.45, 0xcfc6b4),
    box(2.15, 1.18, 3.15, 0, 2.02, -0.55, 0xf7f4ec),
    box(2.22, 0.12, 3.28, 0, 2.64, -0.55, 0xe4ddd0),
    box(1.95, 0.62, 0.08, 0, 2.18, 1.06, 0x6f93a8),
    box(0.08, 0.58, 2.4, 1.08, 2.16, -0.45, 0x7ea0b4),
    box(0.08, 0.58, 2.4, -1.08, 2.16, -0.45, 0x7ea0b4),
    box(1.55, 0.42, 1.35, 0, 2.88, -1.35, 0xece7dc),
    box(0.07, 0.07, 6.4, 1.48, 1.72, -0.2, 0x8d9398),
    box(0.07, 0.07, 6.4, -1.48, 1.72, -0.2, 0x8d9398),
    box(0.07, 0.42, 0.07, 1.48, 1.52, 2.55, 0x8d9398),
    box(0.07, 0.42, 0.07, -1.48, 1.52, 2.55, 0x8d9398),
    box(0.07, 0.42, 0.07, 1.48, 1.52, -2.85, 0x8d9398),
    box(0.07, 0.42, 0.07, -1.48, 1.52, -2.85, 0x8d9398),
    box(2.9, 0.07, 0.07, 0, 1.72, -3.55, 0x8d9398),
    box(0.55, 0.28, 0.7, 0, 1.62, 3.55, 0xd8d2c4),
    cyl(0.08, 0.1, 0.55, 0, 1.72, -4.55, 0x4a5054, 6),
  ]);
}

export function sailboatGeometry(): THREE.BufferGeometry {
  return merge([
    hullGeometry(11.4, 3.05, 0.7, 0.52, 0xf4f0e6, 0x243848),
    box(2.35, 0.1, 7.1, 0, 1.26, -0.35, 0xc8c0ae),
    box(1.55, 0.62, 2.05, 0, 1.58, -1.15, 0xece6da),
    box(1.62, 0.08, 2.12, 0, 1.92, -1.15, 0xddd6c8),
    box(1.35, 0.38, 0.07, 0, 1.68, -0.1, 0x6f93a8),
    cyl(0.07, 0.1, 7.4, 0, 4.85, -0.12, 0x8a9096, 7),
    box(0.08, 0.08, 3.7, 0, 1.58, -1.85, 0x5c6368),
    box(0.05, 0.05, 4.2, 0, 1.7, 2.15, 0x6d7378),
    mainsail(0xffffff),
    jibSail(0xfffdf6),
    box(0.9, 0.22, 0.9, 0, 1.42, 3.85, 0xd4cfc2),
  ]);
}
