import * as THREE from "three";

// Orthographic albedo bake. Keep light out of the texture so the same sun,
// hemisphere, fog and weather can shade the cards as the source meshes.
export const span = 16;
const size = 192;

export function bakeTrees(trees: THREE.BufferGeometry[], leaves: THREE.DataTexture): THREE.DataTexture {
  const width = size * trees.length;
  const pixels = new Uint8Array(width * size * 4);
  const depth = new Float32Array(size * size);
  const color = new THREE.Color();
  const { data, width: stride } = leaves.image;
  trees.forEach((tree, tile) => {
    depth.fill(-Infinity);
    const index = tree.getIndex()!;
    const pos = tree.getAttribute("position");
    const tint = tree.getAttribute("color");
    const uv = tree.getAttribute("uv");
    const positions = Array.from({ length: pos.count }, (_, i) =>
      new THREE.Vector3(pos.getX(i) + span / 2, pos.getY(i) + 1, pos.getZ(i)).multiplyScalar(size / span));
    for (let i = 0; i < index.count; i += 3) {
      const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
      const p = positions[a]!, q = positions[b]!, r = positions[c]!;
      const det = (q.x - p.x) * (r.y - p.y) - (r.x - p.x) * (q.y - p.y);
      if (Math.abs(det) < 1e-6) continue;
      const minX = Math.max(0, Math.floor(Math.min(p.x, q.x, r.x)));
      const minY = Math.max(0, Math.floor(Math.min(p.y, q.y, r.y)));
      const maxX = Math.min(size, Math.ceil(Math.max(p.x, q.x, r.x)));
      const maxY = Math.min(size, Math.ceil(Math.max(p.y, q.y, r.y)));
      for (let y = minY; y < maxY; y++) {
        for (let x = minX; x < maxX; x++) {
          const dx = x + 0.5 - p.x, dy = y + 0.5 - p.y;
          const v = (dx * (r.y - p.y) - dy * (r.x - p.x)) / det;
          const w = (dy * (q.x - p.x) - dx * (q.y - p.y)) / det;
          const u = 1 - v - w;
          if (Math.min(u, v, w) < 0) continue;
          const z = u * p.z + v * q.z + w * r.z;
          if (z <= depth[y * size + x]!) continue;
          const tx = Math.floor(stride * (u * uv.getX(a) + v * uv.getX(b) + w * uv.getX(c)));
          const ty = Math.floor(stride * (u * uv.getY(a) + v * uv.getY(b) + w * uv.getY(c)));
          const src = 4 * (ty * stride + tx);
          if (data[src + 3]! < 97) continue;
          depth[y * size + x] = z;
          color.fromArray(data, src).multiplyScalar(1 / 255).convertSRGBToLinear();
          color.r *= u * tint.getX(a) + v * tint.getX(b) + w * tint.getX(c);
          color.g *= u * tint.getY(a) + v * tint.getY(b) + w * tint.getY(c);
          color.b *= u * tint.getZ(a) + v * tint.getZ(b) + w * tint.getZ(c);
          const dst = 4 * (y * width + tile * size + x);
          color.convertLinearToSRGB().multiplyScalar(255);
          pixels[dst] = Math.round(color.r);
          pixels[dst + 1] = Math.round(color.g);
          pixels[dst + 2] = Math.round(color.b);
          pixels[dst + 3] = 255;
        }
      }
    }
  });
  const atlas = new THREE.DataTexture(pixels, width, size);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.generateMipmaps = true;
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.magFilter = THREE.LinearFilter;
  atlas.needsUpdate = true;
  return atlas;
}
