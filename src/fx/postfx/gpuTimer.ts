type Frame = { gpuMs: number | null; gpuPending: boolean };
type TimerExtension = { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number };

// Results belong to the frame that submitted the work, even when read several frames later.
export function createGpuTimer(gl: WebGL2RenderingContext) {
  const ext: TimerExtension | null = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  if (!ext) return;
  const pending = new Map<WebGLQuery, Frame>();
  return (frame: Frame) => {
    const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
    for (const [query, sample] of pending) {
      if (!disjoint && !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) continue;
      if (!disjoint) {
        const ns = gl.getQueryParameter(query, gl.QUERY_RESULT);
        if (Number.isFinite(ns) && ns > 0) sample.gpuMs = ns / 1e6;
      }
      gl.deleteQuery(query);
      pending.delete(query);
      sample.gpuPending = false;
    }
    if (disjoint || pending.size >= 12 || gl.getQuery(ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) return;
    const query = gl.createQuery();
    if (!query) return;
    gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
    frame.gpuPending = true;
    pending.set(query, frame);
    return () => gl.endQuery(ext.TIME_ELAPSED_EXT);
  };
}
