import type { WireContext } from "@analyticsdrop/core";

export const SDK_INFO = "analyticsdrop-web/0.1.0";

/** Coarse OS bucket from the user-agent — never fingerprinting-grade detail. */
function osFromUA(ua: string): string {
  if (/Windows/i.test(ua)) return "Windows";
  if (/Android/i.test(ua)) return "Android";
  if (/(iPhone|iPad|iPod)/i.test(ua)) return "iOS";
  if (/Mac OS X/i.test(ua)) return "macOS";
  if (/Linux/i.test(ua)) return "Linux";
  return "unknown";
}

export function deviceContext(): WireContext {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "unknown";
  return {
    appVersion: "0",
    build: "0",
    os: osFromUA(ua),
    device: "web",
    sdk: SDK_INFO,
  };
}
