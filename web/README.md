# @analyticsdrop/web

Screen-journey analytics for the web — the [AnalyticsDrop iOS SDK](https://github.com/FlywheelStudio/analyticsdrop-sdk-ios)
behavior and wire format, in the browser. Automatic route capture works with
Next.js, React Router, or any History-based SPA, with **zero router integration**.

## Option A — npm module (Next.js, Vite, etc.)

```ts
import { AnalyticsDrop } from "@analyticsdrop/web";

AnalyticsDrop.start("ad_test_…", { endpoint: "https://ingest.example.com" });
AnalyticsDrop.identify("cust_123");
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
["start","identify","track","page","setScreenName"].forEach(function(m){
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
| `AnalyticsDrop.start(apiKey, options?)` | Initialize. `options`: `endpoint`, `debug`, `autoTrackRoutes` (default `true`), plus core tunables. |
| `AnalyticsDrop.identify(userId)` | Link an external user id. |
| `AnalyticsDrop.track(name, properties?)` | Manual event; properties are string/number/boolean. |
| `AnalyticsDrop.page(pathname?)` | Manually record a page view (virtual pages, modal steps). |
| `AnalyticsDrop.setScreenName(name)` | Manual screen view with an exact name. |
| `AnalyticsDrop.stop()` | Stop auto route tracking and timers. |

The final flush on tab-hide uses `fetch(..., { keepalive: true })` so events aren't
lost on navigation away. Sessions, batching, crash recovery and the transport are
handled by `@analyticsdrop/core`, identical to iOS.

## License

MIT — see [LICENSE](./LICENSE).

---

AnalyticsDrop is a product of [Flywheel Studio](https://flywheel.so).
