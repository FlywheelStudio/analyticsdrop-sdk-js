// Uploads batches to `POST {endpoint}/v1/events` with header `X-AnalyticsDrop-Key`.
// Mirrors iOS `APIClient`: 2 retries with 1s/2s backoff on 5xx or network
// failure, then the batch is dropped (no dead-letter — POC).
//
// iOS gzips the body (with a plain-JSON fallback). These SDKs send plain JSON,
// which the backend already accepts (it sniffs `Content-Encoding` / magic bytes).
// A platform may inject an optional `compress` hook (e.g. web `CompressionStream`).

import type { AnalyticsDropConfig } from "./config";
import { debugIngestLine } from "./debug-log";
import type { WireBatch, WireEvent } from "./wire";

export interface UploadOptions {
  /** Use `fetch(..., { keepalive: true })` so an unload-time flush still completes (web). */
  keepalive?: boolean;
}

export class APIClient {
  private readonly eventsUrl: string;

  constructor(private readonly config: AnalyticsDropConfig) {
    const base = config.endpoint.replace(/\/+$/, "");
    this.eventsUrl = `${base}/v1/events`;
  }

  async upload(events: WireEvent[], opts: UploadOptions = {}): Promise<boolean> {
    if (events.length === 0) return true;
    const body = JSON.stringify({ batch: events } satisfies WireBatch);
    return this.send(body, 0, opts.keepalive ?? false);
  }

  private async send(body: string, attempt: number, keepalive: boolean): Promise<boolean> {
    try {
      const res = await fetch(this.eventsUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-AnalyticsDrop-Key": this.config.apiKey,
        },
        body,
        keepalive,
      });
      const status = res.status;
      if (status >= 500 && status <= 599) {
        return this.retry(body, attempt, keepalive, `HTTP ${status}`);
      }
      const ok = status >= 200 && status <= 299;
      this.log(ok ? `flushed ${body.length}B (HTTP ${status})` : `dropped batch (HTTP ${status})`);
      if (ok && this.config.debug) await this.logReport(res);
      return ok;
    } catch (err) {
      return this.retry(body, attempt, keepalive, String(err));
    }
  }

  /**
   * Debug only: log the backend's per-batch report (D68). Reading the body can fail (an unload
   * `keepalive` fetch, an old backend that sends no JSON). It has its own try so a failure here
   * can never reach `send`'s catch and resend a batch the backend already stored.
   */
  private async logReport(res: Response): Promise<void> {
    try {
      const line = debugIngestLine(await res.json());
      if (line) this.log(line);
    } catch {
      /* no report: nothing to log */
    }
  }

  private async retry(body: string, attempt: number, keepalive: boolean, reason: string): Promise<boolean> {
    if (attempt >= 2) {
      this.log(`dropped batch after retries (${reason})`);
      return false;
    }
    const delay = Math.pow(2, attempt) * 1000; // 1s, 2s
    this.log(`upload failed (${reason}) — retrying in ${delay / 1000}s`);
    await new Promise((r) => setTimeout(r, delay));
    return this.send(body, attempt + 1, keepalive);
  }

  private log(message: string): void {
    if (this.config.debug) console.log(`[AnalyticsDrop] ${message}`);
  }
}
