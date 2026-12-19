// Test mode (D72) for code that uses the core directly.

import { AnalyticsDropCore } from "./core";

/**
 * A core client already in test mode, for code that uses `@analyticsdrop/core` directly. Apps on
 * the web or React Native SDK call `AnalyticsDrop.startForTesting()` instead.
 */
export function createTestClient(): AnalyticsDropCore {
  const client = new AnalyticsDropCore();
  client.startForTesting();
  return client;
}
