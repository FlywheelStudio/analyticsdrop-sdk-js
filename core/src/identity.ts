// Owns the anonymous device id (persisted so it survives relaunch) and the
// customer-supplied external user id (in memory). Mirrors iOS `IdentityManager`.

import type { AnalyticsDropStorage } from "./platform";
import { uuidv4 } from "./uuid";

const ANON_KEY = "analyticsdrop.anonymousId";

export class IdentityManager {
  anonymousId = "";
  externalUserId?: string;

  constructor(private readonly storage: AnalyticsDropStorage) {}

  /** Load the persisted anonymous id, generating and storing a fresh one on first run. */
  async load(): Promise<void> {
    const existing = await this.storage.getItem(ANON_KEY);
    // `reset()` may have rotated the id while the read was in flight; its id wins.
    if (this.anonymousId) return;
    if (existing) {
      this.anonymousId = existing;
      return;
    }
    this.anonymousId = uuidv4();
    await this.storage.setItem(ANON_KEY, this.anonymousId);
  }

  identify(userId: string): void {
    this.externalUserId = userId;
  }

  /**
   * Forget the external user id and switch to a fresh anonymous id, persisted so the next
   * launch keeps it. Without the rotation, the next person to sign in on this device would be
   * stitched onto the previous person's history.
   */
  async reset(): Promise<void> {
    this.externalUserId = undefined;
    this.anonymousId = uuidv4();
    await this.storage.setItem(ANON_KEY, this.anonymousId);
  }
}
