// Immutable SDK configuration — mirrors iOS `Config.swift`.
// Time-based values are milliseconds here (JS convention) vs. seconds on iOS.

import type { BuildEnvironment } from "./wire";

export interface AnalyticsDropOptions {
  /**
   * Base URL of the ingest backend, e.g. `https://www.analyticsdrop.com` or `http://localhost:3000`
   * in dev. Required: the old placeholder default pointed at a host that does not exist, so an
   * app that left it out lost every event. Matches the Swift SDK, where `endpoint` is required.
   */
  endpoint: string;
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
  /**
   * The build environment to report. Default: what the platform detects (for example `debug` in a
   * development build). Pass `"testflight"` from a beta build, which JS alone cannot detect.
   */
  environment?: BuildEnvironment;
}

export interface AnalyticsDropConfig extends Required<Omit<AnalyticsDropOptions, "environment">> {
  apiKey: string;
  /** Explicit environment from the options; undefined means "ask the platform". */
  environment?: BuildEnvironment;
}

/** True when `endpoint` is a usable http(s) URL. */
export function isValidEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.trim() === "") return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

export function resolveConfig(apiKey: string, o: AnalyticsDropOptions): AnalyticsDropConfig {
  return {
    apiKey,
    endpoint: o.endpoint,
    debug: o.debug ?? false,
    flushThreshold: o.flushThreshold ?? 20,
    flushInterval: o.flushInterval ?? 30_000,
    sessionGrace: o.sessionGrace ?? 30_000,
    debounceInterval: o.debounceInterval ?? 300,
    environment: o.environment,
  };
}
