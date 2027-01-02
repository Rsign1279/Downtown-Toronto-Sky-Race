const metrics = new Set(["medianMs", "gpuMs", "calls", "triangles", "textures", "programs"]);

function entries(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || !Object.keys(value).length) {
    throw new Error("Expected a nonempty budget object");
  }
  return Object.entries(value);
}

export function parseBudgets(text) {
  const budgets = JSON.parse(text);
  for (const [name, limits] of entries(budgets)) {
    if (name !== "*" && !/^[\w-]+\.[\w-]+$/.test(name)) throw new Error("Invalid feature " + name);
    for (const [metric, value] of entries(limits)) {
      if (!metrics.has(metric) || !Number.isFinite(value) || value < 0) {
        throw new Error(`Invalid limit for ${name} ${metric}`);
      }
    }
  }
  return budgets;
}

export function compareBudget(actual, limits) {
  const errors = [];
  for (const [metric, limit] of Object.entries(limits)) {
    const value = actual[metric];
    if (metric === "gpuMs" && value === null && Number.isFinite(limits.medianMs)) continue;
    if (!Number.isFinite(value) || value > limit) errors.push(`${metric} measured ${value}, limit ${limit}`);
  }
  return errors;
}

// Existing effects calibrate the sweep. Their aggregate remains gated by npm run perf.
export function featureLimits(defaults, overrides, feature, calibration, native) {
  const limits = calibration ? {} : { ...defaults["*"], ...defaults[feature] };
  // SwiftShader query times cannot be compared to hardware GPU targets.
  if (!native) delete limits.gpuMs;
  return { ...limits, ...overrides["*"], ...overrides[feature] };
}

// Native browser selection can still fall back to software rasterization.
export function isHardwareRenderer(renderer) {
  return !!renderer?.trim() && !/swiftshader|llvmpipe|softpipe|unknown|software|basic render driver|lavapipe/i.test(renderer);
}
