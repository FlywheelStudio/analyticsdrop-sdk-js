// Internal orchestrator — a direct port of iOS `Core.swift`.
//
// JavaScript is single-threaded, so where iOS serializes all mutable state on a
// dispatch queue we simply rely on the event loop: state transitions are
// synchronous, and I/O (storage, network) is fire-and-forget with `void`.

import { isValidEndpoint, resolveConfig, type AnalyticsDropConfig, type AnalyticsDropOptions } from "./config";
import { IdentityManager } from "./identity";
import {
  EXPERIMENT_TRAIT_PREFIX,
  EXPOSURE_EVENT,
  LIMITS,
  MAX_EXPERIMENT_KEY,
  MAX_VARIANT,
  clampRequired,
  clampText,
  clampUserProperties,
  isExperimentKey,
  isVariant,
} from "./limits";
import type { AnalyticsDropPlatform, AnalyticsDropStorage } from "./platform";
import { EventQueue, MAX_BATCH } from "./queue";
import { APIClient, type UploadOptions } from "./transport";
import { debugEventJson } from "./debug-log";
import { uuidv4 } from "./uuid";
import { toCapturedEvent, type CapturedEvent } from "./testing";
import {
  EventType,
  type ScreenKind,
  type AnalyticsDropValue,
  type BuildEnvironment,
  type UserProperties,
  type WireContext,
  type WireEvent,
  type WireScreen,
  type WireTrack,
} from "./wire";

/**
 * Minimum viable context. The wire format requires these five fields; a platform that cannot
 * describe itself still gets its events delivered rather than dropped.
 */
const FALLBACK_CONTEXT: WireContext = {
  appVersion: "",
  build: "",
  os: "unknown",
  device: "unknown",
  sdk: "analyticsdrop-js",
};

/** Storage key for the persisted user-property bag (D40). */
const USER_PROPERTIES_KEY = "analyticsdrop.userProperties";
/** Storage key for the device's internal flag (D60). `reset()` never clears it. */
const INTERNAL_KEY = "analyticsdrop.internal";
/** Storage key for the runtime collection switch (`setEnabled`). Absent means enabled. */
const ENABLED_KEY = "analyticsdrop.collectionEnabled";

/** A storage that keeps values in memory only (test mode). */
function memoryStorage(): AnalyticsDropStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

export class AnalyticsDropCore {
  private config?: AnalyticsDropConfig;
  private platform?: AnalyticsDropPlatform;
  private identity?: IdentityManager;
  private queue?: EventQueue;
  private transport?: APIClient;
  private context?: WireContext;
  private userProperties?: UserProperties;
  /** Set once the persisted bag is read; writes before that would clobber it. */
  private userPropertiesLoaded = false;
  /** The device flag (D60). Undefined until the app calls `setInternal` on this device. */
  private internal?: boolean;
  /** Set once the persisted flag is read. */
  private internalLoaded = false;
  private environment: BuildEnvironment = "production";
  /** The collection switch. Undefined until set, or read from storage at `start()`: enabled. */
  private enabled?: boolean;
  /** Set once the persisted switch is read. */
  private enabledLoaded = false;

  private sessionId?: string;
  private seq = 0;
  private lastBackground?: number;
  private endTimer?: ReturnType<typeof setTimeout>;
  private flushTimer?: ReturnType<typeof setInterval>;
  private started = false;
  /** A flush was requested while one was in flight; run it as soon as that one settles. */
  private flushQueued = false;
  /** Test mode (D72): events go to `captured`, nothing is stored or sent. Lasts for the process. */
  private testMode = false;
  private captured: CapturedEvent[] = [];

  // screen-view debounce (§3.2)
  private lastFingerprint?: string;
  private lastFingerprintAt?: number;

  // MARK: - Lifecycle

  /**
   * Call once, as early as possible. Idempotent.
   *
   * Nothing in here may throw. `started` latches before the first await, so an exception used to
   * leave the SDK permanently inert while still looking started — and because the facades call
   * this with `void`, the rejection was unhandled. A custom platform whose storage rejects (only
   * the bundled web adapter self-guards) was enough to trigger it. Each step now degrades:
   * identity falls back to an in-memory id, context to the minimum the wire format requires.
   */
  async start(apiKey: string, platform: AnalyticsDropPlatform, options?: AnalyticsDropOptions): Promise<void> {
    if (this.testMode) {
      this.log("start() ignored — the SDK is in test mode");
      return;
    }
    if (this.started) return;
    if (!isValidEndpoint(options?.endpoint)) {
      // Logged even with debug off: without an endpoint every event would be lost in silence.
      // `started` stays false, so a corrected `start()` call still works.
      console.error(
        "[AnalyticsDrop] start() needs an `endpoint`, e.g. start(apiKey, { endpoint: \"https://www.analyticsdrop.com\" }). Nothing will be collected until it is called with one.",
      );
      return;
    }
    this.started = true;

    const config = resolveConfig(apiKey, options!);
    this.config = config;
    this.platform = platform;
    this.identity = new IdentityManager(platform.storage);
    this.queue = new EventQueue(platform.storage, {
      onOverflow: (n) => this.log(`buffer full — dropped ${n} oldest event(s)`),
    });
    this.transport = new APIClient(config);

    // Capture must work during the awaits below: `emit` bails out when there is no context, so
    // anything tracked between start() and its completion was silently discarded. Seed a
    // placeholder synchronously and upgrade it once the real snapshot resolves.
    this.context = FALLBACK_CONTEXT;

    try {
      await this.identity.load();
    } catch (err) {
      this.identity.anonymousId ||= uuidv4(); // memory-only id; capture still works this run
      this.log(`identity load failed (${String(err)}) — using an in-memory anonymous id`);
    }
    if (this.testMode) return; // startForTesting() ran while start() was awaiting
    await this.loadUserProperties();
    await this.loadInternal();
    await this.loadEnabled();
    if (this.testMode) return;
    try {
      this.environment = config.environment ?? platform.detectEnvironment?.() ?? "production";
    } catch {
      this.environment = "production";
    }
    try {
      const context = await platform.deviceContext();
      if (!this.testMode) this.context = context;
    } catch (err) {
      this.log(`deviceContext failed (${String(err)}) — sending minimal context`);
    }
    if (this.testMode) return;

    // Crash recovery: put the prior run's persisted events back at the head of the buffer so
    // they follow the same retry-and-retain path as new ones. A failed resend no longer
    // discards them (the old code cleared persistence, then fired an unawaited upload).
    if (this.enabled === false) {
      // Opted out on a previous run (or before start): nothing from the backlog, or from the
      // awaits above, may ship. `setEnabled(true)` activates from here without a relaunch.
      await this.queue.discardAll();
      this.log("collection disabled by setEnabled(false) — nothing will be sent");
    }
    const prior = this.enabled === false ? [] : await this.queue.loadPersisted().catch(() => []);
    if (this.testMode) return;
    if (prior.length > 0) {
      this.queue.restore(prior);
      this.log(`recovered ${prior.length} event(s) from the previous run`);
      void this.flushNow(); // send them now, not at the first interval tick
    }

    this.flushTimer = setInterval(() => void this.flushNow(), config.flushInterval);

    try {
      platform.lifecycle.start({
        onForeground: () => this.handleForeground(),
        onBackground: () => this.handleBackground(),
      });
    } catch (err) {
      // Without lifecycle hooks sessions never roll on background, but capture and the flush
      // timer still work — far better than no SDK at all.
      this.log(`lifecycle.start failed (${String(err)}) — sessions will not follow app state`);
    }

    this.log(`started (anon ${this.identity.anonymousId.slice(0, 8)})`);
    this.handleForeground();
  }

  private handleForeground(): void {
    if (!this.config || this.enabled === false) return;
    if (this.endTimer) {
      clearTimeout(this.endTimer);
      this.endTimer = undefined;
    }
    if (!this.sessionId) {
      this.beginSession();
    } else if (
      this.lastBackground != null &&
      Date.now() - this.lastBackground > this.config.sessionGrace
    ) {
      this.endSession();
      this.beginSession();
    }
    this.lastBackground = undefined;
  }

  private handleBackground(): void {
    if (!this.config || this.enabled === false) return;
    this.lastBackground = Date.now();
    // Write the buffer out before the app may be killed — the debounced persist might not
    // have fired yet, and a keepalive upload can outlive the page.
    void this.queue?.persistNow();
    void this.flushNow({ keepalive: true });
    const grace = this.config.sessionGrace;
    if (this.endTimer) clearTimeout(this.endTimer);
    this.endTimer = setTimeout(() => {
      if (this.lastBackground != null) this.endSession();
    }, grace);
  }

  private beginSession(): void {
    this.sessionId = uuidv4();
    this.seq = 0;
    this.lastFingerprint = undefined;
    this.lastFingerprintAt = undefined;
    void this.emit(EventType.SessionStart);
  }

  private endSession(): void {
    if (!this.sessionId) return;
    void this.emit(EventType.SessionEnd);
    this.sessionId = undefined;
  }

  // MARK: - Public API entry points

  identify(userId: string): void {
    if (!this.identity) return;
    this.identity.identify(userId);
    void this.emit(EventType.Identify);
  }

  /**
   * Forget the current user. Call it on logout and after account deletion.
   *
   * Ends the current session under the old identity, clears the external user id and the user
   * properties, rotates the anonymous id (persisted), and begins a fresh session if the app is in
   * the foreground. Events already queued keep the identity they were emitted with. Before
   * `start()` this is a no-op. Storage failures are logged, never thrown: the new id is used for
   * this run even when it could not be saved.
   */
  reset(): void {
    if (!this.identity) return;
    this.endSession();
    if (this.endTimer) {
      clearTimeout(this.endTimer);
      this.endTimer = undefined;
    }
    this.userProperties = undefined;
    try {
      void Promise.resolve(this.platform?.storage.removeItem(USER_PROPERTIES_KEY)).catch(() => {});
    } catch {
      // storage failures never throw out of the public API
    }
    this.identity.reset().catch((err) => {
      this.log(`reset could not persist the new anonymous id (${String(err)})`);
    });
    this.log(`reset (anon ${this.identity.anonymousId.slice(0, 8)})`);
    if (this.config && this.lastBackground == null) this.beginSession();
  }

  /**
   * Attach custom user traits (e.g. `{ plan: "pro" }`). Shallow-merged with any previously set
   * properties and carried on every subsequent event; the backend folds them into the user's
   * metadata. Setting a key to a new value overwrites it.
   *
   * Traits are persisted and survive a relaunch until `reset()` (D40). A call before `start()` is
   * kept and saved once `start()` has storage; it wins over the persisted value for the same key.
   */
  setUserProperties(properties: UserProperties): void {
    if (!properties || Object.keys(properties).length === 0) return;
    // Bound the bag at merge time, not per event: it rides on every event, so an unbounded
    // merge here would 400 every future batch from this device (see limits.ts).
    const { kept, dropped } = clampUserProperties({ ...this.userProperties, ...properties });
    this.userProperties = kept;
    this.persistUserProperties();
    if (dropped.length > 0) {
      this.log(`dropped ${dropped.length} user propert(ies) over the ${LIMITS.userPropertyKeys}-key cap`);
    }
  }

  /**
   * Mark this device as a team or test device (`true`), or count it again (`false`). The backend
   * leaves internal devices out of every read; their events are still sent and kept (D60).
   *
   * The flag belongs to the device, not the user: it is persisted and survives a relaunch and
   * `reset()`. A call before `start()` is kept and saved once `start()` has storage.
   */
  setInternal(internal: boolean): void {
    this.internal = internal === true;
    this.persistInternal();
  }

  /**
   * Turn collection on or off at runtime — for a "share usage data" toggle, a consent answer that
   * comes after launch, or a server-side kill switch. Same behavior as the Swift SDK.
   *
   * Disabling stops all emission, discards every pending event (in memory and in storage: an
   * opted-out user must not ship their backlog later) and ends the session without an event.
   * Enabling starts a new session; no restart is needed. The choice is persisted, so later
   * launches honor it before any event is recorded. A call before `start()` is kept and saved once
   * `start()` has storage. Not calling `start()` at all is still the strongest off.
   */
  setEnabled(enabled: boolean): void {
    const value = enabled === true;
    const changed = this.isEnabled !== value;
    this.enabled = value;
    if (this.testMode) {
      // In memory only. Disabling ends the session without an event.
      if (!value) this.clearSession();
      return;
    }
    this.persistEnabled();
    if (!changed || !this.queue) return; // before start(): start() applies it
    if (value) {
      this.log("collection enabled");
      this.handleForeground();
    } else {
      this.clearSession();
      void this.queue.discardAll();
      this.log("collection disabled — pending events discarded");
    }
  }

  /** Whether collection is on. True unless `setEnabled(false)` was called, on this run or an earlier one. */
  get isEnabled(): boolean {
    return this.enabled !== false;
  }

  /** Forget the session without emitting `session_end` (opt-out, test mode). */
  private clearSession(): void {
    if (this.endTimer) clearTimeout(this.endTimer);
    this.endTimer = undefined;
    this.sessionId = undefined;
    this.seq = 0;
    this.lastBackground = undefined;
    this.lastFingerprint = undefined;
    this.lastFingerprintAt = undefined;
  }

  private async loadEnabled(): Promise<void> {
    try {
      const raw = await this.platform?.storage.getItem(ENABLED_KEY);
      // A call before start() wins over the stored value.
      if (this.enabled === undefined && (raw === "true" || raw === "false")) this.enabled = raw === "true";
    } catch (err) {
      this.log(`collection switch load failed (${String(err)})`);
    }
    this.enabledLoaded = true;
    this.persistEnabled();
  }

  private persistEnabled(): void {
    const storage = this.platform?.storage;
    if (!storage || !this.enabledLoaded || this.enabled === undefined) return;
    try {
      void Promise.resolve(storage.setItem(ENABLED_KEY, String(this.enabled))).catch((err) =>
        this.log(`collection switch save failed (${String(err)})`),
      );
    } catch (err) {
      this.log(`collection switch save failed (${String(err)})`);
    }
  }

  private async loadInternal(): Promise<void> {
    try {
      const raw = await this.platform?.storage.getItem(INTERNAL_KEY);
      // A call before start() wins over the stored value.
      if (this.internal === undefined && (raw === "true" || raw === "false")) this.internal = raw === "true";
    } catch (err) {
      this.log(`internal flag load failed (${String(err)})`);
    }
    this.internalLoaded = true;
    this.persistInternal();
  }

  private persistInternal(): void {
    const storage = this.platform?.storage;
    if (!storage || !this.internalLoaded || this.internal === undefined) return;
    try {
      void Promise.resolve(storage.setItem(INTERNAL_KEY, String(this.internal))).catch((err) =>
        this.log(`internal flag save failed (${String(err)})`),
      );
    } catch (err) {
      this.log(`internal flag save failed (${String(err)})`);
    }
  }

  /** Read the persisted bag at start; anything set before `start()` wins on key collisions. */
  private async loadUserProperties(): Promise<void> {
    let stored: UserProperties | undefined;
    try {
      const raw = await this.platform?.storage.getItem(USER_PROPERTIES_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) stored = parsed as UserProperties;
      }
    } catch (err) {
      this.log(`user properties load failed (${String(err)}) — starting without them`);
    }
    this.userPropertiesLoaded = true;
    if (!stored && !this.userProperties) return;
    this.userProperties = clampUserProperties({ ...stored, ...this.userProperties }).kept;
    if (this.userProperties && Object.keys(this.userProperties).length === 0) this.userProperties = undefined;
    this.persistUserProperties();
  }

  /** Fire-and-forget write of the bag. Before `start()` there is no storage; start() saves it. */
  private persistUserProperties(): void {
    const storage = this.platform?.storage;
    if (!storage || !this.userPropertiesLoaded) return;
    try {
      const value = this.userProperties ? JSON.stringify(this.userProperties) : null;
      const op = value === null ? storage.removeItem(USER_PROPERTIES_KEY) : storage.setItem(USER_PROPERTIES_KEY, value);
      void Promise.resolve(op).catch((err) => this.log(`user properties save failed (${String(err)})`));
    } catch (err) {
      this.log(`user properties save failed (${String(err)})`);
    }
  }

  /**
   * Record that this user sees `variant` of the A/B test `key` (D81). Call it once, at the moment
   * the user sees the variant; your own flag system still decides who gets which one. It sets the
   * trait `exp_<key>` = variant and sends one `$exposure` track event with `{ key, variant }`.
   * The backend counts the first variant a user saw; a user who later sees another one is left
   * out of the numbers. An invalid key (1–60 of letters, digits, `_ - .`) or variant (1–64) is
   * ignored, with a debug log.
   */
  setExperiment(key: string, variant: string): void {
    if (!isExperimentKey(key) || !isVariant(variant)) {
      this.log(`setExperiment ignored — key must be 1-${MAX_EXPERIMENT_KEY} and variant 1-${MAX_VARIANT} of letters, digits, _ - .`);
      return;
    }
    this.setUserProperties({ [`${EXPERIMENT_TRAIT_PREFIX}${key}`]: variant });
    this.track(EXPOSURE_EVENT, { key, variant });
  }

  track(name: string, properties?: Record<string, AnalyticsDropValue>): void {
    void this.emit(EventType.Track, {
      track: { name: clampRequired(name, LIMITS.eventName), properties },
    });
  }

  /** Override the auto-detected screen name (emits a `manual` screen view). */
  setScreenName(name: string): void {
    // fingerprint and name are the same string here, so clamp to the smaller of the two caps —
    // otherwise a long name would truncate them differently and split one screen's identity.
    const clamped = clampRequired(name, Math.min(LIMITS.screenName, LIMITS.screenFingerprint));
    void this.emit(EventType.ScreenView, {
      screen: { fingerprint: clamped, kind: "manual", name: clamped },
    });
  }

  /** Called by a capture layer. Debounces identical fingerprints (§3.2). */
  captureScreen(fingerprint: string, kind: ScreenKind, name?: string): void {
    const now = Date.now();
    if (
      this.lastFingerprint === fingerprint &&
      this.lastFingerprintAt != null &&
      now - this.lastFingerprintAt < (this.config?.debounceInterval ?? 300)
    ) {
      return;
    }
    this.lastFingerprint = fingerprint;
    this.lastFingerprintAt = now;
    void this.emit(EventType.ScreenView, {
      screen: {
        fingerprint: clampRequired(fingerprint, LIMITS.screenFingerprint),
        kind,
        name: clampText(name, LIMITS.screenName),
      },
    });
  }

  /**
   * Attach a redacted wireframe thumbnail to the queued screen_view for this
   * fingerprint (iOS §3.3 step 5 — first sighting only). Returns false when the
   * event already flushed; the capture layer retries on the next sighting.
   */
  attachThumbnail(fingerprint: string, base64Png: string): boolean {
    const ok = this.queue?.attachThumbnail(fingerprint, base64Png) ?? false;
    if (ok) this.log(`thumbnail attached for ${fingerprint}`);
    return ok;
  }

  /**
   * Stop timers and lifecycle listeners, and write the buffer out. Mainly for tests / teardown.
   * The platform reference is kept from `start` precisely so the lifecycle listeners can be
   * detached here — without it, `visibilitychange`/`pagehide` kept firing flushes after stop().
   */
  stop(): void {
    if (this.flushTimer) clearInterval(this.flushTimer);
    if (this.endTimer) clearTimeout(this.endTimer);
    this.flushTimer = undefined;
    this.endTimer = undefined;
    this.platform?.lifecycle.stop?.();
    void this.queue?.persistNow();
  }

  // MARK: - Test mode (D72)

  /**
   * Switch to test mode, for an app's own unit tests. Events are kept in memory and read back
   * through `capturedEvents`. Nothing is sent, and nothing is written to storage: identity, user
   * properties and the internal flag live in memory only.
   *
   * Test mode lasts for the process. A later `start()` does nothing. When `start()` already ran,
   * this stops its timers and lifecycle listeners and drops its unsent in-memory events; events it
   * already sent, or wrote to storage, stay where they are. A second call clears the captured
   * events and the identity, the same as `resetForTesting()`. No event is emitted here: the first
   * event opens a session, so `capturedEvents` starts with a `session_start`.
   */
  startForTesting(): void {
    if (this.testMode) {
      this.resetForTesting();
      return;
    }
    if (this.flushTimer) clearInterval(this.flushTimer);
    if (this.endTimer) clearTimeout(this.endTimer);
    this.flushTimer = undefined;
    this.endTimer = undefined;
    try {
      this.platform?.lifecycle.stop?.();
    } catch {
      // a failing platform hook must not keep the SDK out of test mode
    }
    this.queue?.cancelPersist();
    this.testMode = true;
    this.started = true;
    // No platform means no storage: every persist path checks `platform?.storage` and stops.
    this.platform = undefined;
    this.queue = undefined;
    this.transport = undefined;
    this.flushQueued = false;
    this.config = resolveConfig("test", { endpoint: "http://test.invalid", debug: this.config?.debug });
    this.context = FALLBACK_CONTEXT;
    this.environment = "debug";
    this.clearTestState();
  }

  /**
   * In test mode: forget the captured events, the identity, the user properties, the internal flag
   * and the session. The SDK stays in test mode. Outside test mode it does nothing.
   */
  resetForTesting(): void {
    if (!this.testMode) return;
    this.clearTestState();
  }

  /** True after `startForTesting()`. */
  get isTestMode(): boolean {
    return this.testMode;
  }

  /**
   * The events emitted since `startForTesting()` or the last `resetForTesting()`, oldest first.
   * Each read returns copies. Empty outside test mode.
   */
  get capturedEvents(): CapturedEvent[] {
    return this.captured.map((e) => ({
      ...e,
      properties: e.properties && { ...e.properties },
      userProperties: e.userProperties && { ...e.userProperties },
    }));
  }

  private clearTestState(): void {
    if (this.endTimer) clearTimeout(this.endTimer);
    this.endTimer = undefined;
    this.captured = [];
    this.identity = new IdentityManager(memoryStorage());
    this.identity.anonymousId = uuidv4();
    this.userProperties = undefined;
    this.internal = undefined;
    this.enabled = undefined;
    this.sessionId = undefined;
    this.seq = 0;
    this.lastBackground = undefined;
    this.lastFingerprint = undefined;
    this.lastFingerprintAt = undefined;
  }

  // MARK: - Emit / flush

  private async emit(
    type: EventType,
    extra: { screen?: WireScreen; track?: WireTrack } = {},
  ): Promise<void> {
    if (!this.config || !this.identity || !this.context) return;
    if (this.enabled === false) return;
    if (!this.queue && !this.testMode) return;
    if (!this.sessionId && type !== EventType.SessionStart) this.beginSession();
    if (!this.sessionId) return;

    this.seq += 1;
    const event: WireEvent = {
      type,
      eventId: uuidv4(),
      anonymousId: clampRequired(this.identity.anonymousId, LIMITS.identifier),
      userId: clampText(this.identity.externalUserId, LIMITS.identifier),
      sessionId: this.sessionId,
      seq: this.seq,
      ts: new Date().toISOString(),
      screen: extra.screen,
      event: extra.track,
      context: {
        ...this.context,
        environment: this.environment,
        ...(this.internal === undefined ? {} : { internal: this.internal }),
      },
      userProperties: this.userProperties,
    };
    if (this.testMode || !this.queue) {
      this.captured.push(toCapturedEvent(event));
      this.log(`${type} seq=${this.seq} captured (test mode)`);
      return;
    }
    this.queue.append(event);
    this.log(`${type} seq=${this.seq} ${extra.screen?.fingerprint ?? extra.track?.name ?? ""}`);
    // The full payload, so an integrator can check a property from the console (D68). Built
    // only in debug mode: production does no extra work.
    if (this.config.debug) this.log(`event ${debugEventJson(event)}`);
    if (this.queue.count >= this.config.flushThreshold) void this.flushNow();
  }

  /**
   * Upload the buffered events. The batch is removed from the queue only after the upload
   * succeeds, so an offline or crashed flush leaves the events intact for the next attempt.
   * `beginFlush` returns null when another flush is already in flight, which prevents the
   * interval timer, the threshold check and a background flush from double-sending.
   */
  private async flushNow(opts: UploadOptions = {}): Promise<void> {
    if (!this.transport || !this.queue || this.enabled === false) return;
    const batch = this.queue.beginFlush();
    if (!batch) {
      // Refused because a flush is already in flight. Remember the request so the events that
      // triggered it go out as soon as that one settles, instead of waiting a whole interval.
      if (this.queue.isFlushing) this.flushQueued = true;
      return;
    }
    let ok = false;
    try {
      ok = await this.transport.upload(batch, opts);
    } finally {
      await this.queue.endFlush(batch.length, ok);
    }

    const queued = this.flushQueued;
    this.flushQueued = false;
    if (!ok) {
      // Leave the events buffered; the interval timer retries. Chaining here would spin.
      this.log(`flush failed — ${batch.length} event(s) kept for retry`);
      return;
    }
    // Chain when a trigger was refused mid-flight, or when this batch hit the wire cap and left
    // a remainder behind. Terminates: each success removes up to MAX_BATCH events.
    if ((queued || batch.length >= MAX_BATCH) && this.queue.count > 0) void this.flushNow(opts);
  }

  private log(message: string): void {
    if (this.config?.debug) console.log(`[AnalyticsDrop] ${message}`);
  }
}
