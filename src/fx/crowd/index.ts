import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Placement } from "../dressing/types";
import { finishPacked, upload } from "../dressing/detail";
import { BAND, JUMP, STEP, ditherMaterial, selectLevel, type Detail } from "../dressing/lod";
import { planCrowd, type Person } from "./place";

const storageKey = "toronto-fx-crowd";
const skins = [0xb87551, 0x754132, 0xf3b987];
const trousers = [0x253751, 0x372e36, 0x656053];
// Farthest distance in metres for the full figure, the simple figure and the card.
const reach = [40, 110, 650];

function figure(variant: number) {
  const parts: THREE.BoxGeometry[] = [];
  const skin = skins[variant]!;
  const pants = trousers[variant]!;
  function box(x: number, y: number, z: number, w: number, h: number, d: number, tint: number, arm = 0) {
    const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    const n = g.getAttribute("position").count;
    const color = new THREE.Color(tint);
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) color.toArray(colors, i * 3);
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    g.setAttribute("arm", new THREE.BufferAttribute(new Float32Array(n).fill(arm), 1));
    parts.push(g);
  }
  for (const side of [-1, 1]) {
    box(side * 0.105, 0.46, 0, 0.16, 0.84, 0.19, pants);
    box(side * 0.105, 0.06, 0.04, 0.17, 0.12, 0.27, 0x191927);
    box(side * 0.266, 1.18, 0, 0.13, 0.32, 0.17, 0xffffff, side);
    box(side * 0.266, 0.86, 0, 0.11, 0.32, 0.13, skin, side);
  }
  box(0, 1.1, 0, 0.4, variant === 1 ? 0.7 : 0.59, 0.25, 0xffffff);
  box(0, 1.54, 0.02, 0.24, 0.31, 0.24, skin);
  box(0, 1.69, 0, 0.26, 0.1, 0.27, variant === 2 ? 0x804224 : 0x241b1c);
  if (variant === 0) box(0, 1.71, 0.09, 0.29, 0.07, 0.35, 0xffffff);
  if (variant === 1) box(0, 1.51, -0.11, 0.28, 0.33, 0.1, 0x241b1c);
  return mergeGeometries(parts);
}

// Distant stand-in. Every variant shares it, so skin and trousers are looked up by part in the shader.
function standIn(card: boolean) {
  const parts: THREE.BufferGeometry[] = [];
  function add(x: number, y: number, z: number, w: number, h: number, d: number, part: number, arm = 0, tint = 0xffffff) {
    const g = card ? new THREE.PlaneGeometry(w, h).translate(x, y, z / 10) : new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    const n = g.getAttribute("position").count;
    const color = new THREE.Color(tint);
    const colors = new Float32Array(n * 3);
    const normal = g.getAttribute("normal");
    for (let i = 0; i < n; i++) {
      color.toArray(colors, i * 3);
      // A little lift stands in for the top faces that a flat figure lacks.
      if (card) normal.setXYZ(i, 0, 0.2, 0.98);
    }
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    g.setAttribute("arm", new THREE.BufferAttribute(new Float32Array(n).fill(arm), 1));
    g.setAttribute("part", new THREE.BufferAttribute(new Float32Array(n).fill(part), 1));
    parts.push(g);
  }
  for (const side of [-1, 1]) {
    add(side * 0.105, 0.5, 0, 0.16, 0.76, 0.19, 2);
    add(side * 0.105, 0.06, 0.04, 0.17, 0.12, 0.27, 0, 0, 0x191927);
    add(side * 0.266, 1.18, 0, 0.13, 0.32, 0.17, 0, side);
    add(side * 0.266, 0.86, 0, 0.11, 0.32, 0.13, 1, side);
  }
  add(0, 1.1, 0, 0.4, 0.62, 0.25, 0);
  add(0, 1.54, 0.02, 0.24, 0.31, 0.24, 1);
  add(0, 1.69, 0, 0.27, 0.1, 0.27, 0, 0, 0x372423);
  return mergeGeometries(parts);
}

function figureMaterial(time: THREE.IUniform<number>, lookup = false) {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = shader => {
    shader.uniforms.crowdTime = time;
    if (lookup) shader.uniforms.palette = { value: [...skins, ...trousers].map(tint => new THREE.Color(tint)) };
    shader.vertexShader = `
      uniform float crowdTime;
      attribute float arm;
      ${lookup ? "attribute vec3 motion; attribute float part; uniform vec3 palette[6];" : "attribute vec2 motion;"}
    ` + shader.vertexShader
      .replace("#include <color_vertex>", `
        #include <color_vertex>
        if (color.r < 0.99) vColor.rgb = color.rgb;
        ${lookup ? "if (part > 0.5) vColor.rgb = palette[int(part * 3.0 - 2.5 + motion.z)];" : ""}
      `)
      .replace("#include <beginnormal_vertex>", `
        #include <beginnormal_vertex>
        float beat = crowdTime * 3.5 + motion.x;
        float cheer = motion.y * smoothstep(0.0, 0.6, sin(beat * 0.37));
        float angle = arm * (0.11 + cheer * (2.3 + 0.35 * sin(beat + arm)));
        mat2 swing = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
        objectNormal.xy = swing * objectNormal.xy;
      `)
      .replace("#include <begin_vertex>", `
        #include <begin_vertex>
        vec2 pivot = vec2(arm * 0.266, 1.31);
        transformed.xy = pivot + swing * (transformed.xy - pivot);
        transformed.x += position.y * 0.018 * sin(beat * 0.52);
        transformed.y += position.y * 0.018 * cheer * sin(beat * 2.0);
      `);
  };
  material.customProgramCacheKey = () => lookup ? "crowd-stand-in" : "crowd-figure";
  return material;
}

function batch(people: Person[], geometry: THREE.BufferGeometry, material: THREE.Material, name: string, size = 2) {
  const motion = new Float32Array(people.length * size);
  const mesh = new THREE.InstancedMesh(geometry, material, people.length);
  mesh.name = name;
  people.forEach((p, i) => {
    motion[i * size] = p.phase;
    motion[i * size + 1] = p.role === "spectator" ? 1 : 0;
    const matrix = new THREE.Matrix4().makeRotationY(p.yaw).scale(new THREE.Vector3().setScalar(p.scale));
    mesh.setMatrixAt(i, matrix.setPosition(p.x, 0, p.z));
    mesh.setColorAt(i, new THREE.Color(p.shirt));
  });
  geometry.setAttribute("motion", new THREE.InstancedBufferAttribute(motion, size));
  return mesh;
}

/** Packs each person into the mesh for their distance, and puts the originals back when switched off. */
function createLevels(people: Person[], meshes: THREE.InstancedMesh[], time: THREE.IUniform<number>) {
  const bands = reach.map(() => new THREE.Vector4());
  const nearMaterial = figureMaterial(time);
  ditherMaterial(nearMaterial, bands[0]!);
  const simple = batch(people, standIn(false), figureMaterial(time, true), "crowd-mid", 3);
  const cards = batch(people, standIn(true), figureMaterial(time, true), "crowd-card", 3);
  // Matched against rendered figures, which show shaded sides that a flat one lacks.
  (cards.material as THREE.MeshLambertMaterial).color.setScalar(0.85);
  ditherMaterial(simple.material as THREE.Material, bands[1]!);
  ditherMaterial(cards.material as THREE.Material, bands[2]!);
  simple.visible = cards.visible = false;
  const all = [...meshes, simple, cards];
  const source = meshes.map(mesh => ({
    matrix: (mesh.instanceMatrix.array as Float32Array).slice(),
    color: (mesh.instanceColor!.array as Float32Array).slice(),
    motion: (mesh.geometry.getAttribute("motion").array as Float32Array).slice(),
    material: mesh.material,
    capacity: mesh.count,
  }));
  const cuts = reach.slice();
  const levels = new Int8Array(people.length).fill(-1);
  const counts = { near: 0, mid: 0, impostor: 0 };
  const last = new THREE.Vector3();
  let on = false;
  let lastRange = 0;
  let lastScale = 0;
  let lastForced: number | null = null;

  function write(i: number, level: number, cam: THREE.Vector3) {
    const person = people[i]!;
    const mesh = level === 0 ? meshes[i % 3]! : level === 1 ? simple : cards;
    const from = source[i % 3]!;
    const own = Math.floor(i / 3);
    const slot = mesh.count++;
    const matrix = mesh.instanceMatrix.array as Float32Array;
    const color = mesh.instanceColor!.array as Float32Array;
    const motion = mesh.geometry.getAttribute("motion").array as Float32Array;
    const size = level === 0 ? 2 : 3;
    for (let k = 0; k < 16; k++) matrix[slot * 16 + k] = from.matrix[own * 16 + k]!;
    for (let k = 0; k < 3; k++) color[slot * 3 + k] = from.color[own * 3 + k]!;
    motion[slot * size] = person.phase;
    motion[slot * size + 1] = from.motion[own * 2 + 1]!;
    if (size === 3) motion[slot * 3 + 2] = i % 3;
    if (level < 2) return;
    // A flat figure is as wide as the real one looks from this side.
    const yaw = Math.atan2(cam.x - person.x, cam.z - person.z);
    const turn = yaw - person.yaw;
    const width = person.scale * Math.min(1, Math.abs(Math.cos(turn)) + 0.45 * Math.abs(Math.sin(turn)));
    matrix[slot * 16] = Math.cos(yaw) * width;
    matrix[slot * 16 + 2] = -Math.sin(yaw) * width;
    matrix[slot * 16 + 8] = Math.sin(yaw) * person.scale;
    matrix[slot * 16 + 10] = Math.cos(yaw) * person.scale;
  }

  function restore() {
    on = false;
    simple.visible = cards.visible = false;
    counts.near = counts.mid = counts.impostor = 0;
    meshes.forEach((mesh, v) => {
      const { matrix, color, motion, material, capacity } = source[v]!;
      const attribute = mesh.geometry.getAttribute("motion") as THREE.InstancedBufferAttribute;
      for (const [target, values] of [[mesh.instanceMatrix, matrix], [mesh.instanceColor!, color], [attribute, motion]] as const) {
        target.clearUpdateRanges();
        (target.array as Float32Array).set(values);
        target.needsUpdate = true;
      }
      mesh.material = material;
      mesh.count = capacity;
      mesh.visible = true;
      mesh.computeBoundingSphere();
    });
  }

  return {
    counts,
    meshes: all,
    forced: null as number | null,
    update(cam: THREE.Vector3, detail: Detail | null) {
      if (!detail) {
        if (on) restore();
        return;
      }
      const { range, scale } = detail;
      const settled = on && range === lastRange && scale === lastScale && this.forced === lastForced;
      const moved = cam.distanceTo(last);
      if (settled && moved < STEP) return;
      if (moved > JUMP) levels.fill(-1);
      on = true;
      last.copy(cam);
      lastRange = range;
      lastScale = scale;
      lastForced = this.forced;
      for (let i = 0; i < 3; i++) {
        cuts[i] = Math.min(range, reach[i]! * scale);
        const inner = i ? cuts[i - 1]! : 0;
        if (lastForced !== null) bands[i]!.set(-2, -1, 1e8, 1e9);
        else bands[i]!.set(i ? inner * (1 - BAND) : -2, i ? inner * (1 + BAND) : -1,
          cuts[i]! * (1 - BAND), cuts[i]! * (i < 2 ? 1 + BAND : 1));
      }
      counts.near = counts.mid = counts.impostor = 0;
      for (const mesh of all) mesh.count = 0;
      for (const mesh of meshes) mesh.material = nearMaterial;
      for (let i = 0; i < people.length; i++) {
        const person = people[i]!;
        const distance = Math.hypot(person.x - cam.x, cam.y, person.z - cam.z);
        const level = distance < cuts[2]! ? Math.min(2, selectLevel(distance, cuts, levels[i]!)) : 3;
        levels[i] = level;
        if (level === 3 || (lastForced !== null && lastForced < 0)) continue;
        const drawn = lastForced ?? level;
        if (drawn === 0) counts.near++;
        else if (drawn === 1) counts.mid++;
        else counts.impostor++;
        if (lastForced !== null) {
          write(i, lastForced, cam);
          continue;
        }
        for (let k = 0; k < 3; k++) {
          if (distance > bands[k]!.x - STEP && distance < bands[k]!.w + STEP) write(i, k, cam);
        }
      }
      for (const mesh of all) {
        finishPacked(mesh);
        const motion = mesh.geometry.getAttribute("motion") as THREE.InstancedBufferAttribute;
        if (mesh.visible) upload(motion, mesh.count);
      }
    },
    dispose() {
      nearMaterial.dispose();
      meshes.forEach((mesh, v) => { mesh.material = source[v]!.material; });
    },
  };
}

export function createModule(scene: THREE.Scene, anchors: Placement[]) {
  const people = planCrowd(anchors);
  const time = { value: 0 };
  const meshes = [0, 1, 2].map(v =>
    batch(people.filter((_, i) => i % 3 === v), figure(v)!, figureMaterial(time), "crowd-" + v));
  const levels = createLevels(people, meshes, time);
  const spectators = people.filter(p => p.role === "spectator").length;
  const root = new THREE.Group();
  root.name = "fx-crowd";
  root.add(...levels.meshes);
  scene.add(root);
  try {
    root.visible = localStorage.getItem(storageKey) !== "false";
  } catch { /* Storage may be disabled. */ }
  const api = {
    setEnabled(on: boolean) {
      root.visible = on;
      try { localStorage.setItem(storageKey, String(on)); } catch { /* Keep session state. */ }
    },
    stats: () => ({
      enabled: root.visible, instances: people.length, spectators, pedestrians: people.length - spectators,
      drawCalls: root.visible ? levels.meshes.filter(m => m.visible).length : 0,
      triangles: root.visible ? levels.meshes.reduce((sum, m) =>
        sum + (m.visible ? m.count * m.geometry.index!.count / 3 : 0), 0) : 0,
      lod: { ...levels.counts },
    }),
    forceLevel(level: number | null) { levels.forced = level; },
  };
  const host = globalThis as typeof globalThis & { __fx?: Record<string, unknown> };
  (host.__fx ??= {}).crowd = api;
  return {
    ...api,
    update(dt: number, camera?: THREE.Camera, detail?: Detail | null) {
      if (!root.visible) return;
      time.value += dt;
      if (camera) levels.update(camera.position, detail ?? null);
    },
    dispose() {
      root.removeFromParent();
      levels.dispose();
      for (const mesh of levels.meshes) {
        mesh.dispose();
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
      if (host.__fx?.crowd === api) delete host.__fx.crowd;
    },
  };
}
