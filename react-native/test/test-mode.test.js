"use strict";
// Test mode through the React Native facade (D72).

const Module = require("node:module");
const { test } = require("node:test");
const assert = require("node:assert/strict");

// `react-native` is a peerDependency and is not installed here (see lifecycle.test.js).
const originalLoad = Module._load;
Module._load = function patched(request, parent, isMain) {
  if (request === "react-native") {
    return {
      AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
      Platform: { OS: "ios", Version: "17" },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const { AnalyticsDrop } = require("../dist/index.js");
Module._load = originalLoad;

test("AnalyticsDrop.startForTesting captures facade calls, including the reset re-apply", () => {
  AnalyticsDrop.startForTesting();
  AnalyticsDrop.identify("cust_1");
  AnalyticsDrop.setUserProperties({ plan: "pro" });
  AnalyticsDrop.reset();
  AnalyticsDrop.captureScreen("Home");
  const events = AnalyticsDrop.capturedEvents;
  assert.deepEqual(
    events.map((e) => e.type),
    ["session_start", "identify", "session_end", "session_start", "screen_view"],
  );
  const home = events.at(-1);
  assert.equal(home.name, "Home");
  assert.equal(home.userId, undefined);
  assert.equal(home.userProperties, undefined);
  AnalyticsDrop.resetForTesting();
  assert.deepEqual(AnalyticsDrop.capturedEvents, []);
});
