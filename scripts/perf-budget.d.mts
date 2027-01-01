type Metric = "medianMs" | "calls" | "triangles" | "textures" | "programs" | "gpuMs";
type Limits = Partial<Record<Metric, number>>;
type Delta = Omit<Limits, "gpuMs"> & { gpuMs?: number | null };

export function parseBudgets(text: string): Record<string, Limits>;
export function compareBudget(actual: Delta, limits: Limits): string[];
