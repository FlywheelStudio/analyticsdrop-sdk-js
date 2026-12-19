"use strict";
// Test mode (D72, #77): an app's unit tests read back what it emitted. Nothing is sent or stored.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AnalyticsDropCore, createTestClient } = require("../dist/index.js");
const { makePlatform, wait } = require("../testkit.js");

/** Replace `fetch` for one test and count its calls. */
function stubFetch(t) {
  const calls = [];
  const saved = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    calls.push(args);
    return new Response("{}", { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = saved;
  });
  return calls;
}

/** A storage that records every write, so a test can assert there were none. */
function recordingPlatform() {
  const kit = makePlatform();
  const writes = [];
  const { storage } = kit.platform;
  kit.platform.storage = {
    getItem: (k) => storage.getItem(k),
    setItem: (k, v) => {
      writes.push(["set", k]);
      storage.setItem(k, v);
    },
    removeItem: (k) => {
      writes.push(["remove", k]);
      storage.removeItem(k);
    },
  };
  return { ...kit, writes };
}

test("captured events match the calls, in order, with the wire field names", () => {
  const c = createTestClient();
  c.setUserProperties({ plan: "pro" });
  c.identify("cust_1");
  c.track("purchase", { value: 9.99, sku: "a" });
  c.setScreenName("Paywall");

  const events = c.capturedEvents;
  assert.deepEqual(
    events.map((e) => e.type),
    ["session_start", "identify", "track", "screen_view"],
  );
  const track = events[2];
  assert.equal(track.name, "purchase");
  assert.deepEqual(track.properties, { value: 9.99, sku: "a" });
  assert.deepEqual(track.userProperties, { plan: "pro" });
  assert.equal(track.userId, "cust_1");
  assert.equal(track.seq, 3);
  assert.equal(typeof track.anonymousId, "string");
  assert.ok(track.anonymousId.length > 0);
  assert.equal(events[3].name, "Paywall");
  assert.equal(new Set(events.map((e) => e.sessionId)).size, 1);
});

test("reset re-applies nothing by itself: no user id, no user properties, a new anonymous id", () => {
  const c = createTestClient();
  c.setUserProperties({ plan: "pro" });
  c.identify("cust_1");
  c.track("before");
  const before = c.capturedEvents.find((e) => e.name === "before");

  c.reset();
  c.track("after");

  const events = c.capturedEvents;
  assert.deepEqual(
    events.map((e) => e.type),
    ["session_start", "identify", "track", "session_end", "session_start", "track"],
  );
  const after = events.find((e) => e.name === "after");
  assert.equal(after.userId, undefined);
  assert.equal(after.userProperties, undefined);
  assert.notEqual(after.anonymousId, before.anonymousId);
  assert.notEqual(after.sessionId, before.sessionId);
});

test("no network call is made, even past the flush threshold and interval", async (t) => {
  const calls = stubFetch(t);
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const c = createTestClient();
  for (let i = 0; i < 50; i += 1) c.track(`e${i}`);
  t.mock.timers.tick(120_000);
  await Promise.resolve();
  assert.equal(calls.length, 0);
  assert.equal(c.capturedEvents.filter((e) => e.type === "track").length, 50);
});

test("start() after startForTesting() does nothing: no storage, no lifecycle, no network", async (t) => {
  const calls = stubFetch(t);
  const kit = recordingPlatform();
  let lifecycleStarted = false;
  kit.platform.lifecycle.start = () => {
    lifecycleStarted = true;
  };
  const c = createTestClient();
  await c.start("k", kit.platform, { endpoint: "http://127.0.0.1:9", flushThreshold: 1 });
  c.identify("u");
  c.track("x");
  await wait(20);
  assert.equal(lifecycleStarted, false);
  assert.deepEqual(kit.writes, []);
  assert.equal(calls.length, 0);
  assert.deepEqual(
    c.capturedEvents.map((e) => e.type),
    ["session_start", "identify", "track"],
  );
});

test("startForTesting() after start() stops the live client and captures from then on", async (t) => {
  const calls = stubFetch(t);
  const kit = recordingPlatform();
  let lifecycleStopped = false;
  kit.platform.lifecycle.stop = () => {
    lifecycleStopped = true;
  };
  const c = new AnalyticsDropCore();
  await c.start("k", kit.platform, { endpoint: "http://127.0.0.1:9", flushThreshold: 1000 });
  const writesBefore = kit.writes.length;

  c.startForTesting();
  c.setUserProperties({ plan: "pro" });
  c.setInternal(true);
  c.identify("u");
  c.reset();
  c.track("x");
  await wait(700); // past the queue's persist debounce

  assert.equal(lifecycleStopped, true);
  assert.equal(c.isTestMode, true);
  assert.deepEqual(kit.writes.slice(writesBefore), [], "test mode wrote to storage");
  assert.equal(calls.length, 0);
  assert.ok(c.capturedEvents.some((e) => e.name === "x"));
  c.stop();
});

test("startForTesting() while start() is still awaiting storage wins", async (t) => {
  stubFetch(t);
  const kit = recordingPlatform();
  let release;
  const gate = new Promise((r) => (release = r));
  const { getItem } = kit.platform.storage;
  kit.platform.storage.getItem = async (k) => {
    await gate;
    return getItem(k);
  };
  let lifecycleStarted = false;
  kit.platform.lifecycle.start = () => {
    lifecycleStarted = true;
  };
  const c = new AnalyticsDropCore();
  const starting = c.start("k", kit.platform, { endpoint: "http://127.0.0.1:9" });
  c.startForTesting();
  release();
  await starting;
  c.track("x");
  assert.equal(lifecycleStarted, false);
  assert.deepEqual(
    c.capturedEvents.map((e) => e.type),
    ["session_start", "track"],
  );
  c.stop();
});

test("resetForTesting() clears events and state and stays in test mode", () => {
  const c = createTestClient();
  c.identify("u");
  c.setUserProperties({ plan: "pro" });
  c.setInternal(true);
  c.track("x");
  const anon = c.capturedEvents[0].anonymousId;

  c.resetForTesting();
  assert.deepEqual(c.capturedEvents, []);
  assert.equal(c.isTestMode, true);

  c.track("y");
  const [start, y] = c.capturedEvents;
  assert.equal(start.type, "session_start");
  assert.equal(start.seq, 1);
  assert.equal(y.userId, undefined);
  assert.equal(y.userProperties, undefined);
  assert.notEqual(y.anonymousId, anon);
});

test("a second startForTesting() starts clean, like resetForTesting()", () => {
  const c = createTestClient();
  c.track("x");
  c.startForTesting();
  assert.deepEqual(c.capturedEvents, []);
});

test("capturedEvents returns copies; a caller cannot change what was captured", () => {
  const c = createTestClient();
  const props = { a: 1 };
  c.track("x", props);
  props.a = 2;
  c.capturedEvents[1].properties.a = 3;
  assert.deepEqual(c.capturedEvents[1].properties, { a: 1 });
});

test("outside test mode capturedEvents is empty and resetForTesting does nothing", () => {
  const c = new AnalyticsDropCore();
  c.resetForTesting();
  assert.deepEqual(c.capturedEvents, []);
  assert.equal(c.isTestMode, false);
});

test("the install_attributed case: once across two simulated launches", () => {
  // The app keeps its own once-per-install flag; the SDK test mode lets it assert the result.
  const appDefaults = new Map();
  const c = createTestClient();
  const launch = () => {
    if (!appDefaults.has("attributed")) {
      c.track("install_attributed", { campaign: "c1" });
      appDefaults.set("attributed", true);
    }
    c.setUserProperties({ ads_campaign_id: "c1" });
  };
  launch();
  c.reset();
  launch();
  c.track("app_open");
  const tracked = c.capturedEvents.filter((e) => e.name === "install_attributed");
  assert.equal(tracked.length, 1);
  // setUserProperties is re-applied after reset by the app, not by the SDK.
  assert.deepEqual(c.capturedEvents.at(-1).userProperties, { ads_campaign_id: "c1" });
});
