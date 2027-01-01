export const HEROCAR_STORAGE_KEY = "toronto-fx-herocar";

export function loadHeroCarEnabled(storage: Pick<Storage, "getItem"> | null): boolean {
  if (!storage) return true;
  try {
    const raw = storage.getItem(HEROCAR_STORAGE_KEY);
    if (raw === null) return true;
    if (raw === "false" || raw === "0") return false;
    if (raw === "true" || raw === "1") return true;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed === "boolean") return parsed;
    if (parsed && typeof parsed === "object" && "enabled" in parsed) {
      return Boolean((parsed as { enabled: unknown }).enabled);
    }
    return true;
  } catch {
    return true;
  }
}

export function saveHeroCarEnabled(storage: Pick<Storage, "setItem"> | null, enabled: boolean): void {
  if (!storage) return;
  try {
    storage.setItem(HEROCAR_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // Private mode can reject writes. The session still keeps the in-memory toggle.
  }
}
