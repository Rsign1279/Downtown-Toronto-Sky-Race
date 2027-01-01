import { softwareRenderer } from "../../render/software";
import * as THREE from "three";
import { VIEWPOINTS } from "./data";
import { applyEnvMap, bindSkylineScene, ensureSkylineEnvMap } from "./env";
import { setFacadePlain } from "./facades";
import { hideCoreBuildings, buildMassing, updateMassingNight } from "./massing";
import { buildLandmarks, hideStandIns } from "./landmarks";
import { mountSkylinePanel, type SkylinePanelState } from "./panel";
import { alignNorthPhoto, applyViewpoint, flyoverPose, northPhotoMirrored, syncMirroredSides, viewpointById } from "./viewpoints";
import type { FxModule, SkylineContext, SkylineQuality, SkylineState } from "./types";

const STORAGE_KEY = "toronto-fx-skyline";

interface StoredSkyline extends SkylinePanelState {
  viewpoint: string | null;
}

function defaultStored(): StoredSkyline {
  return { massing: true, landmarks: true, facades: true, viewpoints: true, flyover: false, viewpoint: null };
}

function loadStored(): StoredSkyline {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultStored();
    return { ...defaultStored(), ...JSON.parse(raw) as Partial<StoredSkyline> };
  } catch {
    return defaultStored();
  }
}

function saveStored(state: StoredSkyline): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* storage may be blocked */
  }
}

function extendView(ctx: SkylineContext, quality: SkylineQuality): void {
  const far = quality === "low" ? 7800 : quality === "medium" ? 9800 : 12000;
  if (ctx.camera.far < far) {
    ctx.camera.far = far;
    ctx.camera.updateProjectionMatrix();
  }
  const fog = ctx.scene.fog;
  if (fog && "far" in fog) {
    const fogFar = quality === "low" ? 3600 : quality === "medium" ? 5200 : 6800;
    const fogNear = quality === "low" ? 700 : quality === "medium" ? 980 : 1200;
    fog.far = fogFar;
    fog.near = fogNear;
  }
}

const SHADE_GREY = new THREE.Color();
const SHADE_WARMTH = new THREE.Color().setRGB(1.1, 0.95, 0.68);

export function createModule(ctx: SkylineContext): FxModule {
  const stored = loadStored();
  let quality = ctx.quality;
  let massing = stored.massing;
  let landmarks = stored.landmarks;
  let facades = stored.facades;
  let viewpoints = stored.viewpoints;
  let flyover = stored.flyover;
  let viewpointId = stored.viewpoint;
  let flyTime = 0;
  const compact = softwareRenderer(ctx.renderer);
  let massingBuild = buildMassing(quality, true, compact);
  let landmarkBuild = buildLandmarks(quality);
  const root = new THREE.Group();
  root.name = "skyline-fx";
  root.add(massingBuild.group);
  root.add(landmarkBuild.group);
  ctx.scene.add(root);
  bindSkylineScene(ctx.scene);
  if (!softwareRenderer(ctx.renderer)) ensureSkylineEnvMap(ctx.renderer);
  const dressMaterials = () => {
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      const material = mesh.material;
      const list = Array.isArray(material) ? material : material ? [material] : [];
      for (const item of list) {
        applyEnvMap(item, ctx.scene);
      }
    });
  };
  dressMaterials();

  // Towers this size live off the light of the whole sky. The scene level is tuned for the street,
  // so the skyline reads the same live sky map at its own strength. It follows the time of day.
  let lakeMesh: THREE.Mesh | undefined;
  const syncSky = () => {
    // The surface pass swaps the water material and drops the bias that keeps the ground below from showing through.
    const lake = (lakeMesh ??= ctx.city?.getObjectByName("lake-ontario") as THREE.Mesh | undefined)?.material as THREE.Material | undefined;
    if (lake && !lake.polygonOffset) {
      lake.polygonOffset = true;
      lake.polygonOffsetFactor = -1;
      lake.polygonOffsetUnits = -12;
    }
    const sky = ctx.scene.environment;
    if (!sky) return;
    const level = ctx.scene.environmentIntensity > 0 ? 1 : 0.3;
    for (const [group, strength] of [[massingBuild.group, 0.8], [landmarkBuild.group, 0.95]] as Array<[THREE.Group, number]>) {
      if (!group.visible) continue;
      group.traverse((object) => {
        const material = (object as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if ((material as unknown as THREE.MeshLambertMaterial | undefined)?.isMeshLambertMaterial) {
          // Lambert leaves and lawns take the sky at full strength unless told otherwise, which glows at night.
          const ambient = ctx.scene.environmentIntensity;
          material!.envMapIntensity = ambient > 0.1 ? 0.85 : ambient;
          return;
        }
        if (!material?.isMeshStandardMaterial) return;
        if (material.envMap !== sky) material.envMap = sky;
        material.envMapIntensity = strength * level;
        if (material.userData.skylineFacade || material.userData.shadeWarmed) return;
        // Plain materials get the same warm fill from streets and neighbours that the facade shader mixes in.
        material.userData.shadeWarmed = true;
        const grey = material.color.r * 0.21 + material.color.g * 0.72 + material.color.b * 0.07;
        material.color.lerp(SHADE_GREY.setRGB(grey, grey, grey), 0.38).multiply(SHADE_WARMTH);
      });
    }
  };

  const applyVisibility = () => {
    massingBuild.group.visible = massing;
    landmarkBuild.group.visible = landmarks;
    hideCoreBuildings(ctx.city, massing);
    hideStandIns(ctx.city, landmarks);
    for (const material of [...massingBuild.materials, ...landmarkBuild.materials]) setFacadePlain(material, !facades);
  };

  const rebuild = () => {
    root.remove(massingBuild.group);
    root.remove(landmarkBuild.group);
    massingBuild.group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
      if ((mesh as THREE.InstancedMesh).isInstancedMesh) (mesh as THREE.InstancedMesh).dispose();
      (mesh.material as THREE.Material | undefined)?.dispose();
    });
    for (const material of massingBuild.materials) material.dispose();
    landmarkBuild.group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
    });
    for (const material of landmarkBuild.materials) material.dispose();
    massingBuild = buildMassing(quality, true, compact);
    landmarkBuild = buildLandmarks(quality);
    root.add(massingBuild.group);
    root.add(landmarkBuild.group);
    dressMaterials();
    applyVisibility();
  };

  const persist = () => saveStored({ massing, landmarks, facades, viewpoints, flyover, viewpoint: viewpointId });

  const panelState = (): SkylinePanelState => ({ massing, landmarks, facades, viewpoints, flyover });
  if (typeof document !== "undefined") {
    mountSkylinePanel(
      panelState(),
      (next) => {
        const leavingFlyover = flyover && !next.flyover;
        massing = next.massing;
        landmarks = next.landmarks;
        facades = next.facades;
        viewpoints = next.viewpoints;
        flyover = next.flyover;
        if (leavingFlyover) viewpointId = null;
        persist();
        applyVisibility();
      },
      (id) => {
        viewpointId = id;
        persist();
      },
      VIEWPOINTS.map((item) => ({ id: item.id, label: item.label })),
    );
  }

  applyVisibility();
  extendView(ctx, quality);

  const api = {
    id: "skyline",
    features: [
      { id: "massing", label: "Extended massing" },
      { id: "landmarks", label: "Hero landmarks" },
      { id: "facades", label: "Facades and roofs" },
      { id: "viewpoints", label: "Reference viewpoints" },
    ],
    setEnabled(featureId: string, on: boolean) {
      if (featureId === "massing") massing = on;
      if (featureId === "landmarks") landmarks = on;
      if (featureId === "facades") facades = on;
      if (featureId === "viewpoints") viewpoints = on;
      persist();
      applyVisibility();
    },
    setQuality(next: SkylineQuality) {
      quality = next;
      rebuild();
      extendView(ctx, quality);
    },
    update(dt: number, state: SkylineState) {
      flyTime += dt;
      if (compact) {
        const panoramic = ctx.camera.position.y > 25 || ctx.camera.position.z < -700 || flyover || viewpointId;
        for (const mesh of massingBuild.group.children) {
          if (mesh.userData.distant) mesh.visible = Boolean(panoramic);
          else if (mesh instanceof THREE.Mesh && mesh.geometry.boundingBox && /^skyline-(buildings|balconies|rooftops)-/.test(mesh.name)) {
            // Low street blocks this far away sit behind nearer ones. Views from above keep everything.
            const box = mesh.geometry.boundingBox;
            mesh.visible = Boolean(panoramic) || box.max.y > 100 || box.distanceToPoint(ctx.camera.position) < 1600;
          }
        }
      }
      if (facades) updateMassingNight([...massingBuild.materials, ...landmarkBuild.materials], state.timeOfDay);
      if (!viewpoints) {
        ctx.camera.updateProjectionMatrix();
        syncMirroredSides(ctx.scene, false);
        return;
      }
      if (flyover) {
        const pose = flyoverPose(flyTime);
        ctx.camera.position.copy(pose.position);
        ctx.camera.lookAt(pose.target);
        ctx.camera.fov = pose.fov;
        ctx.camera.updateProjectionMatrix();
        alignNorthPhoto(ctx.camera, pose.position.z, pose.target.z);
        syncMirroredSides(ctx.scene, northPhotoMirrored(pose.position.z, pose.target.z));
        return;
      }
      if (viewpointId) {
        const viewpoint = viewpointById(viewpointId);
        applyViewpoint(ctx.camera, viewpoint);
        syncMirroredSides(ctx.scene, northPhotoMirrored(viewpoint.position[2], viewpoint.target[2]));
        return;
      }
      ctx.camera.updateProjectionMatrix();
      syncMirroredSides(ctx.scene, false);
    },
    alignCamera() {
      // Runs after the lighting pass, which may have drawn a new sky map this frame.
      syncSky();
      if (viewpoints && (flyover || viewpointId)) alignNorthPhoto(ctx.camera, 0, 0);
    },
    resize(_w: number, _h: number) {
      ctx.camera.updateProjectionMatrix();
    },
    dispose() {
      syncMirroredSides(ctx.scene, false);
      hideCoreBuildings(ctx.city, false);
      hideStandIns(ctx.city, false);
      ctx.scene.remove(root);
      root.traverse((object) => {
        const mesh = object as THREE.Mesh;
        mesh.geometry?.dispose();
        if ((mesh as THREE.InstancedMesh).isInstancedMesh) (mesh as THREE.InstancedMesh).dispose();
        const material = mesh.material;
        if (Array.isArray(material)) material.forEach((item) => item.dispose());
        else material?.dispose();
      });
      document.getElementById("skyline-fx-panel")?.remove();
    },
    stats() {
      return {
        massing: massingBuild.stats,
        landmarks: landmarkBuild.heights,
        viewpoint: viewpointId,
        flyover,
      };
    },
    setViewpoint(id: string | null) {
      viewpointId = id;
      persist();
    },
    setFlyover(on: boolean) {
      flyover = on;
      if (!on) viewpointId = null;
      persist();
    },
  };

  if (typeof window !== "undefined") {
    const globalFx = ((window as unknown as { __fx?: Record<string, unknown> }).__fx ??= {});
    globalFx.skyline = api;
  }
  return api;
}

export type { FxModule, SkylineContext, SkylineState };
