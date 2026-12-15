"use strict";
// Scheduler + registry logic. Storage is a Map stub; no DOM required —
// node has no requestAnimationFrame, so the scheduler's setTimeout path runs.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createThumbnailScheduler, hasCaptured, markCaptured } = require("../dist/thumbnails.js");

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => {
      m.set(k, v);
    },
    removeItem: (k) => {
      m.delete(k);
    },
  };
}

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

function makeDeps(overrides = {}) {
  const calls = { attach: [], capture: 0 };
  const deps = {
    storage: memStorage(),
    attach: (fp, png) => {
      calls.attach.push([fp, png]);
      return true;
    },
    isCurrent: () => true,
    capture: () => {
      calls.capture += 1;
      return "PNGDATA";
    },
    delayMs: 1,
    ...overrides,
  };
  return { deps, calls };
}

test("captures once per fingerprint and marks the registry", async () => {
  const { deps, calls } = makeDeps();
  const s = createThumbnailScheduler(deps);
  s.schedule("/home");
  await tick();
  assert.deepEqual(calls.attach, [["/home", "PNGDATA"]]);
  assert.equal(await hasCaptured(deps.storage, "/home"), true);

  s.schedule("/home"); // second sighting → registry hit, no re-render
  await tick();
  assert.equal(calls.capture, 1);
  assert.equal(calls.attach.length, 1);
});

test("failed attach (event already flushed) leaves the fingerprint retryable", async () => {
  const calls2 = [];
  const { deps } = makeDeps({ attach: (fp, png) => (calls2.push([fp, png]), false) });
  const s = createThumbnailScheduler(deps);
  s.schedule("/checkout");
  await tick();
  assert.equal(calls2.length, 1);
  assert.equal(await hasCaptured(deps.storage, "/checkout"), false);

  s.schedule("/checkout"); // next sighting retries
  await tick();
  assert.equal(calls2.length, 2);
});

test("does not render when the user already navigated away", async () => {
  const { deps, calls } = makeDeps({ isCurrent: () => false });
  createThumbnailScheduler(deps).schedule("/home");
  await tick();
  assert.equal(calls.capture, 0);
  assert.equal(calls.attach.length, 0);
});

test("a rapid follow-up navigation supersedes the pending capture", async () => {
  const { deps, calls } = makeDeps({ delayMs: 10 });
  const s = createThumbnailScheduler(deps);
  s.schedule("/a");
  s.schedule("/b"); // before /a's delay elapses
  await tick(40);
  assert.deepEqual(
    calls.attach.map(([fp]) => fp),
    ["/b"],
  );
});

test("null or oversized renders are skipped and stay unmarked", async () => {
  const { deps, calls } = makeDeps({ capture: () => null });
  createThumbnailScheduler(deps).schedule("/empty");
  await tick();
  assert.equal(calls.attach.length, 0);
  assert.equal(await hasCaptured(deps.storage, "/empty"), false);

  const big = makeDeps({ capture: () => "x".repeat(300_000) });
  createThumbnailScheduler(big.deps).schedule("/big");
  await tick();
  assert.equal(big.calls.attach.length, 0);
});

test("registry evicts oldest entries past the cap", async () => {
  const storage = memStorage();
  for (let i = 0; i < 305; i++) await markCaptured(storage, `/screen-${i}`);
  assert.equal(await hasCaptured(storage, "/screen-0"), false, "oldest evicted");
  assert.equal(await hasCaptured(storage, "/screen-304"), true, "newest kept");
  const reg = JSON.parse(storage.getItem("analyticsdrop.thumbs.v1"));
  assert.ok(Object.keys(reg).length <= 300);
});

test("a corrupt registry is treated as empty, not a crash", async () => {
  const storage = memStorage();
  storage.setItem("analyticsdrop.thumbs.v1", "{not json");
  assert.equal(await hasCaptured(storage, "/x"), false);
  await markCaptured(storage, "/x");
  assert.equal(await hasCaptured(storage, "/x"), true);
});
