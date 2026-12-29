import * as THREE from "three";
import { HERO_SPECS, SKYLINE, heroWorld, type HeroSpec } from "./data";
import { tag } from "./geom";
import type { SkylineQuality } from "./types";

export interface LandmarkBuild {
  group: THREE.Group;
  heights: Record<string, number>;
}

function mat(color: number, roughness: number, metalness = 0.08): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function addMesh(group: THREE.Group, mesh: THREE.Mesh, surface: string): THREE.Mesh {
  tag(mesh, surface, "landmark");
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function addCnTower(group: THREE.Group, spec: HeroSpec): number {
  const { x, z } = heroWorld(spec);
  const concrete = mat(0xd7dde3, 0.48, 0.12);
  const glass = mat(0xe8eef2, 0.28, 0.22);
  const dark = mat(0x2a3136, 0.4, 0.3);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 9.6, 338, 12), concrete);
  shaft.position.set(x, 169, z);
  shaft.name = "hero-cn-tower-shaft";
  addMesh(group, shaft, "concrete");
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI * 2 + 0.4;
    const leg = new THREE.Mesh(new THREE.BoxGeometry(3.2, 92, 7.4), concrete);
    leg.position.set(x + Math.cos(angle) * 8.5, 46, z + Math.sin(angle) * 8.5);
    leg.rotation.y = -angle;
    addMesh(group, leg, "concrete");
  }
  const pod = new THREE.Mesh(new THREE.CylinderGeometry(16.8, 15.2, 12.5, 24), glass);
  pod.position.set(x, 346, z);
  pod.name = "hero-cn-tower-pod";
  addMesh(group, pod, "glass");
  const ring = new THREE.Mesh(new THREE.TorusGeometry(16.2, 1.1, 8, 24), dark);
  ring.rotation.x = Math.PI / 2;
  ring.position.set(x, 340.5, z);
  addMesh(group, ring, "metal");
  const upper = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 3.6, 92, 10), concrete);
  upper.position.set(x, 400, z);
  addMesh(group, upper, "concrete");
  const skypod = new THREE.Mesh(new THREE.CylinderGeometry(7.4, 6.6, 7.2, 16), glass);
  skypod.position.set(x, 447, z);
  skypod.name = "hero-cn-tower-skypod";
  addMesh(group, skypod, "glass");
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 1.5, 100, 8), mat(0xcfd5db, 0.32, 0.45));
  mast.position.set(x, 503, z);
  addMesh(group, mast, "metal");
  const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.45, 16, 6), mat(0xf2f4f6, 0.3, 0.4));
  tip.position.set(x, 545.3, z);
  addMesh(group, tip, "metal");
  return 553.3;
}

function addRogers(group: THREE.Group, spec: HeroSpec): number {
  const { x, z } = heroWorld(spec);
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(78, 86, 28, 28), mat(0xc5ced4, 0.55, 0.12));
  bowl.position.set(x, 14, z);
  bowl.scale.set(1.12, 1, 0.96);
  addMesh(group, bowl, "concrete");
  const roofMat = mat(0xe4ebf0, 0.38, 0.22);
  for (let i = 0; i < 4; i++) {
    const panel = new THREE.Mesh(new THREE.SphereGeometry(74, 20, 10, (i * Math.PI) / 2, Math.PI / 2.15, 0, Math.PI * 0.46), roofMat);
    panel.position.set(x, 22, z);
    panel.scale.set(1.14, 0.52, 0.98);
    panel.name = i === 0 ? "hero-rogers-dome" : `hero-rogers-panel-${i}`;
    addMesh(group, panel, "metal");
  }
  return 86;
}

function addTower(group: THREE.Group, spec: HeroSpec, quality: SkylineQuality): number {
  const { x, z } = heroWorld(spec);
  const body = mat(spec.color, spec.style === "mies" ? 0.32 : 0.4, spec.style === "mies" ? 0.35 : 0.16);
  const accent = mat(spec.style === "scotia" || spec.color === 0x7a3030 ? 0x5a2424 : 0xd8dee3, 0.42, 0.12);
  const h = spec.height;
  if (spec.style === "construction") {
    const core = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.55, h * 0.92, spec.depth * 0.55), mat(0x8d9298, 0.7, 0.08));
    core.position.set(x, h * 0.46, z);
    core.name = `hero-${spec.id}`;
    addMesh(group, core, "concrete");
    const steel = mat(0xb7c0c6, 0.35, 0.55);
    for (let i = 0; i < 6; i++) {
      const y = 18 + i * ((h * 0.85) / 6);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(spec.width, 1.1, spec.depth), steel);
      deck.position.set(x, y, z);
      addMesh(group, deck, "metal");
    }
    addCrane(group, x + spec.width * 0.55, z + spec.depth * 0.2, h + 18, 0.4);
    return h;
  }
  if (spec.style === "curved") {
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(spec.width * 0.42, spec.width * 0.5, h, quality === "low" ? 10 : 18), body);
    tower.position.set(x, h * 0.5, z);
    tower.scale.set(1, 1, spec.depth / spec.width);
    tower.name = `hero-${spec.id}`;
    addMesh(group, tower, "glass");
    return h;
  }
  if (spec.style === "diagrid") {
    const tower = new THREE.Mesh(new THREE.BoxGeometry(spec.width, h, spec.depth), body);
    tower.position.set(x, h * 0.5, z);
    tower.name = `hero-${spec.id}`;
    addMesh(group, tower, "glass");
    if (quality !== "low") {
      const brace = mat(0xd5dde2, 0.35, 0.4);
      for (let i = -2; i <= 2; i++) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.7, h * 0.92, 0.7), brace);
        bar.position.set(x + i * 6, h * 0.48, z + spec.depth * 0.51);
        bar.rotation.z = i % 2 === 0 ? 0.55 : -0.55;
        addMesh(group, bar, "metal");
      }
    }
    return h;
  }
  const podiumH = Math.min(18, h * 0.08);
  const podium = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 1.18, podiumH, spec.depth * 1.18), accent);
  podium.position.set(x, podiumH * 0.5, z);
  addMesh(group, podium, "stone");
  let shaftH = h - podiumH;
  let shaftW = spec.width;
  let shaftD = spec.depth;
  if (spec.style === "step-crown" || spec.style === "slab-crown") {
    const lower = new THREE.Mesh(new THREE.BoxGeometry(shaftW, shaftH * 0.78, shaftD), body);
    lower.position.set(x, podiumH + shaftH * 0.39, z);
    lower.name = `hero-${spec.id}`;
    addMesh(group, lower, spec.color === 0x7a3030 ? "stone" : "glass");
    const crown = new THREE.Mesh(new THREE.BoxGeometry(shaftW * 0.72, shaftH * 0.22, shaftD * 0.72), body);
    crown.position.set(x, podiumH + shaftH * 0.89, z);
    addMesh(group, crown, "glass");
    return h;
  }
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(shaftW, shaftH, shaftD), body);
  shaft.position.set(x, podiumH + shaftH * 0.5, z);
  shaft.name = `hero-${spec.id}`;
  addMesh(group, shaft, spec.style === "masonry-hotel" ? "stone" : "glass");
  if (spec.style === "slender" || spec.style === "glass-condo") {
    const cap = new THREE.Mesh(new THREE.BoxGeometry(shaftW * 0.7, 8, shaftD * 0.7), accent);
    cap.position.set(x, h + 2, z);
    addMesh(group, cap, "metal");
  }
  return h;
}

function addLegislative(group: THREE.Group, spec: HeroSpec): number {
  const { x, z } = heroWorld(spec);
  const stone = mat(0xc4a48a, 0.72, 0.04);
  const roof = mat(0x6d4a3a, 0.6, 0.08);
  const body = new THREE.Mesh(new THREE.BoxGeometry(spec.width, 22, spec.depth), stone);
  body.position.set(x, 11, z);
  body.name = "hero-queens-park";
  addMesh(group, body, "stone");
  const wingL = new THREE.Mesh(new THREE.BoxGeometry(28, 18, 36), stone);
  wingL.position.set(x - 48, 9, z + 4);
  addMesh(group, wingL, "stone");
  const wingR = wingL.clone();
  wingR.position.set(x + 48, 9, z + 4);
  addMesh(group, wingR, "stone");
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 8.2, 28, 12), stone);
  tower.position.set(x, 32, z - 4);
  addMesh(group, tower, "stone");
  const dome = new THREE.Mesh(new THREE.SphereGeometry(8.4, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), roof);
  dome.position.set(x, 46, z - 4);
  addMesh(group, dome, "stone");
  const lawn = new THREE.Mesh(new THREE.CircleGeometry(70, 20), mat(0x4f7a3e, 0.95, 0));
  lawn.rotation.x = -Math.PI / 2;
  lawn.position.set(x, 0.04, z - 70);
  tag(lawn, "grass", "landmark");
  group.add(lawn);
  return 56;
}

function addRom(group: THREE.Group, spec: HeroSpec): number {
  const { x, z } = heroWorld(spec);
  const historic = new THREE.Mesh(new THREE.BoxGeometry(58, 18, 36), mat(0xb9a48c, 0.7, 0.04));
  historic.position.set(x + 18, 9, z + 8);
  historic.name = "hero-rom";
  addMesh(group, historic, "stone");
  const crystal = mat(0xdfe6ec, 0.28, 0.18);
  const shards: Array<[number, number, number, number, number, number]> = [
    [0, 16, 0, 28, 22, 18],
    [16, 20, -8, 22, 26, 16],
    [-14, 14, 10, 20, 18, 20],
    [8, 24, 12, 18, 16, 14],
  ];
  shards.forEach((shard, index) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(shard[3], shard[4], shard[5]), crystal);
    mesh.position.set(x + shard[0], shard[1], z + shard[2]);
    mesh.rotation.set(0.18 * (index - 1), 0.4 * index, 0.22 * (index % 2 === 0 ? 1 : -1));
    mesh.name = index === 0 ? "hero-rom-crystal" : `hero-rom-shard-${index}`;
    addMesh(group, mesh, "glass");
  });
  return 36;
}

export function addCrane(group: THREE.Group, x: number, z: number, height: number, yaw: number): void {
  const yellow = mat(0xd9a441, 0.45, 0.35);
  const mast = new THREE.Mesh(new THREE.BoxGeometry(1.6, height, 1.6), yellow);
  mast.position.set(x, height * 0.5, z);
  mast.name = "hero-crane";
  addMesh(group, mast, "metal");
  const jib = new THREE.Mesh(new THREE.BoxGeometry(42, 1.1, 1.1), yellow);
  jib.position.set(x + Math.cos(yaw) * 16, height - 1.2, z + Math.sin(yaw) * 16);
  jib.rotation.y = -yaw;
  addMesh(group, jib, "metal");
  const counter = new THREE.Mesh(new THREE.BoxGeometry(12, 1.1, 1.1), yellow);
  counter.position.set(x - Math.cos(yaw) * 7, height - 1.2, z - Math.sin(yaw) * 7);
  counter.rotation.y = -yaw;
  addMesh(group, counter, "metal");
  const cab = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.4, 2.6), mat(0x2c3338, 0.4, 0.2));
  cab.position.set(x, height - 2.4, z);
  addMesh(group, cab, "metal");
}

export function buildLandmarks(quality: SkylineQuality): LandmarkBuild {
  const group = new THREE.Group();
  group.name = "skyline-landmarks";
  const heights: Record<string, number> = {};
  for (const spec of HERO_SPECS) {
    if (spec.style === "cn-tower") heights[spec.id] = addCnTower(group, spec);
    else if (spec.style === "rogers") heights[spec.id] = addRogers(group, spec);
    else if (spec.style === "legislative") heights[spec.id] = addLegislative(group, spec);
    else if (spec.style === "rom") heights[spec.id] = addRom(group, spec);
    else heights[spec.id] = addTower(group, spec, quality);
  }
  const placed = new Set<string>();
  for (const site of SKYLINE.construction) {
    if (site.name === "One Bloor West" || site.name.includes("Pinnacle")) continue;
    if (placed.size >= (quality === "low" ? 3 : 7)) break;
    const key = `${Math.round(site.x / 40)},${Math.round(site.z / 40)}`;
    if (placed.has(key)) continue;
    placed.add(key);
    addCrane(group, site.x + 12, site.z + 8, Math.max(54, site.height + 22), (site.id % 7) * 0.4);
  }
  for (const crane of SKYLINE.cranes) addCrane(group, crane.x, crane.z, crane.height, 0.7);
  return { group, heights };
}

export function hideStandIns(city: THREE.Group | null, hide: boolean): void {
  if (!city) return;
  const cn = heroWorld(HERO_SPECS[0]!);
  const rogers = heroWorld(HERO_SPECS[1]!);
  city.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.name === "cn-tower-shaft" || mesh.name === "rogers-centre-dome") {
      mesh.visible = !hide;
      return;
    }
    const dx = mesh.position.x - cn.x;
    const dz = mesh.position.z - cn.z;
    if (Math.hypot(dx, dz) < 22 && mesh.position.y > 20) mesh.visible = !hide;
    const rx = mesh.position.x - rogers.x;
    const rz = mesh.position.z - rogers.z;
    if (Math.hypot(rx, rz) < 20 && mesh.geometry?.type === "SphereGeometry") mesh.visible = !hide;
  });
}
