import { AnalyticsDropCore } from "@analyticsdrop/core";

/** Process-wide singleton, shared by the facade, navigation tracker and hooks. */
export const core = new AnalyticsDropCore();
