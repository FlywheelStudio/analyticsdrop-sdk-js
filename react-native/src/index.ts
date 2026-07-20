import type { AnalyticsDropOptions, AnalyticsDropStorage, AnalyticsDropValue } from "@analyticsdrop/core";
import { core } from "./instance";
import { resolveStorage } from "./storage";
import { AppStateLifecycle } from "./lifecycle";
import { deviceContext } from "./context";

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
  /** Call once, as early as possible (e.g. top of your root component module). */
  start(apiKey: string, options: AnalyticsDropRNOptions = {}): void {
    const { storage, ...rest } = options;
    void core.start(
      apiKey,
      {
        storage: resolveStorage(storage),
        lifecycle: new AppStateLifecycle(),
        deviceContext,
      },
      rest,
    );
  },
  /** Link the customer's own user id. Triggers identity stitching server-side. */
  identify(userId: string): void {
    core.identify(userId);
  },
  /** Manual conversion event. */
  track(name: string, properties?: Record<string, AnalyticsDropValue>): void {
    core.track(name, properties);
  },
  /** Override the auto-detected screen name (emits a `manual` screen view). */
  setScreenName(name: string): void {
    core.setScreenName(name);
  },
  /** Emit a screen view by name (used by the navigation tracker; also callable directly). */
  captureScreen(name: string): void {
    core.captureScreen(name, "react-native", name);
  },
};

export { createNavigationTracker } from "./navigation";
export type { NavigationContainerRefLike, NavigationRouteLike } from "./navigation";
export { useAnalyticsDropScreen } from "./hooks";
export { MemoryStorage } from "./storage";
export type { AnalyticsDropValue, AnalyticsDropOptions, AnalyticsDropStorage } from "@analyticsdrop/core";
