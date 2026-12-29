import * as THREE from "three";
import { ChunkedLayer } from "./instancing";
import {
  barrierGeometry,
  benchGeometry,
  binGeometry,
  coneGeometry,
  fenceGeometry,
  hydrantGeometry,
  lampGeometry,
  shelterGeometry,
  signalGeometry,
  spectatorGeometry,
  streetlightGeometry,
  treeGeometry,
} from "./geometries";
import { planDressing, type DressingPlan } from "./place";
import { buildParks } from "./parks";
import { buildRail, updateTrains, type TrainAgent } from "./rail";
import { buildStreets } from "./streets";
import { buildTraffic, updateTraffic, type TrafficAgent } from "./traffic";
import { loadToggles, mountPanel, saveToggles, type DressingToggles } from "./panel";
import { buildWaterfront, updateBoats } from "./waterfront";
import {
  FEATURES,
  type DressingContext,
  type DressingState,
  type DressingStats,
  type FeatureId,
  type FxModule,
  type Placement,
  type Quality,
} from "./types";

export interface DressingModule extends FxModule {
  setCircuit(circuitId: string | null): void;
  stats(): DressingStats;
  plan(): DressingPlan;
}

function metalMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.55, metalness: 0.12 });
}

export function createModule(ctx: DressingContext): DressingModule {
  const root = new THREE.Group();
  root.name = "fx-dressing";
  ctx.scene.add(root);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(4600, 4600),
    new THREE.MeshStandardMaterial({ color: 0x6a675c, roughness: 0.96 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(-80, -0.06, 180);
  ground.receiveShadow = true;
  ground.name = "dressing-ground";
  ground.userData.surface = "concrete";
  ground.userData.kind = "road";
  root.add(ground);

  let quality: Quality = ctx.quality;
  let circuitId: string | null = null;
  let toggles: DressingToggles = loadToggles();
  let plan = planDressing(quality, circuitId);
  let time = 0;
  let trains: TrainAgent[] = [];
  let trainMesh: THREE.InstancedMesh | null = null;
  let boats: Placement[] = [];
  let boatMesh: THREE.InstancedMesh | null = null;
  let traffic: TrafficAgent[] = [];
  let trafficMesh: THREE.InstancedMesh | null = null;
  let streets: THREE.Group | null = null;
  let parks: THREE.Group | null = null;
  let rail: THREE.Group | null = null;
  let water: THREE.Group | null = null;
  let trafficGroup: THREE.Group | null = null;

  const layers: Record<string, ChunkedLayer> = {
    streetlights: new ChunkedLayer({
      name: "dressing-streetlights",
      geometry: streetlightGeometry(),
      material: metalMaterial(),
      surface: "metal",
      kind: "prop",
    }),
    lamps: new ChunkedLayer({
      name: "dressing-lamps",
      geometry: lampGeometry(),
      material: new THREE.MeshStandardMaterial({
        color: 0xffe6b0,
        emissive: 0xffd27a,
        emissiveIntensity: 0.08,
        roughness: 0.35,
      }),
      surface: "emissive",
      kind: "prop",
    }),
    signals: new ChunkedLayer({
      name: "dressing-signals",
      geometry: signalGeometry(),
      material: metalMaterial(),
      surface: "metal",
      kind: "prop",
    }),
    hydrants: new ChunkedLayer({
      name: "dressing-hydrants",
      geometry: hydrantGeometry(),
      material: metalMaterial(),
      surface: "metal",
      kind: "prop",
    }),
    benches: new ChunkedLayer({
      name: "dressing-benches",
      geometry: benchGeometry(),
      material: metalMaterial(),
      surface: "plastic",
      kind: "prop",
    }),
    bins: new ChunkedLayer({
      name: "dressing-bins",
      geometry: binGeometry(),
      material: metalMaterial(),
      surface: "metal",
      kind: "prop",
    }),
    shelters: new ChunkedLayer({
      name: "dressing-shelters",
      geometry: shelterGeometry(),
      material: metalMaterial(),
      surface: "glass",
      kind: "prop",
    }),
    trees: new ChunkedLayer({
      name: "dressing-trees",
      geometry: treeGeometry("high"),
      lodGeometry: treeGeometry("low"),
      material: new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.86 }),
      surface: "foliage",
      kind: "vegetation",
      lodDistance: 260,
      varyColor: true,
    }),
    barriers: new ChunkedLayer({
      name: "dressing-barriers",
      geometry: barrierGeometry(),
      material: metalMaterial(),
      surface: "plastic",
      kind: "prop",
    }),
    cones: new ChunkedLayer({
      name: "dressing-cones",
      geometry: coneGeometry(),
      material: metalMaterial(),
      surface: "plastic",
      kind: "prop",
    }),
    fences: new ChunkedLayer({
      name: "dressing-fences",
      geometry: fenceGeometry(),
      material: metalMaterial(),
      surface: "metal",
      kind: "prop",
    }),
    spectators: new ChunkedLayer({
      name: "dressing-spectators",
      geometry: spectatorGeometry(),
      material: metalMaterial(),
      surface: "fabric",
      kind: "prop",
    }),
  };

  for (const layer of Object.values(layers)) root.add(layer.group);

  const lampPlacements = (items: Placement[]): Placement[] =>
    items.map((item) => ({ ...item, y: 5.12, x: item.x + Math.cos(item.yaw) * 1.05, z: item.z - Math.sin(item.yaw) * 1.05 }));

  function applyPlan(): void {
    layers.streetlights?.setPlacements(plan.streetlights);
    layers.lamps?.setPlacements(quality === "low" ? [] : lampPlacements(plan.streetlights));
    layers.signals?.setPlacements(plan.signals);
    layers.hydrants?.setPlacements(plan.hydrants);
    layers.benches?.setPlacements(plan.benches);
    layers.bins?.setPlacements(plan.bins);
    layers.shelters?.setPlacements(plan.shelters);
    layers.trees?.setPlacements(plan.trees);
    layers.barriers?.setPlacements(plan.barriers);
    layers.cones?.setPlacements(plan.cones);
    layers.fences?.setPlacements(plan.fences);
    layers.spectators?.setPlacements(plan.spectators);
  }

  function clearGroup(group: THREE.Group | null): void {
    if (!group) return;
    root.remove(group);
    group.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
    });
  }

  function rebuildStatic(): void {
    clearGroup(streets);
    clearGroup(parks);
    clearGroup(rail);
    clearGroup(water);
    clearGroup(trafficGroup);
    streets = buildStreets(quality);
    parks = buildParks(quality);
    const railBuild = buildRail(quality);
    rail = railBuild.group;
    trains = railBuild.trains;
    trainMesh = railBuild.mesh;
    const waterBuild = buildWaterfront(quality);
    water = waterBuild.group;
    boats = waterBuild.boats;
    boatMesh = waterBuild.mesh;
    const trafficBuild = buildTraffic(quality, circuitId);
    trafficGroup = trafficBuild.group;
    traffic = trafficBuild.agents;
    trafficMesh = trafficBuild.mesh;
    root.add(streets, parks, rail, water, trafficGroup);
    applyVisibility();
  }

  function applyVisibility(): void {
    const instancing = toggles.enabled.instancing;
    const vegetation = toggles.enabled.vegetation;
    for (const [name, layer] of Object.entries(layers)) {
      layer.setQuality(quality);
      layer.setEnabled(name === "trees" ? vegetation : instancing);
    }
    if (streets) streets.visible = toggles.enabled.streets;
    if (parks) parks.visible = vegetation;
    if (rail) rail.visible = toggles.enabled.rail;
    if (water) water.visible = toggles.enabled.waterfront;
    if (trafficGroup) trafficGroup.visible = toggles.enabled.traffic;
  }

  function rebuildAll(): void {
    plan = planDressing(quality, circuitId);
    applyPlan();
    rebuildStatic();
  }

  rebuildAll();

  const panel = mountPanel(toggles, (feature, on) => {
    module.setEnabled(feature, on);
  });

  const api = {
    setEnabled(featureId: string, on: boolean) {
      module.setEnabled(featureId, on);
    },
    setQuality(q: Quality) {
      module.setQuality(q);
    },
    stats() {
      return module.stats();
    },
    plan() {
      return module.plan();
    },
    setCircuit(id: string | null) {
      module.setCircuit(id);
    },
  };
  const host = (typeof window === "undefined" ? globalThis : window) as unknown as { __fx?: Record<string, unknown> };
  host.__fx = host.__fx ?? {};
  host.__fx.dressing = api;

  const module: DressingModule = {
    id: "dressing",
    features: FEATURES.map((feature) => ({ id: feature.id, label: feature.label })),
    setEnabled(featureId, on) {
      if (!(featureId in toggles.enabled)) return;
      toggles.enabled[featureId as FeatureId] = on;
      saveToggles(toggles);
      applyVisibility();
      const input = typeof panel.querySelector === "function"
        ? panel.querySelector<HTMLInputElement>(`input[data-feature="${featureId}"]`)
        : null;
      if (input) input.checked = on;
    },
    setQuality(q) {
      if (q === quality) return;
      quality = q;
      rebuildAll();
    },
    setCircuit(id) {
      if (id === circuitId) return;
      circuitId = id;
      rebuildAll();
    },
    update(dt, state: DressingState) {
      time += dt;
      for (const layer of Object.values(layers)) layer.update(ctx.camera);
      if (toggles.enabled.rail) updateTrains(trains, trainMesh, dt);
      if (toggles.enabled.waterfront) updateBoats(boats, boatMesh, time);
      if (toggles.enabled.traffic) updateTraffic(traffic, trafficMesh, dt);
      const lampLayer = layers.lamps;
      const glow = state.timeOfDay === "night" ? 1.4 : state.timeOfDay === "dusk" ? 0.7 : 0.08;
      lampLayer?.group.traverse((node) => {
        const mesh = node as THREE.InstancedMesh;
        const material = mesh.material as THREE.MeshStandardMaterial;
        if (material && "emissiveIntensity" in material) material.emissiveIntensity = glow;
      });
    },
    resize() {
      /* camera aspect is owned by the host */
    },
    dispose() {
      panel.remove();
      for (const layer of Object.values(layers)) layer.dispose();
      clearGroup(streets);
      clearGroup(parks);
      clearGroup(rail);
      clearGroup(water);
      clearGroup(trafficGroup);
      ground.geometry.dispose();
      (ground.material as THREE.Material).dispose();
      ctx.scene.remove(root);
      if (host.__fx) delete host.__fx.dressing;
    },
    stats() {
      let instances = 0;
      let visibleInstances = 0;
      let drawCalls = 0;
      let chunks = 0;
      let visibleChunks = 0;
      let triangles = 0;
      for (const layer of Object.values(layers)) {
        const stats = layer.stats();
        instances += stats.instances;
        visibleInstances += layer.visibleInstances;
        drawCalls += stats.drawCalls;
        chunks += stats.chunks;
        visibleChunks += layer.visibleChunks;
        triangles += stats.triangles;
      }
      root.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return;
        if (!mesh.visible) return;
        drawCalls += 1;
        const index = mesh.geometry.getIndex();
        const position = mesh.geometry.getAttribute("position");
        const count = index ? index.count : position ? position.count : 0;
        triangles += count / 3;
      });
      return {
        instances,
        visibleInstances,
        drawCalls,
        chunks,
        visibleChunks,
        triangles: Math.round(triangles),
        hash: plan.hash,
      };
    },
    plan() {
      return plan;
    },
  };

  return module;
}

export type { DressingContext, FxModule };
