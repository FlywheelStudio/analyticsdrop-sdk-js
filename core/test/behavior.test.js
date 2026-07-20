"use strict";
// Screen-view debounce and event-count auto-flush.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AnalyticsDropCore } = require("../dist/index.js");
const { makePlatform, startServer, wait, allEvents } = require("../testkit.js");

test("debounce drops repeats, keeps changes and post-window repeats", async () => {
  const { server, port, requests } = await startServer();
  const { fire, platform } = makePlatform();
  const core = new AnalyticsDropCore();

  await core.start("k", platform, {
    endpoint: `http://127.0.0.1:${port}`,
    flushThreshold: 100,
    flushInterval: 1_000_000,
    sessionGrace: 1_000_000,
    debounceInterval: 60,
  });

  core.captureScreen("A", "web"); // kept
  core.captureScreen("A", "web"); // dropped (same, within window)
  core.captureScreen("B", "web"); // kept (different fingerprint)
  core.captureScreen("B", "web"); // dropped
  await wait(90); // exceed debounce window
  core.captureScreen("B", "web"); // kept (window elapsed)

  fire().onBackground();
  await wait(150);

  const fingerprints = allEvents(requests)
    .filter((e) => e.type === "screen_view")
    .map((e) => e.screen.fingerprint);
  assert.deepEqual(fingerprints, ["A", "B", "B"]);

  core.stop();
  server.close();
});

test("auto-flush fires at the event-count threshold", async () => {
  const { server, port, requests } = await startServer();
  const { fire, platform } = makePlatform();
  const core = new AnalyticsDropCore();

  await core.start("k", platform, {
    endpoint: `http://127.0.0.1:${port}`,
    flushThreshold: 3, // session_start + 2 screens triggers a flush
    flushInterval: 1_000_000,
    sessionGrace: 1_000_000,
  });

  core.captureScreen("A", "web");
  core.captureScreen("B", "web"); // buffer now [session_start, A, B] -> auto-flush
  await wait(150);

  const maxBatch = Math.max(...requests.map((r) => r.body.batch.length));
  assert.equal(maxBatch, 3, "a full threshold-sized batch was flushed automatically");

  core.captureScreen("C", "web");
  fire().onBackground();
  await wait(150);

  assert.equal(allEvents(requests).length, 4, "all four events delivered");

  core.stop();
  server.close();
});
