"use strict";
// Shared test helpers. Deliberately named so `node --test`'s auto-discovery
// (which globs `**/test/**/*.js` and `**/*.test.js`) does NOT pick it up.

const http = require("node:http");

/** A minimal in-memory platform adapter for driving AnalyticsDropCore in tests. */
function makePlatform(store = new Map()) {
  let handlers = null;
  const platform = {
    storage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        store.set(k, v);
      },
      removeItem: (k) => {
        store.delete(k);
      },
    },
    lifecycle: {
      start: (h) => {
        handlers = h;
      },
    },
    deviceContext: () => ({
      appVersion: "1",
      build: "1",
      os: "test",
      device: "node",
      sdk: "analyticsdrop-test/0.1.0",
    }),
  };
  return { platform, store, fire: () => handlers };
}

/**
 * A mock ingest server. `opts.status` may be a number or a function of the
 * 1-based request count (to simulate transient failures).
 */
function startServer(opts = {}) {
  const requests = [];
  let n = 0;
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      n += 1;
      const status =
        typeof opts.status === "function" ? opts.status(n) : opts.status ?? 200;
      let parsed = null;
      try {
        parsed = JSON.parse(body);
      } catch {
        /* leave null */
      }
      requests.push({ url: req.url, headers: req.headers, body: parsed });
      res.writeHead(status, { "Content-Type": "application/json" });
      // `opts.body`: the response text, or a function of the 1-based request count.
      const out = typeof opts.body === "function" ? opts.body(n) : opts.body ?? "{}";
      res.end(out);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, port: server.address().port, requests });
    });
  });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Flatten every event across all received batches. */
function allEvents(requests) {
  return requests.flatMap((r) => (r.body && r.body.batch ? r.body.batch : []));
}

module.exports = { makePlatform, startServer, wait, allEvents };
