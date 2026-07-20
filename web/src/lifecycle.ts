import type { AnalyticsDropLifecycle } from "@analyticsdrop/core";

/**
 * Foreground/background from the Page Visibility API. `pagehide` is treated as a
 * background transition so the core performs its final (keepalive) flush before
 * the tab is discarded.
 */
export class VisibilityLifecycle implements AnalyticsDropLifecycle {
  private onForeground?: () => void;
  private onBackground?: () => void;

  private readonly visibility = (): void => {
    if (document.visibilityState === "visible") this.onForeground?.();
    else this.onBackground?.();
  };
  private readonly hide = (): void => this.onBackground?.();

  start(handlers: { onForeground: () => void; onBackground: () => void }): void {
    this.onForeground = handlers.onForeground;
    this.onBackground = handlers.onBackground;
    if (typeof document === "undefined") return;
    document.addEventListener("visibilitychange", this.visibility);
    window.addEventListener("pagehide", this.hide);
  }

  stop(): void {
    if (typeof document === "undefined") return;
    document.removeEventListener("visibilitychange", this.visibility);
    window.removeEventListener("pagehide", this.hide);
  }
}
