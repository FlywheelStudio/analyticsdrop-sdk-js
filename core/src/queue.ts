// In-memory buffer with best-effort persistence for crash recovery (iOS §3.5).
// iOS appends JSON-lines to a Caches file; with a key/value store we serialize
// the whole buffer under one key — equivalent for POC batch sizes (<= threshold).
//
// Two rules keep events from being lost:
//   1. A batch stays buffered (and persisted) until the upload SUCCEEDS. The old `drain()`
//      cleared both up front, so any failed flush — offline, airplane mode, crash mid-upload —
//      silently discarded the batch and deleted the very copy crash recovery depends on.
//   2. Only one flush is in flight at a time. Because the buffer is no longer emptied
//      synchronously, overlapping flushes (interval timer + threshold + background) would
//      otherwise upload the same events twice.

import type { AnalyticsDropStorage } from "./platform";
import type { WireEvent } from "./wire";

const QUEUE_KEY = "analyticsdrop.queue";

/**
 * Hard ceiling on buffered events. Retaining events across failures means a long offline
 * stretch grows the buffer without bound, so we trade "drop the oldest" for "exceed the
 * storage quota and lose everything".
 */
export const DEFAULT_MAX_BUFFERED = 500;

/**
 * Largest batch the backend accepts (`MAX_BATCH_EVENTS` in backend/lib/validation.ts). A flush
 * never sends more than this, INDEPENDENTLY of how much is buffered: an over-cap envelope is a
 * 400, the transport treats 4xx as terminal, and — now that a failed flush retains its events —
 * the queue would be wedged forever. Raising maxBuffered must not be able to cause that.
 */
export const MAX_BATCH = 500;

/** Coalesce bursts of appends into one write instead of re-serializing per event. */
export const DEFAULT_PERSIST_DEBOUNCE = 500;

export interface EventQueueOptions {
  maxBuffered?: number;
  persistDebounce?: number;
  /** Called with the number of oldest events dropped when the buffer overflows. */
  onOverflow?: (dropped: number) => void;
}

export class EventQueue {
  private buffer: WireEvent[] = [];
  private flushing = false;
  /** `discardAll` ran while a flush was in flight: its result must not touch the new buffer. */
  private discardedDuringFlush = false;
  private persistTimer?: ReturnType<typeof setTimeout>;
  private readonly maxBuffered: number;
  private readonly persistDebounce: number;
  private readonly onOverflow?: (dropped: number) => void;

  constructor(
    private readonly storage: AnalyticsDropStorage,
    opts: EventQueueOptions = {},
  ) {
    this.maxBuffered = opts.maxBuffered ?? DEFAULT_MAX_BUFFERED;
    this.persistDebounce = opts.persistDebounce ?? DEFAULT_PERSIST_DEBOUNCE;
    this.onOverflow = opts.onOverflow;
  }

  get count(): number {
    return this.buffer.length;
  }

  /** True while a flush is awaiting its upload result. */
  get isFlushing(): boolean {
    return this.flushing;
  }

  append(event: WireEvent): void {
    this.buffer.push(event);
    this.trim();
    this.schedulePersist();
  }

  /** Seed the buffer from a previous run's persisted events (crash recovery). */
  restore(events: WireEvent[]): void {
    if (events.length === 0) return;
    this.buffer = events.concat(this.buffer);
    this.trim();
    this.schedulePersist();
  }

  /**
   * Attach a one-time thumbnail to the newest queued screen_view for
   * `fingerprint` that doesn't have one yet. Returns false when no such event
   * is buffered (already flushed) — callers retry on the screen's next sighting.
   */
  attachThumbnail(fingerprint: string, base64Png: string): boolean {
    for (let i = this.buffer.length - 1; i >= 0; i--) {
      const e = this.buffer[i]!;
      if (
        e.type === "screen_view" &&
        e.screen !== undefined &&
        e.screen.fingerprint === fingerprint &&
        e.screen.thumbnailPng === undefined
      ) {
        e.screen.thumbnailPng = base64Png;
        this.schedulePersist();
        return true;
      }
    }
    return false;
  }

  /**
   * Claim the buffered events for an upload attempt. Returns null when nothing is buffered or a
   * flush is already in flight. The events stay buffered and persisted until `endFlush` reports
   * success — call it in a `finally` so the in-flight flag always clears.
   */
  beginFlush(max: number = MAX_BATCH): WireEvent[] | null {
    if (this.flushing || this.buffer.length === 0) return null;
    this.flushing = true;
    return this.buffer.slice(0, max);
  }

  /**
   * Settle the attempt started by `beginFlush`. On success the uploaded prefix is removed and the
   * persisted copy rewritten; on failure everything stays put for the next flush. Events appended
   * during the upload are never dropped — only the first `uploaded` entries are removed.
   */
  async endFlush(uploaded: number, ok: boolean): Promise<void> {
    this.flushing = false;
    if (this.discardedDuringFlush) {
      // The buffer was emptied mid-upload (opt-out); its prefix is no longer the uploaded batch.
      this.discardedDuringFlush = false;
      return;
    }
    if (!ok) return;
    this.buffer.splice(0, uploaded);
    await this.persistNow();
  }

  /** Events left over from a previous run (crash recovery). */
  async loadPersisted(): Promise<WireEvent[]> {
    const raw = await this.storage.getItem(QUEUE_KEY);
    if (!raw) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      // A corrupted or partially-written store would otherwise upload garbage that 400s and is
      // dropped; keep only entries that still look like events.
      return parsed.filter(isWireEventShape);
    } catch {
      return [];
    }
  }

  /**
   * Drop every buffered and persisted event (opt-out). An opted-out user's backlog must never
   * ship later, so nothing survives in memory or storage.
   */
  async discardAll(): Promise<void> {
    this.buffer = [];
    if (this.flushing) this.discardedDuringFlush = true;
    this.cancelPersist();
    try {
      await this.storage.removeItem(QUEUE_KEY);
    } catch {
      // best-effort, like every other storage write
    }
  }

  async clearPersisted(): Promise<void> {
    this.cancelPersist();
    await this.storage.removeItem(QUEUE_KEY);
  }

  /** Write the buffer out now, bypassing the debounce (used before backgrounding). */
  async persistNow(): Promise<void> {
    this.cancelPersist();
    try {
      if (this.buffer.length === 0) await this.storage.removeItem(QUEUE_KEY);
      else await this.storage.setItem(QUEUE_KEY, JSON.stringify(this.buffer));
    } catch {
      // Persistence is best-effort — never let it break capture.
    }
  }

  private trim(): void {
    const excess = this.buffer.length - this.maxBuffered;
    if (excess <= 0) return;
    this.buffer.splice(0, excess);
    this.onOverflow?.(excess);
  }

  private schedulePersist(): void {
    if (this.persistTimer !== undefined) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = undefined;
      void this.persistNow();
    }, this.persistDebounce);
    // Never hold a Node process open for a best-effort write (no-op in browsers/RN).
    (this.persistTimer as { unref?: () => void }).unref?.();
  }

  /** Drop a pending debounced write (test mode leaves the live queue without writing it). */
  cancelPersist(): void {
    if (this.persistTimer !== undefined) {
      clearTimeout(this.persistTimer);
      this.persistTimer = undefined;
    }
  }
}

function isWireEventShape(value: unknown): value is WireEvent {
  if (typeof value !== "object" || value === null) return false;
  const e = value as Partial<WireEvent>;
  return (
    typeof e.type === "string" &&
    typeof e.eventId === "string" &&
    typeof e.sessionId === "string" &&
    typeof e.anonymousId === "string" &&
    typeof e.seq === "number" &&
    typeof e.ts === "string"
  );
}
