"use strict";
// Pure tests for the wireframe planner — the privacy-critical piece.
// The planner runs identically in node, no DOM required.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { planWireframe, sanitizeColor } = require("../dist/wireframe.js");

const VW = 1280;
const VH = 800;

function block(x, y, w, h, fill, extra = {}) {
  return { depth: 1, x, y, w, h, radius: 0, kind: "block", fill, ...extra };
}

test("privacy: the command vocabulary is rounded rectangles only", () => {
  const facts = [
    block(0, 0, 300, 100, "rgb(30, 30, 30)"),
    { depth: 2, x: 10, y: 10, w: 200, h: 60, radius: 4, kind: "text", lines: 3, textColor: "rgb(0, 0, 0)" },
    { depth: 2, x: 300, y: 10, w: 100, h: 100, radius: 8, kind: "image" },
    { depth: 2, x: 10, y: 200, w: 120, h: 44, radius: 6, kind: "control", fill: "rgb(0, 122, 255)" },
  ];
  const plan = planWireframe(facts, VW, VH, "#ffffff");
  assert.ok(plan.commands.length > 1);
  for (const c of plan.commands) {
    assert.equal(c.op, "rect");
    assert.deepEqual(Object.keys(c).sort(), ["fill", "h", "op", "r", "w", "x", "y"]);
    assert.match(c.fill, /^rgba\(\d{1,3},\d{1,3},\d{1,3},(0|1|0?\.\d+)\)$/);
  }
});

test("privacy: page-controlled strings can never reach a command", () => {
  const facts = [
    block(0, 0, 300, 100, 'SECRET-TOKEN url("https://evil.example")'),
    { depth: 1, x: 0, y: 200, w: 300, h: 60, radius: 0, kind: "text", lines: 2, textColor: "MY PASSWORD IS hunter2" },
    { depth: 1, x: 0, y: 300, w: 300, h: 60, radius: 0, kind: "control", fill: "javascript:alert(1)" },
  ];
  const plan = planWireframe(facts, VW, VH, "background: SECRET");
  const serialized = JSON.stringify(plan);
  assert.ok(!serialized.includes("SECRET"));
  assert.ok(!serialized.includes("hunter2"));
  assert.ok(!serialized.includes("javascript"));
  assert.ok(!serialized.includes("evil"));
});

test("determinism: identical facts produce an identical plan", () => {
  const facts = [
    block(3.33, 7.77, 250.5, 90.1, "rgba(10, 20, 30, 0.9)"),
    { depth: 2, x: 12, y: 20, w: 200, h: 80, radius: 3, kind: "text", lines: 4, textColor: "rgb(50, 50, 50)" },
    { depth: 0, x: 0, y: 0, w: 1280, h: 64, radius: 0, kind: "block", fill: "rgb(255, 255, 255)" },
  ];
  assert.deepEqual(planWireframe(facts, VW, VH, null), planWireframe(facts, VW, VH, null));
});

test("filters: sub-20px boxes and fully offscreen boxes are dropped, partial boxes clamped", () => {
  const plan = planWireframe(
    [
      block(0, 0, 19, 19, "rgb(1, 2, 3)"), // too small
      block(VW + 10, 0, 100, 100, "rgb(1, 2, 3)"), // fully offscreen right
      block(0, -500, 100, 100, "rgb(1, 2, 3)"), // fully offscreen top
      block(-50, 0, 100, 100, "rgb(1, 2, 3)"), // partially offscreen → clamped
    ],
    VW,
    VH,
    null,
  );
  // background + the one clamped box
  assert.equal(plan.commands.length, 2);
  const clamped = plan.commands[1];
  assert.equal(clamped.x, 0);
  assert.equal(clamped.w, 50);
});

test("text renders as capped fixed-pattern bars inside the box", () => {
  const box = { depth: 1, x: 100, y: 100, w: 400, h: 90, radius: 0, kind: "text", lines: 3, textColor: "rgb(0, 0, 0)" };
  const plan = planWireframe([box], VW, VH, null);
  const bars = plan.commands.slice(1);
  assert.equal(bars.length, 3);
  for (const bar of bars) {
    assert.ok(bar.x >= box.x && bar.x + bar.w <= box.x + box.w + 0.1);
    assert.ok(bar.y >= box.y && bar.y + bar.h <= box.y + box.h + 0.1);
  }
  // bar widths follow the deterministic cycle, not content
  assert.ok(bars[0].w > bars[1].w);

  const many = planWireframe(
    [{ ...box, h: 600, lines: 40 }],
    VW,
    VH,
    null,
  );
  assert.ok(many.commands.length - 1 <= 8, "line bars are capped");
});

test("images always use the neutral fill — never a page color", () => {
  const plan = planWireframe(
    [{ depth: 1, x: 0, y: 0, w: 200, h: 200, radius: 0, kind: "image", fill: "rgb(255, 0, 0)" }],
    VW,
    VH,
    null,
  );
  assert.equal(plan.commands.length, 2);
  assert.ok(!plan.commands[1].fill.includes("255,0,0"));
});

test("background: sanitized page color, white fallback, transparent blocks skipped", () => {
  const plan = planWireframe([block(0, 0, 100, 100, "rgba(0, 0, 0, 0)")], VW, VH, "#102030");
  assert.equal(plan.commands.length, 1); // transparent block contributes nothing
  const bg = plan.commands[0];
  assert.deepEqual([bg.x, bg.y, bg.w, bg.h], [0, 0, VW, VH]);
  assert.equal(bg.fill, "rgba(16,32,48,1)");
  assert.equal(planWireframe([], VW, VH, "not-a-color").commands[0].fill, "rgba(255,255,255,1)");
});

test("sanitizeColor: whitelist parsing", () => {
  assert.deepEqual(sanitizeColor("#fff"), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(sanitizeColor("#102030"), { r: 16, g: 32, b: 48, a: 1 });
  assert.deepEqual(sanitizeColor("#10203080"), { r: 16, g: 32, b: 48, a: 0.5 });
  assert.deepEqual(sanitizeColor("rgb(1, 2, 3)"), { r: 1, g: 2, b: 3, a: 1 });
  assert.deepEqual(sanitizeColor("rgba(1, 2, 3, 0.5)"), { r: 1, g: 2, b: 3, a: 0.5 });
  assert.equal(sanitizeColor("rgba(1, 2, 3, 0)"), null, "fully transparent → null");
  assert.equal(sanitizeColor("tomato"), null, "named colors are rejected");
  assert.equal(sanitizeColor("var(--x)"), null);
  assert.equal(sanitizeColor('url("x")'), null);
  assert.equal(sanitizeColor(""), null);
  assert.equal(sanitizeColor(null), null);
  assert.deepEqual(sanitizeColor("rgb(999, 2, 3)"), { r: 255, g: 2, b: 3, a: 1 }, "components clamped");
});

test("degenerate viewports produce no plan", () => {
  assert.equal(planWireframe([], 0, 100, null), null);
  assert.equal(planWireframe([], 100, 0, null), null);
});
