# @analyticsdrop/core

Platform-agnostic core shared by the AnalyticsDrop cross-platform SDKs. A faithful port
of the [AnalyticsDrop iOS SDK](https://github.com/FlywheelStudio/analyticsdrop-sdk-ios)
internals: wire format, sessions, event batching, identity, and transport.

You normally don't depend on this directly — use `@analyticsdrop/react-native` or
`@analyticsdrop/web`. Depend on it only when writing a **new platform adapter**.

## What the core owns

| Concern | File | Behavior (identical to iOS) |
|---------|------|------------------------------|
| Orchestration | `core.ts` | Session begin/end, `seq`, emit, flush |
| Sessions | `core.ts` | Begin on foreground; end after a 30 s background grace |
| Batching | `core.ts` / `queue.ts` | Flush at 20 events, every 30 s, and on background |
| Debounce | `core.ts` | Drop identical fingerprint within 300 ms |
| Identity | `identity.ts` | Persisted anonymous id + in-memory external user id |
| Crash recovery | `queue.ts` | Persist unsent events; resend on next launch |
| Transport | `transport.ts` | `POST {endpoint}/v1/events`, `X-AnalyticsDrop-Key`, 2 retries (1 s/2 s) |
| Wire format | `wire.ts` | See below |

## Wire format

```jsonc
{
  "batch": [
    {
      "type": "screen_view",        // | track | identify | session_start | session_end
      "eventId": "uuid",
      "anonymousId": "uuid",
      "userId": "cust_123",          // omitted until identify() is called
      "sessionId": "uuid",
      "seq": 2,                       // 1-based, resets each session
      "ts": "2026-07-14T14:15:00.000Z",
      "screen": {                     // present for screen_view only
        "fingerprint": "Home",
        "kind": "web",                // uikit|swiftui|flutter|react-native|web|manual
        "name": "Home"
      },
      "event": {                      // present for track only
        "name": "purchase",
        "properties": { "value": 9.99 }
      },
      "context": {                    // device/app snapshot; extra fields are best-effort
        "appVersion": "1.4.2", "build": "88", "os": "iOS", "osVersion": "17.5",
        "device": "iPhone16,2", "deviceType": "phone", "manufacturer": "Apple",
        "language": "en", "locale": "en-US", "timezone": "America/New_York",
        "sdk": "analyticsdrop-web/0.3.0",
        "environment": "production"   // D60; "internal": true|false after setInternal()
      },
      "userProperties": { "plan": "pro" } // custom traits from setUserProperties(); omitted if none
    }
  ]
}
```

Optional fields (`userId`, `screen`, `event`, `thumbnailPng`, `name`, `properties`,
the extra `context` device fields, `userProperties`) are omitted when absent —
`JSON.stringify` drops `undefined`, matching iOS's nil omission. The backend folds
`context` + `userProperties` into a per-user metadata bag (device context wins on
key collision).

## Writing a platform adapter

Implement `AnalyticsDropPlatform` and hand it to `AnalyticsDropCore.start`:

```ts
import { AnalyticsDropCore, type AnalyticsDropPlatform } from "@analyticsdrop/core";

const platform: AnalyticsDropPlatform = {
  storage,          // { getItem, setItem, removeItem } — sync or async
  lifecycle,        // { start({ onForeground, onBackground }) }
  deviceContext,    // () => WireContext (may be async)
};

const core = new AnalyticsDropCore();
await core.start("ad_test_…", platform, { endpoint: "https://…" });

// then drive it:
core.identify("cust_123");
core.setUserProperties({ plan: "pro" });   // custom user traits -> user metadata
core.track("purchase", { value: 9.99 });
core.captureScreen("Home", "web", "Home"); // debounced screen view
core.setScreenName("Checkout");            // manual screen view
core.reset();                              // logout / account deletion: new anon id, no user
```

The adapter supplies only what's platform-specific (persistence, app-lifecycle
signals, device context, and — outside the core — how screens are detected).
Everything else is shared, so every SDK behaves the same.

## Test mode

`createTestClient()` returns an `AnalyticsDropCore` already in test mode (D72): it sends nothing,
writes nothing, and keeps the events in `client.capturedEvents`. `startForTesting()` and
`resetForTesting()` are methods on any `AnalyticsDropCore`. Apps on the web or React Native SDK use
`AnalyticsDrop.startForTesting()` on the facade instead.

## Test

```bash
cd SDK
npm test   # builds, then runs the core suite against a mock ingest server
```

## License

MIT — see [LICENSE](./LICENSE).

---

AnalyticsDrop is a product of [Flywheel Studio](https://flywheel.so).
