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

function cyl(rTop: number, rBot: number, h: number, x: number, y: number, z: number, color: number, segs = 6): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(rTop, rBot, h, segs);
  geometry.translate(x, y, z);
  return paint(geometry, new THREE.Color(color));
}

export function streetlightGeometry(): THREE.BufferGeometry {
  return merge([
    cyl(0.07, 0.1, 5.4, 0, 2.7, 0, 0x2a3036),
    box(1.15, 0.08, 0.08, 0.5, 5.25, 0, 0x2a3036),
    box(0.28, 0.12, 0.22, 1.05, 5.12, 0, 0xffe6b0),
  ]);
}

export function signalGeometry(): THREE.BufferGeometry {
  return merge([
    cyl(0.08, 0.1, 4.4, 0, 2.2, 0, 0x2c3136),
    box(0.38, 1.12, 0.32, 0, 4.15, 0.18, 0x1a1d20),
    box(0.12, 0.12, 0.08, 0, 4.48, 0.36, 0xc4453a),
    box(0.12, 0.12, 0.08, 0, 4.15, 0.36, 0xd4b03a),
    box(0.12, 0.12, 0.08, 0, 3.82, 0.36, 0x3dcc6a),
  ]);
}

export function hydrantGeometry(): THREE.BufferGeometry {
  return merge([
    cyl(0.12, 0.16, 0.62, 0, 0.31, 0, 0xc43b32, 8),
    cyl(0.08, 0.08, 0.18, 0.16, 0.42, 0, 0xc43b32, 6),
    cyl(0.08, 0.08, 0.18, -0.16, 0.42, 0, 0xc43b32, 6),
    cyl(0.1, 0.1, 0.08, 0, 0.66, 0, 0xd8c36a, 8),
  ]);
}

export function benchGeometry(): THREE.BufferGeometry {
  return merge([
    box(1.5, 0.08, 0.42, 0, 0.42, 0, 0x6b4a32),
    box(1.5, 0.38, 0.08, 0, 0.64, -0.18, 0x6b4a32),
    box(0.08, 0.42, 0.08, -0.62, 0.21, 0.14, 0x3a3f44),
    box(0.08, 0.42, 0.08, 0.62, 0.21, 0.14, 0x3a3f44),
  ]);
}

export function binGeometry(): THREE.BufferGeometry {
  return merge([cyl(0.22, 0.2, 0.72, 0, 0.36, 0, 0x3d4a42, 8), cyl(0.24, 0.24, 0.06, 0, 0.74, 0, 0x2a332e, 8)]);
}

export function shelterGeometry(): THREE.BufferGeometry {
  return merge([
    box(3.2, 0.08, 1.3, 0, 2.35, 0, 0x4a5560),
    box(0.08, 2.3, 0.08, -1.5, 1.15, -0.55, 0x6d767e),
    box(0.08, 2.3, 0.08, 1.5, 1.15, -0.55, 0x6d767e),
    box(0.08, 2.3, 0.08, -1.5, 1.15, 0.55, 0x6d767e),
    box(0.08, 2.3, 0.08, 1.5, 1.15, 0.55, 0x6d767e),
    box(3.0, 1.5, 0.04, 0, 1.2, -0.58, 0x8fb4c8),
    box(1.4, 0.08, 0.38, 0, 0.46, 0.1, 0x6b4a32),
  ]);
}

export function barrierGeometry(): THREE.BufferGeometry {
  return merge([
    box(1.8, 0.85, 0.18, 0, 0.48, 0, 0xd4523a),
    box(1.8, 0.12, 0.2, 0, 0.78, 0, 0xf0efe8),
  ]);
}

export function coneGeometry(): THREE.BufferGeometry {
  return merge([cyl(0.04, 0.16, 0.55, 0, 0.28, 0, 0xe36a2c, 8), box(0.32, 0.04, 0.32, 0, 0.02, 0, 0x2a2a2a)]);
}

export function fenceGeometry(): THREE.BufferGeometry {
  return merge([
    box(2.2, 0.06, 0.06, 0, 1.05, 0, 0x8a9096),
    box(2.2, 0.06, 0.06, 0, 0.55, 0, 0x8a9096),
    box(0.06, 1.15, 0.06, -1.05, 0.58, 0, 0x6d7378),
    box(0.06, 1.15, 0.06, 1.05, 0.58, 0, 0x6d7378),
  ]);
}

export function spectatorGeometry(): THREE.BufferGeometry {
  return merge([
    cyl(0.16, 0.18, 0.7, 0, 0.85, 0, 0x3d5a80, 6),
    cyl(0.12, 0.12, 0.22, 0, 1.32, 0, 0xd2b39a, 6),
    box(0.16, 0.5, 0.16, -0.1, 0.28, 0, 0x2c333a),
    box(0.16, 0.5, 0.16, 0.1, 0.28, 0, 0x2c333a),
  ]);
}

export function treeGeometry(detail: "high" | "low"): THREE.BufferGeometry {
  if (detail === "low") {
    return merge([
      cyl(0.16, 0.22, 2.6, 0, 1.3, 0, 0x5a4634, 5),
      cyl(0.2, 2.1, 3.4, 0, 3.6, 0, 0x3f6d38, 6),
    ]);
  }
  return merge([
    cyl(0.18, 0.26, 3.1, 0, 1.55, 0, 0x5a4634, 6),
    cyl(0.25, 2.35, 3.2, 0, 3.8, 0, 0x3d6a36, 7),
    cyl(0.18, 1.7, 2.4, 0.2, 5.3, -0.12, 0x4a7a3c, 7),
  ]);
}

export function boatGeometry(): THREE.BufferGeometry {
  return merge([
    box(2.4, 0.7, 7.2, 0, 0.4, 0, 0xe8e4d8),
    box(1.8, 0.9, 2.6, 0, 1.05, -0.4, 0xf4f1ea),
    box(0.12, 2.4, 0.12, 0, 1.9, 0.6, 0x8a9096),
  ]);
}

export function trainGeometry(): THREE.BufferGeometry {
  return merge([
    box(2.8, 2.6, 14.5, 0, 1.5, 0, 0x2f6b3a),
    box(2.6, 0.7, 13.8, 0, 2.95, 0, 0xd8dde2),
    box(2.4, 0.7, 0.2, 0, 1.7, 7.2, 0x1c2420),
  ]);
}

export function trafficCarGeometry(): THREE.BufferGeometry {
  return merge([
    box(1.7, 0.55, 4.1, 0, 0.42, 0, 0xffffff),
    box(1.55, 0.5, 2.0, 0, 0.92, -0.15, 0xdde6ee),
  ]);
}

export function lampGeometry(): THREE.BufferGeometry {
  return paint(new THREE.SphereGeometry(0.16, 8, 8), new THREE.Color(0xffe6b0));
}
