import * as THREE from "three";
import { particleLife, rainAspectRatio, sprayRate, weatherRate } from "./emitters";
import { PARTICLE_CAPS, type ParticlesContext, type ParticlesFrameState, type ParticlesQuality } from "./types";
import type { VehicleTelemetry } from "../../sim/types";

const VERT = /* glsl */ `
attribute vec3 iSpawn;
attribute vec3 iVel;
attribute float iBirth;
attribute float iLife;
attribute float iSize;
attribute float iKind;
uniform float uTime;
varying float vAge;
varying float vKind;
varying float vLife;
varying vec2 vUv;
void main() {
  float age = uTime - iBirth;
  vAge = age;
  vKind = iKind;
  vLife = iLife;
  vUv = uv;
  if (age < 0.0 || age > iLife) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 pos = iSpawn + iVel * age;
  if (iKind < 0.5) pos.y -= 9.0 * age * age;
  else if (iKind < 1.5) pos.y -= 1.1 * age * age;
  else pos.y += 0.35 * age - 0.55 * age * age;
  float stretch = iKind < 0.5 ? ${rainAspectRatio().toFixed(1)} : 1.0;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 fall = normalize(iVel + vec3(0.001));
  vec3 rainUp = normalize(mix(up, fall, 0.72));
  vec3 rainRight = normalize(cross(rainUp, vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])));
  vec3 axisRight = iKind < 0.5 ? rainRight : right;
  vec3 axisUp = iKind < 0.5 ? rainUp : up;
  float dist = length(cameraPosition - pos);
  float flakeScale = iKind > 0.5 && iKind < 1.5 ? clamp(dist / 8.0, 1.45, 3.8) : 1.0;
  float sprayScale = iKind > 1.5 ? clamp(dist / 8.0, 1.35, 3.1) : 1.0;
  float size = iSize * flakeScale * sprayScale;
  vec3 world = pos + axisRight * position.x * size + axisUp * position.y * size * stretch;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vAge;
varying float vKind;
varying float vLife;
varying vec2 vUv;
void main() {
  if (vAge < 0.0 || vAge > vLife) discard;
  float fade = 1.0 - vAge / max(vLife, 0.001);
  vec2 p = vUv * 2.0 - 1.0;
  float radial = 1.0 - smoothstep(0.05, 0.92, length(p));
  float streak = 1.0 - smoothstep(0.12, 0.55, abs(p.x));
  float shape = vKind < 0.5 ? streak * (1.0 - abs(p.y) * 0.15) : radial;
  // Snow flakes stay opaque through most of the sprite so they read at chase distance.
  float flakeBoost = vKind > 0.5 && vKind < 1.5 ? 1.15 : 1.0;
  if (shape < 0.04) discard;
  gl_FragColor = vec4(uColor, clamp(uOpacity * fade * shape * flakeBoost, 0.0, 1.0));
}
`;

interface Pool {
  mesh: THREE.Mesh;
  capacity: number;
  cursor: number;
  spawn: Float32Array;
  vel: Float32Array;
  birth: Float32Array;
  life: Float32Array;
  size: Float32Array;
  kind: Float32Array;
}

function makePool(capacity: number, color: number, opacity: number): Pool {
  const geometry = new THREE.InstancedBufferGeometry();
  const plane = new THREE.PlaneGeometry(1, 1);
  geometry.index = plane.index;
  geometry.setAttribute("position", plane.getAttribute("position"));
  geometry.setAttribute("uv", plane.getAttribute("uv"));
  const spawn = new Float32Array(capacity * 3);
  const vel = new Float32Array(capacity * 3);
  const birth = new Float32Array(capacity);
  const life = new Float32Array(capacity);
  const size = new Float32Array(capacity);
  const kind = new Float32Array(capacity);
  birth.fill(-999);
  geometry.setAttribute("iSpawn", new THREE.InstancedBufferAttribute(spawn, 3));
  geometry.setAttribute("iVel", new THREE.InstancedBufferAttribute(vel, 3));
  geometry.setAttribute("iBirth", new THREE.InstancedBufferAttribute(birth, 1));
  geometry.setAttribute("iLife", new THREE.InstancedBufferAttribute(life, 1));
  geometry.setAttribute("iSize", new THREE.InstancedBufferAttribute(size, 1));
  geometry.setAttribute("iKind", new THREE.InstancedBufferAttribute(kind, 1));
  geometry.instanceCount = capacity;
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 120;
  mesh.userData.kind = "contact";
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  plane.dispose();
  return { mesh, capacity, cursor: 0, spawn, vel, birth, life, size, kind };
}

function markDirty(pool: Pool): void {
  for (const name of ["iSpawn", "iVel", "iBirth", "iLife", "iSize", "iKind"]) {
    (pool.mesh.geometry.getAttribute(name) as THREE.BufferAttribute).needsUpdate = true;
  }
}

function emit(pool: Pool, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, kind: number, time: number): void {
  const i = pool.cursor;
  pool.cursor = (pool.cursor + 1) % pool.capacity;
  pool.spawn[i * 3] = x;
  pool.spawn[i * 3 + 1] = y;
  pool.spawn[i * 3 + 2] = z;
  pool.vel[i * 3] = vx;
  pool.vel[i * 3 + 1] = vy;
  pool.vel[i * 3 + 2] = vz;
  pool.birth[i] = time;
  pool.life[i] = life;
  pool.size[i] = size;
  pool.kind[i] = kind;
}

export interface ParticleSystem {
  setSprayEnabled(on: boolean): void;
  setWeatherEnabled(on: boolean): void;
  setQuality(q: ParticlesQuality): void;
  update(dt: number, state: ParticlesFrameState, cars: VehicleTelemetry[]): void;
  dispose(): void;
  stats(): Record<string, number | boolean | string>;
  hidesBase(): boolean;
}

export function createParticleSystem(ctx: ParticlesContext): ParticleSystem {
  let quality = ctx.quality;
  let sprayOn = true;
  let weatherOn = true;
  let time = 0;
  let liveWeather = 0;
  let liveSpray = 0;
  let weatherPool = makePool(Math.floor(PARTICLE_CAPS[quality] * 0.6), 0xdde7f2, 0.55);
  let sprayPool = makePool(Math.floor(PARTICLE_CAPS[quality] * 0.3), 0xc5d7e4, 0.32);
  let smokePool = makePool(Math.floor(PARTICLE_CAPS[quality] * 0.1), 0xcfd3d6, 0.28);
  ctx.scene.add(weatherPool.mesh, sprayPool.mesh, smokePool.mesh);
  weatherPool.mesh.name = "fx-weather-particles";
  sprayPool.mesh.name = "fx-wheel-spray";
  smokePool.mesh.name = "fx-tire-smoke";

  const rebuild = (): void => {
    ctx.scene.remove(weatherPool.mesh, sprayPool.mesh, smokePool.mesh);
    weatherPool.mesh.geometry.dispose();
    sprayPool.mesh.geometry.dispose();
    smokePool.mesh.geometry.dispose();
    (weatherPool.mesh.material as THREE.Material).dispose();
    (sprayPool.mesh.material as THREE.Material).dispose();
    (smokePool.mesh.material as THREE.Material).dispose();
    weatherPool = makePool(Math.floor(PARTICLE_CAPS[quality] * 0.6), 0xdde7f2, 0.55);
    sprayPool = makePool(Math.floor(PARTICLE_CAPS[quality] * 0.3), 0xc5d7e4, 0.32);
    smokePool = makePool(Math.floor(PARTICLE_CAPS[quality] * 0.1), 0xcfd3d6, 0.28);
    weatherPool.mesh.name = "fx-weather-particles";
    sprayPool.mesh.name = "fx-wheel-spray";
    smokePool.mesh.name = "fx-tire-smoke";
    ctx.scene.add(weatherPool.mesh, sprayPool.mesh, smokePool.mesh);
  };

  return {
    setSprayEnabled(on: boolean) {
      sprayOn = on;
      sprayPool.mesh.visible = on;
      smokePool.mesh.visible = on;
    },
    setWeatherEnabled(on: boolean) {
      weatherOn = on;
      weatherPool.mesh.visible = on;
      if (!on) {
        weatherPool.birth.fill(-999);
        markDirty(weatherPool);
        liveWeather = 0;
      }
    },
    setQuality(q: ParticlesQuality) {
      if (q === quality) return;
      quality = q;
      rebuild();
    },
    update(dt: number, state: ParticlesFrameState, cars: VehicleTelemetry[]) {
      time += dt;
      (weatherPool.mesh.material as THREE.ShaderMaterial).uniforms.uTime!.value = time;
      (sprayPool.mesh.material as THREE.ShaderMaterial).uniforms.uTime!.value = time;
      (smokePool.mesh.material as THREE.ShaderMaterial).uniforms.uTime!.value = time;
      (sprayPool.mesh.material as THREE.ShaderMaterial).uniforms.uOpacity!.value = state.weather === "snow" ? 0.92 : 0.42;

      weatherPool.mesh.visible = weatherOn && state.weather !== "dry";
      sprayPool.mesh.visible = sprayOn;
      smokePool.mesh.visible = sprayOn;
      liveWeather = 0;
      liveSpray = 0;

      if (weatherOn && state.weather !== "dry") {
        const target = weatherRate(state.weather, quality, state.inMenu);
        const snowing = state.weather === "snow";
        const count = Math.min(snowing ? 64 : 48, Math.max(state.inMenu ? 8 : 4, Math.ceil(target * dt * (snowing ? 0.48 : 0.35))));
        const cam = ctx.camera.position;
        for (let i = 0; i < count; i++) {
          const x = cam.x + (Math.random() - 0.5) * (snowing ? 28 : 36);
          const y = cam.y + (snowing ? 2.4 + Math.random() * 8.0 : 6 + Math.random() * 12);
          const z = cam.z + (Math.random() - 0.5) * (snowing ? 28 : 36);
          if (Math.hypot(x - cam.x, z - cam.z) < (snowing ? 3.2 : 5.5)) continue;
          if (state.weather === "rain") {
            emit(weatherPool, x, y, z, 1.8, -18, 0.5, particleLife("rain"), 0.018 + Math.random() * 0.012, 0, time);
          } else {
            emit(weatherPool, x, y, z, 0.45, -1.8, 0.25, particleLife("snow"), 0.42 + Math.random() * 0.28, 1, time);
          }
        }
        liveWeather = Math.min(weatherPool.capacity, target);
        markDirty(weatherPool);
        const mat = weatherPool.mesh.material as THREE.ShaderMaterial;
        (mat.uniforms.uColor!.value as THREE.Color).setHex(state.weather === "snow" ? 0xf4f7fb : 0xd5e6f2);
        const nightBoost = state.timeOfDay === "night" ? 0.18 : 0;
        mat.uniforms.uOpacity!.value = (state.weather === "snow" ? 1.0 : 0.48) + nightBoost;
      }

      if (sprayOn) {
        for (const car of cars) {
          const slip = car.wheels.reduce((sum, wheel) => sum + Math.hypot(wheel.slipRatio, Math.tan(wheel.slipAngle)), 0) / Math.max(1, car.wheels.length);
          const rate = sprayRate(state.weather, car.speedKmh, Math.max(state.wetness, state.snowCover), slip);
          const n = Math.min(state.weather === "snow" ? 28 : 22, Math.ceil(rate * dt * (state.weather === "snow" ? 3.2 : 2.4)));
          const speed = Math.hypot(car.velocity.x, car.velocity.z) || 1;
          const backX = -car.velocity.x / speed;
          const backZ = -car.velocity.z / speed;
          for (const wheel of car.wheels) {
            if (!wheel.contact) continue;
            for (let i = 0; i < n; i++) {
              const back = 0.4 + Math.random() * 3.4;
              const side = (Math.random() - 0.5) * 0.42;
              const x = wheel.worldPos.x + backX * back + side;
              const z = wheel.worldPos.z + backZ * back + side;
              if (state.weather === "snow") {
                emit(sprayPool, x, wheel.worldPos.y + 0.42, z, backX * 4.8 + (Math.random() - 0.5), 2.35, backZ * 4.8, particleLife("powder"), 0.62 + Math.random() * 0.38, 2, time);
                liveSpray += 1;
              } else if (state.weather === "rain" || state.wetness > 0.2) {
                emit(sprayPool, x, wheel.worldPos.y + 0.18, z, backX * 4.6 + (Math.random() - 0.5) * 0.8, 1.15, backZ * 4.6, particleLife("spray"), 0.26 + Math.random() * 0.18, 2, time);
                liveSpray += 1;
              } else if (slip > 0.22) {
                emit(smokePool, wheel.worldPos.x, wheel.worldPos.y + 0.2, wheel.worldPos.z, (Math.random() - 0.5) * 0.6, 0.7, -0.4, particleLife("smoke"), 0.28, 2, time);
              }
            }
          }
        }
        markDirty(sprayPool);
        markDirty(smokePool);
      }
    },
    dispose() {
      ctx.scene.remove(weatherPool.mesh, sprayPool.mesh, smokePool.mesh);
      weatherPool.mesh.geometry.dispose();
      sprayPool.mesh.geometry.dispose();
      smokePool.mesh.geometry.dispose();
      (weatherPool.mesh.material as THREE.Material).dispose();
      (sprayPool.mesh.material as THREE.Material).dispose();
      (smokePool.mesh.material as THREE.Material).dispose();
    },
    stats() {
      return {
        quality,
        cap: PARTICLE_CAPS[quality],
        weather: weatherPool.capacity,
        spray: sprayPool.capacity,
        smoke: smokePool.capacity,
        liveWeather,
        liveSpray,
        sprayOn,
        weatherOn,
        hidesBase: true,
        draws: 3,
      };
    },
    hidesBase() {
      // The base Points stay hidden while this module is mounted. Turning the
      // FX toggles off must not reveal the older snow and spray sprites.
      return true;
    },
  };
}
