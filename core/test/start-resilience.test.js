"use strict";
// start() must never leave the SDK half-alive.
//
// `started` latches before the first await, so a throwing platform used to leave the SDK
// permanently inert while still reporting as started — and because the facades call start()
// with `void`, the rejection was unhandled. Events emitted during the async init were also
// silently discarded by the `!this.context` guard in emit().

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AnalyticsDropCore } = require("../dist/core.js");
const { makePlatform, startServer } = require("../testkit.js");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const allEvents = (requests) => requests.flatMap((r) => r.body.batch);

test("survives storage that rejects, and still captures", async () => {
  const { server, port, requests } = await startServer();
  const { platform } = makePlatform();
  platform.storage.getItem = () => Promise.reject(new Error("storage unavailable"));
  platform.storage.setItem = () => Promise.reject(new Error("storage unavailable"));

  const core = new AnalyticsDropCore();
  await core.start("k", platform, {
    endpoint: `http://127.0.0.1:${port}`,
    flushInterval: 1_000_000,
    sessionGrace: 1_000_000,
    flushThreshold: 1, // flush per event; the interval is parked so nothing else would
  });

  core.track("after_start");
  await wait(200);

  const events = allEvents(requests);
  assert.ok(
    events.some((e) => e.event && e.event.name === "after_start"),
    "capture works despite storage failing",
  );
  // A memory-only anonymous id is still a valid, non-empty id.
  assert.ok(events[0].anonymousId && events[0].anonymousId.length > 0);

  core.stop();
  server.close();
});

test("survives deviceContext throwing and sends the fallback context", async () => {
  const { server, port, requests } = await startServer();
  const { platform } = makePlatform();
  platform.deviceContext = () => {
    throw new Error("no device info");
  };

  const core = new AnalyticsDropCore();
  await core.start("k", platform, {
    endpoint: `http://127.0.0.1:${port}`,
    flushInterval: 1_000_000,
    sessionGrace: 1_000_000,
    flushThreshold: 1, // flush per event; the interval is parked so nothing else would
  });
  core.track("still_here");
  await wait(150);

  const events = allEvents(requests);
  const tracked = events.find((e) => e.event && e.event.name === "still_here");
  assert.ok(tracked, "events still flow");
  // The five wire-required context fields are present, so the backend accepts the batch.
  for (const field of ["appVersion", "build", "os", "device", "sdk"]) {
    assert.equal(typeof tracked.context[field], "string", `context.${field} is a string`);
  }

  core.stop();
  server.close();
});

test("survives a lifecycle adapter that throws", async () => {
  const { server, port, requests } = await startServer();
  const { platform } = makePlatform();
  platform.lifecycle.start = () => {
    throw new Error("no lifecycle");
  };

  const core = new AnalyticsDropCore();
  await core.start("k", platform, {
    endpoint: `http://127.0.0.1:${port}`,
    flushInterval: 1_000_000,
    sessionGrace: 1_000_000,
    flushThreshold: 1, // flush per event; the interval is parked so nothing else would
  });
  core.track("no_lifecycle");
  await wait(150);

  assert.ok(allEvents(requests).some((e) => e.event && e.event.name === "no_lifecycle"));
  core.stop();
  server.close();
});

test("events emitted during async init are not dropped", async () => {
  const { server, port, requests } = await startServer();
  const { platform } = makePlatform();
  // Delay the context snapshot so `track` lands mid-init — the window that used to swallow it.
  platform.deviceContext = async () => {
    await wait(60);
    return { appVersion: "1", build: "1", os: "test", device: "node", sdk: "t/0" };
  };

  const core = new AnalyticsDropCore();
  const starting = core.start("k", platform, {
    endpoint: `http://127.0.0.1:${port}`,
    flushInterval: 1_000_000,
    sessionGrace: 1_000_000,
    flushThreshold: 1, // flush per event; the interval is parked so nothing else would
  });
  core.track("during_init");
  await starting;
  await wait(150);

  assert.ok(
    allEvents(requests).some((e) => e.event && e.event.name === "during_init"),
    "an event tracked before start() resolved still reaches the server",
  );

  core.stop();
  server.close();
});

test("start() is still idempotent", async () => {
  const { server, port } = await startServer();
  const { platform } = makePlatform();
  const core = new AnalyticsDropCore();
  const opts = {
    endpoint: `http://127.0.0.1:${port}`,
    flushInterval: 1_000_000,
    sessionGrace: 1_000_000,
    flushThreshold: 1, // flush per event; the interval is parked so nothing else would
  };
  await core.start("k", platform, opts);
  await core.start("k", platform, opts); // must be a no-op, not a second init
  core.stop();
  server.close();
});
