type Metric = "medianMs" | "calls" | "triangles" | "textures" | "programs" | "gpuMs";
type Limits = Partial<Record<Metric, number>>;
type Delta = Omit<Limits, "gpuMs"> & { gpuMs?: number | null };

export function parseBudgets(text: string): Record<string, Limits>;
export function compareBudget(actual: Delta, limits: Limits): string[];
export function featureLimits(defaults: Record<string, Limits>, overrides: Record<string, Limits>, feature: string, calibration: boolean, native: boolean): Limits;
export function isHardwareRenderer(renderer: string): boolean;
