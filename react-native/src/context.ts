import { Platform } from "react-native";
import type { WireContext } from "@analyticsdrop/core";

export const SDK_INFO = "analyticsdrop-react-native/0.1.0";

/**
 * Best-effort device/app context. App version/build require a native module
 * (e.g. react-native-device-info) so they default to "0", mirroring iOS's
 * fallback when Info.plist keys are missing.
 */
export function deviceContext(): WireContext {
  return {
    appVersion: "0",
    build: "0",
    os: `${Platform.OS} ${String(Platform.Version)}`,
    device: Platform.OS,
    sdk: SDK_INFO,
  };
}
