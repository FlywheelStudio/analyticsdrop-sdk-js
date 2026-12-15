"use strict";
// AppStateLifecycle maps React Native's AppState transitions onto foreground/background.
//
// `react-native` is a peerDependency and is not installed here, and the adapter imports it at
// module scope — so we stub the module in the loader before requiring the adapter. Without this
// the file could not be tested at all, which is why the transition logic (and the stop() that
// `core.stop()` now actually calls) had no coverage.

const Module = require("node:module");
const { test } = require("node:test");
const assert = require("node:assert/strict");

let listener = null;
let removed = false;
const fakeAppState = {
  currentState: "active",
  addEventListener(_event, cb) {
    listener = cb;
    removed = false;
    return {
      remove() {
        removed = true;
      },
    };
  },
};

const originalLoad = Module._load;
Module._load = function patched(request, parent, isMain) {
  if (request === "react-native") return { AppState: fakeAppState };
  return originalLoad.call(this, request, parent, isMain);
};

const { AppStateLifecycle } = require("../dist/lifecycle.js");

function attach(startState = "active") {
  fakeAppState.currentState = startState;
  const seen = [];
  const lifecycle = new AppStateLifecycle();
  lifecycle.start({
    onForeground: () => seen.push("foreground"),
    onBackground: () => seen.push("background"),
  });
  return { lifecycle, seen };
}

test("active -> background fires onBackground once", () => {
  const { seen } = attach("active");
  listener("background");
  assert.deepEqual(seen, ["background"]);
});

test("background -> active fires onForeground", () => {
  const { seen } = attach("active");
  listener("background");
  listener("active");
  assert.deepEqual(seen, ["background", "foreground"]);
});

test("inactive counts as not-active, and does not double-fire", () => {
  const { seen } = attach("active");
  listener("inactive"); // iOS shows this during the app switcher
  listener("background"); // still not active — must not fire again
  assert.deepEqual(seen, ["background"], "only the active -> not-active edge fires");
});

test("repeated active events do not re-fire onForeground", () => {
  const { seen } = attach("active");
  listener("active");
  listener("active");
  assert.deepEqual(seen, [], "no edge was crossed");
});

test("starting from background reports the first activation", () => {
  const { seen } = attach("background");
  listener("active");
  assert.deepEqual(seen, ["foreground"]);
});

test("stop() removes the subscription (core.stop now relies on this)", () => {
  const { lifecycle } = attach("active");
  assert.equal(removed, false);
  lifecycle.stop();
  assert.equal(removed, true);
  lifecycle.stop(); // idempotent — must not throw on a second call
});
