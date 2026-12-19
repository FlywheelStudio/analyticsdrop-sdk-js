"use strict";
// setExperiment (D81): one `$exposure` track event carrying the trait exp_<key>. The same call
// script gives the same events in every SDK (Swift, Flutter and the JS SDKs share this test).

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AnalyticsDropCore, createTestClient, EXPOSURE_EVENT } = require("../dist/index.js");
const { makePlatform, startServer, wait, allEvents } = require("../testkit.js");

test("setExperiment sends one exposure event and sets the trait on later events", () => {
  const c = createTestClient();
  c.track("before");
  c.setExperiment("paywall_annual_first", "annual_first");
  c.track("after");
  const events = c.capturedEvents.filter((e) => e.type === "track");
  assert.deepEqual(events.map((e) => e.name), ["before", EXPOSURE_EVENT, "after"]);
  assert.equal(EXPOSURE_EVENT, "$exposure");
  assert.equal(events[0].userProperties, undefined);
  assert.deepEqual(events[1].properties, { key: "paywall_annual_first", variant: "annual_first" });
  assert.deepEqual(events[1].userProperties, { exp_paywall_annual_first: "annual_first" });
  assert.deepEqual(events[2].userProperties, { exp_paywall_annual_first: "annual_first" });
});

test("setExperiment keeps other traits and overwrites its own key", () => {
  const c = createTestClient();
  c.setUserProperties({ plan: "pro" });
  c.setExperiment("k", "a");
  c.setExperiment("k", "b");
  const last = c.capturedEvents.at(-1);
  assert.deepEqual(last.userProperties, { plan: "pro", exp_k: "b" });
  assert.equal(c.capturedEvents.filter((e) => e.name === "$exposure").length, 2);
});

test("an invalid key or variant is ignored: no event, no trait", () => {
  const c = createTestClient();
  for (const [k, v] of [["", "a"], ["x".repeat(61), "a"], ["has space", "a"], ["k", ""], ["k", "v".repeat(65)], ["k", "a/b"]]) {
    c.setExperiment(k, v);
  }
  c.setExperiment("x".repeat(60), "v".repeat(64)); // the longest valid pair
  const exposures = c.capturedEvents.filter((e) => e.name === "$exposure");
  assert.equal(exposures.length, 1);
  assert.deepEqual(Object.keys(exposures[0].userProperties), [`exp_${"x".repeat(60)}`]);
});

test("the wire event is a plain track event any backend accepts", async () => {
  const { server, port, requests } = await startServer();
  const { fire, platform } = makePlatform();
  const core = new AnalyticsDropCore();
  await core.start("k", platform, { endpoint: `http://127.0.0.1:${port}`, flushThreshold: 100, flushInterval: 1_000_000, sessionGrace: 1_000_000 });
  core.setExperiment("onboarding", "short");
  fire().onBackground();
  await wait(150);
  const e = allEvents(requests).find((x) => x.type === "track");
  assert.deepEqual(e.event, { name: "$exposure", properties: { key: "onboarding", variant: "short" } });
  assert.deepEqual(e.userProperties, { exp_onboarding: "short" });
  core.stop();
  server.close();
});
