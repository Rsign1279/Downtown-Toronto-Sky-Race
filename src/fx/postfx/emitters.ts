import * as THREE from "three";
import { hdrEmitterBoost } from "./math";
import type { TimeOfDay, Weather } from "./types";

interface BoostRecord {
  material: THREE.MeshStandardMaterial;
  intensity: number;
  emissive: THREE.Color;
  owned: boolean;
}

export class EmitterBoost {
  private records: BoostRecord[] = [];
  private extras = new THREE.Group();
  private attached = false;
  private scene: THREE.Scene | null = null;
  private signMaterial: THREE.MeshStandardMaterial | null = null;
  private signOriginal: THREE.Material | THREE.Material[] | null = null;
  private signMesh: THREE.Mesh | null = null;
  private lampCores: THREE.Mesh[] = [];
  private lampGeometry: THREE.SphereGeometry | null = null;
  private lampMaterial: THREE.MeshBasicMaterial | null = null;
  private cameraPosition = new THREE.Vector3();

  attach(scene: THREE.Scene, city: THREE.Group | null): void {
    this.detach();
    this.scene = scene;
    this.extras.name = "postfx-emitters";
    scene.add(this.extras);
    this.attached = true;
    this.scan(scene);
    if (city) {
      this.addTowerGlow(city);
      this.upgradeSigns(city);
    }
  }

  update(time: TimeOfDay, weather: Weather, cameraPosition?: THREE.Vector3): void {
    this.cameraPosition = cameraPosition ?? this.cameraPosition;
    if (!this.scene) return;
    this.scan(this.scene);
    const night = time === "night";
    const dusk = time === "dusk";
    const wet = weather !== "dry";
    for (const record of this.records) {
      const current = record.material.emissiveIntensity;
      const applied = record.material.userData.postfxApplied;
      const base = typeof applied === "number" && Math.abs(applied - current) < 1e-4
        ? (record.material.userData.postfxBase as number) ?? current
        : current;
      record.intensity = base;
      record.material.userData.postfxBase = base;
      const kind = kindOf(record.material);
      const boost = hdrEmitterBoost(kind, time, weather);
      const floor = kind === "sign" ? (night ? 1.4 : dusk ? 0.8 : 0.12) : 0.02;
      const next = Math.max(base, floor) * boost;
      record.material.emissiveIntensity = next;
      record.material.userData.postfxApplied = next;
    }
    this.syncLampCores(time, weather);
    this.extras.visible = night || dusk || wet;
    const glow = night ? (weather === "rain" ? 6.4 : 5.2) : dusk ? 3.4 : 0.7;
    this.extras.traverse((object) => {
      const mesh = object as THREE.Mesh;
      const material = mesh.material as THREE.MeshBasicMaterial | undefined;
      if (!material || !material.color) return;
      material.color.setRGB(glow, glow * 0.86, glow * 0.62);
      material.toneMapped = false;
    });
  }

  dispose(): void {
    this.detach();
  }

  private scan(scene: THREE.Scene): void {
    const seen = new Set(this.records.map((record) => record.material));
    scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh && !(object as THREE.InstancedMesh).isInstancedMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const item of materials) {
        const material = item as THREE.MeshStandardMaterial;
        if (!material || !("emissiveIntensity" in material) || seen.has(material)) continue;
        const kind = classify(mesh, material);
        if (!kind && !material.userData.windows && material.userData.surface !== "emissive") continue;
        if (kind) material.userData.postfxKind = kind;
        seen.add(material);
        this.records.push({
          material,
          intensity: material.emissiveIntensity,
          emissive: material.emissive.clone(),
          owned: false,
        });
        if ((kind === "head" || kind === "lamp" || kind === "tower") && material.emissive.getHex() === 0) {
          material.emissive.setHex(0xffe2b0);
        }
        if (kind === "window") material.emissive.lerp(new THREE.Color(0xffc27a), 0.35);
      }
    });
  }

  private upgradeSigns(city: THREE.Group): void {
    const mesh = city.getObjectByName("street-signs") as THREE.Mesh | undefined;
    if (!mesh) return;
    const original = mesh.material;
    const source = (Array.isArray(original) ? original[0] : original) as THREE.MeshStandardMaterial;
    if (!source) return;
    const material = source.clone();
    material.emissive = new THREE.Color(0xfff4dc);
    material.emissiveMap = source.map;
    material.emissiveIntensity = 0.2;
    material.userData.postfxKind = "sign";
    material.toneMapped = false;
    mesh.material = material;
    this.signMesh = mesh;
    this.signOriginal = original;
    this.signMaterial = material;
    this.records.push({
      material,
      intensity: 0.2,
      emissive: material.emissive.clone(),
      owned: true,
    });
  }

  private syncLampCores(time: TimeOfDay, weather: Weather): void {
    if (!this.scene) return;
    const lamps = this.scene.getObjectByName("street-lamps") as THREE.InstancedMesh | undefined;
    if (!lamps || typeof lamps.getMatrixAt !== "function") return;
    // The street lamp module draws its own lit lenses at these positions.
    if (lamps.userData.lampCores === false) {
      for (const core of this.lampCores) core.visible = false;
      return;
    }
    if (!this.lampMaterial) {
      this.lampMaterial = new THREE.MeshBasicMaterial({
        color: new THREE.Color(4.8, 3.6, 1.8),
        toneMapped: false,
      });
    }
    const glow = time === "night" ? (weather === "rain" ? 6.2 : 4.8) : time === "dusk" ? 3.2 : weather === "dry" ? 0.4 : 1.4;
    this.lampMaterial.color.setRGB(glow, glow * 0.74, glow * 0.38);
    const origin = this.cameraPosition;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const ranked: Array<{ x: number; y: number; z: number; d: number }> = [];
    for (let i = 0; i < lamps.count; i++) {
      lamps.getMatrixAt(i, matrix);
      position.setFromMatrixPosition(matrix);
      ranked.push({ x: position.x, y: position.y, z: position.z, d: position.distanceTo(origin) });
    }
    ranked.sort((a, b) => a.d - b.d);
    const take = ranked.slice(0, 18);
    while (this.lampCores.length < take.length) {
      const core = new THREE.Mesh((this.lampGeometry ??= new THREE.SphereGeometry(0.22, 8, 8)), this.lampMaterial);
      core.name = "postfx-lamp-core";
      core.userData.kind = "emitter";
      this.extras.add(core);
      this.lampCores.push(core);
    }
    this.lampCores.forEach((core, index) => {
      const lamp = take[index];
      core.visible = Boolean(lamp) && glow > 0.5;
      if (!lamp) return;
      core.position.set(lamp.x, lamp.y, lamp.z);
    });
  }

  private addTowerGlow(city: THREE.Group): void {
    const shaft = city.getObjectByName("cn-tower-shaft") as THREE.Mesh | undefined;
    if (!shaft) return;
    const shaftMat = shaft.material as THREE.MeshStandardMaterial;
    if (shaftMat && "emissive" in shaftMat) {
      shaftMat.emissive = new THREE.Color(0xffe6b8);
      shaftMat.emissiveIntensity = 0.08;
      shaftMat.userData.postfxKind = "tower";
      shaftMat.toneMapped = false;
    }
    const x = shaft.position.x;
    const z = shaft.position.z;
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(5.2, 4.4, 3.1),
      toneMapped: false,
    });
    const bands = [168, 338, 352, 430, 520];
    for (const y of bands) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(y > 400 ? 2.2 : y > 300 ? 14.5 : 6.4, 0.42, 8, 24), mat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(x, y, z);
      ring.name = "cn-tower-glow";
      ring.userData.kind = "emitter";
      this.extras.add(ring);
    }
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.6, 10, 10), mat);
    beacon.position.set(x, 534, z);
    beacon.name = "cn-tower-glow";
    beacon.userData.kind = "emitter";
    this.extras.add(beacon);
  }

  private detach(): void {
    for (const record of this.records) {
      if (record.owned) continue;
      record.material.emissiveIntensity = record.intensity;
      record.material.emissive.copy(record.emissive);
      delete record.material.userData.postfxApplied;
      delete record.material.userData.postfxBase;
    }
    this.records = [];
    if (this.signMesh && this.signOriginal) this.signMesh.material = this.signOriginal;
    this.signMaterial?.dispose();
    this.signMaterial = null;
    this.signOriginal = null;
    this.signMesh = null;
    this.lampCores = [];
    this.lampMaterial?.dispose();
    this.lampMaterial = null;
    this.lampGeometry?.dispose();
    this.lampGeometry = null;
    if (this.scene && this.attached) this.scene.remove(this.extras);
    const disposed = new Set<THREE.Material>();
    this.extras.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const material = mesh.material as THREE.Material | undefined;
      if (material && !disposed.has(material)) {
        material.dispose();
        disposed.add(material);
      }
    });
    this.extras.clear();
    this.attached = false;
    this.scene = null;
  }
}

function kindOf(material: THREE.MeshStandardMaterial): "window" | "lamp" | "signal" | "head" | "tail" | "sign" | "tower" | "emissive" {
  const kind = material.userData.postfxKind;
  if (kind === "window" || kind === "lamp" || kind === "signal" || kind === "head" || kind === "tail" || kind === "sign" || kind === "tower") {
    return kind;
  }
  if (material.userData.windows) return "window";
  return "emissive";
}

function classify(mesh: THREE.Mesh, material: THREE.MeshStandardMaterial): string | null {
  const name = mesh.name;
  if (name === "street-lamps") return "lamp";
  if (name === "traffic-lamps") return "signal";
  if (name === "street-signs") return "sign";
  if (name === "cn-tower-shaft" || name === "cn-tower-glow") return "tower";
  if (material.userData.windows) return "window";
  const emissive = material.emissive;
  if (emissive.r > 0.55 && emissive.g > 0.45 && material.emissiveIntensity >= 0.2) return "head";
  if (emissive.r > emissive.g * 2.2 && emissive.r > emissive.b * 2.2 && emissive.r > 0.08) return "tail";
  if (material.emissiveIntensity > 0.3 && (emissive.r + emissive.g + emissive.b) > 0.4) return "lamp";
  return null;
}
