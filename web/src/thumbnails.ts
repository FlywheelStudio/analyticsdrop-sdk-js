// One-time-per-fingerprint thumbnail scheduling (mirrors iOS §3.3 step 5).
//
// A screen_view is emitted immediately on navigation, but at that moment the
// DOM still shows the *previous* screen (routers render after pushState). So
// the wireframe is captured shortly after — two animation frames plus a small
// delay — and attached to the still-queued event. If the event already flushed,
// nothing is attached and the fingerprint stays unmarked, so the next sighting
// of the same screen retries. The server keeps the first thumbnail it ever
// receives, so retries are idempotent.

import type { AnalyticsDropStorage } from "@analyticsdrop/core";

const REGISTRY_KEY = "analyticsdrop.thumbs.v1";
const MAX_REGISTRY_ENTRIES = 300;
/** Well under the server's 700KB cap — a wireframe PNG is typically 5–40KB. */
const MAX_THUMB_BASE64 = 256_000;

/** Fingerprints already captured on this device (localStorage-backed registry). */
export async function hasCaptured(storage: AnalyticsDropStorage, fingerprint: string): Promise<boolean> {
  return fingerprint in (await readRegistry(storage));
}

/** Record a successful capture; oldest entries are evicted past the cap. */
export async function markCaptured(storage: AnalyticsDropStorage, fingerprint: string): Promise<void> {
  const reg = await readRegistry(storage);
  reg[fingerprint] = 1;
  const keys = Object.keys(reg);
  for (let i = 0; i < keys.length - MAX_REGISTRY_ENTRIES; i++) delete reg[keys[i]!];
  try {
    await storage.setItem(REGISTRY_KEY, JSON.stringify(reg));
  } catch {
    // Registry persistence is best-effort — worst case we re-render a thumbnail.
  }
}

async function readRegistry(storage: AnalyticsDropStorage): Promise<Record<string, 1>> {
  try {
    const raw = await storage.getItem(REGISTRY_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, 1>) : {};
  } catch {
    return {};
  }
}

export interface ThumbnailSchedulerDeps {
  storage: AnalyticsDropStorage;
  /** Attach the png to the queued screen_view; false if it already flushed. */
  attach(fingerprint: string, base64Png: string): boolean;
  /** Is this fingerprint still the screen on display? Guards late renders. */
  isCurrent(fingerprint: string): boolean;
  /** Render the current viewport as a redacted wireframe PNG. */
  capture(): string | null;
  /** Extra settle time after the animation frames. Default 150ms. */
  delayMs?: number;
}

export interface ThumbnailScheduler {
  schedule(fingerprint: string): void;
}

/**
 * Capture each fingerprint's wireframe at most once per device, off the
 * navigation critical path. A newer schedule() supersedes a pending one, so a
 * rapid back-to-back navigation never renders the wrong screen.
 */
export function createThumbnailScheduler(deps: ThumbnailSchedulerDeps): ThumbnailScheduler {
  let pending: string | null = null;

  const settle = (cb: () => void): void => {
    const delay = deps.delayMs ?? 150;
    const raf: typeof requestAnimationFrame | null =
      typeof requestAnimationFrame === "function" ? requestAnimationFrame : null;
    // Two frames for the router to commit + paint, then a small grace for data.
    if (raf) raf(() => raf(() => setTimeout(cb, delay)));
    else setTimeout(cb, delay);
  };

  return {
    schedule(fingerprint: string): void {
      pending = fingerprint;
      void (async () => {
        if (await hasCaptured(deps.storage, fingerprint)) return;
        settle(() => {
          void (async () => {
            if (pending !== fingerprint) return; // superseded by a later navigation
            if (!deps.isCurrent(fingerprint)) return; // navigated away — never render the wrong screen
            const png = deps.capture();
            if (!png || png.length > MAX_THUMB_BASE64) return;
            if (deps.attach(fingerprint, png)) await markCaptured(deps.storage, fingerprint);
          })();
        });
      })();
    },
  };
}
