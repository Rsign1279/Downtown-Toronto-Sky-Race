import type { Material, MeshPhysicalMaterial, WebGLRenderer } from "three";

const software = new WeakMap<WebGLRenderer, boolean>();

type Gl = WebGLRenderingContext | WebGL2RenderingContext;

function rasterizesOnCpu(gl: Gl | null | undefined): boolean {
  const debug = gl?.getExtension?.("WEBGL_debug_renderer_info");
  const name = debug && gl ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : "";
  return /llvmpipe|swiftshader|softpipe/i.test(name);
}

/** The same question before the game canvas has a context, since some options are fixed at creation. */
export function softwareWebgl(): boolean {
  const gl = document.createElement("canvas").getContext("webgl2");
  const software = rasterizesOnCpu(gl);
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return software;
}

// CPU rasterizers pay for every sample across all HDR and reflection passes.
export function softwareRenderer(renderer: WebGLRenderer): boolean {
  if (!software.has(renderer)) {
    software.set(renderer, rasterizesOnCpu(renderer.getContext?.()));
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

const lastPixel = new Uint8Array(4);

/** Blocks until everything drawn so far is on the canvas. Browsers treat gl.finish as a flush, so read a pixel. */
export function finishDrawing(renderer: WebGLRenderer): void {
  const gl = renderer.getContext();
  renderer.setRenderTarget(null);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, lastPixel);
}
