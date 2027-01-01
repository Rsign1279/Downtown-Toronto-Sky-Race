import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Placement } from "../dressing/types";
import { planCrowd, type Person } from "./place";

const storageKey = "toronto-fx-crowd";

function figure(variant: number) {
  const parts: THREE.BoxGeometry[] = [];
  const skin = [0xb87551, 0x754132, 0xf3b987][variant]!;
  const pants = [0x253751, 0x372e36, 0x656053][variant]!;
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

function batch(people: Person[], variant: number, time: THREE.IUniform<number>) {
  const geometry = figure(variant);
  const motion = people.flatMap(p => [p.phase, p.role === "spectator" ? 1 : 0]);
  geometry.setAttribute("motion", new THREE.InstancedBufferAttribute(new Float32Array(motion), 2));
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = shader => {
    shader.uniforms.crowdTime = time;
    shader.vertexShader = `
      uniform float crowdTime;
      attribute float arm;
      attribute vec2 motion;
    ` + shader.vertexShader
      .replace("#include <color_vertex>", `
        #include <color_vertex>
        if (color.r < 0.99) vColor.rgb = color.rgb;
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
  const mesh = new THREE.InstancedMesh(geometry, material, people.length);
  mesh.name = "crowd-" + variant;
  people.forEach((p, i) => {
    const matrix = new THREE.Matrix4().makeRotationY(p.yaw).scale(new THREE.Vector3().setScalar(p.scale));
    mesh.setMatrixAt(i, matrix.setPosition(p.x, 0, p.z));
    mesh.setColorAt(i, new THREE.Color(p.shirt));
  });
  return mesh;
}

export function createModule(scene: THREE.Scene, anchors: Placement[]) {
  const people = planCrowd(anchors);
  const time = { value: 0 };
  const meshes = [0, 1, 2].map(v => batch(people.filter((_, i) => i % 3 === v), v, time));
  const spectators = people.filter(p => p.role === "spectator").length;
  const root = new THREE.Group();
  root.name = "fx-crowd";
  root.add(...meshes);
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
      drawCalls: root.visible ? meshes.length : 0,
      triangles: root.visible ? meshes.reduce((sum, m) => sum + m.count * m.geometry.index!.count / 3, 0) : 0,
    }),
  };
  const host = globalThis as typeof globalThis & { __fx?: Record<string, unknown> };
  (host.__fx ??= {}).crowd = api;
  return {
    ...api,
    update(dt: number) { if (root.visible) time.value += dt; },
    dispose() {
      root.removeFromParent();
      for (const mesh of meshes) {
        mesh.dispose();
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      if (host.__fx?.crowd === api) delete host.__fx.crowd;
    },
  };
}
