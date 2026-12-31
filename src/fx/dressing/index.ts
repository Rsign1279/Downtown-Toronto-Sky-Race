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
  loadScannedStreetProps,
} from "./geometries";
import {
  broadleafTreeGeometry,
  foliageMaterial,
  impostorMaterial,
  loadScannedVegetation,
  treeImpostorGeometry,
  type ScannedPart,
  type ScannedVegetation,
} from "./trees";
import { buildRailBridges } from "./bridges";
import { buildStreetcars, updateStreetcars, type StreetcarAgent } from "./streetcars";
import { planDressing, type DressingPlan } from "./place";
import { addParkShrubs, buildParks } from "./parks";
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

function paintedMetalMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.42, metalness: 0.28 });
}

function concreteMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.88, metalness: 0.04 });
}

function fabricMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.82, metalness: 0.02 });
}

const PROP_LOD = 140;

function treeLayer(species: number): ChunkedLayer {
  return new ChunkedLayer({
    name: `dressing-trees-${species}`,
    geometry: broadleafTreeGeometry(species, "high"),
    lodGeometry: broadleafTreeGeometry(species, "low"),
    material: foliageMaterial(),
    surface: "foliage",
    kind: "vegetation",
    lodDistance: 150,
    maxDistance: 500,
    varyColor: true,
  });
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
  let streetcarGroup: THREE.Group | null = null;
  let streetcars: StreetcarAgent[] = [];
  let streetcarMesh: THREE.InstancedMesh | null = null;
  let bridges: THREE.Group | null = null;
  let sailMesh: THREE.InstancedMesh | null = null;
  let scanned: ScannedVegetation | null = null;
  let closeJacaranda: THREE.InstancedMesh | null = null;
  const closeDummy = new THREE.Object3D();
  const closeTint = new THREE.Color();
  const CLOSE_MESH_M = 42;
  const LOD_MESH_M = 125;
  const CLOSE_JACARANDA_M = 55;
  const CLOSE_JACARANDA_CAP = 8;

  const layers: Record<string, ChunkedLayer> = {
    streetlights: new ChunkedLayer({
      name: "dressing-streetlights",
      geometry: streetlightGeometry("high"),
      lodGeometry: streetlightGeometry("low"),
      lodDistance: PROP_LOD,
      material: paintedMetalMaterial(),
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
      geometry: signalGeometry("high"),
      lodGeometry: signalGeometry("low"),
      lodDistance: PROP_LOD,
      material: paintedMetalMaterial(),
      surface: "metal",
      kind: "prop",
    }),
    hydrants: new ChunkedLayer({
      name: "dressing-hydrants",
      geometry: hydrantGeometry("high"),
      lodGeometry: hydrantGeometry("low"),
      lodDistance: PROP_LOD,
      material: paintedMetalMaterial(),
      surface: "metal",
      kind: "prop",
    }),
    benches: new ChunkedLayer({
      name: "dressing-benches",
      geometry: benchGeometry("high"),
      lodGeometry: benchGeometry("low"),
      lodDistance: PROP_LOD,
      material: metalMaterial(),
      surface: "plastic",
      kind: "prop",
      varyColor: true,
      tintMode: "prop",
    }),
    bins: new ChunkedLayer({
      name: "dressing-bins",
      geometry: binGeometry("high"),
      lodGeometry: binGeometry("low"),
      lodDistance: PROP_LOD,
      material: paintedMetalMaterial(),
      surface: "metal",
      kind: "prop",
    }),
    shelters: new ChunkedLayer({
      name: "dressing-shelters",
      geometry: shelterGeometry("high"),
      lodGeometry: shelterGeometry("low"),
      lodDistance: PROP_LOD,
      material: metalMaterial(),
      surface: "glass",
      kind: "prop",
    }),
    trees0: treeLayer(0),
    trees1: treeLayer(1),
    trees2: treeLayer(2),
    trees3: treeLayer(3),
    treeImpostors: new ChunkedLayer({
      name: "dressing-tree-impostors",
      geometry: treeImpostorGeometry(),
      material: impostorMaterial(),
      surface: "foliage",
      kind: "vegetation",
      minDistance: 420,
      varyColor: true,
    }),
    barriers: new ChunkedLayer({
      name: "dressing-barriers",
      geometry: barrierGeometry("high"),
      lodGeometry: barrierGeometry("low"),
      lodDistance: PROP_LOD,
      material: concreteMaterial(),
      surface: "plastic",
      kind: "prop",
    }),
    cones: new ChunkedLayer({
      name: "dressing-cones",
      geometry: coneGeometry("high"),
      lodGeometry: coneGeometry("low"),
      lodDistance: PROP_LOD,
      material: concreteMaterial(),
      surface: "plastic",
      kind: "prop",
    }),
    fences: new ChunkedLayer({
      name: "dressing-fences",
      geometry: fenceGeometry("high"),
      lodGeometry: fenceGeometry("low"),
      lodDistance: PROP_LOD,
      material: paintedMetalMaterial(),
      surface: "metal",
      kind: "prop",
    }),
    spectators: new ChunkedLayer({
      name: "dressing-spectators",
      geometry: spectatorGeometry("high"),
      lodGeometry: spectatorGeometry("low"),
      lodDistance: PROP_LOD,
      material: fabricMaterial(),
      surface: "fabric",
      kind: "prop",
      varyColor: true,
      tintMode: "prop",
    }),
  };

  for (const layer of Object.values(layers)) root.add(layer.group);

  let lampHead = { x: 1.05, y: 5.12, z: 0 };
  let disposed = false;
  const lampPlacements = (items: Placement[]): Placement[] =>
    items.map((item) => ({
      ...item,
      y: lampHead.y,
      x: item.x + Math.cos(item.yaw) * lampHead.x + Math.sin(item.yaw) * lampHead.z,
      z: item.z - Math.sin(item.yaw) * lampHead.x + Math.cos(item.yaw) * lampHead.z,
    }));

  function applyPlan(): void {
    layers.streetlights?.setPlacements(plan.streetlights);
    layers.lamps?.setPlacements(quality === "low" ? [] : lampPlacements(plan.streetlights));
    layers.signals?.setPlacements(plan.signals);
    layers.hydrants?.setPlacements(plan.hydrants);
    layers.benches?.setPlacements(plan.benches);
    layers.bins?.setPlacements(plan.bins);
    layers.shelters?.setPlacements(plan.shelters);
    if (scanned) {
      layers.trees0?.setPlacements(plan.trees);
      layers.trees1?.setPlacements([]);
      layers.trees2?.setPlacements([]);
      layers.trees3?.setPlacements([]);
    } else {
      for (let species = 0; species < 4; species++) {
        layers[`trees${species}`]?.setPlacements(plan.trees.filter((item) => item.variant % 4 === species));
      }
    }
    layers.treeImpostors?.setPlacements(plan.trees);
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
    clearGroup(streetcarGroup);
    clearGroup(bridges);
    streets = buildStreets(quality);
    parks = buildParks(quality);
    const railBuild = buildRail(quality);
    rail = railBuild.group;
    trains = railBuild.trains;
    trainMesh = railBuild.mesh;
    bridges = buildRailBridges();
    const waterBuild = buildWaterfront(quality);
    water = waterBuild.group;
    boats = waterBuild.boats;
    boatMesh = waterBuild.mesh;
    sailMesh = waterBuild.sailMesh;
    const trafficBuild = buildTraffic(quality, circuitId, ctx.renderer);
    trafficGroup = trafficBuild.group;
    traffic = trafficBuild.agents;
    trafficMesh = trafficBuild.mesh;
    const streetcarBuild = buildStreetcars(quality, circuitId);
    streetcarGroup = streetcarBuild.group;
    streetcars = streetcarBuild.agents;
    streetcarMesh = streetcarBuild.mesh;
    root.add(streets, parks, rail, bridges, water, trafficGroup, streetcarGroup);
    if (scanned && parks) addParkShrubs(parks, scanned.shrub, quality);
    applyVisibility();
  }

  function applyVisibility(): void {
    const instancing = toggles.enabled.instancing;
    const vegetation = toggles.enabled.vegetation;
    for (const [name, layer] of Object.entries(layers)) {
      layer.setQuality(quality);
      layer.setEnabled(name.startsWith("tree") ? vegetation : instancing);
    }
    if (streets) streets.visible = toggles.enabled.streets;
    if (parks) parks.visible = vegetation;
    if (closeJacaranda) closeJacaranda.visible = vegetation;
    if (rail) rail.visible = toggles.enabled.rail;
    if (water) water.visible = toggles.enabled.waterfront;
    if (trafficGroup) trafficGroup.visible = toggles.enabled.traffic;
    if (streetcarGroup) streetcarGroup.visible = toggles.enabled.traffic;
    if (bridges) bridges.visible = toggles.enabled.rail;
  }

  function rebuildAll(): void {
    plan = planDressing(quality, circuitId);
    applyPlan();
    rebuildStatic();
  }

  function scannedMaterial(part: ScannedPart): THREE.Material {
    return part.material as THREE.Material;
  }

  function adoptScannedTrees(assets: ScannedVegetation): void {
    for (const species of [0, 1, 2, 3]) {
      const layer = layers[`trees${species}`];
      if (!layer) continue;
      layer.dispose();
      root.remove(layer.group);
    }
    layers.trees0 = new ChunkedLayer({
      name: "dressing-trees-scanned",
      geometry: assets.island.geometry,
      lodGeometry: assets.islandLod.geometry,
      material: scannedMaterial(assets.island),
      lodMaterial: scannedMaterial(assets.islandLod),
      surface: "foliage",
      kind: "vegetation",
      lodByInstance: true,
      lodDistance: CLOSE_MESH_M,
      maxDistance: 900,
      varyColor: false,
    });
    root.add(layers.trees0.group);
    const previousImpostors = layers.treeImpostors;
    if (previousImpostors) {
      previousImpostors.dispose();
      root.remove(previousImpostors.group);
    }
    layers.treeImpostors = new ChunkedLayer({
      name: "dressing-tree-impostors",
      geometry: treeImpostorGeometry(),
      material: impostorMaterial(),
      surface: "foliage",
      kind: "vegetation",
      minDistance: 0,
      maxDistance: 1650,
      varyColor: false,
    });
    root.add(layers.treeImpostors.group);
    for (const species of [1, 2, 3]) {
      layers[`trees${species}`] = new ChunkedLayer({
        name: `dressing-trees-empty-${species}`,
        geometry: assets.islandLod.geometry,
        material: scannedMaterial(assets.islandLod),
        surface: "foliage",
        kind: "vegetation",
        varyColor: false,
      });
      root.add(layers[`trees${species}`]!.group);
    }
    disposeCloseTrees();
    closeJacaranda = new THREE.InstancedMesh(assets.jacaranda.geometry, assets.jacaranda.material, CLOSE_JACARANDA_CAP);
    closeJacaranda.name = "dressing-trees-jacaranda";
    closeJacaranda.frustumCulled = false;
    closeJacaranda.castShadow = false;
    closeJacaranda.receiveShadow = true;
    closeJacaranda.userData.surface = "foliage";
    closeJacaranda.userData.kind = "vegetation";
    root.add(closeJacaranda);
  }

  function compactInstances(
    mesh: THREE.InstancedMesh,
    cam: THREE.Vector3,
    keep: (dist: number, key: string) => boolean,
  ): void {
    let kept = 0;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, closeDummy.matrix);
      closeDummy.matrix.decompose(closeDummy.position, closeDummy.quaternion, closeDummy.scale);
      const dist = Math.hypot(closeDummy.position.x - cam.x, closeDummy.position.z - cam.z);
      const key = `${closeDummy.position.x.toFixed(2)},${closeDummy.position.z.toFixed(2)}`;
      if (!keep(dist, key)) continue;
      if (kept !== i) {
        mesh.setMatrixAt(kept, closeDummy.matrix);
        if (mesh.instanceColor) {
          mesh.getColorAt(i, closeTint);
          mesh.setColorAt(kept, closeTint);
        }
      }
      kept += 1;
    }
    mesh.count = kept;
    mesh.visible = kept > 0;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  function updateCloseTrees(camera: THREE.Camera): void {
    if (!scanned || !closeJacaranda) return;
    const cam = camera.position;
    const jacarandaKeys = new Set<string>();
    let jacarandaCount = 0;
    for (const tree of plan.trees) {
      if (tree.variant !== 0) continue;
      const dist = Math.hypot(tree.x - cam.x, tree.z - cam.z);
      if (dist > CLOSE_JACARANDA_M || jacarandaCount >= CLOSE_JACARANDA_CAP) continue;
      closeDummy.position.set(tree.x, tree.y, tree.z);
      closeDummy.rotation.set(0, tree.yaw, 0);
      closeDummy.scale.setScalar(tree.scale);
      closeDummy.updateMatrix();
      closeJacaranda.setMatrixAt(jacarandaCount, closeDummy.matrix);
      jacarandaKeys.add(`${tree.x.toFixed(2)},${tree.z.toFixed(2)}`);
      jacarandaCount += 1;
    }
    closeJacaranda.count = jacarandaCount;
    closeJacaranda.instanceMatrix.needsUpdate = true;

    layers.trees0?.group.traverse((node) => {
      const mesh = node as THREE.InstancedMesh;
      if (!mesh.isInstancedMesh || !mesh.visible) return;
      const lodMesh = mesh.name.includes("-lod-");
      compactInstances(mesh, cam, (dist, key) => {
        if (jacarandaKeys.has(key)) return false;
        return lodMesh ? dist <= LOD_MESH_M : dist <= CLOSE_MESH_M + 2;
      });
    });

    layers.treeImpostors?.group.traverse((node) => {
      const mesh = node as THREE.InstancedMesh;
      if (!mesh.isInstancedMesh || !mesh.visible) return;
      compactInstances(mesh, cam, (dist) => dist >= LOD_MESH_M - 8);
    });
  }

  function disposeCloseTrees(): void {
    if (closeJacaranda) {
      root.remove(closeJacaranda);
      closeJacaranda.dispose();
      closeJacaranda = null;
    }
  }

  rebuildAll();
  void loadScannedVegetation().then((assets) => {
    if (!assets) return;
    scanned = assets;
    adoptScannedTrees(assets);
    applyPlan();
    if (parks) addParkShrubs(parks, assets.shrub, quality);
    applyVisibility();
  });

  function scannedPropMaterial(materials: THREE.Material[]): THREE.Material | THREE.Material[] {
    return materials.length === 1 ? materials[0]! : materials;
  }

  function replacePropLayer(
    key: "streetlights" | "hydrants" | "benches" | "bins",
    options: ConstructorParameters<typeof ChunkedLayer>[0],
  ): void {
    const previous = layers[key];
    const enabled = previous ? previous.group.visible : true;
    if (previous) {
      root.remove(previous.group);
      previous.dispose();
    }
    const layer = new ChunkedLayer(options);
    layer.setQuality(quality);
    layer.setEnabled(key === "streetlights" || key === "hydrants" || key === "benches" || key === "bins" ? toggles.enabled.instancing : enabled);
    layers[key] = layer;
    root.add(layer.group);
  }

  void loadScannedStreetProps().then((props) => {
    if (!props || disposed) return;
    lampHead = props.lampHead;
    replacePropLayer("streetlights", {
      name: "dressing-streetlights",
      geometry: props.streetlight.geometry,
      lodGeometry: streetlightGeometry("low"),
      lodDistance: PROP_LOD,
      lodByInstance: true,
      material: scannedPropMaterial(props.streetlight.materials),
      lodMaterial: paintedMetalMaterial(),
      surface: "metal",
      kind: "prop",
    });
    replacePropLayer("hydrants", {
      name: "dressing-hydrants",
      geometry: props.hydrant.geometry,
      lodGeometry: hydrantGeometry("low"),
      lodDistance: PROP_LOD,
      lodByInstance: true,
      material: scannedPropMaterial(props.hydrant.materials),
      lodMaterial: paintedMetalMaterial(),
      surface: "metal",
      kind: "prop",
    });
    replacePropLayer("benches", {
      name: "dressing-benches",
      geometry: props.bench.geometry,
      lodGeometry: benchGeometry("low"),
      lodDistance: PROP_LOD,
      lodByInstance: true,
      material: scannedPropMaterial(props.bench.materials),
      lodMaterial: metalMaterial(),
      surface: "plastic",
      kind: "prop",
    });
    replacePropLayer("bins", {
      name: "dressing-bins",
      geometry: props.bin.geometry,
      lodGeometry: binGeometry("low"),
      lodDistance: PROP_LOD,
      lodByInstance: true,
      material: scannedPropMaterial(props.bin.materials),
      lodMaterial: paintedMetalMaterial(),
      surface: "metal",
      kind: "prop",
    });
    applyPlan();
    applyVisibility();
  });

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
      updateCloseTrees(ctx.camera);
      if (toggles.enabled.rail) updateTrains(trains, trainMesh, dt);
      if (toggles.enabled.waterfront) updateBoats(boats, boatMesh ?? sailMesh, time);
      if (toggles.enabled.traffic) updateTraffic(traffic, trafficMesh, dt, ctx.camera);
      if (toggles.enabled.traffic) updateStreetcars(streetcars, streetcarMesh, dt);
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
      disposed = true;
      panel.remove();
      for (const layer of Object.values(layers)) layer.dispose();
      disposeCloseTrees();
      clearGroup(streets);
      clearGroup(parks);
      clearGroup(rail);
      clearGroup(water);
      clearGroup(trafficGroup);
      clearGroup(streetcarGroup);
      clearGroup(bridges);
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
      if (closeJacaranda?.visible && closeJacaranda.count > 0) {
        drawCalls += 1;
        const index = closeJacaranda.geometry.getIndex();
        const position = closeJacaranda.geometry.getAttribute("position");
        const count = index ? index.count : position.count;
        triangles += (count / 3) * closeJacaranda.count;
      }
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
