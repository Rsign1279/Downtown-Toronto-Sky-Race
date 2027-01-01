import * as THREE from "three";
import { sprayAmount, type TrackState } from "../sim/conditions";
import type { VehicleTelemetry } from "../sim/types";
import { qualityBudget } from "./quality";
import type { GraphicsQuality } from "../game/storage";

export interface EffectStats {
  particles: number;
  skidMarks: number;
  smoke: number;
  spray: number;
}

export class RaceEffects {
  readonly group = new THREE.Group();
  private weather: THREE.Points;
  private smoke: THREE.Points;
  private spray: THREE.Points;
  private skids: THREE.InstancedMesh;
  private skidCount = 0;
  private dummy = new THREE.Object3D();
  private quality: GraphicsQuality;
  private weatherPositions: Float32Array;
  private smokePositions: Float32Array;
  private sprayPositions: Float32Array;
  private skidCapacity = 1;

  constructor(quality: GraphicsQuality) {
    this.quality = quality;
    const budget = qualityBudget(quality);
    this.weatherPositions = new Float32Array(1);
    this.smokePositions = new Float32Array(1);
    this.sprayPositions = new Float32Array(1);
    this.weather = makePoints(new Float32Array(3), 0xdde7f2, 0.28, particleTexture("snow"));
    this.smoke = makePoints(new Float32Array(3), 0xcfd3d6, 0.55, particleTexture());
    this.spray = makePoints(new Float32Array(3), 0xb9d4e6, 0.28, particleTexture());
    this.skids = makeSkids(1);
    this.rebuild(budget);
    this.applyQuality(quality);
  }

  applyQuality(quality: GraphicsQuality): void {
    this.quality = quality;
    const budget = qualityBudget(quality);
    if (
      this.weatherPositions.length !== Math.max(1, budget.particles) * 3 ||
      this.smokePositions.length !== Math.max(1, budget.smoke) * 3 ||
      this.sprayPositions.length !== Math.max(1, budget.spray) * 3 ||
      this.skidCapacity !== Math.max(1, budget.skidMarks)
    ) {
      this.rebuild(budget);
    }
    const hideBase = Boolean((globalThis as { __fx?: { particles?: { hidesBase?: () => boolean } } }).__fx?.particles?.hidesBase?.());
    this.weather.visible = !hideBase && budget.particles > 0;
    this.smoke.visible = !hideBase && budget.smoke > 0;
    this.spray.visible = !hideBase && budget.spray > 0;
    this.skids.visible = budget.skidMarks > 0;
  }

  private rebuild(budget: ReturnType<typeof qualityBudget>): void {
    this.group.remove(this.weather, this.smoke, this.spray, this.skids);
    disposePoints(this.weather);
    disposePoints(this.smoke);
    disposePoints(this.spray);
    this.skids.geometry.dispose();
    (this.skids.material as THREE.Material).dispose();
    this.weatherPositions = new Float32Array(Math.max(1, budget.particles) * 3);
    this.smokePositions = new Float32Array(Math.max(1, budget.smoke) * 3);
    this.sprayPositions = new Float32Array(Math.max(1, budget.spray) * 3);
    this.weather = makePoints(this.weatherPositions, 0xdde7f2, 0.28, particleTexture("snow"));
    this.smoke = makePoints(this.smokePositions, 0xcfd3d6, 0.55, particleTexture());
    this.spray = makePoints(this.sprayPositions, 0xb9d4e6, 0.28, particleTexture());
    this.weather.name = "weather-particles";
    this.smoke.name = "tire-smoke";
    this.spray.name = "wheel-spray";
    this.skidCapacity = Math.max(1, budget.skidMarks);
    this.skids = makeSkids(this.skidCapacity);
    this.skidCount = 0;
    this.group.add(this.weather, this.smoke, this.spray, this.skids);
  }

  dispose(): void {
    this.group.remove(this.weather, this.smoke, this.spray, this.skids);
    disposePoints(this.weather);
    disposePoints(this.smoke);
    disposePoints(this.spray);
    this.skids.geometry.dispose();
    (this.skids.material as THREE.Material).dispose();
  }

  stats(): EffectStats {
    return {
      particles: this.weather.geometry.drawRange.count === Infinity ? 0 : this.weather.geometry.drawRange.count,
      skidMarks: this.skidCount,
      smoke: this.smoke.geometry.drawRange.count === Infinity ? 0 : this.smoke.geometry.drawRange.count,
      spray: this.spray.geometry.drawRange.count === Infinity ? 0 : this.spray.geometry.drawRange.count,
    };
  }

  budget(): EffectStats {
    const budget = qualityBudget(this.quality);
    return {
      particles: budget.particles,
      skidMarks: budget.skidMarks,
      smoke: budget.smoke,
      spray: budget.spray,
    };
  }

  update(
    cars: VehicleTelemetry[],
    track: TrackState,
    camera: THREE.Vector3,
    dt: number,
  ): void {
    const budget = qualityBudget(this.quality);
    this.updateWeather(track, camera, budget.particles, dt);
    this.updateSmoke(cars, budget.smoke);
    this.updateSpray(cars, track, budget.spray);
    this.updateSkids(cars, budget.skidMarks);
    this.applyQuality(this.quality);
  }

  private updateWeather(track: TrackState, camera: THREE.Vector3, count: number, dt: number): void {
    const active = track.weather === "dry" ? 0 : count;
    this.weather.geometry.setDrawRange(0, active);
    if (active === 0) return;
    const fall = track.weather === "snow" ? 3.2 : 16;
    const material = this.weather.material as THREE.PointsMaterial;
    material.size = track.weather === "snow" ? 0.62 : 1.35;
    material.opacity = track.weather === "snow" ? 0.95 : 0.95;
    material.color.setHex(track.weather === "snow" ? 0xf4f7fb : 0xe7f3fb);
    const nextMap = particleTexture(track.weather === "snow" ? "snow" : "rain");
    if (nextMap) material.map = nextMap;
    for (let i = 0; i < active; i++) {
      const ix = i * 3;
      if (this.weatherPositions[ix + 1]! < camera.y - 2 || this.weatherPositions[ix]! === 0) {
        this.weatherPositions[ix] = camera.x + (hash(i, 1) - 0.5) * 46;
        this.weatherPositions[ix + 1] = camera.y + 8 + hash(i, 2) * 10;
        this.weatherPositions[ix + 2] = camera.z + (hash(i, 3) - 0.5) * 46;
      } else {
        this.weatherPositions[ix + 1]! -= fall * dt;
        if (track.weather === "snow") this.weatherPositions[ix]! += Math.sin(i + camera.x) * dt * 0.6;
      }
    }
    this.weather.geometry.attributes.position!.needsUpdate = true;
  }

  private updateSmoke(cars: VehicleTelemetry[], count: number): void {
    let written = 0;
    for (const car of cars) {
      const slip = car.wheels.reduce((sum, wheel) => sum + Math.hypot(wheel.slipRatio, Math.tan(wheel.slipAngle)), 0) / 4;
      if (slip < 0.22 || car.speedMs < 6) continue;
      for (const wheel of car.wheels) {
        if (written >= count) break;
        const ix = written * 3;
        this.smokePositions[ix] = wheel.worldPos.x;
        this.smokePositions[ix + 1] = wheel.worldPos.y + 0.2;
        this.smokePositions[ix + 2] = wheel.worldPos.z;
        written += 1;
      }
    }
    this.smoke.geometry.setDrawRange(0, written);
    this.smoke.geometry.attributes.position!.needsUpdate = true;
  }

  private updateSpray(cars: VehicleTelemetry[], track: TrackState, count: number): void {
    let written = 0;
    for (const car of cars) {
      const amount = sprayAmount(track, car.speedMs);
      if (amount <= 0.05) continue;
      for (const wheel of car.wheels) {
        if (written >= count) break;
        const ix = written * 3;
        this.sprayPositions[ix] = wheel.worldPos.x;
        this.sprayPositions[ix + 1] = 0.25;
        this.sprayPositions[ix + 2] = wheel.worldPos.z - 0.6;
        written += 1;
      }
    }
    this.spray.geometry.setDrawRange(0, written);
    this.spray.geometry.attributes.position!.needsUpdate = true;
  }

  private updateSkids(cars: VehicleTelemetry[], limit: number): void {
    for (const car of cars) {
      for (const wheel of car.wheels) {
        const slip = Math.hypot(wheel.slipRatio, Math.tan(wheel.slipAngle));
        if (!wheel.contact || slip < 0.2 || car.speedMs < 5) continue;
        if (this.skidCount >= limit) this.skidCount = 0;
        this.dummy.position.set(wheel.worldPos.x, 0.04, wheel.worldPos.z);
        this.dummy.rotation.set(-Math.PI / 2, 0, Math.atan2(car.velocity.x, car.velocity.z));
        this.dummy.updateMatrix();
        this.skids.setMatrixAt(this.skidCount, this.dummy.matrix);
        this.skidCount += 1;
      }
    }
    this.skids.count = Math.min(this.skidCount, limit);
    this.skids.instanceMatrix.needsUpdate = true;
  }
}

function makeSkids(count: number): THREE.InstancedMesh {
  const markGeom = new THREE.PlaneGeometry(0.28, 1.15);
  const markMat = new THREE.MeshBasicMaterial({ color: 0x1a1c1e, transparent: true, opacity: 0.55, depthWrite: false });
  const skids = new THREE.InstancedMesh(markGeom, markMat, count);
  skids.name = "skid-marks";
  skids.count = 0;
  skids.frustumCulled = false;
  return skids;
}

function disposePoints(points: THREE.Points): void {
  points.geometry.dispose();
  const material = points.material as THREE.PointsMaterial;
  material.dispose();
}

function makePoints(positions: Float32Array, color: number, size: number, map?: THREE.Texture): THREE.Points {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color,
    size,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    sizeAttenuation: true,
  });
  if (map) material.map = map;
  return new THREE.Points(geometry, material);
}

const particleMaps = new Map<string, THREE.Texture>();

function particleTexture(kind: "snow" | "rain" | "soft" = "soft"): THREE.Texture | undefined {
  if (typeof document === "undefined") return undefined;
  const cached = particleMaps.get(kind);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  if (kind === "rain") {
    const gradient = ctx.createLinearGradient(16, 2, 16, 30);
    gradient.addColorStop(0, "rgba(210,230,245,0)");
    gradient.addColorStop(0.45, "rgba(220,236,248,0.95)");
    gradient.addColorStop(1, "rgba(210,230,245,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(11, 0, 10, 32);
  } else {
    const gradient = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 32, 32);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  texture.userData.shared = true;
  particleMaps.set(kind, texture);
  return texture;
}

function hash(index: number, salt: number): number {
  const value = Math.sin(index * 12.9898 + salt * 78.233) * 43758.5453;
  return value - Math.floor(value);
}
