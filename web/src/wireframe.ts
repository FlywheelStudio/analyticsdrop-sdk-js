// Colored wireframe thumbnails — the one-time screen "reference render".
//
// The pipeline is split so the interesting logic is pure and testable in node:
//
//   collectElementFacts  (browser-only DOM walk — geometry, colors, roles)
//     → planWireframe    (pure: facts → rounded-rect draw commands)
//     → renderWireframePng (browser-only: commands → canvas → base64 PNG)
//
// Privacy invariant (CLAUDE.md): the draw-command vocabulary is rounded
// rectangles ONLY — this module has no text-drawing operation, so OCR-able text
// cannot appear in a thumbnail by construction. Text becomes fixed-pattern bars,
// images become a neutral block (never sampled), and every color passes a strict
// sanitizer so no other page string can reach the canvas.

export type FactKind = "block" | "text" | "image" | "control";

/** One visible element, as observed by the collector. Carries no text content. */
export interface ElementFact {
  depth: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Border radius in px (top-left; good enough for a wireframe). */
  radius: number;
  kind: FactKind;
  /** Computed background color. Sanitized by the planner; unparseable → skipped. */
  fill?: string | null;
  /** text only: approximate rendered line count. */
  lines?: number;
  /** text only: computed text color. Sanitized by the planner. */
  textColor?: string | null;
}

/** The only draw primitive. No text op exists — see privacy note above. */
export interface RectCommand {
  op: "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  fill: string;
}

export interface WireframePlan {
  width: number;
  height: number;
  commands: RectCommand[];
}

export interface CollectedPage {
  facts: ElementFact[];
  vw: number;
  vh: number;
  pageBg: string | null;
}

/** Mirrors the iOS ≥20×20pt rule (spec §3.3): smaller boxes are noise, not layout. */
const MIN_SIZE = 20;
const MAX_TEXT_BARS = 8;
const MAX_COMMANDS = 1200;
/** Deterministic bar-width cycle — derived from position only, never from content. */
const BAR_WIDTHS = [0.9, 0.6, 0.8, 0.72, 0.5];
const TEXT_BAR_ALPHA = 0.45;

const PAGE_FALLBACK = "rgba(255,255,255,1)";
/** Neutral slate for images — deliberately constant, never sampled from pixels. */
const IMAGE_FILL = "rgba(203,213,225,1)";
const CONTROL_FILL = "rgba(226,232,240,1)";
const TEXT_FALLBACK = { r: 100, g: 116, b: 139, a: 1 };

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/**
 * Parse a CSS color into rgba components. Accepts only hex and legacy
 * rgb()/rgba() forms (what `getComputedStyle` produces). Anything else —
 * including any arbitrary page-controlled string — returns null, which the
 * planner treats as "use a neutral default or skip". Fully transparent colors
 * also return null.
 */
export function sanitizeColor(input: string | null | undefined): Rgba | null {
  if (!input) return null;
  const s = input.trim();

  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
  if (hex) {
    const raw = hex[1]!;
    const full =
      raw.length === 3
        ? raw
            .split("")
            .map((c) => c + c)
            .join("")
        : raw;
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    const a = full.length === 8 ? parseInt(full.slice(6, 8), 16) / 255 : 1;
    return a === 0 ? null : { r, g, b, a: round2(a) };
  }

  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*(0|1|0?\.\d+|1\.0+)\s*)?\)$/i.exec(s);
  if (rgb) {
    const clamp255 = (v: string): number => Math.min(255, parseInt(v, 10));
    const a = rgb[4] === undefined ? 1 : Math.min(1, parseFloat(rgb[4]));
    if (a === 0) return null;
    return { r: clamp255(rgb[1]!), g: clamp255(rgb[2]!), b: clamp255(rgb[3]!), a: round2(a) };
  }

  return null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function toCss(c: Rgba): string {
  return `rgba(${c.r},${c.g},${c.b},${c.a})`;
}

/**
 * Pure planner: element facts → rounded-rect commands on a vw×vh canvas.
 * Deterministic — identical input always yields an identical plan.
 */
export function planWireframe(
  facts: ElementFact[],
  vw: number,
  vh: number,
  pageBg?: string | null,
): WireframePlan | null {
  if (!(vw > 0) || !(vh > 0)) return null;

  const commands: RectCommand[] = [
    { op: "rect", x: 0, y: 0, w: vw, h: vh, r: 0, fill: sanitized(pageBg) ?? PAGE_FALLBACK },
  ];

  // Paint in depth order; Array.prototype.sort is stable, so document order is
  // the tiebreaker within a depth level.
  const ordered = [...facts].sort((a, b) => a.depth - b.depth);

  for (const f of ordered) {
    if (commands.length >= MAX_COMMANDS) break;

    // Clamp to the viewport, then apply the min-size rule to the visible part.
    const x = Math.max(0, f.x);
    const y = Math.max(0, f.y);
    const w = Math.min(f.x + f.w, vw) - x;
    const h = Math.min(f.y + f.h, vh) - y;
    if (w < MIN_SIZE || h < MIN_SIZE) continue;

    const r = Math.max(0, Math.min(Number.isFinite(f.radius) ? f.radius : 0, Math.min(w, h) / 2));

    switch (f.kind) {
      case "image":
        commands.push(rect(x, y, w, h, r, IMAGE_FILL));
        break;
      case "control":
        commands.push(rect(x, y, w, h, Math.max(r, 6), sanitized(f.fill) ?? CONTROL_FILL));
        break;
      case "block": {
        const fill = sanitized(f.fill);
        if (fill) commands.push(rect(x, y, w, h, r, fill));
        break;
      }
      case "text": {
        const lines = Math.max(1, Math.min(Math.round(f.lines ?? 1), MAX_TEXT_BARS));
        const slotH = h / lines;
        const barH = Math.min(Math.max(slotH * 0.5, 2), 14);
        if (barH < 2) break;
        const base = sanitizeColor(f.textColor ?? undefined) ?? TEXT_FALLBACK;
        const fill = toCss({ ...base, a: round2(base.a * TEXT_BAR_ALPHA) });
        for (let i = 0; i < lines && commands.length < MAX_COMMANDS; i++) {
          const barW = w * BAR_WIDTHS[i % BAR_WIDTHS.length]!;
          if (barW < 4) continue;
          const barY = y + i * slotH + (slotH - barH) / 2;
          commands.push(rect(x, barY, barW, barH, barH / 2, fill));
        }
        break;
      }
    }
  }

  return { width: vw, height: vh, commands };
}

function sanitized(color: string | null | undefined): string | null {
  const c = sanitizeColor(color);
  return c ? toCss(c) : null;
}

function rect(x: number, y: number, w: number, h: number, r: number, fill: string): RectCommand {
  const rd = (n: number): number => Math.round(n * 10) / 10;
  return { op: "rect", x: rd(x), y: rd(y), w: rd(w), h: rd(h), r: rd(r), fill };
}

const SKIP_TAGS = new Set([
  "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "IFRAME", "OBJECT", "EMBED",
  "META", "LINK", "TITLE", "BASE", "SOURCE", "TRACK", "BR", "WBR",
]);
const IMAGE_TAGS = new Set(["IMG", "VIDEO", "CANVAS", "SVG", "PICTURE"]);
const CONTROL_TAGS = new Set(["BUTTON", "INPUT", "SELECT", "TEXTAREA", "PROGRESS", "METER"]);
const MAX_FACTS = 600;
const MAX_DEPTH = 32;

/**
 * Browser-only DOM walk. Records geometry, computed colors and a coarse role per
 * visible element — deliberately never reads text content, input values,
 * attributes or image pixels.
 */
export function collectElementFacts(win: Window & typeof globalThis): CollectedPage | null {
  const doc = win.document;
  if (!doc || !doc.body) return null;
  const vw = win.innerWidth;
  const vh = win.innerHeight;
  if (!(vw > 0) || !(vh > 0)) return null;

  const facts: ElementFact[] = [];

  const walk = (el: Element, depth: number): void => {
    if (facts.length >= MAX_FACTS || depth > MAX_DEPTH) return;
    const tag = el.tagName.toUpperCase();
    if (SKIP_TAGS.has(tag)) return;

    const style = win.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return;

    const box = el.getBoundingClientRect();
    const base = {
      depth,
      x: box.left,
      y: box.top,
      w: box.width,
      h: box.height,
      radius: parseFloat(style.borderTopLeftRadius) || 0,
    };

    // Surface: image beats control beats plain background block.
    const bg = style.backgroundColor;
    const hasBg = !!bg && bg !== "transparent" && bg !== "rgba(0, 0, 0, 0)";
    if (IMAGE_TAGS.has(tag) || (style.backgroundImage && style.backgroundImage !== "none")) {
      facts.push({ ...base, kind: "image" });
    } else if (CONTROL_TAGS.has(tag)) {
      facts.push({ ...base, kind: "control", fill: hasBg ? bg : null });
    } else if (hasBg) {
      facts.push({ ...base, kind: "block", fill: bg });
    }

    // Text: presence + approximate line count only. The text itself is never read.
    let hasText = false;
    for (const child of el.childNodes) {
      if (child.nodeType === 3 && (child.nodeValue ?? "").trim().length > 0) {
        hasText = true;
        break;
      }
    }
    if (hasText) {
      const lineHeight = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 14) * 1.4;
      const lines = Math.max(1, Math.round(box.height / Math.max(lineHeight, 1)));
      facts.push({ ...base, kind: "text", lines, textColor: style.color });
    }

    for (const child of el.children) walk(child, depth + 1);
  };

  walk(doc.body, 0);

  let pageBg: string | null = null;
  for (const el of [doc.body, doc.documentElement]) {
    const bg = win.getComputedStyle(el).backgroundColor;
    if (bg && bg !== "transparent" && bg !== "rgba(0, 0, 0, 0)") {
      pageBg = bg;
      break;
    }
  }

  return { facts, vw, vh, pageBg };
}

/** Rasterize a plan to a base64 PNG (no data-URL prefix), longest side `maxDim`. */
export function renderWireframePng(plan: WireframePlan, maxDim = 400): string | null {
  if (typeof document === "undefined") return null;
  try {
    const scale = Math.min(1, maxDim / Math.max(plan.width, plan.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(plan.width * scale));
    canvas.height = Math.max(1, Math.round(plan.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.scale(scale, scale);
    for (const c of plan.commands) {
      ctx.fillStyle = c.fill;
      pathRoundedRect(ctx, c.x, c.y, c.w, c.h, c.r);
      ctx.fill();
    }
    const dataUrl = canvas.toDataURL("image/png");
    const prefix = "data:image/png;base64,";
    return dataUrl.startsWith(prefix) ? dataUrl.slice(prefix.length) : null;
  } catch {
    return null;
  }
}

function pathRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  const rr = Math.min(r, w / 2, h / 2);
  if (rr <= 0) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Collect + plan + render the current viewport. Null when nothing useful to draw. */
export function captureWireframeThumbnail(win?: Window & typeof globalThis): string | null {
  const w = win ?? (typeof window !== "undefined" ? window : undefined);
  if (!w) return null;
  try {
    const page = collectElementFacts(w);
    if (!page) return null;
    const plan = planWireframe(page.facts, page.vw, page.vh, page.pageBg);
    if (!plan || plan.commands.length < 2) return null;
    return renderWireframePng(plan);
  } catch {
    return null;
  }
}
