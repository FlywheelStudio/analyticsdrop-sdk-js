// Test mode (D72): the event shape an app's unit tests read back from `capturedEvents`.

import { EventType, type AnalyticsDropValue, type UserProperties, type WireEvent } from "./wire";

/**
 * One event the SDK emitted in test mode. The field names are the wire format's; `name` and
 * `properties` come up from the wire's nested `event` (track) or `screen` (screen view).
 */
export interface CapturedEvent {
  /** `track`, `identify`, `screen_view`, `session_start` or `session_end`. */
  type: string;
  /** The event name for `track`; the screen name (or fingerprint) for `screen_view`. */
  name?: string;
  /** The properties passed to `track`. */
  properties?: Record<string, AnalyticsDropValue>;
  /** The user properties the event carried. Undefined when none were set. */
  userProperties?: UserProperties;
  /** The user id from `identify`. Undefined before `identify` and after `reset`. */
  userId?: string;
  /** The in-memory anonymous id. `reset` changes it. */
  anonymousId: string;
  /** The session the event belongs to. */
  sessionId: string;
  /** The event's position in its session, from 1. */
  seq: number;
  /** When the event was emitted (ISO 8601). */
  ts: string;
}

/** Flatten a wire event into the captured shape. Copies the property bags. */
export function toCapturedEvent(e: WireEvent): CapturedEvent {
  const name =
    e.type === EventType.Track ? e.event?.name : e.type === EventType.ScreenView ? (e.screen?.name ?? e.screen?.fingerprint) : undefined;
  return {
    type: e.type,
    ...(name === undefined ? {} : { name }),
    ...(e.event?.properties ? { properties: { ...e.event.properties } } : {}),
    ...(e.userProperties ? { userProperties: { ...e.userProperties } } : {}),
    ...(e.userId ? { userId: e.userId } : {}),
    anonymousId: e.anonymousId,
    sessionId: e.sessionId,
    seq: e.seq,
    ts: e.ts,
  };
}
