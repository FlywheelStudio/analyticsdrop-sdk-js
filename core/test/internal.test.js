"use strict";
// setInternal() and the build environment (D60): the flag is absent until set, persists across a
// restart, survives reset(), and never stops events; environment comes from the option, then the
// platform, then "production".

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AnalyticsDropCore } = require("../dist/index.js");
const { makePlatform, startServer, wait, allEvents } = require("../testkit.js");

const opts = (port, extra = {}) => ({
  endpoint: `http://127.0.0.1:${port}`,
  flushThreshold: 100,
  flushInterval: 1_000_000,
  sessionGrace: 1_000_000,
  ...extra,
});

/** Start a core, capture one screen, flush, and return the context of every event sent. */
async function run(store, { before, after, extra, detect } = {}) {
  const { server, port, requests } = await startServer();
  const { fire, platform } = makePlatform(store);
  if (detect) platform.detectEnvironment = detect;
  const core = new AnalyticsDropCore();
  if (before) before(core);
  await core.start("k", platform, opts(port, extra));
  if (after) after(core);
  core.captureScreen("Home", "web");
  fire().onBackground();
  await wait(150);
  core.stop();
  server.close();
  return allEvents(requests).map((e) => e.context);
}

test("internal is absent until the app calls setInternal", async () => {
  const contexts = await run(new Map());
  assert.ok(contexts.length > 0);
  for (const c of contexts) assert.equal("internal" in c, false);
});

test("setInternal(true) is sent, persists across a restart, and survives reset()", async () => {
  const store = new Map();
  const first = await run(store, {
    after: (core) => {
      core.setInternal(true);
      core.reset();
    },
  });
  assert.ok(first.some((c) => c.internal === true));
  assert.ok(first.every((c) => c.internal === undefined || c.internal === true), "reset never clears it");
  // A new process on the same device reads the stored flag.
  const second = await run(store);
  assert.ok(second.length > 0);
  for (const c of second) assert.equal(c.internal, true);
});

test("setInternal(false) unmarks, and a call before start() wins over the stored value", async () => {
  const store = new Map([["analyticsdrop.internal", "true"]]);
  const contexts = await run(store, { before: (core) => core.setInternal(false) });
  for (const c of contexts) assert.equal(c.internal, false);
  assert.equal(store.get("analyticsdrop.internal"), "false");
});

test("events from an internal device are still sent", async () => {
  const contexts = await run(new Map(), { before: (core) => core.setInternal(true) });
  assert.ok(contexts.length >= 2, "session_start and the screen view both go out");
});

test("environment: option, then platform detection, then production", async () => {
  const fallback = await run(new Map());
  for (const c of fallback) assert.equal(c.environment, "production");
  const detected = await run(new Map(), { detect: () => "debug" });
  for (const c of detected) assert.equal(c.environment, "debug");
  const explicit = await run(new Map(), { detect: () => "debug", extra: { environment: "testflight" } });
  for (const c of explicit) assert.equal(c.environment, "testflight");
  const throwing = await run(new Map(), {
    detect: () => {
      throw new Error("no");
    },
  });
  for (const c of throwing) assert.equal(c.environment, "production");
});
