// Client-side mirror of the backend's ingest validation caps (backend/lib/validation.ts).
//
// The backend rejects a whole 500-event batch when any single event breaches a cap. Because the
// SDK attaches `userProperties` to EVERY event, one oversized property bag meant every future
// batch from that device 400'd forever — permanent, silent, total data loss for that install.
// Clamping here keeps a slightly-too-large value from costing the entire stream.
//
// Keep these in sync with backend/lib/validation.ts. The backend also truncates rather than
// rejecting (DECISIONS D25), which covers already-shipped SDK builds that predate this file.

export const LIMITS = {
  /** wireScreenSchema.fingerprint */
  screenFingerprint: 256,
  /** wireScreenSchema.name */
  screenName: 120,
  /** wireEventSchema.event.name */
  eventName: 256,
  /** wireEventSchema.anonymousId / userId */
  identifier: 256,
  /** userPropertiesSchema: at most 50 keys, keys at most 64 chars */
  userPropertyKeys: 50,
  userPropertyKeyLength: 64,
  /** Scalar string values are unbounded server-side, but keep the bag small. */
  userPropertyValueLength: 1024,
} as const;

/**
 * Experiments (D81). `setExperiment(key, variant)` sets the trait `exp_<key>`, and a trait key is
 * at most 64 characters, so a key is at most 60. Keys and variants use letters, digits, `_`, `-`
 * and `.`; the backend ignores anything else.
 */
export const EXPERIMENT_TRAIT_PREFIX = "exp_";
/** The track name `setExperiment` sends. The `$` marks it as the SDK's own event. */
export const EXPOSURE_EVENT = "$exposure";
export const MAX_EXPERIMENT_KEY = 60;
export const MAX_VARIANT = 64;
const EXPERIMENT_TOKEN = /^[A-Za-z0-9_.-]+$/;

/** True when `key` is a valid experiment key. */
export function isExperimentKey(key: unknown): key is string {
  return typeof key === "string" && key.length >= 1 && key.length <= MAX_EXPERIMENT_KEY && EXPERIMENT_TOKEN.test(key);
}

/** True when `variant` is a valid variant name. */
export function isVariant(variant: unknown): variant is string {
  return typeof variant === "string" && variant.length >= 1 && variant.length <= MAX_VARIANT && EXPERIMENT_TOKEN.test(variant);
}

/** Truncate to `max` characters. Returns undefined for empty/absent input. */
export function clampText(value: string | undefined, max: number): string | undefined {
  if (value === undefined) return undefined;
  return value.length <= max ? value : value.slice(0, max);
}

/** Truncate a required string, preserving at least one character. */
export function clampRequired(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max);
}

/**
 * Bound a user-property bag to the backend's caps: at most 50 keys with keys at most 64 chars.
 * Applied at merge time so the ceiling is enforced once, not silently re-applied per event.
 * Returns the kept entries plus the names of anything dropped, so the caller can log it.
 */
export function clampUserProperties<T>(
  properties: Record<string, T>,
): { kept: Record<string, T>; dropped: string[] } {
  const kept: Record<string, T> = {};
  const dropped: string[] = [];
  for (const [rawKey, value] of Object.entries(properties)) {
    if (rawKey.length === 0) {
      dropped.push(rawKey);
      continue;
    }
    if (Object.keys(kept).length >= LIMITS.userPropertyKeys) {
      dropped.push(rawKey);
      continue;
    }
    const key = clampRequired(rawKey, LIMITS.userPropertyKeyLength);
    kept[key] =
      typeof value === "string"
        ? (clampRequired(value, LIMITS.userPropertyValueLength) as unknown as T)
        : value;
  }
  return { kept, dropped };
}
