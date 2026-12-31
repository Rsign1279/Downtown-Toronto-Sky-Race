import * as THREE from "three";
import { tag } from "./geom";

const GROUND_SIZE = 18000;
const GROUND_Y = -0.12;
const BLOCK_M = 92;

function hash2(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function mixChannel(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function urbanTone(ix: number, iz: number): [number, number, number] {
  const h = hash2(ix, iz);
  const h2 = hash2(ix + 19, iz - 7);
  const park = hash2(Math.floor(ix / 4), Math.floor(iz / 4)) > 0.82;
  const asphalt: [number, number, number] = [0.33, 0.34, 0.35];
  const concrete: [number, number, number] = [0.50, 0.49, 0.46];
  const plaza: [number, number, number] = [0.46, 0.47, 0.44];
  const lot: [number, number, number] = [0.40, 0.41, 0.39];
  const lawn: [number, number, number] = [0.34, 0.42, 0.30];
  const base = park ? lawn : h < 0.28 ? asphalt : h < 0.58 ? concrete : h < 0.8 ? plaza : lot;
  const lift = (h2 - 0.5) * 0.045;
  return [
    Math.min(0.64, Math.max(0.16, base[0] + lift)),
    Math.min(0.64, Math.max(0.16, base[1] + lift)),
    Math.min(0.62, Math.max(0.15, base[2] + lift * 0.85)),
  ];
}

function paintUrbanCanvas(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 2048;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const blockPx = Math.max(6, Math.round((46 / GROUND_SIZE) * canvas.width));
  const cols = Math.ceil(canvas.width / blockPx);
  const rows = Math.ceil(canvas.height / blockPx);
  for (let iz = 0; iz < rows; iz++) {
    for (let ix = 0; ix < cols; ix++) {
      const tone = urbanTone(ix, iz);
      const r = Math.round(tone[0] * 255);
      const g = Math.round(tone[1] * 255);
      const b = Math.round(tone[2] * 255);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(ix * blockPx, iz * blockPx, blockPx, blockPx);
      ctx.fillStyle = `rgba(36, 38, 40, ${0.42 + hash2(ix, iz + 3) * 0.12})`;
      const street = Math.max(1, Math.round(blockPx * 0.16));
      ctx.fillRect(ix * blockPx, iz * blockPx, blockPx, street);
      ctx.fillRect(ix * blockPx, iz * blockPx, street, blockPx);
      ctx.fillStyle = `rgba(168, 164, 154, ${0.16 + hash2(ix + 2, iz) * 0.08})`;
      ctx.fillRect(ix * blockPx + street, iz * blockPx + street, Math.max(1, blockPx - street * 2), Math.max(1, Math.round(blockPx * 0.08)));
    }
  }
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    const n = ((i * 13) % 17) - 8;
    data[i] = Math.min(255, Math.max(0, data[i]! + n));
    data[i + 1] = Math.min(255, Math.max(0, data[i + 1]! + n));
    data[i + 2] = Math.min(255, Math.max(0, data[i + 2]! + n));
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function paintVertexBlocks(geometry: THREE.BufferGeometry): void {
  const position = geometry.getAttribute("position");
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const ix = Math.floor((x + GROUND_SIZE * 0.5) / BLOCK_M);
    const iz = Math.floor((y + GROUND_SIZE * 0.5) / BLOCK_M);
    const tone = urbanTone(ix, iz);
    const grain = (hash2(ix * 3, iz * 5) - 0.5) * 0.04;
    colors[i * 3] = mixChannel(tone[0], tone[0] + grain, 1);
    colors[i * 3 + 1] = mixChannel(tone[1], tone[1] + grain, 1);
    colors[i * 3 + 2] = mixChannel(tone[2], tone[2] + grain, 1);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

function addOrthoGround(group: THREE.Group): void {
  if (typeof document === "undefined" || typeof document.createElementNS !== "function") return;
  const originLat = 43.6453;
  const originLon = -79.3806;
  const mLon = 111320 * Math.cos((originLat * Math.PI) / 180);
  const west = (-79.43 - originLon) * mLon;
  const east = (-79.35 - originLon) * mLon;
  const south = (43.625 - originLat) * 111320;
  const north = (43.68 - originLat) * 111320;
  const width = east - west;
  const depth = north - south;
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0.02 });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set((west + east) * 0.5, -0.04, (south + north) * 0.5);
  mesh.name = "skyline-ortho-ground";
  mesh.receiveShadow = true;
  tag(mesh, "asphalt", "ground");
  group.add(mesh);
  new THREE.TextureLoader().load("/skyline/toronto-ortho.jpg", (texture) => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
    material.map = texture;
    material.needsUpdate = true;
  });
}

export function buildUrbanGround(): THREE.Group {
  const group = new THREE.Group();
  group.name = "skyline-urban-ground";

  const map = paintUrbanCanvas();
  const segments = map ? 1 : 96;
  const geometry = new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE, segments, segments);
  if (!map) paintVertexBlocks(geometry);
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: map ?? null,
    vertexColors: !map,
    roughness: 0.94,
    metalness: 0.02,
  });
  const ground = new THREE.Mesh(geometry, material);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = GROUND_Y;
  ground.name = "skyline-surround-ground";
  ground.receiveShadow = true;
  tag(ground, "asphalt", "ground");
  group.add(ground);
  addOrthoGround(group);

  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x0d5eaa,
    roughness: 0.18,
    metalness: 0.22,
    envMapIntensity: 0.8,
  });
  waterMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = { value: 0 };
    waterMat.userData.shader = shader;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;\nvarying vec3 vWaterWorld;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
         float wave = sin(position.x * 0.035 + uTime * 1.1) * 0.18 + cos(position.y * 0.028 + uTime * 0.8) * 0.12;
         transformed.z += wave;
         vWaterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;\nvarying vec3 vWaterWorld;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
         float ripple = sin(vWaterWorld.x * 0.11 + uTime * 1.4) * cos(vWaterWorld.z * 0.09 + uTime * 0.7);
         vec3 viewDir = normalize(cameraPosition - vWaterWorld);
         float fres = pow(1.0 - max(viewDir.y, 0.0), 3.0);
         vec3 deep = vec3(0.015, 0.09, 0.22);
         vec3 sky = vec3(0.45, 0.64, 0.78);
         vec3 reflected = mix(deep, sky, 0.35 + 0.25 * ripple);
         diffuseColor.rgb = mix(deep, reflected, 0.28 + fres * 0.55);
         diffuseColor.rgb += vec3(0.08, 0.12, 0.14) * smoothstep(0.35, 0.9, ripple) * 0.25;`,
      );
  };
  const harbour = new THREE.Mesh(new THREE.PlaneGeometry(11000, 5200, 16, 8), waterMat);
  harbour.rotation.x = -Math.PI / 2;
  harbour.position.set(-40, 0.03, -3180);
  harbour.name = "skyline-harbour-water";
  harbour.receiveShadow = true;
  tag(harbour, "water", "water");
  group.add(harbour);

  const shore = new THREE.Mesh(
    new THREE.PlaneGeometry(2800, 70),
    new THREE.MeshStandardMaterial({ color: 0x2a3034, roughness: 0.92 }),
  );
  shore.rotation.x = -Math.PI / 2;
  shore.position.set(-80, 0.18, -640);
  shore.name = "skyline-harbour-shore";
  tag(shore, "asphalt", "ground");
  group.add(shore);

  const islandMat = new THREE.MeshStandardMaterial({ color: 0x3f5a38, roughness: 0.94 });
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3828, roughness: 0.9 });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x2f4a2c, roughness: 0.86 });
  const islands: Array<[number, number, number, number]> = [
    [-620, -1680, 520, 180],
    [-180, -1760, 280, 120],
    [420, -1880, 340, 140],
    [180, -2480, 620, 280],
  ];
  islands.forEach(([x, z, sx, sz], index) => {
    const island = new THREE.Mesh(new THREE.CircleGeometry(1, 22), islandMat);
    island.rotation.x = -Math.PI / 2;
    island.scale.set(sx, sz, 1);
    island.position.set(x, 0.06, z);
    island.name = index === 0 ? "skyline-island-ground" : `skyline-island-ground-${index}`;
    island.receiveShadow = true;
    tag(island, "grass", "ground");
    group.add(island);
  });
  const treeCount = 36;
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.6, 0.8, 4.5, 5), trunkMat, treeCount);
  const crowns = new THREE.InstancedMesh(new THREE.ConeGeometry(4.2, 9, 6), leafMat, treeCount);
  trunks.name = "skyline-island-trunks";
  crowns.name = "skyline-island-tree";
  const dummy = new THREE.Object3D();
  for (let t = 0; t < treeCount; t++) {
    const island = islands[t % 3]!;
    const ox = ((t * 47) % 17) / 17 - 0.5;
    const oz = ((t * 29) % 13) / 13 - 0.5;
    const tx = island[0] + ox * island[2] * 1.4;
    const tz = island[1] + oz * island[3] * 1.3;
    dummy.position.set(tx, 2.3, tz);
    dummy.updateMatrix();
    trunks.setMatrixAt(t, dummy.matrix);
    dummy.position.set(tx, 8.2, tz);
    dummy.updateMatrix();
    crowns.setMatrixAt(t, dummy.matrix);
  }
  group.add(trunks);
  group.add(crowns);

  return group;
}

export function updateHarbourWater(root: THREE.Object3D, dt: number): void {
  const water = root.getObjectByName("skyline-harbour-water") as THREE.Mesh | undefined;
  const material = water?.material as THREE.MeshStandardMaterial | undefined;
  if (!material) return;
  material.userData.time = (material.userData.time ?? 0) + dt;
  const shader = material.userData.shader as { uniforms?: { uTime?: { value: number } } } | undefined;
  if (shader?.uniforms?.uTime) shader.uniforms.uTime.value = material.userData.time;
}
