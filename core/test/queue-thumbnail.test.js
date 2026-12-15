"use strict";
// EventQueue.attachThumbnail — the seam that lets a capture layer attach a
// one-time thumbnail to a screen_view that is still buffered.
//
// Persistence is debounced now, so tests that inspect the store call persistNow() explicitly
// rather than relying on append() having written synchronously.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventQueue } = require("../dist/queue.js");
const { makePlatform } = require("../testkit.js");

function screenView(fingerprint, seq, screenExtra = {}) {
  return {
    type: "screen_view",
    eventId: `00000000-0000-4000-8000-00000000000${seq}`,
    anonymousId: "anon",
    sessionId: "11111111-1111-4111-8111-111111111111",
    seq,
    ts: new Date(0).toISOString(),
    screen: { fingerprint, kind: "web", ...screenExtra },
    context: { appVersion: "1", build: "1", os: "test", device: "node", sdk: "t/0" },
  };
}

/** Flush everything currently buffered as if the upload succeeded. */
async function flushOk(q) {
  const batch = q.beginFlush();
  if (!batch) return [];
  await q.endFlush(batch.length, true);
  return batch;
}

test("attaches to the buffered screen_view and persists the mutation", async () => {
  const { platform, store } = makePlatform();
  const q = new EventQueue(platform.storage);
  q.append(screenView("/home", 1));

  assert.equal(q.attachThumbnail("/home", "PNG"), true);
  const [event] = await flushOk(q);
  assert.equal(event.screen.thumbnailPng, "PNG");

  q.append(screenView("/pricing", 2));
  q.attachThumbnail("/pricing", "PNG2");
  await q.persistNow();
  const persisted = JSON.parse(store.get("analyticsdrop.queue"));
  assert.equal(persisted[0].screen.thumbnailPng, "PNG2");
});

test("returns false when the event already flushed or is unknown", async () => {
  const { platform } = makePlatform();
  const q = new EventQueue(platform.storage);
  q.append(screenView("/home", 1));
  await flushOk(q);
  assert.equal(q.attachThumbnail("/home", "PNG"), false);
  assert.equal(q.attachThumbnail("/never-seen", "PNG"), false);
});

test("targets the newest thumbnail-less sighting and never overwrites", async () => {
  const { platform } = makePlatform();
  const q = new EventQueue(platform.storage);
  q.append(screenView("/home", 1, { thumbnailPng: "EXISTING" }));
  q.append(screenView("/home", 2));

  assert.equal(q.attachThumbnail("/home", "NEW"), true);
  const events = await flushOk(q);
  assert.equal(events[0].screen.thumbnailPng, "EXISTING", "existing thumbnail untouched");
  assert.equal(events[1].screen.thumbnailPng, "NEW");

  // nothing thumbnail-less left → false
  assert.equal(q.attachThumbnail("/home", "AGAIN"), false);
});

test("ignores non-screen_view events with matching-looking payloads", async () => {
  const { platform } = makePlatform();
  const q = new EventQueue(platform.storage);
  const trackEvent = { ...screenView("/home", 1), type: "track", screen: undefined };
  q.append(trackEvent);
  assert.equal(q.attachThumbnail("/home", "PNG"), false);
});
