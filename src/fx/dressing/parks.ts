import * as THREE from "three";
import { DRESSING } from "./data";
import { inVisualBounds, ringCentroid } from "./geom";
import { addPoly, addRibbon, MeshAccum, meshFrom, surfaceMaterial } from "./mesh";
import type { Quality } from "./types";

export function buildParks(quality: Quality): THREE.Group {
  const group = new THREE.Group();
  group.name = "dressing-parks";
  const lawns = new MeshAccum();
  const pitches = new MeshAccum();
  const paths = new MeshAccum();
  const lawn = new THREE.Color(0x4f7a3c);
  const garden = new THREE.Color(0x5b8644);
  const pitch = new THREE.Color(0x3f7a38);
  const path = new THREE.Color(0xb7b09f);
  const limit = quality === "low" ? 700 : quality === "medium" ? 1400 : 2200;
  let drawn = 0;
  for (const park of DRESSING.parks) {
    const c = ringCentroid(park.pts);
    if (!inVisualBounds(c.x, c.z, 40)) continue;
    if (drawn >= limit) break;
    addPoly(lawns, park.pts, 0.02, park.kind === "garden" ? garden : lawn);
    drawn += 1;
    if (quality !== "low" && park.name && park.pts.length >= 8) {
      addRibbon(paths, park.pts, 1.6, 0.035, path);
    }
  }
  for (const field of DRESSING.pitches) {
    const c = ringCentroid(field.pts);
    if (!inVisualBounds(c.x, c.z, 40)) continue;
    addPoly(pitches, field.pts, 0.025, pitch);
  }
  const lawnMesh = meshFrom(lawns, surfaceMaterial(0.92), "park-lawns", "grass", "vegetation");
  const pitchMesh = meshFrom(pitches, surfaceMaterial(0.9), "park-fields", "grass", "vegetation");
  const pathMesh = meshFrom(paths, surfaceMaterial(0.88), "park-paths", "concrete", "road");
  for (const mesh of [lawnMesh, pitchMesh, pathMesh]) {
    if (mesh) group.add(mesh);
  }
  return group;
}
