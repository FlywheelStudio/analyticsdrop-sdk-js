// In-memory buffer with best-effort persistence for crash recovery (iOS §3.5).
// iOS appends JSON-lines to a Caches file; with a key/value store we serialize
// the whole buffer under one key — equivalent for POC batch sizes (<= threshold).

import type { AnalyticsDropStorage } from "./platform";
import type { WireEvent } from "./wire";

const QUEUE_KEY = "analyticsdrop.queue";

export class EventQueue {
  private buffer: WireEvent[] = [];

  constructor(private readonly storage: AnalyticsDropStorage) {}

  get count(): number {
    return this.buffer.length;
  }

  async append(event: WireEvent): Promise<void> {
    this.buffer.push(event);
    await this.persist();
  }

  /** Returns and clears the in-memory buffer, dropping the persisted copy. */
  drain(): WireEvent[] {
    const out = this.buffer;
    this.buffer = [];
    void this.storage.removeItem(QUEUE_KEY);
    return out;
  }

  /** Events left over from a previous run (crash recovery). */
  async loadPersisted(): Promise<WireEvent[]> {
    const raw = await this.storage.getItem(QUEUE_KEY);
    if (!raw) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as WireEvent[]) : [];
    } catch {
      return [];
    }
  }

  async clearPersisted(): Promise<void> {
    await this.storage.removeItem(QUEUE_KEY);
  }

  private async persist(): Promise<void> {
    try {
      await this.storage.setItem(QUEUE_KEY, JSON.stringify(this.buffer));
    } catch {
      // Persistence is best-effort — never let it break capture.
    }
  }
}
