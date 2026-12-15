import type { BuildEnvironment, WireContext } from "@analyticsdrop/core";

export const SDK_INFO = "analyticsdrop-web/0.2.0";

/** Coarse OS bucket from the user-agent — never fingerprinting-grade detail. */
function osFromUA(ua: string): string {
  if (/Windows/i.test(ua)) return "Windows";
  if (/Android/i.test(ua)) return "Android";
  if (/(iPhone|iPad|iPod)/i.test(ua)) return "iOS";
  if (/Mac OS X/i.test(ua)) return "macOS";
  if (/Linux/i.test(ua)) return "Linux";
  return "unknown";
}

/** Coarse form factor from the user-agent. */
function deviceTypeFromUA(ua: string): string {
  if (/iPad|Tablet|Android(?!.*Mobile)/i.test(ua)) return "tablet";
  if (/Mobi|iPhone|Android.*Mobile/i.test(ua)) return "phone";
  return "desktop";
}

function safe<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

/**
 * Best-effort device/app context from standard browser APIs. Everything here is coarse and
 * non-identifying (no fingerprinting-grade detail); values fold into the user's metadata bag.
 */
export function deviceContext(): WireContext {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const ua = nav?.userAgent ?? "unknown";
  const language = nav?.language;
  const timezone = safe(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const scr = typeof screen !== "undefined" ? screen : undefined;
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio : undefined;
  const screenSummary =
    scr && dpr ? `${scr.width}x${scr.height}@${Math.round(dpr)}` : undefined;

  return {
    appVersion: "0",
    build: "0",
    os: osFromUA(ua),
    device: "web",
    deviceType: deviceTypeFromUA(ua),
    language: language ? language.split("-")[0] : undefined,
    locale: language,
    timezone,
    screen: screenSummary,
    sdk: SDK_INFO,
  };
}

/**
 * `debug` on a local development host (localhost, 127.0.0.1, ::1, *.local), else `production`
 * (D60). A staging site passes `environment` to `start()` instead.
 */
export function detectEnvironment(): BuildEnvironment {
  const host = safe(() => (typeof location !== "undefined" ? location.hostname : "")) ?? "";
  return /^(localhost|127\.0\.0\.1|\[?::1\]?)$|\.local$/i.test(host) ? "debug" : "production";
}
