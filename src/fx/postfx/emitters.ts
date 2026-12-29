import * as THREE from "three";
import type { TimeOfDay, Weather } from "./types";

interface BoostRecord {
  material: THREE.MeshStandardMaterial;
  intensity: number;
  emissive: THREE.Color;
}

export class EmitterBoost {
  private records: BoostRecord[] = [];
  private extras = new THREE.Group();
  private attached = false;
  private scene: THREE.Scene | null = null;

  attach(scene: THREE.Scene, city: THREE.Group | null): void {
    this.detach();
    this.scene = scene;
    this.extras.name = "postfx-emitters";
    scene.add(this.extras);
    this.attached = true;
    this.scan(scene);
    if (city) this.addTowerGlow(city);
  }

  update(time: TimeOfDay, weather: Weather): void {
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
      let boost = 1;
      if (record.material.userData.windows) {
        boost = night ? 1.08 : dusk ? 1.04 : 1.0;
      } else if (record.material.userData.postfxKind === "lamp") {
        boost = night ? 2.6 : dusk ? 1.9 : wet ? 1.5 : 1.05;
      } else if (record.material.userData.postfxKind === "signal") {
        boost = night ? 2.4 : dusk ? 1.8 : 1.35;
      } else if (record.material.userData.postfxKind === "head") {
        boost = night ? 2.5 : dusk ? 1.9 : wet ? 1.45 : 1.1;
      } else if (record.material.userData.postfxKind === "tail") {
        boost = night ? 2.3 : dusk ? 1.8 : 1.4;
      } else if (record.material.userData.postfxKind === "tower") {
        boost = night ? 2.8 : dusk ? 2.0 : 1.15;
      } else if (record.material.userData.surface === "emissive") {
        boost = night ? 2.2 : dusk ? 1.7 : 1.25;
      }
      const next = Math.max(base, 0.02) * boost;
      record.material.emissiveIntensity = next;
      record.material.userData.postfxApplied = next;
    }
    this.extras.visible = night || dusk || wet;
    const glow = night ? 3.8 : dusk ? 2.4 : 0.6;
    this.extras.traverse((object) => {
      const mesh = object as THREE.Mesh;
      const material = mesh.material as THREE.MeshBasicMaterial | undefined;
      if (material && "opacity" in material) material.opacity = Math.min(1, glow * 0.28);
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
        });
        if (kind === "head" || kind === "lamp" || kind === "tower") {
          material.emissive.offsetHSL(0, 0.05, 0.04);
        }
      }
    });
  }

  private addTowerGlow(city: THREE.Group): void {
    const shaft = city.getObjectByName("cn-tower-shaft");
    if (!shaft) return;
    const x = shaft.position.x;
    const z = shaft.position.z;
    const mat = new THREE.MeshBasicMaterial({
      color: 0xfff1c8,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const bands = [168, 338, 352, 430, 520];
    for (const y of bands) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(y > 400 ? 2.2 : y > 300 ? 14.5 : 6.4, 0.35, 8, 24), mat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(x, y, z);
      ring.name = "cn-tower-glow";
      this.extras.add(ring);
    }
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.4, 10, 10), mat);
    beacon.position.set(x, 534, z);
    this.extras.add(beacon);
  }

  private detach(): void {
    for (const record of this.records) {
      record.material.emissiveIntensity = record.intensity;
      record.material.emissive.copy(record.emissive);
    }
    this.records = [];
    if (this.scene && this.attached) this.scene.remove(this.extras);
    this.extras.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
    });
    this.extras.clear();
    this.attached = false;
    this.scene = null;
  }
}

function classify(mesh: THREE.Mesh, material: THREE.MeshStandardMaterial): string | null {
  const name = mesh.name;
  if (name === "street-lamps" || name === "streetlight-poles") return "lamp";
  if (name === "traffic-lamps") return "signal";
  if (name === "cn-tower-shaft" || name === "cn-tower-glow") return "tower";
  if (material.userData.windows) return "window";
  const emissive = material.emissive;
  if (emissive.r > 0.7 && emissive.g > 0.6 && material.emissiveIntensity >= 0.2) return "head";
  if (emissive.r > 0.3 && emissive.g < 0.15 && emissive.b < 0.15) return "tail";
  if (material.emissiveIntensity > 0.3 && (emissive.r + emissive.g + emissive.b) > 0.4) return "lamp";
  return null;
}
