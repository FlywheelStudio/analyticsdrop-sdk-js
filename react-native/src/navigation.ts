import { core } from "./instance";

export interface NavigationRouteLike {
  name: string;
}

/** The subset of a React Navigation container ref that we read. */
export interface NavigationContainerRefLike {
  getCurrentRoute(): NavigationRouteLike | undefined;
}

/**
 * Wire AnalyticsDrop into a React Navigation container. The active route name becomes
 * the screen id (analogous to a UIKit controller class name on iOS).
 *
 * ```tsx
 * const navigationRef = useNavigationContainerRef();
 * const tracker = createNavigationTracker(navigationRef);
 * <NavigationContainer
 *   ref={navigationRef}
 *   onReady={tracker.onReady}
 *   onStateChange={tracker.onStateChange}
 * >
 * ```
 */
export function createNavigationTracker(ref: NavigationContainerRefLike): {
  onReady: () => void;
  onStateChange: () => void;
} {
  const capture = (): void => {
    const route = ref.getCurrentRoute?.();
    if (route?.name) core.captureScreen(route.name, "react-native", route.name);
  };
  return { onReady: capture, onStateChange: capture };
}
