"use strict";
// Transport: retry/backoff on transient failure, and endpoint path building.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AnalyticsDropCore } = require("../dist/index.js");
const { makePlatform, startServer, wait, allEvents } = require("../testkit.js");

test("retries a 5xx and succeeds on the next attempt", async () => {
  // First request 500, then 200 — exercises one backoff (~1s).
  const { server, port, requests } = await startServer({ status: (n) => (n === 1 ? 500 : 200) });
  const { fire, platform } = makePlatform();
  const core = new AnalyticsDropCore();

  await core.start("k", platform, {
    endpoint: `http://127.0.0.1:${port}`,
    flushThreshold: 100,
    flushInterval: 1_000_000,
    sessionGrace: 1_000_000,
  });

  core.captureScreen("Home", "web");
  fire().onBackground(); // one batch: 500 -> retry -> 200
  await wait(1400);

  assert.equal(requests.length, 2, "the failed batch was retried once");
  // The retry carries the identical batch (held in memory, not re-queued).
  assert.deepEqual(
    requests[0].body.batch.map((e) => e.seq),
    requests[1].body.batch.map((e) => e.seq),
  );
  const fps = allEvents([requests[1]])
    .filter((e) => e.screen)
    .map((e) => e.screen.fingerprint);
  assert.ok(fps.includes("Home"));

  core.stop();
  server.close();
});

test("endpoint with a trailing slash and base path is normalized", async () => {
  const { server, port, requests } = await startServer();
  const { fire, platform } = makePlatform();
  const core = new AnalyticsDropCore();

  await core.start("k", platform, {
    endpoint: `http://127.0.0.1:${port}/ingest/`,
    flushThreshold: 100,
    flushInterval: 1_000_000,
    sessionGrace: 1_000_000,
  });

  core.captureScreen("Home", "web");
  fire().onBackground();
  await wait(150);

  assert.equal(requests[0].url, "/ingest/v1/events");

  core.stop();
  server.close();
});
