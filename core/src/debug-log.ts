// Debug-mode payload logging (D68). Runs only when `debug: true`; production builds never call it.

import type { IngestResponse, WireEvent } from "./wire";

/**
 * The JSON of one event as it will be sent, for the debug log. The thumbnail is left out: it is
 * a redacted image, but it is large and the privacy rule says logs carry no screen content. The
 * SDK captures no screen text, so nothing else needs removing.
 */
export function debugEventJson(event: WireEvent): string {
  if (!event.screen?.thumbnailPng) return JSON.stringify(event);
  const { thumbnailPng: _omit, ...screen } = event.screen;
  return JSON.stringify({ ...event, screen });
}

/**
 * The log line for a 2xx ingest response: the `report` (D68) plus `skipped`/`reasons` when
 * present. Null when the backend sent neither (an older backend), so nothing is logged.
 */
export function debugIngestLine(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const r = body as Partial<IngestResponse>;
  const out: Record<string, unknown> = {};
  if (r.report) out.report = r.report;
  if (typeof r.skipped === "number" && r.skipped > 0) {
    out.skipped = r.skipped;
    if (Array.isArray(r.reasons)) out.reasons = r.reasons;
  }
  return Object.keys(out).length > 0 ? `ingest ${JSON.stringify(out)}` : null;
}
