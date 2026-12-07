/**
 * Canonical layouts (D129, retest 5): the reading order a person expects on the shapes
 * slides are made of, pinned so a new heuristic can't quietly break an old shape. Each case
 * names its layers in the order they must first show (a subsequence of the slide's reading
 * order), and is checked at every level and pacing: no layer named later shows earlier
 * (under focus, the punched point's own click aside).
 *
 * The inputs are the reviewer's (retest 4 review): boxes with captions under them, a 2×2
 * grid with notes, a legend, boxes with labels beside them, a column chart with values over
 * its columns, cards with captions on a canvas, tiles with a badge, an alternating timeline,
 * a staircase, the vaccines "vs" and its two rows, a cycle.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createDeck, createSlide, element, frame } from "../builders.js";
import {
  CHOREOGRAPHY_PACINGS,
  type ChoreographyUnit,
  choreograph,
  choreographyUnits,
} from "../choreography.js";
import type { Deck, Slide } from "../schema/deck.js";
import { MOTION_LEVELS } from "../schema/motion.js";
import type { Node } from "../schema/node.js";
import { scheduleSlide } from "../timeline.js";
import { validateDeck } from "../validate.js";

// ── Builders: free layers on a canvas under a title ───────────────────────────────────────
const free = (x: number, y: number, width: number | "hug", height?: number) => ({
  positioning: "free" as const,
  position: { x, y },
  width,
  ...(height !== undefined && { height }),
});
const rect = (id: string, x: number, y: number, w: number, h: number) =>
  element("shape", { shape: "rect", fill: "$color.primary" }, { id, ...free(x, y, w, h) });
const ell = (id: string, x: number, y: number, w: number, h: number) =>
  element("shape", { shape: "ellipse", fill: "$color.primary" }, { id, ...free(x, y, w, h) });
const txt = (
  id: string,
  content: string,
  style: string,
  x: number,
  y: number,
  w: number | "hug" = "hug",
  props: Record<string, unknown> = {},
) => element("text", { content, style: `$text.${style}`, ...props }, { id, ...free(x, y, w) });
const line = (id: string, x: number, y: number, w: number, h: number) =>
  element("line", {}, { id, ...free(x, y, w, h) });
const card = (id: string, x: number, y: number, w: number, h: number) =>
  frame({
    id,
    layout: { mode: "stack", direction: "column", gap: 8, padding: 16 },
    style: { fill: "$color.surface" },
    ...free(x, y, w, h),
    children: [
      element("text", { content: `Plan ${id}`, style: "$text.h3" }, { id: `${id}-h` }),
      element(
        "text",
        { content: "Some description of the plan that is a sentence.", style: "$text.body" },
        { id: `${id}-b` },
      ),
    ],
  });
const slideOf = (w: number, h: number, children: Node[]) =>
  createSlide({
    id: "s",
    children: [
      element("text", { content: "Title", style: "$text.h1" }, { id: "t" }),
      frame({
        id: "d",
        layout: { mode: "absolute" },
        ...free(100, 200, w, h),
        children,
      }),
    ],
  });

// ── Reading it back ───────────────────────────────────────────────────────────────────────
/** The slide's reading order: each unit, a drawing as its parts in the order they enter. */
const readingOrder = (deck: Deck, slide: Slide): string[] =>
  choreographyUnits(slide, deck.stage, deck.theme).flatMap((u: ChoreographyUnit) =>
    u.drawing && u.items ? u.items.map((n) => n.id) : [u.node.id],
  );
/** When each layer first shows: [step, ms]; layers that never animate show at [-1, 0]. */
const firstShows = (deck: Deck, slide: Slide, pacing: (typeof CHOREOGRAPHY_PACINGS)[number]) => {
  const { animations } = choreograph(deck, slide, { pacing });
  const at = new Map<string, [number, number]>();
  scheduleSlide({ ...slide, animations }).forEach((step, i) => {
    for (const { animation, start } of step.animations) {
      if (!at.has(animation.target)) at.set(animation.target, [i, start]);
    }
  });
  return (id: string) => at.get(id);
};
const before = (a: [number, number], b: [number, number]) =>
  a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]);

/** `expected` is the order these layers read in, and none shows before one named earlier. */
function expectReads(slide: Slide, expected: string[], deck0?: Deck) {
  const base = deck0 ?? createDeck({ title: "t", slides: [slide] });
  const order = readingOrder(base, slide).filter((id) => expected.includes(id));
  expect(order).toEqual(expected);
  for (const motionLevel of MOTION_LEVELS) {
    for (const pacing of CHOREOGRAPHY_PACINGS) {
      const shows = firstShows({ ...base, motionLevel }, slide, pacing);
      for (let i = 1; i < expected.length; i++) {
        const [a, b] = [shows(expected[i - 1] ?? ""), shows(expected[i] ?? "")];
        if (!a || !b) continue; // still at this level: there from the start
        // Focus brings the slide in at once, the main point on a click of its own.
        if (pacing === "focus" && (a[0] > 0 || b[0] > 0)) continue;
        expect(
          before(a, b),
          `${motionLevel} ${pacing}: ${expected[i - 1]} before ${expected[i]}`,
        ).toBe(true);
      }
    }
  }
}

describe("canonical layouts read as a person reads them (D129, retest 5)", () => {
  it("(a) boxes stacked 200 px apart, each with a caption 8 px under it", () => {
    expectReads(
      slideOf(1000, 450, [
        rect("p1", 0, 0, 300, 120),
        txt("n1", "Input", "caption", 100, 128, 100),
        rect("p2", 0, 200, 300, 120),
        txt("n2", "Process", "caption", 100, 328, 100),
      ]),
      ["p1", "n1", "p2", "n2"],
    );
  });

  it("(b) a 2×2 grid with a note under each box: each note right after its box", () => {
    for (const rowGap of [60, 90]) {
      const y2 = 150 + rowGap;
      expectReads(
        slideOf(1000, 450, [
          rect("a", 0, 0, 300, 150),
          txt("na", "note A", "caption", 100, 158, 100),
          rect("b", 340, 0, 300, 150),
          txt("nb", "note B", "caption", 440, 158, 100),
          rect("c", 0, y2, 300, 150),
          txt("nc", "note C", "caption", 100, y2 + 158, 100),
          rect("d2", 340, y2, 300, 150),
          txt("nd", "note D", "caption", 440, y2 + 158, 100),
        ]),
        ["a", "na", "b", "nb", "c", "nc", "d2", "nd"],
      );
    }
  });

  it("(c) a legend: swatch, its text, the next swatch", () => {
    expectReads(
      slideOf(1000, 200, [
        rect("s1", 0, 0, 24, 24),
        txt("t1", "Revenue", "caption", 34, 0, 100),
        rect("s2", 180, 0, 24, 24),
        txt("t2", "Costs", "caption", 214, 0, 100),
        rect("s3", 360, 0, 24, 24),
        txt("t3", "Profit", "caption", 394, 0, 100),
      ]),
      ["s1", "t1", "s2", "t2", "s3", "t3"],
    );
  });

  it("(d) a row of boxes, each with a label to its right", () => {
    expectReads(
      slideOf(1000, 200, [
        rect("b1", 0, 0, 100, 100),
        txt("t1", "Alpha", "caption", 112, 40, 80),
        rect("b2", 220, 0, 100, 100),
        txt("t2", "Beta", "caption", 332, 40, 80),
        rect("b3", 440, 0, 100, 100),
        txt("t3", "Gamma", "caption", 552, 40, 80),
      ]),
      ["b1", "t1", "b2", "t2", "b3", "t3"],
    );
  });

  it("(e) a column chart with each value over its column, a shorter one among them", () => {
    expectReads(
      slideOf(1400, 400, [
        rect("c1", 0, 100, 80, 200),
        txt("w1", "40", "caption", 20, 60, 40),
        rect("c2", 120, 160, 80, 140),
        txt("w2", "30", "caption", 140, 120, 40),
        rect("c3", 240, 100, 80, 200),
        txt("w3", "40", "caption", 260, 60, 40),
        rect("c4", 360, 200, 80, 100),
        txt("w4", "20", "caption", 380, 160, 40),
      ]),
      ["c1", "w1", "c2", "w2", "c3", "w3", "c4", "w4"],
    );
  });

  it("(f) cards in a column on a canvas, a caption under each", () => {
    expectReads(
      slideOf(1000, 450, [
        card("c1", 0, 0, 300, 150),
        txt("cap1", "Caption one", "caption", 100, 158, 100),
        card("c2", 0, 200, 300, 150),
        txt("cap2", "Caption two", "caption", 100, 358, 100),
      ]),
      ["c1", "cap1", "c2", "cap2"],
    );
  });

  it("(g) narrow tiles with a badge on the middle one: the badge after its tile", () => {
    expectReads(
      slideOf(1400, 500, [
        card("c1", 0, 0, 200, 300),
        card("c2", 220, 0, 200, 300),
        txt("badge", "BEST VALUE", "caption", 250, 20, 140),
        card("c3", 440, 0, 200, 300),
      ]),
      ["c1", "c2", "badge", "c3"],
    );
    expectReads(
      slideOf(1400, 500, [
        card("c1", 0, 0, 200, 300),
        card("c2", 220, 0, 200, 300),
        txt("badge", "BEST VALUE", "caption", 250, 20, 140),
        card("c3", 440, 0, 200, 300),
        card("c4", 660, 0, 200, 300),
      ]),
      ["c1", "c2", "badge", "c3", "c4"],
    );
  });

  it("(h) an alternating timeline reads in time, each dot with its card", () => {
    for (const dots of [true, false]) {
      const children = [line("spine", 0, 210, 1150, 4)];
      for (let i = 0; i < 6; i++) {
        const x = i * 190;
        const above = i % 2 === 0;
        if (dots) children.push(ell(`dot${i}`, x + 50, 202, 20, 20));
        children.push(rect(`card${i}`, x, above ? 40 : 260, 150, 100));
        children.push(txt(`yr${i}`, `20${10 + i}`, "caption", x + 20, above ? 60 : 280, 100));
      }
      const slide = slideOf(1200, 440, children);
      expectReads(
        slide,
        [0, 1, 2, 3, 4, 5].map((i) => `card${i}`),
      );
      // Each year on its card, right after it; each dot beside its card.
      const order = readingOrder(createDeck({ title: "t" }), slide);
      for (let i = 0; i < 6; i++) {
        expect(order.indexOf(`yr${i}`), `yr${i}`).toBeGreaterThan(order.indexOf(`card${i}`));
        if (dots) {
          const [d, c] = [order.indexOf(`dot${i}`), order.indexOf(`card${i}`)];
          const next = order.indexOf(`card${i + 1}`);
          expect(d > order.indexOf(`card${i - 1}`) && (next < 0 || d < next), `dot${i}`).toBe(true);
          expect(Math.abs(d - c)).toBeLessThanOrEqual(2);
        }
      }
    }
  });

  it("(i) a rising staircase reads left to right, with or without labels", () => {
    for (const [dy, labels] of [
      [100, true],
      [110, true],
      [100, false],
      [120, false],
    ] as const) {
      const children: Node[] = [];
      for (let i = 0; i < 4; i++) {
        children.push(rect(`s${i}`, i * 220, 360 - i * dy, 200, 60));
        if (labels) {
          children.push(txt(`l${i}`, `Step ${i}`, "caption", i * 220 + 60, 380 - i * dy, 100));
        }
      }
      expectReads(slideOf(1100, 500, children), ["s0", "s1", "s2", "s3"]);
    }
  });

  it('(l) "vs" or "→" between two cards comes after both, however near one it sits', () => {
    expectReads(
      slideOf(1400, 500, [
        card("c1", 0, 0, 340, 360),
        txt("vs", "vs", "caption", 355, 160, 40),
        card("c2", 400, 0, 340, 360),
      ]),
      ["c1", "c2", "vs"],
    );
    expectReads(
      slideOf(1400, 500, [
        card("c1", 0, 0, 300, 300),
        txt("ar", "→", "h2", 320, 130, 40),
        card("c2", 380, 0, 300, 300),
        txt("ar2", "→", "h2", 700, 130, 40),
        card("c3", 760, 0, 300, 300),
      ]),
      ["c1", "c2", "ar", "c3", "ar2"],
    );
  });

  it("(k) a cycle of nodes round a circle reads clockwise from the top", () => {
    for (const n of [4, 6]) {
      const [r, cx, cy, w, h] = [250, 300, 300, 160, 70];
      const nodes = Array.from({ length: n }, (_, i) => {
        const angle = (i * 2 * Math.PI) / n;
        return rect(
          `n${i}`,
          Math.round(cx + r * Math.sin(angle) - w / 2),
          Math.round(cy - r * Math.cos(angle) - h / 2),
          w,
          h,
        );
      });
      expectReads(
        slideOf(700, 700, nodes),
        nodes.map((node) => node.id),
      );
    }
  });
});

describe("canonical layouts from real decks (D129)", () => {
  const load = (name: string) => {
    const file = new URL(`./fixtures/choreography/${name}.json`, import.meta.url);
    const valid = validateDeck(JSON.parse(readFileSync(file, "utf8")));
    if (!valid.ok) throw new Error(valid.errors[0]?.message);
    return valid.deck;
  };

  it('(j) the vaccines diagram: two rows in turn, "vs" after both its boxes', () => {
    const deck = load("vaccines");
    const slide = { ...(deck.slides[0] as Slide), motionLevel: undefined };
    expectReads(
      slide,
      ["s6-b1", "s6-b2", "s6-b3", "s6-b4", "s6-b5", "s6-v1", "s6-v2", "s6-vs"],
      deck,
    );
    expectReads(slide, ["s6-b2", "s6-n2", "s6-b3"], deck);
  });
});
