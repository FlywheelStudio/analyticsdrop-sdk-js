import type { AnalyticsDropStorage } from "@analyticsdrop/core";

/**
 * `localStorage`-backed store with an in-memory fallback for environments where
 * it is unavailable or throws (private mode, SSR, blocked cookies). Reads/writes
 * are guarded so a storage failure never breaks capture.
 */
export class WebStorage implements AnalyticsDropStorage {
  private readonly mem = new Map<string, string>();
  private readonly usable: boolean;

  constructor() {
    this.usable = (() => {
      try {
        const probe = "__analyticsdrop_probe__";
        localStorage.setItem(probe, "1");
        localStorage.removeItem(probe);
        return true;
      } catch {
        return false;
      }
    })();
  }

  getItem(key: string): string | null {
    try {
      return this.usable ? localStorage.getItem(key) : this.mem.get(key) ?? null;
    } catch {
      return this.mem.get(key) ?? null;
    }
  }

  setItem(key: string, value: string): void {
    try {
      if (this.usable) localStorage.setItem(key, value);
      else this.mem.set(key, value);
    } catch {
      this.mem.set(key, value);
    }
  }

  removeItem(key: string): void {
    try {
      if (this.usable) localStorage.removeItem(key);
      else this.mem.delete(key);
    } catch {
      this.mem.delete(key);
    }
  }
}
