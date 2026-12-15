import { Platform } from "react-native";
import type { BuildEnvironment, WireContext } from "@analyticsdrop/core";

export const SDK_INFO = "analyticsdrop-react-native/0.2.0";

function safe<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

/**
 * Best-effort device/app context. App version/build and hardware model require a native module
 * (e.g. react-native-device-info) so they default to "0"/omitted, mirroring iOS's fallback when
 * Info.plist keys are missing. Language/timezone come from the JS `Intl` runtime when present.
 */
export function deviceContext(): WireContext {
  const os = Platform.OS; // ios | android | windows | macos | web
  const osName = os === "ios" ? "iOS" : os === "android" ? "Android" : os;
  const isPad = os === "ios" && Platform.isPad === true;
  const deviceType = Platform.isTV === true ? "tv" : isPad ? "tablet" : "phone";
  const locale = safe(() => Intl.DateTimeFormat().resolvedOptions().locale);
  const timezone = safe(() => Intl.DateTimeFormat().resolvedOptions().timeZone);

  return {
    appVersion: "0",
    build: "0",
    os: `${osName} ${String(Platform.Version)}`,
    osVersion: String(Platform.Version),
    device: os,
    deviceType,
    manufacturer: os === "ios" ? "Apple" : undefined,
    language: locale ? locale.split("-")[0] : undefined,
    locale,
    timezone,
    sdk: SDK_INFO,
  };
}

/**
 * `debug` in a development build (`__DEV__`) or a Jest run (`JEST_WORKER_ID`), else `production`
 * (D60). JS alone cannot tell a TestFlight build: pass `environment: "testflight"` to `start()`.
 */
export function detectEnvironment(): BuildEnvironment {
  const dev = safe(() => (globalThis as { __DEV__?: boolean }).__DEV__ === true) ?? false;
  const jest = safe(() => {
    const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
    return Boolean(env?.JEST_WORKER_ID);
  }) ?? false;
  return dev || jest ? "debug" : "production";
}
