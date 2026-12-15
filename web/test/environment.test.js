"use strict";
// D60: the web SDK reports `debug` on a local development host, else `production`.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { detectEnvironment } = require("../dist/context.js");

function withHost(hostname, fn) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", { value: { hostname }, configurable: true });
  try {
    return fn();
  } finally {
    if (saved) Object.defineProperty(globalThis, "location", saved);
    else delete globalThis.location;
  }
}

test("local hosts are debug", () => {
  for (const h of ["localhost", "127.0.0.1", "::1", "[::1]", "my-mac.local"]) {
    assert.equal(withHost(h, detectEnvironment), "debug", h);
  }
});

test("any other host is production, and no location is production", () => {
  assert.equal(withHost("www.example.com", detectEnvironment), "production");
  assert.equal(withHost("localhost.example.com", detectEnvironment), "production");
  assert.equal(detectEnvironment(), "production");
});
