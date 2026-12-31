import type { Material, MeshPhysicalMaterial, WebGLRenderer } from "three";

const software = new WeakMap<WebGLRenderer, boolean>();

// CPU rasterizers pay for every sample across all HDR and reflection passes.
export function softwareRenderer(renderer: WebGLRenderer): boolean {
  if (!software.has(renderer)) {
    const gl = renderer.getContext?.();
    const debug = gl?.getExtension?.("WEBGL_debug_renderer_info");
    const name = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : "";
    software.set(renderer, /llvmpipe|swiftshader|softpipe/i.test(name));
  }
  return software.get(renderer)!;
}

export function renderScale(renderer: WebGLRenderer): number {
  return softwareRenderer(renderer) ? Math.min(1, 400 / renderer.domElement.width) : 1;
}

// One refracting window makes three draw the whole opaque city a second time for every view.
// CPU rasterizers blend the glass instead. Real GPUs keep the refraction.
export function blendTransmission(material: Material): void {
  const glass = material as MeshPhysicalMaterial;
  if (!glass.isMeshPhysicalMaterial || !(glass.transmission > 0)) return;
  glass.opacity *= 1 - 0.6 * glass.transmission;
  glass.transmission = 0;
  glass.transparent = true;
  glass.needsUpdate = true;
}
