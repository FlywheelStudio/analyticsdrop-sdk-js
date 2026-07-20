import { useEffect } from "react";
import { core } from "./instance";

/**
 * Escape hatch for exact naming of a specific screen (mirrors iOS
 * `.analyticsdropScreen("Checkout")`). Emits a `manual` screen view on mount.
 */
export function useAnalyticsDropScreen(name: string): void {
  useEffect(() => {
    core.setScreenName(name);
  }, [name]);
}
