"use strict";
// Test mode through the web facade (D72): the singleton an app calls is the one that captures.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AnalyticsDrop } = require("../dist/index.js");

test("AnalyticsDrop.startForTesting captures facade calls and never fetches", async () => {
  const saved = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response("{}");
  };
  try {
    AnalyticsDrop.startForTesting();
    AnalyticsDrop.start("k", { endpoint: "http://127.0.0.1:9", autoTrackRoutes: false });
    AnalyticsDrop.setUserProperties({ plan: "pro" });
    AnalyticsDrop.track("purchase", { value: 1 });
    AnalyticsDrop.page("/settings/42");
    await new Promise((r) => setTimeout(r, 20));
    const events = AnalyticsDrop.capturedEvents;
    assert.deepEqual(
      events.map((e) => e.type),
      ["session_start", "track", "screen_view"],
    );
    assert.equal(events[1].name, "purchase");
    assert.deepEqual(events[1].userProperties, { plan: "pro" });
    assert.equal(calls, 0);

    AnalyticsDrop.resetForTesting();
    assert.deepEqual(AnalyticsDrop.capturedEvents, []);
  } finally {
    globalThis.fetch = saved;
    AnalyticsDrop.stop();
  }
});
