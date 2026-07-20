import { AnalyticsDropCore, type AnalyticsDropOptions, type AnalyticsDropValue } from "@analyticsdrop/core";
import { WebStorage } from "./storage";
import { VisibilityLifecycle } from "./lifecycle";
import { deviceContext } from "./context";
import { installRouteTracking, nameFromPath, normalizePath } from "./routes";

const core = new AnalyticsDropCore();
let uninstallRoutes: (() => void) | undefined;

export interface AnalyticsDropWebOptions extends AnalyticsDropOptions {
  /** Automatically capture screen views on route/URL changes. Default true. */
  autoTrackRoutes?: boolean;
}

/**
 * The entire public surface, mirroring the AnalyticsDrop iOS SDK.
 *
 * ```ts
 * import { AnalyticsDrop } from "@analyticsdrop/web";
 * AnalyticsDrop.start("ad_test_…", { endpoint: "https://ingest.example.com" });
 * AnalyticsDrop.identify("cust_123");
 * AnalyticsDrop.track("purchase", { value: 9.99 });
 * ```
 */
export const AnalyticsDrop = {
  /** Call once, as early as possible. */
  start(apiKey: string, options: AnalyticsDropWebOptions = {}): void {
    const { autoTrackRoutes = true, ...rest } = options;
    void core
      .start(
        apiKey,
        {
          storage: new WebStorage(),
          lifecycle: new VisibilityLifecycle(),
          deviceContext,
        },
        rest,
      )
      .then(() => {
        if (autoTrackRoutes && !uninstallRoutes) {
          uninstallRoutes = installRouteTracking((pathname) => {
            core.captureScreen(normalizePath(pathname), "web", nameFromPath(pathname));
          });
        }
      });
  },
  /** Link the customer's own user id. Triggers identity stitching server-side. */
  identify(userId: string): void {
    core.identify(userId);
  },
  /** Manual conversion event. */
  track(name: string, properties?: Record<string, AnalyticsDropValue>): void {
    core.track(name, properties);
  },
  /** Manually record a page/screen view (e.g. for virtual pages or modal steps). */
  page(pathname?: string): void {
    const p = pathname ?? (typeof location !== "undefined" ? location.pathname : "/");
    core.captureScreen(normalizePath(p), "web", nameFromPath(p));
  },
  /** Override the auto-detected screen name (emits a `manual` screen view). */
  setScreenName(name: string): void {
    core.setScreenName(name);
  },
  /** Stop auto route tracking and timers. */
  stop(): void {
    uninstallRoutes?.();
    uninstallRoutes = undefined;
    core.stop();
  },
};

export type { AnalyticsDropValue, AnalyticsDropOptions } from "@analyticsdrop/core";
