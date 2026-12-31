import type * as THREE from "three";

const CAST_KINDS = new Set(["building", "landmark", "car", "prop"]);
const RECEIVE_KINDS = new Set(["building", "landmark", "car", "prop", "road"]);
const CAST_NAMES = [
  "buildings-",
  "gardiner",
  "cn-tower",
  "rogers-centre",
  "union-station",
  "circuit-barriers",
  "streetlight-poles",
  "street-lamps",
  "traffic-poles",
  "traffic-heads",
  "traffic-lamps",
];
const RECEIVE_NAMES = ["roads", "sidewalks", "curbs", "nathan-phillips-square"];
const PROP_NAMES = ["streetlight-poles", "street-lamps", "traffic-poles", "traffic-heads", "traffic-lamps", "circuit-barriers"];

export function meshKind(mesh: THREE.Object3D): string {
  const kind = mesh.userData.kind;
  return typeof kind === "string" ? kind : "";
}

export function meshSurface(mesh: THREE.Object3D): string {
  const surface = mesh.userData.surface;
  return typeof surface === "string" ? surface : "";
}

export function shouldCastShadow(mesh: THREE.Mesh): boolean {
  const kind = meshKind(mesh);
  const surface = meshSurface(mesh);
  if (kind === "water" || surface === "water" || kind === "vegetation" || kind === "emitter" || kind === "contact") return false;
  if (CAST_KINDS.has(kind)) return true;
  if (surface === "carpaint" || surface === "glass" || surface === "brick" || surface === "concrete" || surface === "metal") {
    return kind !== "road";
  }
  const name = mesh.name;
  if (CAST_NAMES.some((prefix) => name.startsWith(prefix) || name === prefix)) return true;
  return mesh.castShadow;
}

export function shouldReceiveShadow(mesh: THREE.Mesh): boolean {
  const kind = meshKind(mesh);
  const surface = meshSurface(mesh);
  if (kind === "water" || surface === "water" || kind === "emitter" || kind === "contact") return false;
  if (RECEIVE_KINDS.has(kind)) return true;
  if (surface === "asphalt" || surface === "concrete" || surface === "brick" || surface === "stone" || surface === "grass") return true;
  const name = mesh.name;
  if (RECEIVE_NAMES.includes(name) || name.startsWith("buildings-") || name.startsWith("gardiner")) return true;
  return mesh.receiveShadow;
}

export function applyShadowFlags(root: THREE.Object3D): { casters: number; receivers: number } {
  let casters = 0;
  let receivers = 0;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (!mesh.userData.kind) {
      const trafficHead = !mesh.name && Boolean(mesh.parent?.children.some((child) => child.name === "traffic-poles"));
      if (mesh.name.startsWith("buildings-") || mesh.name.startsWith("gardiner") || mesh.name.includes("tower") || mesh.name.includes("station")) {
        mesh.userData.kind = mesh.name.startsWith("buildings-") ? "building" : "landmark";
      } else if (mesh.name === "roads") {
        mesh.userData.kind = "road";
        mesh.userData.surface = "asphalt";
      } else if (mesh.name === "sidewalks" || mesh.name === "curbs") {
        mesh.userData.kind = "road";
        mesh.userData.surface = "concrete";
      } else if (PROP_NAMES.includes(mesh.name) || mesh.name.startsWith("traffic-") || trafficHead) {
        mesh.userData.kind = "prop";
        mesh.userData.surface = "metal";
      } else if (mesh.name === "lake-ontario") {
        mesh.userData.kind = "water";
        mesh.userData.surface = "water";
      }
    }
    if (mesh.userData.distant) mesh.castShadow = false;
    else if (shouldCastShadow(mesh)) {
      mesh.castShadow = true;
      casters += 1;
    }
    if (shouldReceiveShadow(mesh)) {
      mesh.receiveShadow = true;
      receivers += 1;
    }
  });
  return { casters, receivers };
}
