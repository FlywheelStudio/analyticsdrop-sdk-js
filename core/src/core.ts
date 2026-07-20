// Internal orchestrator — a direct port of iOS `Core.swift`.
//
// JavaScript is single-threaded, so where iOS serializes all mutable state on a
// dispatch queue we simply rely on the event loop: state transitions are
// synchronous, and I/O (storage, network) is fire-and-forget with `void`.

import { resolveConfig, type AnalyticsDropConfig, type AnalyticsDropOptions } from "./config";
import { IdentityManager } from "./identity";
import type { AnalyticsDropPlatform } from "./platform";
import { EventQueue } from "./queue";
import { APIClient, type UploadOptions } from "./transport";
import { uuidv4 } from "./uuid";
import {
  EventType,
  type ScreenKind,
  type AnalyticsDropValue,
  type WireContext,
  type WireEvent,
  type WireScreen,
  type WireTrack,
} from "./wire";

export class AnalyticsDropCore {
  private config?: AnalyticsDropConfig;
  private identity?: IdentityManager;
  private queue?: EventQueue;
  private transport?: APIClient;
  private context?: WireContext;

  private sessionId?: string;
  private seq = 0;
  private lastBackground?: number;
  private endTimer?: ReturnType<typeof setTimeout>;
  private flushTimer?: ReturnType<typeof setInterval>;
  private started = false;

  // screen-view debounce (§3.2)
  private lastFingerprint?: string;
  private lastFingerprintAt?: number;

  // MARK: - Lifecycle

  /** Call once, as early as possible. Idempotent. */
  async start(apiKey: string, platform: AnalyticsDropPlatform, options?: AnalyticsDropOptions): Promise<void> {
    if (this.started) return;
    this.started = true;

    const config = resolveConfig(apiKey, options);
    this.config = config;
    this.identity = new IdentityManager(platform.storage);
    this.queue = new EventQueue(platform.storage);
    this.transport = new APIClient(config);

    await this.identity.load();
    this.context = await platform.deviceContext();

    // Crash recovery: resend the prior run's persisted events, then clear.
    const prior = await this.queue.loadPersisted();
    await this.queue.clearPersisted();
    if (prior.length > 0) void this.transport.upload(prior);

    this.flushTimer = setInterval(() => void this.flushNow(), config.flushInterval);

    platform.lifecycle.start({
      onForeground: () => this.handleForeground(),
      onBackground: () => this.handleBackground(),
    });

    this.log(`started (anon ${this.identity.anonymousId.slice(0, 8)})`);
    this.handleForeground();
  }

  private handleForeground(): void {
    if (!this.config) return;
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
    if (!this.config) return;
    this.lastBackground = Date.now();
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

  track(name: string, properties?: Record<string, AnalyticsDropValue>): void {
    void this.emit(EventType.Track, { track: { name, properties } });
  }

  /** Override the auto-detected screen name (emits a `manual` screen view). */
  setScreenName(name: string): void {
    void this.emit(EventType.ScreenView, {
      screen: { fingerprint: name, kind: "manual", name },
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
    void this.emit(EventType.ScreenView, { screen: { fingerprint, kind, name } });
  }

  /** Stop timers and lifecycle listeners. Mainly for tests / teardown. */
  stop(): void {
    if (this.flushTimer) clearInterval(this.flushTimer);
    if (this.endTimer) clearTimeout(this.endTimer);
    this.flushTimer = undefined;
    this.endTimer = undefined;
  }

  // MARK: - Emit / flush

  private async emit(
    type: EventType,
    extra: { screen?: WireScreen; track?: WireTrack } = {},
  ): Promise<void> {
    if (!this.config || !this.identity || !this.queue || !this.context) return;
    if (!this.sessionId && type !== EventType.SessionStart) this.beginSession();
    if (!this.sessionId) return;

    this.seq += 1;
    const event: WireEvent = {
      type,
      eventId: uuidv4(),
      anonymousId: this.identity.anonymousId,
      userId: this.identity.externalUserId,
      sessionId: this.sessionId,
      seq: this.seq,
      ts: new Date().toISOString(),
      screen: extra.screen,
      event: extra.track,
      context: this.context,
    };
    await this.queue.append(event);
    this.log(`${type} seq=${this.seq} ${extra.screen?.fingerprint ?? extra.track?.name ?? ""}`);
    if (this.queue.count >= this.config.flushThreshold) void this.flushNow();
  }

  private async flushNow(opts: UploadOptions = {}): Promise<void> {
    if (!this.transport || !this.queue || this.queue.count === 0) return;
    const events = this.queue.drain();
    await this.transport.upload(events, opts);
  }

  private log(message: string): void {
    if (this.config?.debug) console.log(`[AnalyticsDrop] ${message}`);
  }
}
