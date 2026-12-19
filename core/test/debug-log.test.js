"use strict";
// Debug payload logging (D68, issue #78): with `debug: true` the SDK logs each event's JSON at
// emit, each batch's HTTP status, and the backend's per-batch report. With debug off it is silent.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AnalyticsDropCore } = require("../dist/index.js");
const { debugEventJson, debugIngestLine } = require("../dist/debug-log.js");
const { makePlatform, startServer, wait } = require("../testkit.js");

const REPORT = {
  received: 2,
  accepted: 2,
  duplicates: 0,
  skipped: 0,
  truncated: 1,
  truncatedFields: ["event.properties.note"],
  droppedProperties: 0,
  droppedFields: [],
  reservedKeyConflicts: 0,
  reservedKeys: [],
  thumbnailsDropped: 0,
};

/** Capture console.log while `fn` runs. */
async function captureLogs(fn) {
  const lines = [];
  const original = console.log;
  console.log = (...args) => lines.push(args.join(" "));
  try {
    await fn();
  } finally {
    console.log = original;
  }
  return lines;
}

async function run({ debug, body }) {
  const { server, port, requests } = await startServer({ body });
  const { fire, platform } = makePlatform();
  const core = new AnalyticsDropCore();
  const lines = await captureLogs(async () => {
    await core.start("k", platform, {
      endpoint: `http://127.0.0.1:${port}`,
      debug,
      flushThreshold: 100,
      flushInterval: 1_000_000,
      sessionGrace: 1_000_000,
    });
    core.setUserProperties({ plan: "pro" });
    core.track("checkout", { amount: 9 });
    fire().onBackground();
    await wait(200);
    core.stop();
  });
  server.close();
  return { lines, requests };
}

test("debug on: logs each event's JSON, the HTTP status and the ingest report", async () => {
  const body = JSON.stringify({ accepted: 2, deduped: 0, report: REPORT });
  const { lines, requests } = await run({ debug: true, body });
  assert.equal(requests.length, 1);

  const events = lines.filter((l) => l.startsWith("[AnalyticsDrop] event {"));
  const track = events
    .map((l) => JSON.parse(l.slice("[AnalyticsDrop] event ".length)))
    .find((e) => e.type === "track");
  assert.ok(track, "the track event's JSON was logged");
  assert.deepEqual(track.event, { name: "checkout", properties: { amount: 9 } });
  assert.deepEqual(track.userProperties, { plan: "pro" });
  assert.equal(track.context.os, "test");

  assert.ok(lines.some((l) => /flushed \d+B \(HTTP 200\)/.test(l)), "HTTP status logged");
  const ingest = lines.find((l) => l.startsWith("[AnalyticsDrop] ingest "));
  assert.ok(ingest, "report logged");
  assert.deepEqual(JSON.parse(ingest.slice("[AnalyticsDrop] ingest ".length)), { report: REPORT });
});

test("debug off: nothing is logged", async () => {
  const body = JSON.stringify({ accepted: 2, deduped: 0, report: REPORT });
  const { lines, requests } = await run({ debug: false, body });
  assert.equal(requests.length, 1);
  assert.deepEqual(lines, []);
});

test("an old backend with no report: status logged, no ingest line", async () => {
  const { lines } = await run({ debug: true, body: JSON.stringify({ accepted: 2, deduped: 0 }) });
  assert.ok(lines.some((l) => l.includes("(HTTP 200)")));
  assert.ok(!lines.some((l) => l.includes("] ingest ")));
});

test("an unreadable 2xx body never resends the batch", async () => {
  const { lines, requests } = await run({ debug: true, body: "not json" });
  await wait(1200); // past the first retry backoff
  assert.equal(requests.length, 1, "the stored batch was not sent again");
  assert.ok(!lines.some((l) => l.includes("retrying")));
});

test("the emit log never carries a thumbnail (privacy invariant)", () => {
  const ev = {
    type: "screen_view",
    eventId: "e",
    anonymousId: "a",
    sessionId: "s",
    seq: 1,
    ts: "2026-12-16T00:00:00.000Z",
    screen: { fingerprint: "Home", kind: "web", thumbnailPng: "iVBORw0KGgoSECRET" },
    context: { appVersion: "1", build: "1", os: "test", device: "node", sdk: "t" },
  };
  const out = debugEventJson(ev);
  assert.ok(!out.includes("thumbnailPng"));
  assert.ok(!out.includes("SECRET"));
  assert.deepEqual(JSON.parse(out).screen, { fingerprint: "Home", kind: "web" });
  assert.equal(ev.screen.thumbnailPng, "iVBORw0KGgoSECRET", "the queued event is untouched");
});

test("skipped events and their reasons are logged with the report", () => {
  const line = debugIngestLine({ accepted: 1, deduped: 0, skipped: 1, reasons: ["ts: bad"], report: REPORT });
  assert.deepEqual(JSON.parse(line.slice("ingest ".length)), {
    report: REPORT,
    skipped: 1,
    reasons: ["ts: bad"],
  });
  assert.equal(debugIngestLine({ accepted: 1, deduped: 0 }), null);
  assert.equal(debugIngestLine(null), null);
});
