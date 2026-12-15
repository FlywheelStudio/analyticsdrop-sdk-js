// Minimal ambient declarations for the optional/peer native modules, so the
// package type-checks without them installed. At runtime the real modules
// (react-native, and optionally AsyncStorage) provide these.

declare function require(name: string): any;

declare module "react-native" {
  export type AppStateStatus = "active" | "background" | "inactive" | "unknown" | "extension";
  export const AppState: {
    currentState: AppStateStatus;
    addEventListener(
      type: "change",
      handler: (state: AppStateStatus) => void,
    ): { remove(): void };
  };
  export const Platform: {
    OS: "ios" | "android" | "windows" | "macos" | "web";
    Version: string | number;
    isTV?: boolean;
    isPad?: boolean;
  };
}

declare module "@react-native-async-storage/async-storage" {
  const AsyncStorage: {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
    removeItem(key: string): Promise<void>;
  };
  export default AsyncStorage;
}
