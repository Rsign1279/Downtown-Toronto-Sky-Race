import * as THREE from "three";

const FADE = /* glsl */ `
  float lampFog(float depth) {
    #ifdef USE_FOG
      #ifdef FOG_EXP2
        return exp(-fogDensity * fogDensity * depth * depth);
      #else
        return 1.0 - smoothstep(fogNear, fogFar, depth);
      #endif
    #else
      return 1.0;
    #endif
  }
`;

const FOG_UNIFORMS = /* glsl */ `
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      uniform float fogDensity;
    #else
      uniform float fogNear;
      uniform float fogFar;
    #endif
  #endif
`;

export interface GlowMaterial {
  material: THREE.ShaderMaterial;
  strength: THREE.IUniform<number>;
  size: THREE.IUniform<number>;
}

function additive(uniforms: Record<string, THREE.IUniform>, vertexShader: string, fragmentShader: string): GlowMaterial {
  const strength = { value: 0 };
  const size = { value: 1 };
  const material = new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...uniforms },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
    fog: true,
  });
  material.uniforms.uStrength = strength;
  material.uniforms.uSize = size;
  return { material, strength, size };
}

/** Light on the ground under each lamp. The quad is only as large as the falloff, which reaches zero inside it. */
export function poolMaterial(): GlowMaterial {
  const glow = additive(
    { uReach: { value: 400 } },
    /* glsl */ `
      varying vec2 vAt;
      varying vec3 vTint;
      varying float vDepth;
      void main() {
        vAt = position.xz;
        vTint = instanceColor;
        vec4 view = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        vDepth = -view.z;
        gl_Position = projectionMatrix * view;
      }
    `,
    /* glsl */ `
      uniform float uStrength;
      uniform float uReach;
      varying vec2 vAt;
      varying vec3 vTint;
      varying float vDepth;
      ${FOG_UNIFORMS}
      ${FADE}
      void main() {
        float r2 = dot(vAt, vAt);
        float edge = max(0.0, 1.0 - r2);
        float light = edge * edge / pow(1.0 + 5.0 * r2, 1.5);
        float far = 1.0 - smoothstep(uReach * 0.7, uReach, vDepth);
        gl_FragColor = vec4(vTint * light * uStrength * far * lampFog(vDepth), 0.0);
        #include <colorspace_fragment>
      }
    `,
  );
  glow.material.polygonOffset = true;
  glow.material.polygonOffsetFactor = -2;
  glow.material.polygonOffsetUnits = -8;
  return glow;
}

/**
 * Camera facing glow around each head. Scale x of the instance is the radius in metres and scale y says how much
 * the housing hides the lens from above. Far lamps keep a minimum size on screen so the street still reads.
 */
export function haloMaterial(): GlowMaterial {
  return additive(
    {},
    /* glsl */ `
      uniform float uSize;
      varying vec2 vAt;
      varying vec3 vTint;
      varying float vDepth;
      void main() {
        vAt = position.xy;
        vec4 head = modelMatrix * vec4(instanceMatrix[3].xyz, 1.0);
        vec3 away = normalize(cameraPosition - head.xyz);
        float hidden = instanceMatrix[1][1] * smoothstep(-0.06, 0.12, away.y);
        vec4 view = viewMatrix * head;
        vDepth = -view.z;
        float radius = instanceMatrix[0][0] * uSize;
        float grown = max(radius, vDepth * 0.0062);
        vTint = instanceColor * (1.0 - hidden) * pow(radius / grown, 0.7) * smoothstep(0.6, 3.0, vDepth);
        view.xyz *= 1.0 - min(0.5, 0.45 / max(vDepth, 0.5));
        view.xy += position.xy * grown;
        gl_Position = projectionMatrix * view;
      }
    `,
    /* glsl */ `
      uniform float uStrength;
      varying vec2 vAt;
      varying vec3 vTint;
      varying float vDepth;
      ${FOG_UNIFORMS}
      ${FADE}
      void main() {
        float d = length(vAt);
        float edge = max(0.0, 1.0 - d);
        float core = exp(-d * d * 60.0);
        float light = edge * edge * edge * 0.3 + core * 0.9;
        gl_FragColor = vec4(vTint * light * uStrength * lampFog(vDepth) + vec3(core * core * 0.5) * vTint * uStrength, 0.0);
        #include <colorspace_fragment>
      }
    `,
  );
}

export function poolGeometry(): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
}

export function haloGeometry(): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(2, 2);
}
