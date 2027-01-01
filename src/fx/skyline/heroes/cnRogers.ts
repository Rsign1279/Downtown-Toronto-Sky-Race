import * as THREE from "three";
import { heroWorld, type HeroSpec } from "../data";
import { tag } from "../geom";

type Vec3 = [number, number, number];

function mat(color: number, roughness: number, metalness = 0.04): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color, roughness, metalness });
  material.envMapIntensity = 0.82;
  return material;
}

function addMesh(group: THREE.Group, mesh: THREE.Mesh, surface: string): THREE.Mesh {
  tag(mesh, surface, "landmark");
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function geometryFrom(positions: number[], indices: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function pushVertex(positions: number[], point: Vec3): number {
  const index = positions.length / 3;
  positions.push(point[0], point[1], point[2]);
  return index;
}

function pushTri(indices: number[], a: number, b: number, c: number): void {
  indices.push(a, b, c);
}

function pushQuad(indices: number[], a: number, b: number, c: number, d: number): void {
  indices.push(a, b, c, a, c, d);
}

/** Turns faces that were listed from the inside, so walls are lit by the side you see. */
function outward(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const index = geometry.getIndex()!;
  for (let i = 0; i < index.count; i += 3) {
    const swap = index.getX(i + 1);
    index.setX(i + 1, index.getX(i + 2));
    index.setX(i + 2, swap);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function ringPoints(sides: number, radius: number, y: number, rotation: number): Vec3[] {
  const points: Vec3[] = [];
  for (let i = 0; i < sides; i++) {
    const angle = rotation + (i / sides) * Math.PI * 2;
    points.push([Math.cos(angle) * radius, y, Math.sin(angle) * radius]);
  }
  return points;
}

function loftRings(lower: Vec3[], upper: Vec3[], capBottom: boolean, capTop: boolean): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const sides = lower.length;
  const lowerIds: number[] = [];
  const upperIds: number[] = [];
  for (let i = 0; i < sides; i++) {
    lowerIds.push(pushVertex(positions, lower[i]!));
    upperIds.push(pushVertex(positions, upper[i]!));
  }
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    pushQuad(indices, lowerIds[i]!, lowerIds[next]!, upperIds[next]!, upperIds[i]!);
  }
  if (capBottom) {
    const center: Vec3 = [0, lower[0]![1], 0];
    const centerId = pushVertex(positions, center);
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      pushTri(indices, centerId, lowerIds[next]!, lowerIds[i]!);
    }
  }
  if (capTop) {
    const center: Vec3 = [0, upper[0]![1], 0];
    const centerId = pushVertex(positions, center);
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      pushTri(indices, centerId, upperIds[i]!, upperIds[next]!);
    }
  }
  return outward(geometryFrom(positions, indices));
}

function taperedPrism(
  sides: number,
  radiusBottom: number,
  radiusTop: number,
  yBottom: number,
  yTop: number,
  stacks: number,
  rotation: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const rings: number[][] = [];
  for (let s = 0; s <= stacks; s++) {
    const t = s / stacks;
    const y = yBottom + (yTop - yBottom) * t;
    const radius = radiusBottom + (radiusTop - radiusBottom) * t;
    const ids: number[] = [];
    const ring = ringPoints(sides, radius, y, rotation);
    for (const point of ring) ids.push(pushVertex(positions, point));
    rings.push(ids);
  }
  for (let s = 0; s < stacks; s++) {
    const lower = rings[s]!;
    const upper = rings[s + 1]!;
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      pushQuad(indices, lower[i]!, lower[next]!, upper[next]!, upper[i]!);
    }
  }
  const bottomCenter = pushVertex(positions, [0, yBottom, 0]);
  const topCenter = pushVertex(positions, [0, yTop, 0]);
  const bottom = rings[0]!;
  const top = rings[stacks]!;
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    pushTri(indices, bottomCenter, bottom[next]!, bottom[i]!);
    pushTri(indices, topCenter, top[i]!, top[next]!);
  }
  return outward(geometryFrom(positions, indices));
}

function latheFromProfile(profile: Array<[number, number]>, segments: number): THREE.BufferGeometry {
  const points = profile.map(([radius, y]) => new THREE.Vector2(radius, y));
  return new THREE.LatheGeometry(points, segments);
}

function rectSection(
  cx: number,
  cz: number,
  y: number,
  radialX: number,
  radialZ: number,
  halfWidth: number,
  halfDepth: number,
): Vec3[] {
  const tx = -radialZ;
  const tz = radialX;
  return [
    [cx + radialX * halfDepth + tx * halfWidth, y, cz + radialZ * halfDepth + tz * halfWidth],
    [cx + radialX * halfDepth - tx * halfWidth, y, cz + radialZ * halfDepth - tz * halfWidth],
    [cx - radialX * halfDepth - tx * halfWidth, y, cz - radialZ * halfDepth - tz * halfWidth],
    [cx - radialX * halfDepth + tx * halfWidth, y, cz - radialZ * halfDepth + tz * halfWidth],
  ];
}

function roundedSection(
  cx: number,
  cz: number,
  y: number,
  radialX: number,
  radialZ: number,
  halfWidth: number,
  halfDepth: number,
  sides: number,
): Vec3[] {
  const tx = -radialZ;
  const tz = radialX;
  const points: Vec3[] = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const radial = Math.cos(a) * halfDepth;
    const tangent = Math.sin(a) * halfWidth;
    points.push([
      cx + radialX * radial + tx * tangent,
      y,
      cz + radialZ * radial + tz * tangent,
    ]);
  }
  return points;
}

function flaredLegGeometry(
  angle: number,
  yBottom: number,
  yTop: number,
  distBottom: number,
  distTop: number,
  widthBottom: number,
  widthTop: number,
  depthBottom: number,
  depthTop: number,
  stacks: number,
): THREE.BufferGeometry {
  const radialX = Math.cos(angle);
  const radialZ = Math.sin(angle);
  const positions: number[] = [];
  const indices: number[] = [];
  const rings: number[][] = [];
  const sides = 10;
  for (let s = 0; s <= stacks; s++) {
    const t = s / stacks;
    const curve = t * t * (3 - 2 * t);
    const y = yBottom + (yTop - yBottom) * t;
    const dist = distBottom + (distTop - distBottom) * curve;
    const width = widthBottom + (widthTop - widthBottom) * t;
    const depth = depthBottom + (depthTop - depthBottom) * t;
    const section = roundedSection(radialX * dist, radialZ * dist, y, radialX, radialZ, width * 0.5, depth * 0.5, sides);
    const ids: number[] = [];
    for (const point of section) ids.push(pushVertex(positions, point));
    rings.push(ids);
  }
  for (let s = 0; s < stacks; s++) {
    const lower = rings[s]!;
    const upper = rings[s + 1]!;
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      pushQuad(indices, lower[i]!, lower[next]!, upper[next]!, upper[i]!);
    }
  }
  const bottom = rings[0]!;
  const top = rings[stacks]!;
  const bottomCenter = pushVertex(positions, [radialX * distBottom, yBottom, radialZ * distBottom]);
  const topCenter = pushVertex(positions, [radialX * distTop, yTop, radialZ * distTop]);
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    pushTri(indices, bottomCenter, bottom[next]!, bottom[i]!);
    pushTri(indices, topCenter, top[i]!, top[next]!);
  }
  return outward(geometryFrom(positions, indices));
}

function bandRing(radius: number, height: number, segments: number): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(radius, radius, height, segments, 1, true);
}

function hexArris(
  angle: number,
  radiusBottom: number,
  radiusTop: number,
  yBottom: number,
  yTop: number,
  width: number,
  stacks: number,
): THREE.BufferGeometry {
  const radialX = Math.cos(angle);
  const radialZ = Math.sin(angle);
  const positions: number[] = [];
  const indices: number[] = [];
  const rings: number[][] = [];
  for (let s = 0; s <= stacks; s++) {
    const t = s / stacks;
    const y = yBottom + (yTop - yBottom) * t;
    const radius = radiusBottom + (radiusTop - radiusBottom) * t + 0.12;
    const section = rectSection(radialX * radius, radialZ * radius, y, radialX, radialZ, width * 0.5, 0.16);
    const ids: number[] = [];
    for (const point of section) ids.push(pushVertex(positions, point));
    rings.push(ids);
  }
  for (let s = 0; s < stacks; s++) {
    const lower = rings[s]!;
    const upper = rings[s + 1]!;
    for (let i = 0; i < 4; i++) {
      const next = (i + 1) % 4;
      pushQuad(indices, lower[i]!, lower[next]!, upper[next]!, upper[i]!);
    }
  }
  return outward(geometryFrom(positions, indices));
}

function ovalPoint(rx: number, rz: number, angle: number, y: number): Vec3 {
  return [Math.cos(angle) * rx, y, Math.sin(angle) * rz];
}

function ovalWall(
  rxBottom: number,
  rzBottom: number,
  rxTop: number,
  rzTop: number,
  yBottom: number,
  yTop: number,
  segments: number,
  outward = true,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const lower: number[] = [];
  const upper: number[] = [];
  for (let i = 0; i < segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    lower.push(pushVertex(positions, ovalPoint(rxBottom, rzBottom, angle, yBottom)));
    upper.push(pushVertex(positions, ovalPoint(rxTop, rzTop, angle, yTop)));
  }
  for (let i = 0; i < segments; i++) {
    const next = (i + 1) % segments;
    if (outward) pushQuad(indices, lower[i]!, upper[i]!, upper[next]!, lower[next]!);
    else pushQuad(indices, lower[i]!, lower[next]!, upper[next]!, upper[i]!);
  }
  return geometryFrom(positions, indices);
}

function ovalDisk(rx: number, rz: number, y: number, segments: number, upward: boolean): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const center = pushVertex(positions, [0, y, 0]);
  const ids: number[] = [];
  for (let i = 0; i < segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    ids.push(pushVertex(positions, ovalPoint(rx, rz, angle, y)));
  }
  for (let i = 0; i < segments; i++) {
    const next = (i + 1) % segments;
    if (upward) pushTri(indices, center, ids[i]!, ids[next]!);
    else pushTri(indices, center, ids[next]!, ids[i]!);
  }
  return geometryFrom(positions, indices);
}

function roofPoint(
  rx: number,
  rz: number,
  yRim: number,
  yPeak: number,
  theta: number,
  phi: number,
): Vec3 {
  const rise = Math.cos(phi);
  const radial = Math.sin(phi);
  return [
    Math.cos(theta) * rx * radial,
    yRim + (yPeak - yRim) * rise,
    Math.sin(theta) * rz * radial,
  ];
}

function roofPanelGeometry(
  rx: number,
  rz: number,
  yRim: number,
  yPeak: number,
  theta0: number,
  theta1: number,
  phiMax: number,
  thetaSegs: number,
  phiSegs: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const grid: number[][] = [];
  for (let p = 0; p <= phiSegs; p++) {
    const phi = (p / phiSegs) * phiMax;
    const row: number[] = [];
    for (let t = 0; t <= thetaSegs; t++) {
      const theta = theta0 + ((theta1 - theta0) * t) / thetaSegs;
      row.push(pushVertex(positions, roofPoint(rx, rz, yRim, yPeak, theta, phi)));
    }
    grid.push(row);
  }
  for (let p = 0; p < phiSegs; p++) {
    const lower = grid[p]!;
    const upper = grid[p + 1]!;
    for (let t = 0; t < thetaSegs; t++) {
      if (p === 0) {
        pushTri(indices, lower[t]!, upper[t + 1]!, upper[t]!);
      } else {
        pushQuad(indices, lower[t]!, lower[t + 1]!, upper[t + 1]!, upper[t]!);
      }
    }
  }
  return geometryFrom(positions, indices);
}

function meridianTangent(rx: number, rz: number, theta: number): { x: number; z: number } {
  const tangentX = -Math.sin(theta) * rx;
  const tangentZ = Math.cos(theta) * rz;
  const tangentLen = Math.hypot(tangentX, tangentZ) || 1;
  return { x: tangentX / tangentLen, z: tangentZ / tangentLen };
}

function solidMeridianRib(
  rx: number,
  rz: number,
  yRim: number,
  yPeak: number,
  theta: number,
  phiMax: number,
  width: number,
  thickness: number,
  segments: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const tangent = meridianTangent(rx, rz, theta);
  const ox = tangent.x * width * 0.5;
  const oz = tangent.z * width * 0.5;
  const innerL: number[] = [];
  const innerR: number[] = [];
  const outerL: number[] = [];
  const outerR: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const phi = (i / segments) * phiMax;
    const point = roofPoint(rx, rz, yRim, yPeak, theta, phi);
    const radial = Math.sin(phi) || 0.08;
    const nx = Math.cos(theta) * radial;
    const nz = Math.sin(theta) * radial;
    const nLen = Math.hypot(nx, point[1] > yPeak - 0.4 ? 1 : 0.35, nz) || 1;
    const liftX = (nx / nLen) * thickness;
    const liftY = thickness * 0.92;
    const liftZ = (nz / nLen) * thickness;
    innerL.push(pushVertex(positions, [point[0] - ox, point[1] + 0.04, point[2] - oz]));
    innerR.push(pushVertex(positions, [point[0] + ox, point[1] + 0.04, point[2] + oz]));
    outerL.push(pushVertex(positions, [point[0] - ox + liftX, point[1] + liftY, point[2] - oz + liftZ]));
    outerR.push(pushVertex(positions, [point[0] + ox + liftX, point[1] + liftY, point[2] + oz + liftZ]));
  }
  for (let i = 0; i < segments; i++) {
    pushQuad(indices, outerL[i]!, outerR[i]!, outerR[i + 1]!, outerL[i + 1]!);
    pushQuad(indices, innerL[i]!, outerL[i]!, outerL[i + 1]!, innerL[i + 1]!);
    pushQuad(indices, innerR[i]!, innerR[i + 1]!, outerR[i + 1]!, outerR[i]!);
  }
  return geometryFrom(positions, indices);
}

function solidParallelHoop(
  rx: number,
  rz: number,
  yRim: number,
  yPeak: number,
  theta0: number,
  theta1: number,
  phi: number,
  width: number,
  thickness: number,
  segments: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const avgR = (rx + rz) * 0.5;
  const dPhi = width / Math.max(avgR, 1);
  const phiInner = Math.max(0.04, phi - dPhi * 0.5);
  const phiOuter = Math.min(phi + dPhi * 0.5, Math.PI * 0.5);
  const innerL: number[] = [];
  const outerL: number[] = [];
  const innerH: number[] = [];
  const outerH: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const theta = theta0 + ((theta1 - theta0) * i) / segments;
    const a = roofPoint(rx, rz, yRim, yPeak, theta, phiInner);
    const b = roofPoint(rx, rz, yRim, yPeak, theta, phiOuter);
    innerL.push(pushVertex(positions, [a[0], a[1] + 0.02, a[2]]));
    outerL.push(pushVertex(positions, [b[0], b[1] + 0.02, b[2]]));
    innerH.push(pushVertex(positions, [a[0], a[1] + thickness, a[2]]));
    outerH.push(pushVertex(positions, [b[0], b[1] + thickness, b[2]]));
  }
  for (let i = 0; i < segments; i++) {
    pushQuad(indices, innerH[i]!, outerH[i]!, outerH[i + 1]!, innerH[i + 1]!);
    pushQuad(indices, innerL[i]!, innerH[i]!, innerH[i + 1]!, innerL[i + 1]!);
    pushQuad(indices, outerL[i]!, outerL[i + 1]!, outerH[i + 1]!, outerH[i]!);
  }
  return geometryFrom(positions, indices);
}

export function addCnTower(group: THREE.Group, spec: HeroSpec): number {
  const { x, z } = heroWorld(spec);
  const height = 553.3;
  const concrete = mat(0xd0d6da, 0.58, 0.04);
  const concreteLite = mat(0xd0d6da, 0.56, 0.04);
  const concreteMid = mat(0xc5ced4, 0.62, 0.04);
  const arrisMat = mat(0xb7c0c6, 0.64, 0.04);
  const podWhite = mat(0xd0d6da, 0.5, 0.04);
  const glass = mat(0x4a6574, 0.18, 0.42);
  glass.side = THREE.DoubleSide;
  const glassLite = mat(0x5b7684, 0.22, 0.34);
  glassLite.side = THREE.DoubleSide;
  const radomeMat = mat(0xf1f4f6, 0.4, 0.06);
  const mastMat = mat(0xd8dee2, 0.36, 0.28);
  const hexRot = Math.PI / 6;
  const shaftR0 = 13.6;
  const shaftR1 = 8.4;

  for (let i = 0; i < 3; i++) {
    const angle = hexRot + (i / 3) * Math.PI * 2;
    const leg = new THREE.Mesh(
      flaredLegGeometry(angle, 0, 128, 48.5, 9.2, 18.4, 8.2, 16.8, 7.4, 16),
      concreteLite,
    );
    leg.position.set(x, 0, z);
    leg.name = `hero-cn-tower-leg-${i}`;
    addMesh(group, leg, "concrete");
  }

  const recess = new THREE.Mesh(taperedPrism(6, 10.2, 8.1, 4, 128, 8, hexRot), concreteMid);
  recess.position.set(x, 0, z);
  recess.name = "hero-cn-tower-recess";
  addMesh(group, recess, "concrete");

  const plinth = new THREE.Mesh(
    loftRings(ringPoints(6, 13.2, 0, hexRot), ringPoints(6, 11.8, 10.4, hexRot), true, true),
    concrete,
  );
  plinth.position.set(x, 0, z);
  plinth.name = "hero-cn-tower-plinth";
  addMesh(group, plinth, "concrete");

  const shaft = new THREE.Mesh(taperedPrism(6, shaftR0, shaftR1, 10.4, 328.4, 18, hexRot), concrete);
  shaft.position.set(x, 0, z);
  shaft.name = "hero-cn-tower-shaft";
  addMesh(group, shaft, "concrete");

  for (let i = 0; i < 6; i++) {
    const angle = hexRot + (i / 6) * Math.PI * 2;
    const strip = new THREE.Mesh(hexArris(angle, shaftR0, shaftR1, 12, 326.5, 0.72, 12), arrisMat);
    strip.position.set(x, 0, z);
    addMesh(group, strip, "concrete");
  }

  const collar = new THREE.Mesh(taperedPrism(6, 7.35, 8.15, 326.8, 334.6, 3, hexRot), concreteMid);
  collar.position.set(x, 0, z);
  addMesh(group, collar, "concrete");

  const podProfile: Array<[number, number]> = [
    [7.2, 0],
    [12.2, 0.7],
    [16.6, 2.4],
    [18.15, 4.6],
    [18.05, 6.6],
    [17.7, 7.8],
    [17.65, 13.4],
    [18.0, 14.6],
    [16.4, 16.8],
    [12.0, 18.6],
    [7.05, 19.8],
  ];
  const pod = new THREE.Mesh(latheFromProfile(podProfile, 36), podWhite);
  pod.position.set(x, 332.2, z);
  pod.name = "hero-cn-tower-pod";
  addMesh(group, pod, "concrete");

  const lip = new THREE.Mesh(bandRing(18.28, 1.35, 36), podWhite);
  lip.position.set(x, 337.0, z);
  lip.name = "hero-cn-tower-pod-lip";
  addMesh(group, lip, "concrete");

  const glassBand = new THREE.Mesh(new THREE.CylinderGeometry(17.78, 17.72, 5.35, 36, 1, true), glass);
  glassBand.position.set(x, 342.7, z);
  glassBand.name = "hero-cn-tower-pod-glass";
  addMesh(group, glassBand, "glass");

  const glassInner = new THREE.Mesh(new THREE.CylinderGeometry(16.9, 16.9, 5.15, 36, 1, true), glassLite);
  glassInner.position.set(x, 342.7, z);
  addMesh(group, glassInner, "glass");

  const glassSill = new THREE.Mesh(bandRing(17.92, 0.48, 36), podWhite);
  glassSill.position.set(x, 339.85, z);
  addMesh(group, glassSill, "concrete");

  const glassHead = new THREE.Mesh(bandRing(17.88, 0.5, 36), podWhite);
  glassHead.position.set(x, 345.55, z);
  addMesh(group, glassHead, "concrete");

  const radome = new THREE.Mesh(new THREE.SphereGeometry(8.35, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.54), radomeMat);
  radome.position.set(x, 351.4, z);
  radome.scale.set(1, 0.7, 1);
  radome.name = "hero-cn-tower-radome";
  addMesh(group, radome, "concrete");

  const radomeRing = new THREE.Mesh(bandRing(8.2, 0.55, 24), podWhite);
  radomeRing.position.set(x, 351.55, z);
  addMesh(group, radomeRing, "concrete");

  const upperR0 = 5.05;
  const upperR1 = 3.15;
  const upper = new THREE.Mesh(taperedPrism(6, upperR0, upperR1, 352.2, 436.8, 8, hexRot), concrete);
  upper.position.set(x, 0, z);
  upper.name = "hero-cn-tower-upper";
  addMesh(group, upper, "concrete");

  for (let i = 0; i < 6; i++) {
    const angle = hexRot + (i / 6) * Math.PI * 2;
    const strip = new THREE.Mesh(hexArris(angle, upperR0, upperR1, 353, 435.5, 0.42, 6), arrisMat);
    strip.position.set(x, 0, z);
    addMesh(group, strip, "concrete");
  }

  const skypodProfile: Array<[number, number]> = [
    [3.25, 0],
    [6.55, 0.4],
    [8.15, 1.15],
    [8.05, 2.35],
    [7.55, 4.55],
    [6.35, 5.7],
    [3.35, 6.45],
  ];
  const skypod = new THREE.Mesh(latheFromProfile(skypodProfile, 24), concreteLite);
  skypod.position.set(x, 436.2, z);
  skypod.name = "hero-cn-tower-skypod";
  addMesh(group, skypod, "concrete");

  const skypodGlass = new THREE.Mesh(new THREE.CylinderGeometry(8.12, 8.02, 2.15, 24, 1, true), glass);
  skypodGlass.position.set(x, 439.55, z);
  addMesh(group, skypodGlass, "glass");

  const mastBase = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.55, 10.4, 10), mastMat);
  mastBase.position.set(x, 447.6, z);
  addMesh(group, mastBase, "metal");

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.92, 86.4, 10), mastMat);
  mast.position.set(x, 496.0, z);
  mast.name = "hero-cn-tower-mast";
  addMesh(group, mast, "metal");

  const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.28, 14.1, 8), mastMat);
  tip.position.set(x, 546.25, z);
  addMesh(group, tip, "metal");

  for (let i = 0; i < 3; i++) {
    const collarY = 468 + i * 22;
    const ring = new THREE.Mesh(bandRing(0.92 - i * 0.16, 0.28, 10), mat(0xe8ecee, 0.34, 0.22));
    ring.position.set(x, collarY, z);
    addMesh(group, ring, "metal");
  }

  return height;
}

export function addRogers(group: THREE.Group, spec: HeroSpec): number {
  const { x, z } = heroWorld(spec);
  const height = 86;
  const podiumMat = mat(0xd0d6da, 0.62, 0.04);
  const bowlMat = mat(0xd0d6da, 0.58, 0.04);
  const bowlInner = mat(0xc5ced4, 0.66, 0.04);
  const rimMat = mat(0xd0d6da, 0.54, 0.04);
  const roofMat = mat(0xe4e0d6, 0.42, 0.06);
  const roofAlt = mat(0xe4e0d6, 0.44, 0.06);
  const seamMat = mat(0xd0d6da, 0.5, 0.06);
  const hoopMat = mat(0xdcd8ce, 0.48, 0.06);

  const rxOuter = spec.width * 0.5;
  const rzOuter = spec.depth * 0.5;
  const rxInner = rxOuter * 0.76;
  const rzInner = rzOuter * 0.76;
  const podiumH = 5.4;
  const bowlH = 16.8;
  const segs = 48;

  const podium = new THREE.Mesh(
    ovalWall(rxOuter * 1.05, rzOuter * 1.05, rxOuter * 1.02, rzOuter * 1.02, 0, podiumH, segs),
    podiumMat,
  );
  podium.position.set(x, 0, z);
  podium.name = "hero-rogers-podium";
  addMesh(group, podium, "concrete");

  const podiumDeck = new THREE.Mesh(
    ovalWall(rxOuter * 1.02, rzOuter * 1.02, rxOuter * 0.99, rzOuter * 0.99, podiumH, podiumH + 1.2, segs),
    rimMat,
  );
  podiumDeck.position.set(x, 0, z);
  addMesh(group, podiumDeck, "concrete");

  const outer = new THREE.Mesh(
    ovalWall(rxOuter, rzOuter, rxOuter * 0.97, rzOuter * 0.97, podiumH, bowlH, segs),
    bowlMat,
  );
  outer.position.set(x, 0, z);
  outer.name = "hero-rogers-bowl";
  addMesh(group, outer, "concrete");

  const inner = new THREE.Mesh(
    ovalWall(rxInner, rzInner, rxInner * 0.92, rzInner * 0.92, podiumH + 2.0, bowlH - 1.2, segs, false),
    bowlInner,
  );
  inner.position.set(x, 0, z);
  addMesh(group, inner, "concrete");

  const field = new THREE.Mesh(ovalDisk(rxInner * 0.9, rzInner * 0.9, podiumH + 1.9, segs, true), mat(0x4d7a3c, 0.92, 0.02));
  field.position.set(x, 0, z);
  addMesh(group, field, "grass");

  const rim = new THREE.Mesh(
    ovalWall(rxOuter * 0.98, rzOuter * 0.98, rxOuter * 0.92, rzOuter * 0.92, bowlH, bowlH + 3.6, segs),
    rimMat,
  );
  rim.position.set(x, 0, z);
  rim.name = "hero-rogers-rim";
  addMesh(group, rim, "concrete");

  const roofRx = rxOuter * 0.92;
  const roofRz = rzOuter * 0.92;
  const yRim = bowlH + 1.4;
  const yPeak = height;
  const phiMax = Math.PI * 0.495;
  const panelCount = 8;
  const seamGap = 0.014;
  const panelSpan = (Math.PI * 2) / panelCount - seamGap;

  const domeRim = new THREE.Mesh(
    ovalWall(roofRx * 1.015, roofRz * 1.015, roofRx * 0.995, roofRz * 0.995, yRim - 0.5, yRim + 1.6, segs),
    rimMat,
  );
  domeRim.position.set(x, 0, z);
  addMesh(group, domeRim, "concrete");

  for (let i = 0; i < panelCount; i++) {
    const theta0 = i * ((Math.PI * 2) / panelCount) + seamGap * 0.5;
    const open = i === 2 || i === 3 || i === 6;
    const theta1 = theta0 + panelSpan * (open ? 0.42 : 1);
    const panelPeak = open ? yRim + 10 : yPeak;
    const panel = new THREE.Mesh(
      roofPanelGeometry(roofRx, roofRz, yRim, panelPeak, theta0, theta1, open ? phiMax * 0.38 : phiMax, 10, 12),
      i % 2 === 0 ? roofMat : roofAlt,
    );
    panel.position.set(x, 0, z);
    panel.name = i === 0 ? "hero-rogers-dome" : `hero-rogers-panel-${i}`;
    addMesh(group, panel, "metal");
  }

  const hoopPhis = [0.18, 0.34, 0.5, 0.66, 0.82];
  for (const t of hoopPhis) {
    const hoop = new THREE.Mesh(
      solidParallelHoop(roofRx, roofRz, yRim, yPeak, 0, Math.PI * 2, phiMax * t, 1.05, 0.16, 48),
      hoopMat,
    );
    hoop.position.set(x, 0, z);
    addMesh(group, hoop, "metal");
  }

  for (let i = 0; i < panelCount; i++) {
    const theta = i * ((Math.PI * 2) / panelCount);
    const seamRib = new THREE.Mesh(
      solidMeridianRib(roofRx, roofRz, yRim, yPeak, theta, phiMax, 1.15, 0.16, 18),
      seamMat,
    );
    seamRib.position.set(x, 0, z);
    seamRib.name = `hero-rogers-seam-${i}`;
    addMesh(group, seamRib, "metal");
  }

  const crown = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 4.2, 1.1, 16), roofMat);
  crown.position.set(x, yPeak - 0.55, z);
  crown.name = "hero-rogers-crown";
  addMesh(group, crown, "metal");

  return height;
}
