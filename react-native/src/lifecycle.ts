import { AppState, type AppStateStatus } from "react-native";
import type { AnalyticsDropLifecycle } from "@analyticsdrop/core";

/** Maps React Native's `AppState` transitions onto foreground/background. */
export class AppStateLifecycle implements AnalyticsDropLifecycle {
  private subscription?: { remove(): void };
  private current: AppStateStatus = "active";

  start(handlers: { onForeground: () => void; onBackground: () => void }): void {
    this.current = AppState.currentState;
    this.subscription = AppState.addEventListener("change", (next) => {
      const wasActive = this.current === "active";
      const isActive = next === "active";
      this.current = next;
      if (!wasActive && isActive) handlers.onForeground();
      else if (wasActive && !isActive) handlers.onBackground();
    });
  }

  stop(): void {
    this.subscription?.remove();
    this.subscription = undefined;
  }
}
