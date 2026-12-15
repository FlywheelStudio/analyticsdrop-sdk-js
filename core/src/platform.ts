// The seams the core needs from each platform. React Native, Web and any future
// host implement these; everything else (sessions, batching, transport, wire
// format) lives in the shared core so all SDKs behave identically to iOS.

import type { BuildEnvironment, WireContext } from "./wire";

/**
 * Key/value persistence. Mirrors the two iOS stores (Keychain for the anonymous
 * id, a Caches file for the crash-recovery queue) behind one interface.
 * Methods may be sync or async — the core always awaits them.
 */
export interface AnalyticsDropStorage {
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
  removeItem(key: string): Promise<void> | void;
}

/** App foreground/background transitions — drives session start/end (iOS §3.1). */
export interface AnalyticsDropLifecycle {
  start(handlers: { onForeground: () => void; onBackground: () => void }): void;
  stop?(): void;
}

/** Everything a platform must provide to the core. */
export interface AnalyticsDropPlatform {
  storage: AnalyticsDropStorage;
  lifecycle: AnalyticsDropLifecycle;
  /** Best-effort device/app context snapshot (may be sync or async). */
  deviceContext(): WireContext | Promise<WireContext>;
  /** The build environment this platform can detect (D60). Absent: `production`. */
  detectEnvironment?(): BuildEnvironment;
}
