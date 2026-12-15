"use strict";
// Events must survive a failed upload.
//
// The old drain() cleared the in-memory buffer AND deleted the persisted crash-recovery copy
// before the upload was attempted, so an offline flush, a 4xx, or a crash mid-upload silently
// discarded the batch — and destroyed the copy that crash recovery exists to replay.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventQueue } = require("../dist/queue.js");
const { makePlatform } = require("../testkit.js");

const QUEUE_KEY = "analyticsdrop.queue";

function ev(seq) {
  return {
    type: "track",
    eventId: `00000000-0000-4000-8000-00000000000${seq}`,
    anonymousId: "anon",
    sessionId: "11111111-1111-4111-8111-111111111111",
    seq,
    ts: new Date(0).toISOString(),
    event: { name: `e${seq}` },
  };
}

test("a failed flush keeps the events buffered and persisted", async () => {
  const { platform, store } = makePlatform();
  const q = new EventQueue(platform.storage);
  q.append(ev(1));
  q.append(ev(2));
  await q.persistNow();

  const batch = q.beginFlush();
  assert.equal(batch.length, 2);
  await q.endFlush(batch.length, false); // upload failed

  assert.equal(q.count, 2, "events stay buffered for the next attempt");
  const persisted = JSON.parse(store.get(QUEUE_KEY));
  assert.equal(persisted.length, 2, "persisted copy is intact");

  // The retry succeeds and only now are they released.
  const retry = q.beginFlush();
  assert.equal(retry.length, 2);
  await q.endFlush(retry.length, true);
  assert.equal(q.count, 0);
  assert.equal(store.get(QUEUE_KEY), undefined, "persisted copy cleared after success");
});

test("only one flush is in flight at a time", async () => {
  const { platform } = makePlatform();
  const q = new EventQueue(platform.storage);
  q.append(ev(1));

  const first = q.beginFlush();
  assert.ok(first, "first flush claims the batch");
  assert.equal(q.beginFlush(), null, "a concurrent flush is refused, not double-sent");
  assert.equal(q.isFlushing, true);

  await q.endFlush(first.length, true);
  assert.equal(q.isFlushing, false);
  assert.equal(q.beginFlush(), null, "nothing left to flush");
});

test("events appended during an upload are not dropped when it succeeds", async () => {
  const { platform } = makePlatform();
  const q = new EventQueue(platform.storage);
  q.append(ev(1));

  const batch = q.beginFlush();
  q.append(ev(2)); // arrives while the upload is in flight
  await q.endFlush(batch.length, true);

  assert.equal(q.count, 1, "only the uploaded prefix is removed");
  const remaining = q.beginFlush();
  assert.equal(remaining[0].seq, 2);
});

test("the buffer is capped so a long offline stretch cannot exhaust storage", async () => {
  const { platform } = makePlatform();
  const dropped = [];
  const q = new EventQueue(platform.storage, {
    maxBuffered: 3,
    onOverflow: (n) => dropped.push(n),
  });
  for (let i = 1; i <= 5; i++) q.append(ev(i));

  assert.equal(q.count, 3);
  assert.deepEqual(
    q.beginFlush().map((e) => e.seq),
    [3, 4, 5],
    "oldest events are dropped, newest retained",
  );
  assert.equal(dropped.reduce((a, b) => a + b, 0), 2, "overflow is reported, not silent");
});

test("restore() replays a previous run's events ahead of new ones", async () => {
  const { platform } = makePlatform();
  const q = new EventQueue(platform.storage);
  q.append(ev(9));
  q.restore([ev(1), ev(2)]);

  assert.deepEqual(
    q.beginFlush().map((e) => e.seq),
    [1, 2, 9],
    "recovered events keep their place at the head",
  );
});

test("loadPersisted drops corrupted entries instead of uploading garbage", async () => {
  const { platform, store } = makePlatform();
  store.set(QUEUE_KEY, JSON.stringify([ev(1), { nope: true }, null, "string", ev(2)]));
  const q = new EventQueue(platform.storage);

  const loaded = await q.loadPersisted();
  assert.deepEqual(loaded.map((e) => e.seq), [1, 2]);
});

test("loadPersisted survives a truncated / unparseable store", async () => {
  const { platform, store } = makePlatform();
  store.set(QUEUE_KEY, '[{"type":"track"');
  const q = new EventQueue(platform.storage);
  assert.deepEqual(await q.loadPersisted(), []);
});

test("a flush never exceeds the wire cap even when the buffer is larger", async () => {
  const { platform } = makePlatform();
  // maxBuffered above the wire cap is the tuning knob that used to wedge the queue: an
  // over-cap envelope 400s, 4xx is terminal, and a retained batch would retry it forever.
  const q = new EventQueue(platform.storage, { maxBuffered: 1200 });
  for (let i = 1; i <= 700; i++) q.append(ev(i));

  const first = q.beginFlush();
  assert.equal(first.length, 500, "batch is capped at the backend limit");
  await q.endFlush(first.length, true);
  assert.equal(q.count, 200, "the remainder stays buffered");

  const second = q.beginFlush();
  assert.equal(second.length, 200);
  await q.endFlush(second.length, true);
  assert.equal(q.count, 0);
});
