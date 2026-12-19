# @analyticsdrop/web

Screen-journey analytics for the web — the [AnalyticsDrop iOS SDK](https://github.com/FlywheelStudio/analyticsdrop-sdk-ios)
behavior and wire format, in the browser. Automatic route capture works with
Next.js, React Router, or any History-based SPA, with **zero router integration**.

## Option A — npm module (Next.js, Vite, etc.)

```ts
import { AnalyticsDrop } from "@analyticsdrop/web";

AnalyticsDrop.start("ad_test_…", { endpoint: "https://ingest.example.com" });
AnalyticsDrop.identify("cust_123");
AnalyticsDrop.setUserProperties({ plan: "pro", cohort: "beta" });
AnalyticsDrop.track("purchase", { value: 9.99, plan: "pro" });
```

Screen views are captured automatically on every route/URL change (`pushState`,
`replaceState`, `popstate`, `hashchange`). Dynamic segments are collapsed
(`/orders/42` → `/orders/:id`) so each route has one stable fingerprint.

### Next.js

Call `start` once in the root layout/`_app` (client side):

```tsx
"use client";
import { useEffect } from "react";
import { AnalyticsDrop } from "@analyticsdrop/web";

export function AnalyticsDropInit() {
  useEffect(() => {
    AnalyticsDrop.start("ad_test_…", { endpoint: "https://ingest.example.com" });
  }, []);
  return null;
}
```

Because capture hooks the History API, both the Pages and App routers are tracked
automatically — no per-route wiring.

## Option B — drop-in `<script>` snippet

Build the bundle (`npm run build:web-snippet` → `dist/analyticsdrop.js`) and host it,
then add the loader. The tiny inline stub queues any calls made before the async
script finishes loading:

```html
<!-- 1. loader stub: buffers early calls -->
<script>
!function(w){w.AnalyticsDrop=w.AnalyticsDrop||{q:[]};
["start","identify","reset","track","setUserProperties","setInternal","setEnabled","page","setScreenName"].forEach(function(m){
  w.AnalyticsDrop[m]=w.AnalyticsDrop[m]||function(){(w.AnalyticsDrop.q=w.AnalyticsDrop.q||[]).push([m,[].slice.call(arguments)])};
});}(window);
</script>

<!-- 2. the SDK -->
<script async src="/analyticsdrop.js"></script>

<!-- 3. use it immediately -->
<script>
  AnalyticsDrop.start("ad_test_…", { endpoint: "https://ingest.example.com" });
  AnalyticsDrop.identify("cust_123");
</script>
```

In Next.js you can load the bundle with `next/script` (`strategy="afterInteractive"`)
and keep the loader stub in your document `<head>`.

## API

| Method | Description |
|--------|-------------|
| `AnalyticsDrop.start(apiKey, options)` | Initialize. `options`: `endpoint` (required, your ingest base URL), `debug`, `environment`, `autoTrackRoutes` (default `true`), plus core tunables. |
| `AnalyticsDrop.identify(userId)` | Link an external user id. |
| `AnalyticsDrop.reset()` | Forget the current user. Call it on logout and after account deletion: clears the user id and user properties, switches to a new anonymous id, and starts a new session. |
| `AnalyticsDrop.track(name, properties?)` | Manual event; properties are string/number/boolean. |
| `AnalyticsDrop.setUserProperties(traits)` | Attach custom user traits (e.g. `{ plan: "pro" }`); merged into user metadata and filterable in the dashboard. |
| `AnalyticsDrop.setInternal(flag)` | Mark this device as a team or test device (`true`) or count it again (`false`). Survives relaunch and `reset()`. |
| `AnalyticsDrop.setEnabled(flag)` / `AnalyticsDrop.isEnabled` | Turn collection off (`false`: stops events, discards pending ones, ends the session) or on again. Stored on the device; survives relaunch and `reset()`. |
| `AnalyticsDrop.page(pathname?)` | Manually record a page view (virtual pages, modal steps). |
| `AnalyticsDrop.setScreenName(name)` | Manual screen view with an exact name. |
| `AnalyticsDrop.stop()` | Stop auto route tracking and timers. |
| `AnalyticsDrop.startForTesting()` · `.capturedEvents` · `.resetForTesting()` | Test mode for your unit tests (see below). |

The final flush on tab-hide uses `fetch(..., { keepalive: true })` so events aren't
lost on navigation away. Sessions, batching, crash recovery and the transport are
handled by `@analyticsdrop/core`, identical to iOS.

## Testing your integration

Test mode lets your app's unit tests assert its own analytics calls. The SDK keeps events in memory
and sends nothing; it writes nothing to storage.

```ts
import { AnalyticsDrop } from "@analyticsdrop/web";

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
- In test mode route tracking and thumbnails are off; `AnalyticsDrop.page()` still records a
  screen view.

## License

MIT — see [LICENSE](./LICENSE).

---

AnalyticsDrop is a product of [Flywheel Studio](https://flywheel.so).

## Keep your own devices out of the numbers

Development builds are left out automatically: the SDK sends `environment: "debug"` with every
event from `localhost`, `127.0.0.1` or a `.local` host, and AnalyticsDrop leaves those devices out of every report. Their events are
still sent and kept.

Mark a team phone or test device by hand:

```ts
AnalyticsDrop.setInternal(true);  // this device is a team or test device
AnalyticsDrop.setInternal(false); // count it again
```

The flag belongs to the device. It survives a relaunch and `reset()`. For a staging site, pass `environment: "debug"` to `start()`.
