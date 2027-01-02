import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { CITY } from "../../world/cityData";
import { polylineLength, samplePolyline } from "./geom";
import { finishPacked, upload } from "./detail";
import { selectLevel, type Detail } from "./lod";
import { DressingRng } from "./rng";
import { DRESSING_SEED, type Quality } from "./types";

export interface TrafficAgent {
  pts: number[];
  distance: number;
  speed: number;
  length: number;
  tint: number;
  lane: number;
  level?: number;
}

interface SedanPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  tintable: boolean;
}

interface SedanKit {
  lod1: SedanPart[];
  lod2: SedanPart[];
  length: number;
  facing: string;
  scale: number;
  lod1Triangles: number;
  lod2Triangles: number;
}

const SEDAN_LOD1 = "/fx/dressing/sedan_lod1.glb";
const SEDAN_LOD2 = "/fx/dressing/sedan_lod2.glb";
const LOD_DISTANCE = 85;

let sedanKit: Promise<SedanKit | null> | null = null;
let sedanRenderer: THREE.WebGLRenderer | null = null;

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

function wheel(radius: number, width: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const source = new THREE.CylinderGeometry(radius, radius, width, 8);
  source.rotateZ(Math.PI / 2);
  source.translate(x, y, z);
  const painted = paint(source, new THREE.Color(0x1a1c1e));
  const hub = new THREE.CylinderGeometry(radius * 0.45, radius * 0.45, width + 0.02, 8);
  hub.rotateZ(Math.PI / 2);
  hub.translate(x, y, z);
  return merge([painted, paint(hub, new THREE.Color(0x8d9398))]);
}

export function trafficCarGeometry(): THREE.BufferGeometry {
  const body = 0xffffff;
  const glass = 0x1c2830;
  const dark = 0x1b1e22;
  return merge([
    box(1.7, 0.16, 4.22, 0, 0.2, 0, dark),
    box(1.66, 0.34, 3.55, 0, 0.44, -0.08, body),
    box(1.5, 0.2, 1.42, 0, 0.64, 1.22, body),
    box(1.42, 0.16, 0.7, 0, 0.58, 1.78, body),
    box(1.48, 0.18, 1.12, 0, 0.62, -1.42, body),
    box(1.36, 0.46, 1.62, 0, 0.9, -0.18, glass),
    box(1.4, 0.07, 1.58, 0, 1.16, -0.18, body),
    box(1.28, 0.38, 0.07, 0, 0.9, 0.66, glass),
    box(1.28, 0.34, 0.07, 0, 0.88, -1.02, glass),
    box(0.07, 0.36, 1.42, -0.7, 0.9, -0.18, glass),
    box(0.07, 0.36, 1.42, 0.7, 0.9, -0.18, glass),
    box(1.56, 0.1, 0.14, 0, 0.32, 2.12, dark),
    box(1.56, 0.1, 0.14, 0, 0.32, -2.12, dark),
    box(0.32, 0.11, 0.07, -0.5, 0.48, 2.14, 0xf4efd8),
    box(0.32, 0.11, 0.07, 0.5, 0.48, 2.14, 0xf4efd8),
    box(0.34, 0.11, 0.07, -0.5, 0.48, -2.14, 0xb4232a),
    box(0.34, 0.11, 0.07, 0.5, 0.48, -2.14, 0xb4232a),
    box(0.14, 0.07, 0.2, -0.88, 0.7, 0.38, dark),
    box(0.14, 0.07, 0.2, 0.88, 0.7, 0.38, dark),
    wheel(0.29, 0.18, 0.8, 0.29, 1.3),
    wheel(0.29, 0.18, -0.8, 0.29, 1.3),
    wheel(0.29, 0.18, 0.8, 0.29, -1.3),
    wheel(0.29, 0.18, -0.8, 0.29, -1.3),
  ]);
}

function triangleCount(geometry: THREE.BufferGeometry): number {
  const index = geometry.getIndex();
  return (index ? index.count : geometry.getAttribute("position").count) / 3;
}

function canLoadGltf(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

function cloneMaterial(material: THREE.Material | THREE.Material[]): THREE.Material {
  const source = Array.isArray(material) ? material[0]! : material;
  const cloned = source.clone();
  cloned.side = THREE.FrontSide;
  return cloned;
}

function isTintable(name: string, material: THREE.Material): boolean {
  const label = `${name} ${material.name}`.toLowerCase();
  return label.includes("body") || label.includes("bays") || label.includes("paint");
}

function bakeScene(scene: THREE.Object3D, rotateY: number, scale: number): SedanPart[] {
  scene.updateMatrixWorld(true);
  const parts: SedanPart[] = [];
  scene.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geometry = mesh.geometry.clone();
    geometry.applyMatrix4(mesh.matrixWorld);
    if (rotateY !== 0) geometry.rotateY(rotateY);
    if (scale !== 1) geometry.scale(scale, scale, scale);
    geometry.computeBoundingSphere();
    const material = cloneMaterial(mesh.material);
    parts.push({
      geometry,
      material,
      tintable: isTintable(mesh.name || mesh.parent?.name || "", material),
    });
  });
  return parts;
}

function sceneNoseSign(scene: THREE.Object3D): number {
  scene.updateMatrixWorld(true);
  let headZ = 0;
  let tailZ = 0;
  let heads = 0;
  let tails = 0;
  scene.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    const box = new THREE.Box3().setFromObject(mesh);
    const center = box.getCenter(new THREE.Vector3());
    const name = `${mesh.name} ${mesh.parent?.name ?? ""}`.toLowerCase();
    if (name.includes("headlamp") || name.includes("headlight")) {
      headZ += center.z;
      heads += 1;
    }
    if (name.includes("taillamp") || name.includes("taillight")) {
      tailZ += center.z;
      tails += 1;
    }
  });
  if (heads > 0 && tails > 0) return headZ / heads >= tailZ / tails ? 1 : -1;
  const bounds = new THREE.Box3().setFromObject(scene);
  return bounds.max.z >= -bounds.min.z ? 1 : -1;
}

async function loadSedanKit(): Promise<SedanKit | null> {
  if (!canLoadGltf() || !sedanRenderer) return null;
  const ktx2 = new KTX2Loader();
  ktx2.setTranscoderPath("/fx/dressing/basis/");
  ktx2.detectSupport(sedanRenderer);
  const loader = new GLTFLoader();
  loader.setKTX2Loader(ktx2);
  try {
    const [lod1, lod2] = await Promise.all([loader.loadAsync(SEDAN_LOD1), loader.loadAsync(SEDAN_LOD2)]);
    const nose = sceneNoseSign(lod1.scene);
    const rotateY = nose < 0 ? Math.PI : 0;
    const bounds = new THREE.Box3().setFromObject(lod1.scene);
    const size = bounds.getSize(new THREE.Vector3());
    const length = Math.max(size.x, size.z);
    const scale = length > 0.1 ? 4.9 / length : 1;
    const kit: SedanKit = {
      lod1: bakeScene(lod1.scene, rotateY, scale),
      lod2: bakeScene(lod2.scene, rotateY, scale),
      length: length * scale,
      facing: rotateY === 0 ? "+Z nose, no yaw flip" : "rotated 180 deg so nose follows +Z",
      scale,
      lod1Triangles: 0,
      lod2Triangles: 0,
    };
    kit.lod1Triangles = kit.lod1.reduce((sum, part) => sum + triangleCount(part.geometry), 0);
    kit.lod2Triangles = kit.lod2.reduce((sum, part) => sum + triangleCount(part.geometry), 0);
    return kit;
  } catch {
    return null;
  }
}

function sedanKitPromise(): Promise<SedanKit | null> {
  if (!sedanKit) {
    sedanKit = loadSedanKit().then((kit) => {
      if (!kit) sedanKit = null;
      return kit;
    });
  }
  return sedanKit;
}

function makeInstanced(
  part: SedanPart,
  count: number,
  name: string,
  agents: TrafficAgent[],
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(part.geometry, part.material, count);
  mesh.name = name;
  mesh.userData.surface = "carpaint";
  mesh.userData.kind = "car";
  mesh.userData.lod = name.slice(name.lastIndexOf("-") + 1);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  if (part.tintable) {
    const color = new THREE.Color();
    agents.forEach((agent, index) => {
      color.setHSL(agent.tint, 0.1, 0.9 + agent.tint * 0.08);
      mesh.setColorAt(index, color);
    });
    if (mesh.instanceColor) {
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      mesh.instanceColor.needsUpdate = true;
      mesh.userData.agentColors = (mesh.instanceColor.array as Float32Array).slice();
    }
  }
  return mesh;
}

function attachSedan(group: THREE.Group, fallback: THREE.InstancedMesh, agents: TrafficAgent[], kit: SedanKit): void {
  if (!group.parent && group.children.length === 0) return;
  fallback.visible = false;
  for (const part of kit.lod1) group.add(makeInstanced(part, agents.length, "ambient-traffic-lod1", agents));
  for (const part of kit.lod2) group.add(makeInstanced(part, agents.length, "ambient-traffic-lod2", agents));
  // One plain body past the point where trim and glass can be seen. Hidden while detail levels are off.
  const { geometry, material } = fallback;
  const far = makeInstanced({ geometry, material: material as THREE.Material, tintable: true }, agents.length, "ambient-traffic-far", agents);
  far.visible = false;
  group.add(far);
  group.userData.sedan = {
    facing: kit.facing,
    scale: kit.scale,
    length: kit.length,
    lod1Triangles: kit.lod1Triangles,
    lod2Triangles: kit.lod2Triangles,
  };
}

function trafficMeshes(mesh: THREE.InstancedMesh): THREE.InstancedMesh[] {
  const parent = mesh.parent;
  if (!parent) return [mesh];
  const meshes: THREE.InstancedMesh[] = [];
  parent.traverse((node) => {
    const item = node as THREE.InstancedMesh;
    if (item.isInstancedMesh) meshes.push(item);
  });
  return meshes.length > 0 ? meshes : [mesh];
}

export function buildTraffic(
  quality: Quality,
  circuitId: string | null,
  renderer?: THREE.WebGLRenderer,
): { agents: TrafficAgent[]; mesh: THREE.InstancedMesh | null; group: THREE.Group } {
  if (renderer) sedanRenderer = renderer;
  const group = new THREE.Group();
  group.name = "dressing-traffic";
  const circuit = circuitId ? CITY.circuits.find((item) => item.id === circuitId) : null;
  const closed = new Set(circuit?.streets ?? []);
  const roads = CITY.roads.filter(
    (road) =>
      road.pts.length >= 4 &&
      road.kind !== "motorway" &&
      road.kind !== "motorway_link" &&
      !closed.has(road.name) &&
      polylineLength(road.pts) > 40,
  );
  const rng = new DressingRng(DRESSING_SEED ^ 0x77);
  const count = quality === "low" ? 6 : quality === "medium" ? 14 : 24;
  const agents: TrafficAgent[] = [];
  const kingOpen = roads.filter(
    (road) => (road.name === "King Street West" || road.name === "King Street East") && polylineLength(road.pts) > 70,
  );
  const kingSlots = Math.min(kingOpen.length, quality === "low" ? 2 : quality === "medium" ? 4 : 6);
  for (let i = 0; i < kingSlots; i++) {
    const road = kingOpen[i]!;
    const length = polylineLength(road.pts);
    agents.push({
      pts: road.pts,
      distance: rng.range(0, length),
      speed: rng.range(7, 12),
      length,
      tint: rng.next(),
      lane: Math.min(2.85, Math.max(1.85, road.width * 0.22)),
    });
  }
  for (let i = agents.length; i < count && roads.length > 0; i++) {
    const road = roads[rng.int(0, roads.length - 1)]!;
    const length = polylineLength(road.pts);
    const lane = Math.min(2.85, Math.max(1.85, road.width * 0.22));
    agents.push({
      pts: road.pts,
      distance: rng.range(0, length),
      speed: rng.range(7, 13),
      length,
      tint: rng.next(),
      lane,
    });
  }
  let mesh: THREE.InstancedMesh | null = null;
  if (agents.length > 0) {
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.38, metalness: 0.22 });
    mesh = new THREE.InstancedMesh(trafficCarGeometry(), material, agents.length);
    mesh.name = "ambient-traffic";
    mesh.userData.surface = "carpaint";
    mesh.userData.kind = "car";
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const color = new THREE.Color();
    agents.forEach((agent, index) => {
      color.setHSL(agent.tint, 0.38, 0.52);
      mesh!.setColorAt(index, color);
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.userData.agentColors = (mesh.instanceColor!.array as Float32Array).slice();
    group.add(mesh);
    const host = group;
    const fallback = mesh;
    void sedanKitPromise().then((kit) => {
      if (!kit || host.children.indexOf(fallback) < 0) return;
      attachSedan(host, fallback, agents, kit);
    });
  }
  return { agents, mesh, group };
}

const CAR_CUTS = [70, 240, 0];
const cuts = [0, 0, 0];
const matrix = new THREE.Matrix4();

function restoreColors(mesh: THREE.InstancedMesh, count: number): void {
  (mesh.instanceColor!.array as Float32Array).set(mesh.userData.agentColors as Float32Array);
  upload(mesh.instanceColor!, count);
}

/** Packs each car into the one level that draws it, and leaves distant cars out. */
function sortTraffic(
  agents: TrafficAgent[],
  mesh: THREE.InstancedMesh,
  dt: number,
  cam: THREE.Vector3,
  { range, scale }: Detail,
): void {
  const items = (mesh.parent?.children ?? [mesh]) as THREE.InstancedMesh[];
  const loaded = items.length > 1;
  mesh.userData.sorted = true;
  for (let i = 0; i < 3; i++) cuts[i] = i === 2 ? range : Math.min(range, CAR_CUTS[i]! * scale);
  for (const item of items) item.count = 0;
  for (let index = 0; index < agents.length; index++) {
    const agent = agents[index]!;
    agent.distance = (agent.distance + agent.speed * dt) % Math.max(8, agent.length);
    const sample = samplePolyline(agent.pts, agent.distance);
    if (!sample) continue;
    const lane = agent.lane ?? 2.2;
    matrix.makeRotationY(sample.yaw);
    matrix.setPosition(sample.x + Math.cos(sample.yaw) * lane, 0.035, sample.z - Math.sin(sample.yaw) * lane);
    const at = matrix.elements;
    const level = agent.level = selectLevel(Math.hypot(at[12]! - cam.x, at[13]! - cam.y, at[14]! - cam.z), cuts, agent.level);
    if (level === cuts.length) continue;
    const wanted = level === 0 ? "lod1" : level === 1 ? "lod2" : "far";
    for (const item of items) {
      if (loaded ? item.userData.lod !== wanted : item !== mesh) continue;
      const slot = item.count++;
      item.setMatrixAt(slot, matrix);
      const colors = item.userData.agentColors as Float32Array | undefined;
      if (colors) item.instanceColor!.setXYZ(slot, colors[index * 3]!, colors[index * 3 + 1]!, colors[index * 3 + 2]!);
    }
  }
  for (const item of items) finishPacked(item);
}

export function updateTraffic(
  agents: TrafficAgent[],
  mesh: THREE.InstancedMesh | null,
  dt: number,
  camera?: THREE.Camera,
  detail: Detail | null = null,
): void {
  if (!mesh) return;
  if (detail && camera) {
    sortTraffic(agents, mesh, dt, camera.position, detail);
    return;
  }
  const dummy = new THREE.Object3D();
  const meshes = trafficMeshes(mesh);
  const sorted = Boolean(mesh.userData.sorted);
  mesh.userData.sorted = false;
  if (sorted) {
    for (const item of meshes) {
      item.visible = item.userData.lod !== "far" && (item !== mesh || meshes.length === 1);
      item.count = agents.length;
      if (item === mesh) restoreColors(item, agents.length);
    }
  }
  const cam = camera?.position;
  // Each level of detail holds only the cars it draws, packed from the front.
  const packed = new Map<THREE.InstancedMesh, number>();
  const place = (item: THREE.InstancedMesh, agentIndex: number, matrix: THREE.Matrix4): void => {
    const slot = packed.get(item) ?? 0;
    packed.set(item, slot + 1);
    item.setMatrixAt(slot, matrix);
    const colors = item.userData.agentColors as Float32Array | undefined;
    if (!colors || !item.instanceColor) return;
    item.instanceColor.setXYZ(slot, colors[agentIndex * 3]!, colors[agentIndex * 3 + 1]!, colors[agentIndex * 3 + 2]!);
  };
  agents.forEach((agent, index) => {
    agent.distance = (agent.distance + agent.speed * dt) % Math.max(8, agent.length);
    const sample = samplePolyline(agent.pts, agent.distance);
    if (!sample) return;
    const lane = agent.lane ?? 2.2;
    dummy.position.set(sample.x + Math.cos(sample.yaw) * lane, 0.035, sample.z - Math.sin(sample.yaw) * lane);
    dummy.rotation.set(0, sample.yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    const near = !cam || Math.hypot(dummy.position.x - cam.x, dummy.position.z - cam.z) < LOD_DISTANCE;
    for (const item of meshes) {
      if (!item.visible && item.name === "ambient-traffic") continue;
      if (item.userData.lod === "far") continue;
      const lod = item.userData.lod as string | undefined;
      if (!lod) item.setMatrixAt(index, dummy.matrix);
      else if ((lod === "lod1") === near) place(item, index, dummy.matrix);
    }
  });
  for (const item of meshes) {
    if (sorted) item.instanceMatrix.clearUpdateRanges();
    item.instanceMatrix.needsUpdate = true;
    // The cars move, so the bounds used for culling have to follow them.
    item.boundingSphere = null;
    if (!item.userData.lod) continue;
    item.count = packed.get(item) ?? 0;
    if (sorted) item.instanceColor?.clearUpdateRanges();
    if (item.instanceColor) item.instanceColor.needsUpdate = true;
  }
}
