"use strict";
// Session lifecycle: background grace, session end, and per-session seq reset.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AnalyticsDropCore } = require("../dist/index.js");
const { makePlatform, startServer, wait, allEvents } = require("../testkit.js");

test("grace window: quick background/foreground keeps one session", async () => {
  const { server, port, requests } = await startServer();
  const { fire, platform } = makePlatform();
  const core = new AnalyticsDropCore();

  await core.start("k", platform, {
    endpoint: `http://127.0.0.1:${port}`,
    flushThreshold: 1, // flush every event so all reach the server
    flushInterval: 1_000_000,
    sessionGrace: 80,
  });

  core.captureScreen("Home", "web"); // session 1
  fire().onBackground();
  fire().onForeground(); // within grace -> still session 1
  core.captureScreen("Detail", "web"); // session 1

  fire().onBackground();
  await wait(200); // exceed grace -> session_end fires
  fire().onForeground(); // -> new session 2
  core.captureScreen("Paywall", "web"); // session 2
  await wait(200);

  const events = allEvents(requests);
  const starts = events.filter((e) => e.type === "session_start");
  const ends = events.filter((e) => e.type === "session_end");
  const sessionIds = new Set(events.map((e) => e.sessionId));

  assert.equal(starts.length, 2, "exactly two sessions began");
  assert.equal(ends.length, 1, "the first session ended once (after grace)");
  assert.equal(sessionIds.size, 2, "two distinct session ids");

  // seq resets to 1 for each session's session_start
  for (const s of starts) assert.equal(s.seq, 1);

  // Home + Detail belong to the same (first) session; Paywall to the second.
  const home = events.find((e) => e.screen && e.screen.fingerprint === "Home");
  const detail = events.find((e) => e.screen && e.screen.fingerprint === "Detail");
  const paywall = events.find((e) => e.screen && e.screen.fingerprint === "Paywall");
  assert.equal(home.sessionId, detail.sessionId);
  assert.notEqual(home.sessionId, paywall.sessionId);

  core.stop();
  server.close();
});

test("seq is monotonic within a session", async () => {
  const { server, port, requests } = await startServer();
  const { fire, platform } = makePlatform();
  const core = new AnalyticsDropCore();

  await core.start("k", platform, {
    endpoint: `http://127.0.0.1:${port}`,
    flushThreshold: 100,
    flushInterval: 1_000_000,
    sessionGrace: 1_000_000,
  });

  core.captureScreen("A", "web");
  core.captureScreen("B", "web");
  core.track("evt");
  fire().onBackground();
  await wait(150);

  const seqs = allEvents(requests).map((e) => e.seq);
  assert.deepEqual(seqs, [1, 2, 3, 4]);

  core.stop();
  server.close();
});
