// Wire format — a faithful mirror of the iOS SDK's `Event.swift` (spec §3.6).
// The SDK only ever *encodes* events; it never decodes them.
//
// JSON note: optional fields are typed `?:` and left `undefined` when absent.
// `JSON.stringify` drops `undefined` properties, which reproduces the iOS
// behaviour of omitting nil optionals (e.g. `userId`) — the backend contract.

/** A JSON-scalar value usable in `track` properties. */
export type AnalyticsDropValue = string | number | boolean;

/** The five event types the backend understands. */
export const EventType = {
  ScreenView: "screen_view",
  Track: "track",
  Identify: "identify",
  SessionStart: "session_start",
  SessionEnd: "session_end",
} as const;
export type EventType = (typeof EventType)[keyof typeof EventType];

/**
 * Screen `kind`. iOS emits `uikit | swiftui | manual`; the cross-platform SDKs
 * add one tag per platform. `manual` is shared (set via `setScreenName`).
 */
export type ScreenKind =
  | "uikit"
  | "swiftui"
  | "flutter"
  | "react-native"
  | "web"
  | "manual";

/**
 * Device/app context snapshot attached to every event. The five original fields are always
 * present; the rest are best-effort per platform. The backend folds these (plus `userProperties`)
 * into the user's metadata bag under reserved keys. Never contains screen text.
 */
export interface WireContext {
  appVersion: string;
  build: string;
  os: string;
  device: string;
  sdk: string;
  /** OS version alone, e.g. "17.5". */
  osVersion?: string;
  /** Human-friendly model name, e.g. "iPhone 15 Pro". */
  deviceModel?: string;
  /** Form factor: phone | tablet | desktop | tv | watch | web. */
  deviceType?: string;
  /** Device maker, e.g. "Apple", "Samsung". */
  manufacturer?: string;
  /** Preferred language code, e.g. "en". */
  language?: string;
  /** Full locale, e.g. "en-US". */
  locale?: string;
  /** IANA timezone, e.g. "America/New_York". */
  timezone?: string;
  /** Screen size + scale summary, e.g. "393x852@3". */
  screen?: string;
  /**
   * The device flag set by `setInternal()`. Sent only after the app has called it once; absent
   * means "no change" (D60).
   */
  internal?: boolean;
  /** Build environment, detected on every event (D60). */
  environment?: BuildEnvironment;
}

/** Where this build runs. The backend leaves `debug` devices out of the numbers (D60). */
export type BuildEnvironment = "production" | "testflight" | "debug";

/**
 * Custom, developer-supplied user traits (set via `setUserProperties`). Merged into the user's
 * server-side metadata alongside device context. Reserved device keys (see the backend's
 * RESERVED_METADATA_KEYS) win on collision, so prefer product-specific names like `plan`, `cohort`.
 */
export type UserProperties = Record<string, AnalyticsDropValue>;

export interface WireScreen {
  fingerprint: string;
  kind: ScreenKind;
  /** Reserved for redacted thumbnails (iOS §10 fallback). Omitted when absent. */
  thumbnailPng?: string;
  /** Inferred display name (type/route derived, never user content). */
  name?: string;
}

export interface WireTrack {
  name: string;
  properties?: Record<string, AnalyticsDropValue>;
}

export interface WireEvent {
  type: EventType;
  eventId: string;
  anonymousId: string;
  userId?: string;
  sessionId: string;
  seq: number;
  ts: string;
  screen?: WireScreen;
  event?: WireTrack;
  context: WireContext;
  /** Custom user traits set via `setUserProperties`. Omitted when none have been set. */
  userProperties?: UserProperties;
}

export interface WireBatch {
  batch: WireEvent[];
}

/**
 * What `POST /v1/events` did with a batch (D68). Present on a 2xx response from a backend that
 * supports it; older backends omit it. The SDK only logs it, in debug mode. Lists name fields,
 * never values.
 */
export interface IngestReport {
  received: number;
  accepted: number;
  duplicates: number;
  skipped: number;
  truncated: number;
  truncatedFields: string[];
  droppedProperties: number;
  droppedFields: string[];
  reservedKeyConflicts: number;
  reservedKeys: string[];
  thumbnailsDropped: number;
}

/** The 2xx body of `POST /v1/events`. Every field past `accepted`/`deduped` is optional. */
export interface IngestResponse {
  accepted: number;
  deduped: number;
  skipped?: number;
  reasons?: string[];
  report?: IngestReport;
}
