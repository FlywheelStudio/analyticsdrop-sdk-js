"use strict";
// Pure-unit checks that don't need a server.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { uuidv4 } = require("../dist/index.js");

test("uuidv4 is a valid v4 UUID", () => {
  const id = uuidv4();
  assert.match(
    id,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
});

test("uuidv4 does not collide across many draws", () => {
  const seen = new Set();
  for (let i = 0; i < 5000; i++) seen.add(uuidv4());
  assert.equal(seen.size, 5000);
});
