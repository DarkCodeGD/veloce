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
 * a staircase, the vaccines "vs" and its two rows, a cycle. Retest 6 (D130) adds tight
 * grids, lone parts in rows (an org chart's root, a banner, a button), a heading over a
 * drawing, a hero symbol, lines that aren't timelines, a bar chart, and the coffee deck.
 * Retest 7 (D130) adds overlapping staircases, names on diagram boxes, bigger and off-centre
 * timeline markers, lone texts above and below, a vertical timeline's captions, a corrupt
 * deck's repeated IDs, and the city water deck (an org chart, a timeline of dates, a focus
 * on a stat card's figure).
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

/** Each click's layers under `build` at `lively`, in order: [step][target]. */
const clicks = (deck: Deck, slide: Slide, level: Deck["motionLevel"] = "lively") => {
  const { animations } = choreograph({ ...deck, motionLevel: level }, slide, { pacing: "build" });
  return scheduleSlide({ ...slide, animations }).map((step) => [
    ...new Set(step.animations.filter((a) => !a.forever).map((a) => a.animation.target)),
  ]);
};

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

describe("canonical layouts, retest 6 (D130)", () => {
  it("(m) a tight 2×2 grid reads as a Z, never round like a cycle", () => {
    for (const [w, h, gap] of [
      [300, 200, 24],
      [200, 200, 24],
      [300, 200, 16],
    ] as const) {
      expectReads(
        slideOf(1000, 500, [
          rect("b00", 0, 0, w, h),
          rect("b01", w + gap, 0, w, h),
          rect("b10", 0, h + gap, w, h),
          rect("b11", w + gap, h + gap, w, h),
        ]),
        ["b00", "b01", "b10", "b11"],
      );
    }
    expectReads(
      slideOf(1000, 500, [
        card("b00", 0, 0, 300, 200),
        card("b01", 324, 0, 300, 200),
        card("b10", 0, 224, 300, 200),
        card("b11", 324, 224, 300, 200),
      ]),
      ["b00", "b01", "b10", "b11"],
    );
  });

  it("(n) a lone part is a row: an org chart's root, a banner over cards, a button under them", () => {
    expectReads(
      slideOf(1200, 500, [
        rect("root", 400, 0, 300, 100),
        rect("k1", 0, 250, 300, 100),
        rect("k2", 400, 250, 300, 100),
        rect("k3", 800, 250, 300, 100),
      ]),
      ["root", "k1", "k2", "k3"],
    );
    expectReads(
      slideOf(1200, 500, [
        card("a", 0, 150, 300, 250),
        card("b", 400, 150, 300, 250),
        card("c", 800, 150, 300, 250),
        rect("ban", 200, 0, 700, 100),
      ]),
      ["ban", "a", "b", "c"],
    );
    expectReads(
      slideOf(1200, 500, [
        card("a", 0, 0, 300, 250),
        card("b", 400, 0, 300, 250),
        card("c", 800, 0, 300, 250),
        card("cta", 450, 330, 200, 120),
      ]),
      ["a", "b", "c", "cta"],
    );
  });

  it("(o) an h2 over a drawing is a heading, not a part: it comes before the drawing", () => {
    const slide = slideOf(1200, 500, [
      rect("b0", 0, 100, 200, 100),
      txt("bl0", "Box", "caption", 0, 210, 100),
      txt("hd", "Overview", "h2", 0, 0),
      rect("b1", 300, 100, 200, 100),
      txt("bl1", "Box", "caption", 300, 210, 100),
      rect("b2", 600, 100, 200, 100),
    ]);
    expectReads(slide, ["hd", "b0", "bl0", "b1", "bl1", "b2"]);
    const deck = createDeck({ title: "t", slides: [slide] });
    const drawing = choreographyUnits(slide, deck.stage).find((u) => u.drawing);
    expect(drawing?.items?.map((n) => n.id)).not.toContain("hd");
  });

  it("(p) a hero slide's big symbol is its title when nothing else can be", () => {
    for (const symbol of ["?", "🚀", "%", "—", "❤️", "👩‍💻"]) {
      const slide = createSlide({
        id: "s",
        children: [
          element("text", { content: symbol, style: "$text.display" }, { id: "big" }),
          element("text", { content: "Ready for launch", style: "$text.lead" }, { id: "lead" }),
        ],
      });
      const deck = createDeck({ title: "t", slides: [slide] });
      const units = choreographyUnits(slide, deck.stage);
      expect(units.find((u) => u.node.id === "big")?.role, symbol).toBe("title");
      expect(clicks(deck, slide)[0], symbol).toContain("big");
    }
    // Beside a real title, a symbol is never the title (D3); right before it in its frame
    // (a quote's big "“"), it comes in with it (retest 7).
    const slide = createSlide({
      id: "s",
      children: [
        element("text", { content: "“", style: "$text.display" }, { id: "big" }),
        element("text", { content: "Design is how it works.", style: "$text.h1" }, { id: "title" }),
        element("text", { content: "Steve Jobs", style: "$text.caption" }, { id: "by" }),
      ],
    });
    const deck = createDeck({ title: "t", slides: [slide] });
    const units = choreographyUnits(slide, deck.stage);
    expect(units.find((u) => u.role === "title" && !u.companion)?.node.id).toBe("title");
    expect(units.find((u) => u.node.id === "big")?.companion).toBe(true);
    expect(clicks(deck, slide)[0]).toEqual(["big", "title"]);
  });

  it("(q) a line behind icons, or a gridline across bars, isn't a timeline", () => {
    const slides = [
      slideOf(1400, 400, [
        line("deco", 0, 88, 1200, 24),
        ...[0, 1, 2, 3].flatMap((i) => [
          rect(`ic${i}`, 100 + i * 300, 50, 100, 100),
          txt(`f${i}`, `Feature ${i}`, "caption", 100 + i * 300, 170, 100),
        ]),
      ]),
      slideOf(1400, 500, [
        line("grid", 0, 188, 1000, 24),
        ...[0, 1, 2, 3].map((i) => rect(`bar${i}`, 50 + i * 200, 100 + i * 20, 120, 400 - i * 20)),
      ]),
    ];
    for (const slide of slides) {
      const deck = createDeck({ title: "t", slides: [slide] });
      const units = choreographyUnits(slide, deck.stage);
      expect(units.some((u) => u.events)).toBe(false);
      // One drawing, one click (D2).
      expect(clicks(deck, slide)).toHaveLength(2);
    }
  });

  it("(r) a bar chart reads row by row: each bar with its value, longest or not", () => {
    expectReads(
      slideOf(1400, 400, [
        rect("b1", 0, 0, 700, 40),
        txt("v1", "70", "caption", 710, 5, 40),
        rect("b2", 0, 60, 580, 40),
        txt("v2", "58", "caption", 590, 65, 40),
        rect("b3", 0, 120, 560, 40),
        txt("v3", "56", "caption", 570, 125, 40),
      ]),
      ["b1", "v1", "b2", "v2", "b3", "v3"],
    );
  });
});

describe("canonical layouts from the coffee deck (retest 6, D130)", () => {
  const file = new URL("./fixtures/choreography/coffee.json", import.meta.url);
  const valid = validateDeck(JSON.parse(readFileSync(file, "utf8")));
  if (!valid.ok) throw new Error(valid.errors[0]?.message);
  const deck = valid.deck;
  const slideOf = (id: string) =>
    ({ ...deck.slides.find((s) => s.id === id), motionLevel: undefined }) as Slide;

  it("s3: the lead comes with the title, then a bullet a click", () => {
    const steps = clicks(deck, slideOf("s3"));
    expect(steps[0]).toEqual(["s3-title", "s3-body"]);
    expect(steps).toHaveLength(5);
  });

  it("s4: each note in its step's click, each arrow with the later step: six clicks", () => {
    const slide = slideOf("s4");
    expectReads(slide, ["p1", "n1", "p2", "n2", "p3", "n3", "p4", "n4", "p5", "n5", "p6"], deck);
    const steps = clicks(deck, slide);
    expect(steps).toHaveLength(7);
    for (const n of [1, 2, 3, 4, 5, 6]) {
      const at = steps.findIndex((s) => s.includes(`p${n}`));
      expect(steps[at], `p${n}`).toContain(`n${n}`);
      if (n > 1 && n !== 4) expect(steps[at], `p${n}`).toContain(`a${n > 4 ? n - 2 : n - 1}`);
    }
    expect(steps.find((s) => s.includes("p4"))).toContain("c1");
  });

  it("s5: a timeline of direct children: the spine with the slide, then an event a click", () => {
    const steps = clicks(deck, slideOf("s5"));
    expect(steps[0]).toEqual(["s5-title", "spine"]);
    expect(steps.slice(1)).toEqual([1, 2, 3, 4, 5].map((n) => [`d${n}`, `y${n}`, `t${n}`]));
  });

  it("s8: a note far from every step keeps its place: top left, first", () => {
    expectReads(slideOf("s8"), ["stair-note", "stair1", "stair2", "stair3", "stair4"], deck);
  });

  it("s9: a drawn bar chart: the axis and legend, then each row's bar, label and value", () => {
    expectReads(
      slideOf("s9"),
      [
        "axis",
        "lg-a-sw",
        "lg-a",
        "lg-r-sw",
        "lg-r",
        ...[1, 2, 3, 4, 5].flatMap((n) => [`b${n}`, `l${n}`, `v${n}`]),
      ],
      deck,
    );
  });
});

describe("canonical layouts, retest 7 (D130)", () => {
  /** Four steps, each `dx` along and 140 px up (or down), `w` wide: overlap 1 − dx / w. */
  const stair = (w: number, dx: number, up: boolean, cards: boolean) =>
    // Under half the slide's height: a frame half the slide or more both ways is a section.
    slideOf(
      1400,
      500,
      [0, 1, 2, 3].map((i) => {
        const y = (up ? 3 - i : i) * 100;
        return cards ? card(`s${i}`, i * dx, y, w, 160) : rect(`s${i}`, i * dx, y, w, 60);
      }),
    );

  it("(s) a staircase reads left to right however much its steps overlap", () => {
    for (const overlap of [0, 0.33, 0.6, 0.8]) {
      for (const up of [true, false]) {
        for (const cards of [false, true]) {
          const w = 300;
          const slide = stair(w, Math.round(w * (1 - overlap)) || 1, up, cards);
          expectReads(slide, ["s0", "s1", "s2", "s3"]);
        }
      }
    }
  });

  it("(t) an h2 or h3 name on a diagram's box is its label: the diagram stays one click", () => {
    for (const style of ["h2", "h3"]) {
      const names = ["API", "Cache", "DB"];
      const slide = slideOf(1200, 300, [
        ...names.flatMap((name, i) => [
          rect(`b${i}`, i * 400, 0, 300, 120),
          txt(`l${i}`, name, style, i * 400 + 20, 40, 260),
        ]),
        line("a0", 300, 48, 100, 24),
        line("a1", 700, 48, 100, 24),
      ]);
      expectReads(slide, ["b0", "l0", "b1", "l1", "b2", "l2"]);
      const deck = createDeck({ title: "t", slides: [slide] });
      expect(clicks(deck, slide), style).toHaveLength(2);
    }
  });

  it("(u) timeline markers: numbered circles, a dot off the line, a dot hanging from it", () => {
    const timeline = (size: number, off: number, numbered: boolean) => {
      const children: Node[] = [line("spine", 0, 88, 1100, 24)];
      for (let i = 0; i < 4; i++) {
        const [x, y] = [60 + i * 250 - size / 2, 100 - size / 2 + off];
        children.push(ell(`d${i}`, x, y, size, size));
        if (numbered) {
          children.push(
            txt(`n${i}`, String(i + 1), "caption", x + size / 2 - 8, y + size / 2 - 12, 20),
          );
        }
        children.push(txt(`y${i}`, `${2020 + i}`, "h3", x - 20, 150, 120));
        children.push(txt(`c${i}`, `Event ${i} happened here`, "body", x - 20, 210, 200));
      }
      return slideOf(1200, 400, children);
    };
    for (const [size, off, numbered] of [
      [56, 0, true],
      [64, 0, true],
      [12, 5, false],
      [24, 12, false],
    ] as const) {
      const slide = timeline(size, off, numbered);
      const deck = createDeck({ title: "t", slides: [slide] });
      const steps = clicks(deck, slide);
      const label = `${size} px, ${off} off`;
      expect(steps[0], label).toEqual(["t", "spine"]);
      expect(steps.slice(1), label).toEqual(
        [0, 1, 2, 3].map((i) => [`d${i}`, ...(numbered ? [`n${i}`] : []), `y${i}`, `c${i}`]),
      );
    }
  });

  it("(v) a lone text: above everything first, below everything last", () => {
    const cards = [0, 1, 2].map((i) => card(`c${i}`, i * 400, 150, 300, 200));
    const summary = "Together these three plans cover every team size";
    expectReads(slideOf(1200, 500, [...cards, txt("sum", summary, "body", 100, 440, 1000)]), [
      "c0",
      "c1",
      "c2",
      "sum",
    ]);
    expectReads(
      slideOf(1200, 500, [...cards, txt("foot", "Prices exclude tax", "small", 800, 460, 400)]),
      ["c0", "c1", "c2", "foot"],
    );
    expectReads(
      slideOf(1200, 500, [txt("head", "Choose the plan that fits", "body", 200, 0, 800), ...cards]),
      ["head", "c0", "c1", "c2"],
    );
  });

  it("(w) a vertical timeline: a caption set below and right of its dot is its event's", () => {
    const children: Node[] = [
      element(
        "line",
        { from: { x: 0.5, y: 0 }, to: { x: 0.5, y: 1 } },
        { id: "spine", ...free(90, 0, 24, 480) },
      ),
    ];
    for (let i = 0; i < 4; i++) {
      const y = 40 + i * 120 - 8;
      children.push(ell(`d${i}`, 94, y, 16, 16));
      children.push(txt(`c${i}`, "Event number happened here", "body", 190, y + 24, 300));
    }
    const slide = slideOf(900, 560, children);
    const deck = createDeck({ title: "t", slides: [slide] });
    const timeline = choreographyUnits(slide, deck.stage).find((u) => u.events);
    expect(timeline?.events?.slice(1).map((e) => e.map((n) => n.id))).toEqual(
      [0, 1, 2, 3].map((i) => [`d${i}`, `c${i}`]),
    );
  });

  it("(x) a corrupt deck's repeated IDs never hang choreography", () => {
    const slide = slideOf(1000, 400, [rect("d", 0, 0, 100, 100), rect("e", 200, 0, 100, 100)]);
    const deck = createDeck({ title: "t", slides: [slide] });
    for (const motionLevel of MOTION_LEVELS) {
      for (const pacing of CHOREOGRAPHY_PACINGS) {
        expect(
          choreograph({ ...deck, motionLevel }, slide, { pacing }).animations.length,
        ).toBeGreaterThan(0);
      }
    }
    // The root's own ID on a child, too.
    const root = createSlide({
      id: "s2",
      children: [element("text", { content: "Title", style: "$text.h1" }, { id: "t" })],
    });
    const echo = {
      ...root,
      root: {
        ...root.root,
        children: [...root.root.children, rect(root.root.id, 0, 0, 100, 100)],
      },
    } as Slide;
    expect(() => choreograph(deck, echo, { pacing: "build" })).not.toThrow();
  });
});

describe("canonical layouts from the city water deck (retest 7, D130)", () => {
  const file = new URL("./fixtures/choreography/city-water.json", import.meta.url);
  const valid = validateDeck(JSON.parse(readFileSync(file, "utf8")));
  if (!valid.ok) throw new Error(valid.errors[0]?.message);
  const deck = valid.deck;
  const slideOf = (id: string) =>
    ({ ...deck.slides.find((s) => s.id === id), motionLevel: undefined }) as Slide;

  it("s9: an org chart: the root with its line and bus, then a department a click", () => {
    const slide = slideOf("s9");
    expectReads(slide, ["o-root", "o-a", "o-b", "o-c"], deck);
    expect(clicks(deck, slide)).toEqual([
      ["s9-title"],
      ["o-root", "o-l0", "o-h"],
      ["o-a", "o-a-d", "o-l1"],
      ["o-b", "o-b-d", "o-l2"],
      ["o-c", "o-c-d", "o-l3"],
    ]);
  });

  it("s6: a timeline of dates: nothing counts up, each event dot, year, caption", () => {
    const slide = slideOf("s6");
    for (const motionLevel of MOTION_LEVELS) {
      const { animations } = choreograph({ ...deck, motionLevel }, slide, { pacing: "build" });
      expect(
        animations.some((a) => a.effect?.name === "count-up"),
        motionLevel,
      ).toBe(false);
    }
    expect(clicks(deck, slide).slice(1)).toEqual(
      [1, 2, 3, 4].map((n) => [`d${n}`, `y${n}`, `c${n}`]),
    );
  });

  it("s5: focus on a stat card's figure: everything with the slide, then it pulses", () => {
    const slide = slideOf("s5");
    for (const motionLevel of MOTION_LEVELS) {
      const { animations } = choreograph({ ...deck, motionLevel }, slide, {
        pacing: "focus",
        emphasize: ["k2-n"],
      });
      const steps = scheduleSlide({ ...slide, animations });
      expect(steps, motionLevel).toHaveLength(2);
      expect(
        steps[1]?.animations.map((a) => a.animation.target),
        motionLevel,
      ).toEqual(["k2-n"]);
    }
  });
});
