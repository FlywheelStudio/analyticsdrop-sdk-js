"use strict";
// The storage adapter has no react-native imports at module scope, so it can be
// unit-tested directly. (AsyncStorage is required lazily inside resolveStorage.)

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { MemoryStorage, resolveStorage } = require("../dist/storage.js");

test("MemoryStorage round-trips values", () => {
  const s = new MemoryStorage();
  assert.equal(s.getItem("k"), null);
  s.setItem("k", "v");
  assert.equal(s.getItem("k"), "v");
  s.removeItem("k");
  assert.equal(s.getItem("k"), null);
});

test("resolveStorage falls back to memory when AsyncStorage is absent", () => {
  const s = resolveStorage();
  assert.ok(s instanceof MemoryStorage);
});

test("resolveStorage prefers an explicit store", () => {
  const explicit = new MemoryStorage();
  assert.equal(resolveStorage(explicit), explicit);
});
