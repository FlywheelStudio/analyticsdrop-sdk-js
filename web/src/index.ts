import {
  AnalyticsDropCore,
  type AnalyticsDropOptions,
  type AnalyticsDropValue,
  type UserProperties,
} from "@analyticsdrop/core";
import { WebStorage } from "./storage";
import { VisibilityLifecycle } from "./lifecycle";
import { deviceContext, detectEnvironment } from "./context";
import { installRouteTracking, nameFromPath, normalizePath } from "./routes";
import { createThumbnailScheduler, type ThumbnailScheduler } from "./thumbnails";
import { captureWireframeThumbnail } from "./wireframe";

const core = new AnalyticsDropCore();
let uninstallRoutes: (() => void) | undefined;
let thumbnails: ThumbnailScheduler | undefined;

export interface AnalyticsDropWebOptions extends AnalyticsDropOptions {
  /** Automatically capture screen views on route/URL changes. Default true. */
  autoTrackRoutes?: boolean;
  /**
   * Render a redacted colored-wireframe thumbnail the first time each screen is
   * seen on this device (geometry + colors only — never text, images or input
   * values). Default true.
   */
  captureThumbnails?: boolean;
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
    const { autoTrackRoutes = true, captureThumbnails = true, ...rest } = options;
    const storage = new WebStorage();
    if (captureThumbnails && !thumbnails) {
      thumbnails = createThumbnailScheduler({
        storage,
        attach: (fp, png) => core.attachThumbnail(fp, png),
        isCurrent: (fp) => typeof location !== "undefined" && normalizePath(location.pathname) === fp,
        capture: () => captureWireframeThumbnail(),
      });
    }
    void core
      .start(
        apiKey,
        {
          storage,
          lifecycle: new VisibilityLifecycle(),
          deviceContext,
          detectEnvironment,
        },
        rest,
      )
      .then(() => {
        if (autoTrackRoutes && !uninstallRoutes) {
          uninstallRoutes = installRouteTracking((pathname) => {
            const fp = normalizePath(pathname);
            core.captureScreen(fp, "web", nameFromPath(pathname));
            thumbnails?.schedule(fp);
          });
        }
      });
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
  /** Manual conversion event. */
  track(name: string, properties?: Record<string, AnalyticsDropValue>): void {
    core.track(name, properties);
  },
  /**
   * Attach custom user traits (e.g. `{ plan: "pro", cohort: "beta" }`). Merged with any
   * previously set properties and sent with every subsequent event; the backend folds them into
   * the user's metadata so flows can be filtered by them.
   */
  setUserProperties(properties: UserProperties): void {
    core.setUserProperties(properties);
  },
  /** Manually record a page/screen view (e.g. for virtual pages or modal steps). */
  page(pathname?: string): void {
    const p = pathname ?? (typeof location !== "undefined" ? location.pathname : "/");
    const fp = normalizePath(p);
    core.captureScreen(fp, "web", nameFromPath(p));
    thumbnails?.schedule(fp);
  },
  /** Override the auto-detected screen name (emits a `manual` screen view). */
  setScreenName(name: string): void {
    core.setScreenName(name);
  },
  /** Stop auto route tracking and timers. */
  stop(): void {
    uninstallRoutes?.();
    uninstallRoutes = undefined;
    thumbnails = undefined;
    core.stop();
  },
};

export type { AnalyticsDropValue, AnalyticsDropOptions, UserProperties } from "@analyticsdrop/core";
