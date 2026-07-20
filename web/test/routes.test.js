"use strict";
// Pure-function tests for the web route helpers (no DOM required).

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { normalizePath, nameFromPath } = require("../dist/routes.js");

test("normalizePath collapses dynamic segments and strips query/hash", () => {
  assert.equal(normalizePath("/"), "/");
  assert.equal(normalizePath("/products"), "/products");
  assert.equal(normalizePath("/products/42"), "/products/:id");
  assert.equal(
    normalizePath("/users/550e8400-e29b-41d4-a716-446655440000/posts"),
    "/users/:id/posts",
  );
  assert.equal(normalizePath("/session/deadbeefdeadbeef"), "/session/:id");
  assert.equal(normalizePath("/a/b?q=1#frag"), "/a/b");
});

test("nameFromPath derives a readable name from the path only", () => {
  assert.equal(nameFromPath("/"), "Home");
  assert.equal(nameFromPath("/order-history"), "Order History");
  assert.equal(nameFromPath("/products/42"), "Products");
  assert.equal(nameFromPath("/account_settings"), "Account Settings");
});
