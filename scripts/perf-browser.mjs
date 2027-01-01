// Playwright serializes this function into the game page. Keep helpers inside it.
export async function measure({ scenario, quality, feature, on, samples, warmup = 6, reuse = false }) {
  const game = window.__RACE_TEST__;
  const weather = ["rain", "snow"].includes(scenario) ? scenario : "dry";
  const time = ["night", "dusk"].includes(scenario) ? scenario : "day";
  const moving = scenario !== "stationary";
  const current = game.getRace();
  const keepGrid = reuse && !moving && current?.mode === "time-trial" &&
    current.weather === weather && current.timeOfDay === time &&
    quality === game.graphics().quality && window.__perfGrid === true &&
    game.getState().speedKmh < 1;
  if (!keepGrid) {
    if (quality !== game.graphics().quality) game.setGraphics(quality);
    game.setWeather(weather);
    game.setTimeOfDay(time);
    game.start("time-trial");
    game.setCamera("chase");
    window.__perfGrid = reuse && !moving;
  }

  const fx = window.__fx;

  function toggles(lane, api) {
    if (typeof api.toggles === "function") return api.toggles();
    // Legacy streams expose their switches through different surfaces.
    if (lane === "crowd") return { enabled: api.stats().enabled };
    if (lane === "dressing") {
      const inputs = document.querySelectorAll("#fx-dressing-panel input[data-feature]");
      return Object.fromEntries(Array.from(inputs, input => [input.dataset.feature, input.checked]));
    }
    if (lane === "skyline") {
      // setEnabled persists state without updating the panel.
      const saved = JSON.parse(localStorage.getItem("toronto-fx-skyline"));
      return Object.fromEntries(api.features.map(({ id }) => [
        id, saved?.[id] ?? document.querySelector('input[data-sky="' + id + '"]').checked,
      ]));
    }
    return api.toggles ?? api.features;
  }

  const switches = new Map();
  for (const [lane, api] of Object.entries(fx)) {
    if (typeof api.setEnabled !== "function") continue;
    for (const [id, value] of Object.entries(toggles(lane, api) ?? {})) {
      if (typeof value !== "boolean") continue;
      const name = lane + "." + id;
      switches.set(name, { lane, id, api, value });
    }
  }
  // Keep the established baseline checks without constraining new opt-in FX.
  const required = {
    dressing: ["instancing", "streets", "vegetation", "rail", "waterfront", "traffic"],
    skyline: ["massing", "landmarks", "facades", "viewpoints"],
    lighting: ["shadows", "gi", "reflections", "sky"],
    materials: ["pbr", "imperfections", "sss", "bevels"],
    postfx: ["bloom", "grading", "dof", "volumetrics"],
    crowd: ["enabled"],
  };
  for (const [lane, ids] of Object.entries(required)) {
    if (!fx[lane]?.stats?.()) throw new Error("Missing FX stream " + lane);
    for (const id of ids) {
      const name = lane + "." + id;
      if (!switches.get(name)?.value) throw new Error("Expected enabled FX " + name);
    }
  }
  if (!fx.crowd.stats().spectators || fx.skyline.stats().flyover || fx.skyline.stats().viewpoint) {
    throw new Error("Expected chase view with spectators and no skyline camera override");
  }
  const target = switches.get(feature);
  if (feature && (!target || typeof on !== "boolean")) throw new Error("Invalid FX switch " + feature);
  function setTarget(value) {
    const { lane, id, api } = target;
    if (lane === "crowd" && !api.toggles) api.setEnabled(value);
    else api.setEnabled(id, value);
    if (toggles(lane, api)[id] !== value) throw new Error("Failed to set " + feature);
  }
  try {
    if (target) setTarget(on);
    return await sample();
  } finally {
    if (reuse && target && on !== target.value) setTarget(target.value);
  }

  async function sample() {
    if (moving) {
      game.drivePlayer(true);
      game.step(5 * 120); // Three seconds of countdown, then two seconds of driving.
    }
    let last = game.renderStats();
    async function nextRender() {
      const start = performance.now();
      while (performance.now() - start < 30000) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        // Software rendering skips alternate callbacks. Only count presentations.
        const stats = game.renderStats();
        if (stats !== last) {
          last = stats;
          return performance.now();
        }
      }
      throw new Error("Timed out waiting for a rendered frame");
    }

    const start = game.getState().position;
    let previous;
    for (let i = 0; i < Math.max(1, warmup); i++) previous = await nextRender();
    const frames = [];
    const intervals = [];
    const speeds = [];
    for (let i = 0; i < samples; i++) {
      const now = await nextRender();
      intervals.push(now - previous);
      previous = now;
      frames.push(last);
      speeds.push(game.getState().speedKmh);
    }
    const race = game.getRace();
    if (race.phase === "finished" || race.player.finished || race.mode !== "time-trial" || race.circuitId !== "financial-loop" ||
        race.weather !== weather || race.timeOfDay !== time ||
        game.camera() !== "chase" || game.graphics().quality !== quality) {
      throw new Error("Unexpected race settings for " + scenario);
    }

    function median(values) {
      values.sort((a, b) => a - b);
      const middle = Math.floor(values.length / 2);
      return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
    }
    const speedKmh = median(speeds);
    const end = game.getState().position;
    const distance = Math.hypot(end.x - start.x, end.z - start.z);
    if (!Number.isFinite(speedKmh) || (moving ? speedKmh < 1 || !distance : speedKmh > 1 || distance > 1)) {
      throw new Error("Unexpected motion for " + scenario + " at " + speedKmh + " km/h");
    }

    // Timer queries resolve asynchronously on the original frame objects.
    for (let i = 0; i < 12 && frames.some(frame => frame.gpuPending); i++) await nextRender();
    const gpu = frames.map(frame => frame.gpuMs).filter(Number.isFinite);
    const peak = key => Math.max(...frames.map(frame => frame[key]));
    const gl = document.getElementById("view").getContext("webgl2");
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    return {
      renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : "unknown",
      timerSupported: !!gl.getExtension("EXT_disjoint_timer_query_webgl2"),
      ...(!feature && {
        features: [...switches.keys()].sort(),
        calibration: Object.entries(required).flatMap(([lane, ids]) => ids.map(id => lane + "." + id)),
      }),
      medianMs: median(intervals),
      p95Ms: intervals[Math.ceil(samples * 0.95) - 1],
      calls: peak("calls"),
      triangles: peak("triangles"),
      textures: peak("textures"),
      programs: peak("programs"),
      gpuMs: gpu.length ? median(gpu) : null,
      gpuSamples: gpu.length,
      speedKmh,
      distance,
    };
  }
}
