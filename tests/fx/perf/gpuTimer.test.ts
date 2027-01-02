import { describe, expect, it, vi } from "vitest";
import { createGpuTimer } from "../../../src/fx/postfx/gpuTimer";

function frame() {
  return { gpuMs: null, gpuPending: false };
}

function context() {
  const state = { disjoint: false, ready: false, ns: 2_500_000 };
  const gl = {
    getExtension: () => ({ TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 }),
    QUERY_RESULT_AVAILABLE: 3,
    QUERY_RESULT: 4,
    CURRENT_QUERY: 5,
    getParameter: () => state.disjoint,
    getQueryParameter: vi.fn((_query: WebGLQuery, key: number) => key === 3 ? state.ready : state.ns),
    getQuery: vi.fn((): WebGLQuery | null => null),
    createQuery: () => ({}),
    beginQuery: vi.fn(),
    endQuery: vi.fn(),
    deleteQuery: vi.fn(),
  };
  return { state, gl, timer: createGpuTimer(gl as unknown as WebGL2RenderingContext)! };
}

describe("WebGL frame timers", () => {
  it("leaves GPU time unavailable without the extension", () => {
    const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
    const stats = frame();
    createGpuTimer(gl)?.(stats)?.();
    expect(stats).toEqual({ gpuMs: null, gpuPending: false });
  });

  it("attributes a delayed result in milliseconds to its submitting frame", () => {
    const { state, gl, timer } = context();
    const first = frame();
    const second = frame();
    timer(first)?.();
    expect(first).toEqual({ gpuMs: null, gpuPending: true });
    state.ready = true;
    timer(second)?.();
    expect(first).toEqual({ gpuMs: 2.5, gpuPending: false });
    expect(second).toEqual({ gpuMs: null, gpuPending: true });
    expect(gl.deleteQuery).toHaveBeenCalledTimes(1);
    expect(gl.endQuery).toHaveBeenCalledTimes(2);
  });

  it("does not poll an active query if rendering reenters the timer", () => {
    const { state, gl, timer } = context();
    const first = frame();
    const end = timer(first);
    gl.getQuery.mockReturnValueOnce(gl.beginQuery.mock.calls[0]![1]);
    const nested = frame();
    expect(timer(nested)).toBeUndefined();
    expect(nested).toEqual({ gpuMs: null, gpuPending: false });
    expect(gl.getQueryParameter).not.toHaveBeenCalled();
    expect(gl.endQuery).not.toHaveBeenCalled();
    end?.();
    state.ready = true;
    timer(frame())?.();
    expect(first).toEqual({ gpuMs: 2.5, gpuPending: false });
  });

  it("discards pending queries across a disjoint interval", () => {
    const { state, gl, timer } = context();
    const frames = [frame(), frame()];
    for (const sample of frames) timer(sample)?.();
    state.ready = state.disjoint = true;
    timer(frame())?.();
    expect(gl.deleteQuery).toHaveBeenCalledTimes(2);
    for (const sample of frames) expect(sample).toEqual({ gpuMs: null, gpuPending: false });
  });

  it("rejects a result if the GPU becomes disjoint during polling", () => {
    const { state, gl, timer } = context();
    const sample = frame();
    timer(sample)?.();
    gl.getQueryParameter.mockImplementationOnce(() => {
      state.disjoint = true;
      return true;
    });
    timer(frame())?.();
    expect(sample).toEqual({ gpuMs: null, gpuPending: false });
    expect(gl.getQueryParameter).toHaveBeenCalledTimes(1);
    expect(gl.beginQuery).toHaveBeenCalledTimes(1);
  });

  it("retires stalled queries without blocking or starving later frames", () => {
    const { state, gl, timer } = context();
    const frames = Array.from({ length: 13 }, frame);
    for (const sample of frames) timer(sample)?.();
    expect(frames[0]).toEqual({ gpuMs: null, gpuPending: false });
    expect(frames.slice(1).every(sample => sample.gpuPending)).toBe(true);
    expect(gl.deleteQuery).toHaveBeenCalledTimes(1);
    expect(gl.getQueryParameter).not.toHaveBeenCalledWith(expect.anything(), gl.QUERY_RESULT);
    state.ready = true;
    timer(frame())?.();
    for (const sample of frames.slice(1)) expect(sample).toEqual({ gpuMs: 2.5, gpuPending: false });
  });

  it.each([0, -1, NaN, Infinity])("discards invalid result %s", ns => {
    const { state, timer } = context();
    const sample = frame();
    timer(sample)?.();
    state.ready = true;
    state.ns = ns;
    timer(frame())?.();
    expect(sample).toEqual({ gpuMs: null, gpuPending: false });
  });
});
