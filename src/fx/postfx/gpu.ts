import { renderScale } from "../../render/software";
import * as THREE from "three";

export const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export class FullscreenPass {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly mesh: THREE.Mesh;

  constructor() {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    const geometry = new THREE.PlaneGeometry(2, 2);
    this.mesh.geometry = geometry;
    this.scene.add(this.mesh);
  }

  draw(renderer: THREE.WebGLRenderer, material: THREE.Material, target: THREE.WebGLRenderTarget | null): void {
    this.mesh.material = material;
    const previous = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    renderer.autoClear = true;
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
    renderer.autoClear = autoClear;
    renderer.setRenderTarget(previous);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    const material = this.mesh.material;
    if (!Array.isArray(material)) material.dispose();
  }
}

export function makeHdrTarget(
  width: number,
  height: number,
  options: { depth?: boolean; samples?: number; type?: THREE.TextureDataType } = {},
): THREE.WebGLRenderTarget {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  let depthTexture: THREE.DepthTexture | undefined;
  if (options.depth) {
    depthTexture = new THREE.DepthTexture(w, h);
    depthTexture.format = THREE.DepthFormat;
    depthTexture.type = THREE.UnsignedIntType;
    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;
  }
  const target = new THREE.WebGLRenderTarget(w, h, {
    type: options.type ?? THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
    samples: options.samples ?? 0,
    ...(depthTexture ? { depthTexture } : {}),
  });
  target.texture.colorSpace = THREE.LinearSRGBColorSpace;
  target.texture.generateMipmaps = false;
  return target;
}

export function makeColorTarget(width: number, height: number, type: THREE.TextureDataType = THREE.HalfFloatType): THREE.WebGLRenderTarget {
  const target = new THREE.WebGLRenderTarget(Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)), {
    type,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
  });
  target.texture.colorSpace = THREE.NoColorSpace;
  target.texture.generateMipmaps = false;
  return target;
}

export function resizeTarget(target: THREE.WebGLRenderTarget, width: number, height: number): void {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  if (target.width !== w || target.height !== h) target.setSize(w, h);
}

export function makeShader(fragment: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: fragment,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
}

export function drawingSize(renderer: THREE.WebGLRenderer): { width: number; height: number } {
  const size = new THREE.Vector2();
  renderer.getDrawingBufferSize(size).multiplyScalar(renderScale(renderer)).floor();
  return { width: Math.max(1, size.x), height: Math.max(1, size.y) };
}

export const DEPTH_HELPERS = /* glsl */ `
float linearDepth(float depth, float near, float far) {
  float z = depth * 2.0 - 1.0;
  return (2.0 * near * far) / (far + near - z * (far - near));
}

vec3 viewRay(vec2 uv, mat4 invProj) {
  vec4 clip = vec4(uv * 2.0 - 1.0, 1.0, 1.0);
  vec4 view = invProj * clip;
  return view.xyz / max(view.w, 1e-5);
}
`;
