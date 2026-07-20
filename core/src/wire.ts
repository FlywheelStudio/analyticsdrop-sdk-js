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

/** One-time device/app context snapshot. */
export interface WireContext {
  appVersion: string;
  build: string;
  os: string;
  device: string;
  sdk: string;
}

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
}

export interface WireBatch {
  batch: WireEvent[];
}
