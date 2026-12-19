# @analyticsdrop/react-native

Screen-journey analytics for React Native — the [AnalyticsDrop iOS SDK](https://github.com/FlywheelStudio/analyticsdrop-sdk-ios)
behavior and wire format, on RN.

## Install

```bash
npm install @analyticsdrop/react-native
# recommended for persistence across launches (optional):
npm install @react-native-async-storage/async-storage
```

If AsyncStorage isn't installed the SDK falls back to in-memory storage (events
still upload; the anonymous id just won't survive a cold start).

## Usage

```ts
import { AnalyticsDrop } from "@analyticsdrop/react-native";

// App entry, as early as possible:
AnalyticsDrop.start("ad_test_…", { endpoint: "http://localhost:3100", debug: true });

AnalyticsDrop.identify("cust_123");
AnalyticsDrop.setUserProperties({ plan: "pro", cohort: "beta" });
AnalyticsDrop.track("purchase", { value: 9.99, plan: "pro" });
```

### Automatic screen capture (React Navigation)

```tsx
import { NavigationContainer, useNavigationContainerRef } from "@react-navigation/native";
import { createNavigationTracker } from "@analyticsdrop/react-native";

function App() {
  const navigationRef = useNavigationContainerRef();
  const tracker = createNavigationTracker(navigationRef);
  return (
    <NavigationContainer
      ref={navigationRef}
      onReady={tracker.onReady}
      onStateChange={tracker.onStateChange}
    >
      {/* … */}
    </NavigationContainer>
  );
}
```

The active route name becomes the screen id (analogous to a UIKit controller
class name on iOS).

### Manual naming

```tsx
import { useAnalyticsDropScreen, AnalyticsDrop } from "@analyticsdrop/react-native";

function Checkout() {
  useAnalyticsDropScreen("Checkout"); // emits a `manual` screen view on mount
  // …
}

// or imperatively:
AnalyticsDrop.setScreenName("Checkout");
```

## API

| Method | Description |
|--------|-------------|
| `AnalyticsDrop.start(apiKey, options)` | Initialize. `options`: `endpoint` (required, your ingest base URL), `debug`, `environment`, `flushThreshold`, `flushInterval`, `sessionGrace`, `debounceInterval`, `storage`. |
| `AnalyticsDrop.identify(userId)` | Link an external user id. |
| `AnalyticsDrop.reset()` | Forget the current user. Call it on logout and after account deletion: clears the user id and user properties, switches to a new anonymous id, and starts a new session. |
| `AnalyticsDrop.track(name, properties?)` | Manual event; properties are string/number/boolean. |
| `AnalyticsDrop.setUserProperties(traits)` | Attach custom user traits (e.g. `{ plan: "pro" }`); merged into user metadata and filterable in the dashboard. |
| `AnalyticsDrop.setInternal(flag)` | Mark this device as a team or test device (`true`) or count it again (`false`). Survives relaunch and `reset()`. |
| `AnalyticsDrop.setEnabled(flag)` / `AnalyticsDrop.isEnabled` | Turn collection off (`false`: stops events, discards pending ones, ends the session) or on again. Stored on the device; survives relaunch and `reset()`. |
| `AnalyticsDrop.setScreenName(name)` | Manual screen view. |
| `createNavigationTracker(ref)` | `{ onReady, onStateChange }` for `NavigationContainer`. |
| `useAnalyticsDropScreen(name)` | Hook: manual screen view on mount. |
| `AnalyticsDrop.startForTesting()` · `.capturedEvents` · `.resetForTesting()` | Test mode for your unit tests (see below). |

Sessions, batching (20 events / 30 s / on background), crash recovery, and the
`POST /v1/events` transport are handled by `@analyticsdrop/core`, identical to iOS.

## Testing your integration

Test mode lets your app's unit tests assert its own analytics calls. The SDK keeps events in memory
and sends nothing; it writes nothing to storage.

```ts
import { AnalyticsDrop } from "@analyticsdrop/react-native";

beforeEach(() => AnalyticsDrop.startForTesting());
afterEach(() => AnalyticsDrop.resetForTesting());

test("install is attributed once", () => {
  handleLaunch(); // your code calls AnalyticsDrop.track("install_attributed", …)
  handleLaunch();
  const tracked = AnalyticsDrop.capturedEvents.filter((e) => e.name === "install_attributed");
  expect(tracked).toHaveLength(1);
});
```

- `capturedEvents` is a list of `CapturedEvent`: `type`, `name`, `properties`, `userProperties`,
  `userId`, `anonymousId`, `sessionId`, `seq`, `ts` (the wire format's names).
- The first event opens a session, so the list starts with a `session_start`; `reset()` adds a
  `session_end` and a new `session_start`. Filter on `type` when you only care about `track`.
- Test mode lasts for the process: a later `start()` does nothing. A second `startForTesting()`
  clears the state, the same as `resetForTesting()`.

## License

MIT — see [LICENSE](./LICENSE).

---

AnalyticsDrop is a product of [Flywheel Studio](https://flywheel.so).

## Keep your own devices out of the numbers

Development builds are left out automatically: the SDK sends `environment: "debug"` with every
event from a development build (`__DEV__`) or a Jest run, and AnalyticsDrop leaves those devices out of every report. Their events are
still sent and kept.

Mark a team phone or test device by hand:

```ts
AnalyticsDrop.setInternal(true);  // this device is a team or test device
AnalyticsDrop.setInternal(false); // count it again
```

The flag belongs to the device. It survives a relaunch and `reset()`. JS cannot detect a TestFlight build: pass `environment: "testflight"` to `start()` in a beta build.
