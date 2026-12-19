"use strict";
// D84: `endpoint` is required (the old default host did not exist), and setEnabled()/isEnabled
// match the Swift SDK: off stops emission, discards the backlog and persists; on starts a session.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AnalyticsDropCore, isValidEndpoint } = require("../dist/index.js");
const { makePlatform, startServer, wait, allEvents } = require("../testkit.js");

const opts = (port, extra = {}) => ({
  endpoint: `http://127.0.0.1:${port}`,
  flushThreshold: 100,
  flushInterval: 1_000_000,
  sessionGrace: 1_000_000,
  ...extra,
});

const ENABLED_KEY = "analyticsdrop.collectionEnabled";
const QUEUE_KEY = "analyticsdrop.queue";

function silenceErrors() {
  const original = console.error;
  const calls = [];
  console.error = (...args) => calls.push(args.join(" "));
  return { calls, restore: () => (console.error = original) };
}

test("isValidEndpoint accepts http(s) URLs only", () => {
  assert.equal(isValidEndpoint("https://www.analyticsdrop.com"), true);
  assert.equal(isValidEndpoint("http://localhost:3000"), true);
  assert.equal(isValidEndpoint(undefined), false);
  assert.equal(isValidEndpoint(""), false);
  assert.equal(isValidEndpoint("not a url"), false);
  assert.equal(isValidEndpoint("ftp://x"), false);
});

test("start() without an endpoint collects nothing, says so, and a later start() works", async () => {
  const { server, port, requests } = await startServer();
  const { platform, fire } = makePlatform();
  const core = new AnalyticsDropCore();
  const errors = silenceErrors();
  try {
    await core.start("k", platform, {});
    assert.equal(errors.calls.length, 1);
    assert.match(errors.calls[0], /needs an `endpoint`/);
  } finally {
    errors.restore();
  }
  core.track("lost");
  await core.start("k", platform, opts(port));
  core.track("kept");
  fire().onBackground();
  await wait(150);
  core.stop();
  server.close();
  const names = allEvents(requests).filter((e) => e.type === "track").map((e) => e.event.name);
  assert.deepEqual(names, ["kept"]);
});

test("setEnabled(false) stops emission, discards pending events and persists; true starts a new session", async () => {
  const { server, port, requests } = await startServer();
  const store = new Map();
  const { platform, fire } = makePlatform(store);
  const core = new AnalyticsDropCore();
  await core.start("k", platform, opts(port));
  core.track("before_off"); // buffered, never flushed
  core.setEnabled(false);
  assert.equal(core.isEnabled, false);
  assert.equal(store.get(ENABLED_KEY), "false");
  core.track("while_off");
  fire().onBackground();
  await wait(150);
  assert.equal(allEvents(requests).length, 0, "nothing sent while off, and the backlog was dropped");
  assert.equal(store.has(QUEUE_KEY), false, "the stored backlog was removed");

  fire().onForeground();
  core.setEnabled(true);
  assert.equal(core.isEnabled, true);
  assert.equal(store.get(ENABLED_KEY), "true");
  core.track("after_on");
  fire().onBackground();
  await wait(150);
  core.stop();
  server.close();
  const events = allEvents(requests);
  assert.deepEqual(
    events.filter((e) => e.type === "track").map((e) => e.event.name),
    ["after_on"],
  );
  assert.equal(events[0].type, "session_start", "enabling opens a new session");
  assert.equal(events.filter((e) => e.type === "session_end").length, 0, "disabling ends the session without an event");
});

test("an opt-out persisted on an earlier run holds from the first event and drops that run's backlog", async () => {
  const { server, port, requests } = await startServer();
  const store = new Map([[ENABLED_KEY, "false"]]);
  const first = makePlatform(store);
  const core = new AnalyticsDropCore();
  await core.start("k", first.platform, opts(port));
  assert.equal(core.isEnabled, false);
  core.track("ignored");
  first.fire().onBackground();
  await wait(150);
  core.stop();
  server.close();
  assert.equal(allEvents(requests).length, 0);
});

test("setEnabled before start() wins over the stored value and is saved at start", async () => {
  const { server, port, requests } = await startServer();
  const store = new Map([[ENABLED_KEY, "false"]]);
  const { platform, fire } = makePlatform(store);
  const core = new AnalyticsDropCore();
  core.setEnabled(true);
  await core.start("k", platform, opts(port));
  assert.equal(store.get(ENABLED_KEY), "true");
  core.track("sent");
  fire().onBackground();
  await wait(150);
  core.stop();
  server.close();
  assert.ok(allEvents(requests).some((e) => e.type === "track" && e.event.name === "sent"));
});

test("in test mode setEnabled(false) stops capture without touching storage", () => {
  const core = new AnalyticsDropCore();
  core.startForTesting();
  core.track("a");
  core.setEnabled(false);
  core.track("b");
  core.setEnabled(true);
  core.track("c");
  const names = core.capturedEvents.filter((e) => e.type === "track").map((e) => e.name);
  assert.deepEqual(names, ["a", "c"]);
});
