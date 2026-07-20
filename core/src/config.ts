// Immutable SDK configuration — mirrors iOS `Config.swift`.
// Time-based values are milliseconds here (JS convention) vs. seconds on iOS.

export interface AnalyticsDropOptions {
  /** Base URL of the backend. Defaults to the hosted endpoint; pass a local URL for dev. */
  endpoint?: string;
  /** When true, logs SDK activity to the console. */
  debug?: boolean;
  /** Flush when this many events are buffered. Default 20. */
  flushThreshold?: number;
  /** Flush at least this often (ms). Default 30_000. */
  flushInterval?: number;
  /** Grace before a backgrounded session ends — handles quick app switches (ms). Default 30_000. */
  sessionGrace?: number;
  /** Ignore a repeated identical fingerprint seen within this window (ms). Default 300. */
  debounceInterval?: number;
}

export interface AnalyticsDropConfig extends Required<AnalyticsDropOptions> {
  apiKey: string;
}

/** Placeholder hosted endpoint; dev/POC passes an explicit local URL to `start`. */
export const DEFAULT_ENDPOINT = "https://ingest.analyticsdrop.dev";

export function resolveConfig(apiKey: string, o: AnalyticsDropOptions = {}): AnalyticsDropConfig {
  return {
    apiKey,
    endpoint: o.endpoint ?? DEFAULT_ENDPOINT,
    debug: o.debug ?? false,
    flushThreshold: o.flushThreshold ?? 20,
    flushInterval: o.flushInterval ?? 30_000,
    sessionGrace: o.sessionGrace ?? 30_000,
    debounceInterval: o.debounceInterval ?? 300,
  };
}
