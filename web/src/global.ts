// IIFE entry point for the drop-in <script> snippet. Bundled to `dist/analyticsdrop.js`
// via `npm run build:web-snippet`. Installs `window.AnalyticsDrop` and replays any
// calls the inline loader queued before this script finished loading.

import { AnalyticsDrop } from "./index";

type QueuedCall = [method: string, args: unknown[]];
type AnalyticsDropApi = typeof AnalyticsDrop & { q?: QueuedCall[] };

const w = window as unknown as { AnalyticsDrop?: AnalyticsDropApi };
const prior = w.AnalyticsDrop;

w.AnalyticsDrop = AnalyticsDrop as AnalyticsDropApi;

// Replay calls buffered by the loader stub (see README "Script snippet").
const queued = prior && Array.isArray(prior.q) ? prior.q : [];
const api = AnalyticsDrop as unknown as Record<string, (...args: unknown[]) => unknown>;
for (const [method, args] of queued) {
  const fn = api[method];
  if (typeof fn === "function") fn.apply(AnalyticsDrop, args);
}
