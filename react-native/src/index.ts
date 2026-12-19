import type {
  AnalyticsDropOptions,
  AnalyticsDropStorage,
  AnalyticsDropValue,
  CapturedEvent,
  UserProperties,
} from "@analyticsdrop/core";
import { core } from "./instance";
import { resolveStorage } from "./storage";
import { AppStateLifecycle } from "./lifecycle";
import { deviceContext, detectEnvironment } from "./context";

export interface AnalyticsDropRNOptions extends AnalyticsDropOptions {
  /** Custom persistence store. Defaults to AsyncStorage if installed, else in-memory. */
  storage?: AnalyticsDropStorage;
}

/**
 * The entire public surface, mirroring the AnalyticsDrop iOS SDK.
 *
 * ```ts
 * import { AnalyticsDrop, createNavigationTracker } from "@analyticsdrop/react-native";
 * AnalyticsDrop.start("ad_test_…", { endpoint: "http://localhost:3100", debug: true });
 * AnalyticsDrop.identify("cust_123");
 * AnalyticsDrop.track("purchase", { value: 9.99 });
 * ```
 */
export const AnalyticsDrop = {
  /**
   * Call once, as early as possible. `options.endpoint` is required: the base URL of the ingest
   * backend (for example `https://www.analyticsdrop.com`). Without it nothing is collected.
   */
  start(apiKey: string, options: AnalyticsDropRNOptions): void {
    const { storage, ...rest } = options;
    void core.start(
      apiKey,
      {
        storage: resolveStorage(storage),
        lifecycle: new AppStateLifecycle(),
        deviceContext,
        detectEnvironment,
      },
      rest,
    );
  },
  /** Link the customer's own user id. Triggers identity stitching server-side. */
  identify(userId: string): void {
    core.identify(userId);
  },
  /**
   * Forget the current user: call it on logout and after account deletion. Clears the user id
   * and user properties, switches to a new anonymous id, and starts a new session, so the next
   * person to sign in on this device is not linked to the previous one's history.
   */
  reset(): void {
    core.reset();
  },
  /**
   * Mark this device as a team or test device (`true`), or count it again (`false`). Its events
   * are still sent; AnalyticsDrop leaves it out of every report. The flag belongs to the device:
   * it survives a relaunch and `reset()`. Development builds are left out automatically.
   */
  setInternal(internal: boolean): void {
    core.setInternal(internal);
  },
  /**
   * Turn collection on or off at runtime: a "share usage data" toggle, a consent answer, or a
   * kill switch. Off stops all events, discards the pending ones and ends the session; on starts
   * a new session. The choice persists across launches. Same behavior as the Swift SDK.
   */
  setEnabled(enabled: boolean): void {
    core.setEnabled(enabled);
  },
  /** Whether collection is on: true unless `setEnabled(false)` was called on this device. */
  get isEnabled(): boolean {
    return core.isEnabled;
  },
  /** Manual conversion event. */
  track(name: string, properties?: Record<string, AnalyticsDropValue>): void {
    core.track(name, properties);
  },
  /**
   * Attach custom user traits (e.g. `{ plan: "pro" }`). Merged with any previously set properties
   * and sent with every subsequent event; the backend folds them into the user's metadata.
   */
  setUserProperties(properties: UserProperties): void {
    core.setUserProperties(properties);
  },
  /**
   * Record that this user sees `variant` of the A/B test `key` (D81). Call it once, when the user
   * sees the variant; your own flag system still decides who gets which one. Sets the trait
   * `exp_<key>` and sends one `$exposure` event. Keys: 1–60 of letters, digits, `_ - .`;
   * variants: 1–64. An invalid call is ignored.
   */
  setExperiment(key: string, variant: string): void {
    core.setExperiment(key, variant);
  },
  /** Override the auto-detected screen name (emits a `manual` screen view). */
  setScreenName(name: string): void {
    core.setScreenName(name);
  },
  /** Emit a screen view by name (used by the navigation tracker; also callable directly). */
  captureScreen(name: string): void {
    core.captureScreen(name, "react-native", name);
  },
  /**
   * Switch to test mode, for your app's unit tests. The SDK then keeps events in memory, where
   * `capturedEvents` reads them. Nothing is sent and nothing is written to storage: identity, user
   * properties and the internal flag live in memory only.
   *
   * Test mode lasts for the process: a later `start()` does nothing. When `start()` already ran,
   * this stops it; events it already sent stay sent. A second call clears the captured events and
   * the identity, the same as `resetForTesting()`. The first event opens a session, so
   * `capturedEvents` starts with a `session_start`.
   */
  startForTesting(): void {
    core.startForTesting();
  },
  /**
   * The events emitted since `startForTesting()` or the last `resetForTesting()`, oldest first.
   * Empty outside test mode.
   */
  get capturedEvents(): CapturedEvent[] {
    return core.capturedEvents;
  },
  /**
   * In test mode: forget the captured events, the identity, the user properties, the internal
   * flag and the session. The SDK stays in test mode. Outside test mode it does nothing.
   */
  resetForTesting(): void {
    core.resetForTesting();
  },
};

export { createNavigationTracker } from "./navigation";
export type { NavigationContainerRefLike, NavigationRouteLike } from "./navigation";
export { useAnalyticsDropScreen } from "./hooks";
export { MemoryStorage } from "./storage";
export type {
  AnalyticsDropValue,
  AnalyticsDropOptions,
  AnalyticsDropStorage,
  CapturedEvent,
  UserProperties,
} from "@analyticsdrop/core";
