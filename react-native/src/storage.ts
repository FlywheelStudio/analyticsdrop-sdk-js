import type { AnalyticsDropStorage } from "@analyticsdrop/core";

/** In-memory fallback — keeps the SDK working when no persistent store is present. */
export class MemoryStorage implements AnalyticsDropStorage {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

/**
 * Prefer an explicitly-provided store, then AsyncStorage (optional peer dep) if
 * installed, else fall back to memory. AsyncStorage's `getItem/setItem/removeItem`
 * already satisfy `AnalyticsDropStorage`.
 */
export function resolveStorage(explicit?: AnalyticsDropStorage): AnalyticsDropStorage {
  if (explicit) return explicit;
  try {
    const mod = require("@react-native-async-storage/async-storage");
    const AsyncStorage = (mod?.default ?? mod) as AnalyticsDropStorage | undefined;
    if (AsyncStorage && typeof AsyncStorage.getItem === "function") return AsyncStorage;
  } catch {
    // not installed — fall through
  }
  return new MemoryStorage();
}
