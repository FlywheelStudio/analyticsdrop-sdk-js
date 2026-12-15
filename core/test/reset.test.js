"use strict";
// reset(): forget the current user on logout / account deletion.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AnalyticsDropCore } = require("../dist/index.js");
const { makePlatform, startServer, wait, allEvents } = require("../testkit.js");

const ANON_KEY = "analyticsdrop.anonymousId";

async function started(t, opts = {}) {
  const { server, port, requests } = await startServer();
  const kit = makePlatform(opts.store);
  const core = new AnalyticsDropCore();
  // Clean up even when an assertion fails; an open server would keep the run alive.
  t.after(() => {
    core.stop();
    server.close();
  });
  await core.start("k", kit.platform, {
    endpoint: `http://127.0.0.1:${port}`,
    flushThreshold: 1000,
    flushInterval: 1_000_000,
    sessionGrace: 1_000_000,
  });
  const flush = async () => {
    kit.fire().onBackground(); // background flushes
    await wait(150);
    kit.fire().onForeground();
  };
  return { core, server, requests, flush, ...kit };
}

test("reset ends the session under the old identity and starts a new one under a new anon id", async (t) => {
  const { core, server, requests, flush, store } = await started(t);
  core.identify("cust_1");
  core.setUserProperties({ plan: "pro" });
  core.track("before");
  const oldAnon = store.get(ANON_KEY);

  core.reset();
  core.track("after");
  await flush();

  const events = allEvents(requests);
  const before = events.find((e) => e.event && e.event.name === "before");
  const after = events.find((e) => e.event && e.event.name === "after");
  const end = events.find((e) => e.type === "session_end");
  const starts = events.filter((e) => e.type === "session_start");

  // queued events keep the identity they were emitted with
  assert.equal(before.anonymousId, oldAnon);
  assert.equal(before.userId, "cust_1");
  assert.deepEqual(before.userProperties, { plan: "pro" });

  // the old session ends under the old ids
  assert.equal(end.anonymousId, oldAnon);
  assert.equal(end.userId, "cust_1");
  assert.equal(end.sessionId, before.sessionId);

  // the new session carries a new anon id, no user id, no traits
  assert.equal(starts.length, 2);
  assert.notEqual(after.anonymousId, oldAnon);
  assert.equal(after.userId, undefined);
  assert.equal(after.userProperties, undefined);
  assert.notEqual(after.sessionId, before.sessionId);
  assert.equal(starts[1].sessionId, after.sessionId);
  assert.equal(starts[1].seq, 1);

  // the new anon id is persisted
  assert.equal(store.get(ANON_KEY), after.anonymousId);

});

test("the rotated anon id survives a relaunch", async (t) => {
  const store = new Map();
  const first = await started(t, { store });
  first.core.reset();
  const rotated = store.get(ANON_KEY);

  const second = await started(t, { store });
  second.core.track("relaunch");
  await second.flush();
  const ev = allEvents(second.requests).find((e) => e.event && e.event.name === "relaunch");
  assert.equal(ev.anonymousId, rotated);
});

test("reset while backgrounded waits for the foreground to begin a session", async (t) => {
  const { core, server, requests, fire } = await started(t);
  core.identify("cust_1");
  fire().onBackground();
  await wait(100);
  core.reset();
  fire().onForeground();
  core.track("after");
  fire().onBackground();
  await wait(150);

  const events = allEvents(requests);
  const ends = events.filter((e) => e.type === "session_end");
  const starts = events.filter((e) => e.type === "session_start");
  assert.equal(ends.length, 1, "one session_end, from reset");
  assert.equal(starts.length, 2, "the new session begins once, on foreground");
  const after = events.find((e) => e.event && e.event.name === "after");
  assert.equal(after.userId, undefined);
});

test("reset before start is a no-op", () => {
  const core = new AnalyticsDropCore();
  assert.doesNotThrow(() => core.reset());
});

test("a storage failure during reset still rotates the id for this run", async (t) => {
  const { core, server, requests, flush, platform, store } = await started(t);
  const oldAnon = store.get(ANON_KEY);
  platform.storage.setItem = () => {
    throw new Error("quota");
  };
  core.reset();
  core.track("after");
  await wait(10);
  platform.storage.setItem = (k, v) => store.set(k, v);
  await flush();
  const after = allEvents(requests).find((e) => e.event && e.event.name === "after");
  assert.notEqual(after.anonymousId, oldAnon);
});
