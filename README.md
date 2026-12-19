# AnalyticsDrop SDKs

Cross-platform ports of the [AnalyticsDrop iOS SDK](https://github.com/FlywheelStudio/analyticsdrop-sdk-ios):
one-line screen-journey analytics that batch and upload to `POST {endpoint}/v1/events`.

| SDK | Source | Platform | Package | In source (2026-12-18) | Released |
|-----|------|----------|---------|---|---|
| **Swift** | [analyticsdrop-sdk-ios](https://github.com/FlywheelStudio/analyticsdrop-sdk-ios) (own repo, SPM) | iOS (UIKit & SwiftUI) | Swift Package | 0.6.0 on `main` | tag `0.5.0` |
| **Flutter** | [`flutter/`](./flutter) (mirror: [analyticsdrop-sdk-flutter](https://github.com/FlywheelStudio/analyticsdrop-sdk-flutter)) | iOS & Android (Flutter) | `analyticsdrop` (Dart) | 0.3.0 | pub.dev 0.2.0 |
| **React Native** | [`react-native/`](./react-native) | iOS & Android (RN) | `@analyticsdrop/react-native` | 0.3.0 | npm 0.2.0 |
| **Web** | [`web/`](./web) | Browsers / Next.js / any SPA | `@analyticsdrop/web` | 0.3.0 | npm 0.2.0 |
| _shared core_ | [`core/`](./core) | — | `@analyticsdrop/core` | 0.3.0 | npm 0.2.0 |
| **Kotlin** | [`android/`](./android) | Native Android (Views, Fragments, Compose) | `dev.analyticsdrop:analyticsdrop-android` | 0.1.0 | not published |

Released versions stop at D60 (`setInternal`, build environment). Debug logging of each event and
the ingest report (D68) and test mode (D72) are in the source versions only.

Kotlin lacks `setInternal` (D60), debug logging and the ingest report (D68), test mode (D72),
`setExperiment` (D81) and `setEnabled` (D84), and it still defaults `endpoint` to a host that does
not resolve (D84). It gets them before its first release (D55).

All SDKs implement the **same behavior and wire format** as iOS. The only per-platform
difference is *how screens are auto-captured*:

| | iOS | Android | Flutter | React Native | Web |
|--|-----|---------|---------|--------------|-----|
| Screen capture | `viewDidAppear` swizzle + SwiftUI fingerprint | Activity/Fragment callbacks + `NavController` route | `NavigatorObserver` | React Navigation route | `history` / `popstate` route |
| Persistence | Keychain + Caches file | Files in `noBackupFilesDir` | `path_provider` files | AsyncStorage (or memory) | `localStorage` (or memory) |
| App lifecycle | `UIApplication` notifications | `ProcessLifecycleOwner` | `WidgetsBindingObserver` | `AppState` | Page Visibility API |

## Shared contract (identical everywhere)

- **Public API:** `start(apiKey, endpoint, …)` · `identify(userId)` · `reset()` · `track(event, properties)` ·
  `setUserProperties(traits)` · `setExperiment(key, variant)` · `setInternal(flag)` ·
  `setEnabled(flag)` · `isEnabled` · `setScreenName(name)` + automatic screen capture. Test mode:
  `startForTesting()` · `capturedEvents` · `resetForTesting()` (below).
- **Reset:** `reset()` ends the session under the old identity, clears the user id and user
  properties, rotates and persists a new anonymous id, then starts a new session. Call it on
  logout and after account deletion. Already-queued events keep their old ids.
- **Sessions:** begin on foreground; end after a 30 s background grace; per-session `seq` counter.
- **Batching:** flush at 20 events, every 30 s, and on background.
- **Screen-view debounce:** identical fingerprint within 300 ms is dropped.
- **Crash recovery:** unsent events are persisted and resent on next launch.
- **Transport:** `POST {endpoint}/v1/events`, header `X-AnalyticsDrop-Key`, 2 retries with 1 s/2 s backoff.
- **Wire format:** `{ batch: [{ type, eventId, anonymousId, userId?, sessionId, seq, ts, screen?, event?, context, userProperties? }] }`
  with event types `screen_view | track | identify | session_start | session_end`.
  Nil optionals are omitted (e.g. `userId` before `identify`).

- **Ingest response:** a 2xx body is `{ accepted, deduped, skipped?, reasons?, report? }`. `report`
  (D68) is optional: an older backend omits it. The SDK never depends on the body for delivery.

### Debug logging (`debug: true`)

Every SDK logs the same three things in debug mode, and nothing in production (D68):

- `event {json}` at emit: the event exactly as it will be sent, **without** `screen.thumbnailPng`.
- The HTTP status of each batch (`flushed …B (HTTP 200)`, `dropped batch (HTTP 4xx)`) and each
  retry.
- `ingest {"report": …}` when the 2xx body carries a `report`, with `skipped`/`reasons` when present.

Read the response body only in debug mode, and in its own try: a body that fails to read must
never turn a stored batch into a retry. Build the log strings only when `debug` is true. Do not
log recovered or spooled batches again. Never log screen text (none is captured) or thumbnails.

### Endpoint (required)

`endpoint` is the base URL of the ingest backend (for example `https://www.analyticsdrop.com`). It is
required in every released SDK; there is no hosted default (D84). Kotlin still has the old default
and drops it before its first release. Swift and Flutter make it a required
parameter. The JS SDKs log one `console.error` and collect nothing when `start()` gets no valid
http(s) `endpoint`; a later `start()` with one still works.

### Runtime opt-out (`setEnabled`, `isEnabled`)

Every SDK exposes `setEnabled(true | false)` and `isEnabled` (Swift #4, D84). Kotlin gets it before
its first release:

- **Off** stops all emission, discards every pending event (in memory and in storage: an opted-out
  user must not ship a backlog later) and ends the session without a `session_end`.
- **On** starts a new session. No restart is needed either way.
- The choice is stored per device and survives a relaunch; `reset()` does not clear it. Absent means
  enabled. A stored "off" holds from the first event of the next launch and drops that launch's
  backlog. A call before `start()` wins over the stored value.
- In test mode the switch lives in memory only.
- Not calling `start()` at all is still the strongest off.

### Team and test devices (`setInternal`, build environment)

Every SDK exposes `setInternal(true | false)` and detects the build environment (D60):

- `context.internal` — sent on every event after the app has called `setInternal` once. Absent
  means "no change". The flag belongs to the **device**: persist it next to the anonymous id, and
  `reset()` must not clear it.
- `context.environment` — `production`, `testflight` or `debug`, detected on every event. The
  backend marks a `debug` device internal unless the event also carries `internal: false`.
- Never drop or block events for an internal device. The backend decides what the reads count.

### Test mode (`startForTesting`, `capturedEvents`, `resetForTesting`)

Every SDK lets an app's unit tests assert its own analytics calls (D72, #77). The names are the
same in every SDK:

| | Swift | JS (web, React Native) | Flutter | Kotlin |
|--|--|--|--|--|
| Enter test mode | `AnalyticsDrop.startForTesting()` | `AnalyticsDrop.startForTesting()` | `AnalyticsDrop.startForTesting()` | before release (#115) |
| Read the events | `AnalyticsDrop.capturedEvents` → `[CapturedEvent]` | `AnalyticsDrop.capturedEvents` → `CapturedEvent[]` | `AnalyticsDrop.capturedEvents` → `List<CapturedEvent>` | before release |
| Clear | `AnalyticsDrop.resetForTesting()` | `AnalyticsDrop.resetForTesting()` | `AnalyticsDrop.resetForTesting()` | before release |
| Core only | — | `createTestClient()` from `@analyticsdrop/core` | — | — |

- **Nothing leaves the process.** No transport is created, no timer flushes, no lifecycle listener
  is added, and nothing is written to storage (Keychain, `UserDefaults`, files, `localStorage`,
  AsyncStorage). Identity, user properties, the internal flag and (Swift) `setEnabled` live in
  memory. The environment is `debug`.
- **`CapturedEvent`** has the wire names: `type`, `name`, `properties`, `userProperties`, `userId`,
  `anonymousId`, `sessionId`, `seq`, `ts`. `name` is the track name, or the screen name (else the
  fingerprint) for `screen_view`; `properties` are the track properties. Each read returns copies.
- **Sessions:** entering test mode emits nothing. The first event opens a session, so the list starts
  with `session_start`. The call script `setUserProperties`, `identify`, `track`, `reset`, `track`
  gives `session_start, identify, track, session_end, session_start, track` in every SDK, and the
  last `track` has no `userId`, no `userProperties` and a new `anonymousId`.
- **Mode rules:** test mode lasts for the process. `start()` after `startForTesting()` does
  nothing. `startForTesting()` after `start()` stops the live client (timers, lifecycle, transport)
  and drops its unsent in-memory events; what it already sent or wrote stays. A second
  `startForTesting()` clears the state, the same as `resetForTesting()`. `resetForTesting()` clears
  the captured events, identity, user properties, internal flag and session, stays in test mode,
  and does nothing outside test mode.

### User metadata (device context + custom traits)

Every event carries a `context` snapshot of the device/app — the SDK collects what each platform
exposes without extra dependencies (OS + version, device type/model, manufacturer, language,
locale, timezone, screen, app version, SDK version). The backend folds `context` into a per-user
**metadata** bag under reserved keys.

Developers can attach their own traits with `setUserProperties`:

```ts
AnalyticsDrop.setUserProperties({ plan: "pro", cohort: "beta", teamSize: 12 });
```

Traits are shallow-merged, carried on every subsequent event as `userProperties`, and merged into
the same user metadata bag (device context wins on key collision — prefer product-specific names).
The SDK persists the traits, so they survive a relaunch, until `reset()` clears them (D40).
Values must be `string | number | boolean`. The dashboard then uses them in segment rules (D61),
in the trait filters on `/journey` and `/screens`, and on a user's page (`/users`). No screen text is ever
collected — the privacy invariant is unaffected.

### Experiments (`setExperiment`)

Every SDK exposes `setExperiment(key, variant)` (D81). Call it once, when the user sees the variant;
the app's own flag system still decides who gets which one.

- It first sets the trait `exp_<key>` = variant (as `setUserProperties` would), then sends one
  `track` event named `$exposure` with properties `{ key, variant }`. So the exposure event and every
  later event carry the trait.
- `key`: 1–60 characters (the trait key cap is 64; `exp_` takes 4). `variant`: 1–64. Both: letters,
  digits, `_`, `-` and `.`. An invalid call sends nothing and sets nothing; debug mode logs it.
- Nothing new on the wire: a backend without D81 stores a plain track event and a plain trait.
- The backend keeps the **first** variant a user saw. A later, different variant makes the user a
  crossover, left out of the numbers.
- `exp_*` traits count toward the 50-trait cap. `reset()` clears them with the other traits.
- The parity test is the same script in every SDK: `SDK/core/test/experiment.test.js`,
  `SDK/flutter/test/experiment_test.dart`, and the Swift `ExperimentTests`.
- Versions with it: Swift 0.7.0, JS 0.4.0, Flutter 0.4.0. Kotlin before its first release.
  Older SDKs can set the trait `exp_<key>` with `setUserProperties`; the backend counts those users
  from the day the trait first arrived.

## Architecture

`@analyticsdrop/core` is a platform-agnostic TypeScript port of the iOS SDK internals
(sessions, batching, identity, queue, transport, wire format). `@analyticsdrop/react-native`
and `@analyticsdrop/web` are thin adapter layers that plug platform-specific storage,
app-lifecycle and screen-capture into the core. The Flutter SDK is a standalone Dart
port of the same design. The Android SDK is a Kotlin port: a pure Kotlin/JVM core
(`android/analyticsdrop-core`) and a thin Android layer (`android/analyticsdrop-android`), see
[`android/README.md`](./android/README.md) (D55).

## Developing the JS SDKs

This directory is an npm workspace (`core`, `react-native`, `web`).

```bash
npm install
npm run build          # tsc -b across all three packages
npm test               # builds, then runs the full test suite (node --test)
npm run build:web-snippet   # bundle the drop-in web <script> (dist/analyticsdrop.js)
```

### Tests

`npm test` (a `pretest` hook builds `dist/` first) runs, via Node's built-in
test runner:

- **core** — an end-to-end suite against a mock ingest server: full-session wire
  contract, crash recovery, session grace / `seq` reset, screen-view debounce,
  event-count auto-flush, transport retry/backoff, endpoint normalization,
  UUID validity, and test mode (no `fetch`, no storage write).
- **web** — pure-function tests for route normalization and name derivation.
- **react-native** — the storage adapter's memory fallback.

The Flutter package has its own `flutter test` suite (wire-format encoding). It is
not run by `npm test` and requires the Flutter toolchain.

> `.npmrc` sets `legacy-peer-deps=true` so the React Native peer deps
> (`react-native`, React Navigation) are not installed during development — the
> package type-checks against ambient shims and treats them as peers.

The Flutter package is developed here in [`flutter/`](./flutter) with the standard Flutter
toolchain (`flutter pub get`, `flutter test`, and `cd example && flutter run` for the auto-driving
demo harness). `scripts/publish-sdks.sh` snapshot-syncs it to the
[analyticsdrop-sdk-flutter](https://github.com/FlywheelStudio/analyticsdrop-sdk-flutter) mirror
(D18). Never edit the mirror.

## License

MIT — see [LICENSE](./LICENSE).

---

AnalyticsDrop is a product of [Flywheel Studio](https://flywheel.so).
