type Frame = { gpuMs: number | null; gpuPending: boolean };
type TimerExtension = { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number };

const maxPendingFrames = 12;

// Results belong to the frame that submitted the work, even when read several frames later.
export function createGpuTimer(gl: WebGL2RenderingContext) {
  const ext: TimerExtension | null = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  if (!ext) return;
  const pending = new Map<WebGLQuery, { frame: Frame; polls: number; ready: boolean }>();
  return (frame: Frame) => {
    // WebGL forbids polling an active query, including during a nested render.
    if (gl.getQuery(ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) return;
    // Check disjoint status after polling so it covers every result we might read.
    for (const [query, sample] of pending) {
      sample.ready = gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE);
    }
    const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
    for (const [query, sample] of pending) {
      // Retire stalled queries so a full queue cannot disable timing for later trials.
      if (!disjoint && !sample.ready && ++sample.polls < maxPendingFrames) continue;
      if (!disjoint && sample.ready) {
        const ns = gl.getQueryParameter(query, gl.QUERY_RESULT);
        if (Number.isFinite(ns) && ns > 0) sample.frame.gpuMs = ns / 1e6;
      }
      gl.deleteQuery(query);
      pending.delete(query);
      sample.frame.gpuPending = false;
    }
    if (disjoint) return;
    const query = gl.createQuery();
    if (!query) return;
    gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
    frame.gpuPending = true;
    pending.set(query, { frame, polls: 0, ready: false });
    return () => gl.endQuery(ext.TIME_ELAPSED_EXT);
  };
}
