import type { WebGLRenderer } from "three";
import { expect, it, vi } from "vitest";
import { finishDrawing } from "../src/render/software";

it("reads the canvas itself, not a leftover render target, to wait for the picture", () => {
  const calls: string[] = [];
  const readPixels = vi.fn(() => calls.push("read"));
  finishDrawing({
    setRenderTarget: (target: unknown) => calls.push(target === null ? "canvas" : "target"),
    getContext: () => ({ readPixels, RGBA: 0x1908, UNSIGNED_BYTE: 0x1401 }),
  } as unknown as WebGLRenderer);
  expect(calls).toEqual(["canvas", "read"]);
  expect(readPixels).toHaveBeenCalledWith(0, 0, 1, 1, 0x1908, 0x1401, expect.any(Uint8Array));
});
