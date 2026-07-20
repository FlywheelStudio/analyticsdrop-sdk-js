"use strict";
// End-to-end smoke test: drive AnalyticsDropCore through a real session against a mock
// ingest server and assert the wire payload matches the iOS backend contract.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AnalyticsDropCore } = require("../dist/index.js");
const { makePlatform, startServer, wait } = require("../testkit.js");

test("full session produces a spec-compliant batch", async () => {
  const { server, port, requests } = await startServer();
  const { platform, store, fire } = makePlatform();
  const core = new AnalyticsDropCore();

  await core.start("ad_test_key", platform, {
    endpoint: `http://127.0.0.1:${port}`,
    flushThreshold: 100, // don't auto-flush; we flush manually via background
    flushInterval: 1_000_000,
    sessionGrace: 1_000_000,
    debounceInterval: 300,
  });

  // start() -> handleForeground() -> session_start (seq 1)
  core.captureScreen("Home", "web", "Home"); // seq 2
  core.captureScreen("Home", "web", "Home"); // debounced (dropped)
  core.identify("cust_1"); // seq 3 (sets userId)
  core.track("purchase", { value: 9.99, plan: "pro" }); // seq 4
  core.setScreenName("Checkout"); // seq 5 (manual)

  fire().onBackground(); // triggers a flush
  await wait(150);

  assert.equal(requests.length, 1, "exactly one batch uploaded");
  const req = requests[0];
  assert.equal(req.headers["x-analyticsdrop-key"], "ad_test_key");
  assert.equal(req.headers["content-type"], "application/json");
  assert.equal(req.url, "/v1/events");

  const events = req.body.batch;
  assert.equal(events.length, 5, "second identical Home was debounced out");

  assert.deepEqual(
    events.map((e) => e.type),
    ["session_start", "screen_view", "identify", "track", "screen_view"],
  );
  assert.deepEqual(events.map((e) => e.seq), [1, 2, 3, 4, 5]);

  // all events share one session + anonymous id
  const sids = new Set(events.map((e) => e.sessionId));
  assert.equal(sids.size, 1);
  assert.match(events[0].anonymousId, /^[0-9a-f-]{36}$/);

  // screen view before identify() omits userId (matches iOS nil-omission)
  assert.equal("userId" in events[1], false);
  assert.equal(events[1].screen.fingerprint, "Home");
  assert.equal(events[1].screen.kind, "web");

  // identify + subsequent events carry the external user id
  assert.equal(events[2].userId, "cust_1");
  assert.equal(events[3].userId, "cust_1");
  assert.equal(events[3].event.name, "purchase");
  assert.equal(events[3].event.properties.value, 9.99);

  assert.equal(events[4].screen.kind, "manual");
  assert.equal(events[4].screen.fingerprint, "Checkout");

  // context propagated from the platform
  assert.equal(events[0].context.sdk, "analyticsdrop-test/0.1.0");

  // anonymous id persisted for reuse across launches
  assert.equal(store.get("analyticsdrop.anonymousId"), events[0].anonymousId);

  core.stop();
  server.close();
});

test("crash-recovery resends persisted events on start", async () => {
  const { server, port, requests } = await startServer();
  const store = new Map();
  // simulate a prior run that crashed before flushing
  store.set(
    "analyticsdrop.queue",
    JSON.stringify([
      {
        type: "screen_view",
        eventId: "e1",
        anonymousId: "anon-prior",
        sessionId: "s-prior",
        seq: 1,
        ts: "2026-01-01T00:00:00.000Z",
        screen: { fingerprint: "Recovered", kind: "web" },
        context: { appVersion: "1", build: "1", os: "test", device: "node", sdk: "t" },
      },
    ]),
  );
  const { platform } = makePlatform(store);
  const core = new AnalyticsDropCore();

  await core.start("ad_test_key", platform, {
    endpoint: `http://127.0.0.1:${port}`,
    flushInterval: 1_000_000,
    sessionGrace: 1_000_000,
  });
  await wait(150);

  const recovered = requests.find((r) =>
    r.body.batch.some((e) => e.screen && e.screen.fingerprint === "Recovered"),
  );
  assert.ok(recovered, "persisted events from the prior run were resent");
  // The prior run's events are cleared; only the new session's events may remain persisted.
  const persistedRaw = store.get("analyticsdrop.queue");
  const stillHasRecovered = persistedRaw
    ? JSON.parse(persistedRaw).some((e) => e.screen && e.screen.fingerprint === "Recovered")
    : false;
  assert.equal(stillHasRecovered, false, "prior-run events removed from the persisted queue");

  core.stop();
  server.close();
});
