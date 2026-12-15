"use strict";
// setUserProperties: attached to subsequent events, shallow-merged, and device context passthrough.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AnalyticsDropCore } = require("../dist/index.js");
const { makePlatform, startServer, wait, allEvents } = require("../testkit.js");

test("user properties attach to subsequent events and merge", async () => {
  const { server, port, requests } = await startServer();
  const { fire, platform } = makePlatform();
  const core = new AnalyticsDropCore();

  await core.start("k", platform, {
    endpoint: `http://127.0.0.1:${port}`,
    flushThreshold: 100,
    flushInterval: 1_000_000,
    sessionGrace: 1_000_000,
  });

  core.captureScreen("Home", "web"); // before any properties are set
  core.setUserProperties({ plan: "free", cohort: "beta" });
  core.captureScreen("Paywall", "web");
  core.setUserProperties({ plan: "pro" }); // overwrites plan, keeps cohort
  core.captureScreen("Checkout", "web");

  fire().onBackground();
  await wait(150);

  const byFp = {};
  for (const e of allEvents(requests)) {
    if (e.type === "screen_view") byFp[e.screen.fingerprint] = e.userProperties;
  }
  assert.equal(byFp.Home, undefined, "events before setUserProperties carry none");
  assert.deepEqual(byFp.Paywall, { plan: "free", cohort: "beta" });
  assert.deepEqual(byFp.Checkout, { plan: "pro", cohort: "beta" }, "shallow-merged, latest wins");

  core.stop();
  server.close();
});

test("device context passes through unchanged on every event", async () => {
  const { server, port, requests } = await startServer();
  const store = new Map();
  const { fire, platform } = makePlatform(store);
  // Enrich the platform's context with the new optional fields.
  platform.deviceContext = () => ({
    appVersion: "1.4.2",
    build: "88",
    os: "iOS",
    device: "iPhone16,2",
    deviceType: "phone",
    language: "en",
    sdk: "analyticsdrop-test/0.1.0",
  });
  const core = new AnalyticsDropCore();

  await core.start("k", platform, {
    endpoint: `http://127.0.0.1:${port}`,
    flushThreshold: 100,
    flushInterval: 1_000_000,
    sessionGrace: 1_000_000,
  });
  core.captureScreen("Home", "web");
  fire().onBackground();
  await wait(150);

  const events = allEvents(requests);
  assert.ok(events.length >= 2);
  for (const e of events) {
    assert.equal(e.context.deviceType, "phone");
    assert.equal(e.context.language, "en");
    assert.equal(e.context.appVersion, "1.4.2");
  }

  core.stop();
  server.close();
});

// D40 / #79: one rule across SDKs — user properties persist until reset().
test("user properties survive a relaunch, a pre-start call is kept, and reset() clears them", async () => {
  const { server, port, requests } = await startServer();
  const store = new Map();
  const opts = {
    endpoint: `http://127.0.0.1:${port}`,
    flushThreshold: 100,
    flushInterval: 1_000_000,
    sessionGrace: 1_000_000,
  };

  // Launch 1: set before start (kept), then after.
  const first = makePlatform(store);
  const a = new AnalyticsDropCore();
  a.setUserProperties({ campaign: "c1" });
  await a.start("k", first.platform, opts);
  a.setUserProperties({ plan: "pro" });
  a.stop();
  await wait(20);

  // Launch 2: a fresh core on the same storage carries both traits with no new call.
  const second = makePlatform(store);
  const b = new AnalyticsDropCore();
  await b.start("k", second.platform, opts);
  b.captureScreen("Relaunched", "web");
  b.reset();
  await wait(20);
  b.captureScreen("AfterReset", "web");
  second.fire().onBackground();
  await wait(150);

  const byFp = {};
  for (const e of allEvents(requests)) {
    if (e.type === "screen_view") byFp[e.screen.fingerprint] = e.userProperties;
  }
  assert.deepEqual(byFp.Relaunched, { campaign: "c1", plan: "pro" }, "relaunch keeps traits");
  assert.equal(byFp.AfterReset, undefined, "reset() clears them");
  b.stop();

  // Launch 3: still cleared after reset.
  const third = makePlatform(store);
  const c = new AnalyticsDropCore();
  await c.start("k", third.platform, opts);
  c.captureScreen("Third", "web");
  third.fire().onBackground();
  await wait(150);
  const last = allEvents(requests).filter((e) => e.type === "screen_view" && e.screen.fingerprint === "Third");
  assert.equal(last[0].userProperties, undefined, "reset survives relaunch");
  c.stop();
  server.close();
});
