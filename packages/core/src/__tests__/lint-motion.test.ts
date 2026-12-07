/**
 * Motion lint (D126): motion that plays without error but quietly doesn't show, found by
 * agents testing the animation tools. Each rule names the layer and the fix.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createDeck, createSlide, element, frame } from "../builders.js";
import type { EffectResolver } from "../evaluate.js";
import { type LintIssue, lintDeck } from "../lint.js";
import type { Animation } from "../schema/animation.js";
import type { Deck, Slide } from "../schema/deck.js";
import { validateDeck } from "../validate.js";

/** A tiny effect set: an entrance, a flip and a loop, like the built-ins. */
const effects: EffectResolver = (effect): ReturnType<EffectResolver> => {
  switch (effect.name) {
    case "fade-in":
      return {
        duration: 400,
        tracks: {
          opacity: [
            { at: 0, value: 0 },
            { at: 1, value: 1 },
          ],
        },
      };
    case "flip-in":
      return {
        duration: 400,
        tracks: {
          rotateX: [
            { at: 0, value: -45 },
            { at: 1, value: 0 },
          ],
        },
      };
    case "float":
    case "bounce":
      return {
        duration: 1000,
        tracks: {
          y: [
            { at: 0, value: 0 },
            { at: 0.5, value: -10 },
            { at: 1, value: 0 },
          ],
        },
      };
    case "count-up":
      return {
        duration: 400,
        tracks: {
          opacity: [
            { at: 0, value: 0 },
            { at: 1, value: 1 },
          ],
        },
      };
    case "zoom-in":
      return {
        duration: 400,
        tracks: {
          scale: [{ at: 0, value: (effect.params as { scale?: number } | undefined)?.scale ?? 2 }],
          opacity: [{ at: 0, value: 0 }],
        },
      };
    case "pop-in":
      return {
        duration: 400,
        easing: { spring: { bounce: 0.4 } },
        tracks: { scale: [{ at: 0, value: 0.5 }], opacity: [{ at: 0, value: 0 }] },
      };
    case "pulse":
      return { duration: 400, tracks: { scale: [{ at: 0.5, value: 1.06 }] } };
    case "zoom-out":
      return { duration: 400, tracks: { scale: [{ at: 1, value: 2 }] } };
    default:
      return null;
  }
};
const effectWarning = (effect: { name: string }, target: { id: string }) =>
  effect.name === "count-up" && target.id === "words"
    ? { message: "count-up has no number to count", fix: "Use another entrance." }
    : undefined;

const text = (id: string, content: string, extra: Record<string, unknown> = {}) =>
  element("text", { content, style: "$text.h1" }, { id, ...extra });
const anim = (
  id: string,
  target: string,
  effect: string,
  extra: Partial<Animation> = {},
): Animation => ({
  id,
  target,
  trigger: "withPrevious",
  effect: { name: effect },
  ...extra,
});
const withAnimations = (slide: Slide, animations: Animation[]): Slide => ({ ...slide, animations });
const lint = (deck: Deck): LintIssue[] =>
  lintDeck(deck, { motion: { effects, effectWarning } }).filter((i) =>
    ["morph-blocked", "flat-turn", "effect-misfit"].includes(i.rule),
  );

describe("motion lint (D126)", () => {
  const one = createSlide({ id: "one", children: [text("a-star", "★", { matchKey: "star" })] });
  const two = createSlide({
    id: "two",
    transition: { type: "morph" },
    children: [text("b-star", "★", { matchKey: "star" })],
  });

  it("flags a morph partner with its own entrance, or a loop as its slide leaves", () => {
    const deck = createDeck({
      title: "Motion",
      slides: [
        withAnimations(one, [anim("a1", "a-star", "float", { repeat: "forever" })]),
        withAnimations(two, [anim("b1", "b-star", "fade-in")]),
      ],
    });
    const issues = lint(deck);
    expect(issues.map((i) => [i.slideId, i.nodeIds[0]])).toEqual([
      ["one", "a-star"],
      ["two", "b-star"],
    ]);
    expect(issues[0]?.message).toMatch(/loops as slide "one" ends/);
    expect(issues[1]?.message).toMatch(/has its own entrance/);
    expect(issues[1]?.fix).toMatch(/Remove "b-star"'s entrance/);
    // Without a morph, the same animations are fine.
    const cut = createDeck({
      title: "Motion",
      slides: [
        one,
        withAnimations({ ...two, transition: { type: "fade" } }, [anim("b1", "b-star", "fade-in")]),
      ],
    });
    expect(lint(cut)).toEqual([]);
  });

  it("flags a 3D turn without perspective, from an effect or a track", () => {
    const flat = createSlide({ id: "flat", children: [text("t", "Hi")] });
    const deck = createDeck({
      title: "Motion",
      slides: [
        withAnimations(flat, [
          anim("f1", "t", "flip-in"),
          {
            id: "f2",
            target: "t",
            trigger: "afterPrevious",
            tracks: {
              rotateY: [
                { at: 0, value: 0 },
                { at: 1, value: 30 },
              ],
            },
          },
        ]),
      ],
    });
    const issues = lint(deck);
    expect(issues.map((i) => i.rule)).toEqual(["flat-turn", "flat-turn"]);
    expect(issues[0]?.fix).toMatch(/"perspective": 1200/);
    const deep = createDeck({
      title: "Motion",
      slides: [
        withAnimations(
          { ...flat, root: { ...flat.root, perspective: 1200 } },
          flat.animations ?? [],
        ),
      ],
    });
    expect(
      lint({
        ...deep,
        slides: [withAnimations(deep.slides[0] as Slide, [anim("f1", "t", "flip-in")])],
      }),
    ).toEqual([]);
  });

  it("passes on an effect's own warning about its layer", () => {
    const s = createSlide({
      id: "s",
      children: [text("words", "We are star stuff"), text("num", "75 %")],
    });
    const deck = createDeck({
      title: "Motion",
      slides: [withAnimations(s, [anim("c1", "words", "count-up"), anim("c2", "num", "count-up")])],
    });
    const issues = lint(deck);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ rule: "effect-misfit", nodeIds: ["words"] });
    expect(issues[0]?.message).toMatch(/Animation "c1": count-up has no number/);
  });

  it("sees a loop inside a frame keyed for morph: the frame carries it (retest 2)", () => {
    const keyed = createSlide({
      id: "a",
      children: [
        frame({
          id: "badge",
          matchKey: "badge",
          layout: { mode: "absolute" },
          children: [element("shape", { shape: "star" }, { id: "star", width: 200, height: 200 })],
        }),
      ],
    });
    const next = createSlide({
      id: "b",
      transition: { type: "morph" },
      children: [
        frame({ id: "badge-2", matchKey: "badge", layout: { mode: "absolute" }, children: [] }),
      ],
    });
    const deck = createDeck({
      title: "Motion",
      slides: [withAnimations(keyed, [anim("l1", "star", "float", { repeat: "forever" })]), next],
    });
    const issues = lint(deck);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ rule: "morph-blocked", nodeIds: ["badge"] });
    expect(issues[0]?.message).toMatch(/"star" inside "badge" loops/);
  });

  it("runs only with the installed effects (a document-only lint skips it)", () => {
    const deck = createDeck({
      title: "Motion",
      slides: [withAnimations(two, [anim("b1", "b-star", "fade-in")]), one],
    });
    expect(lintDeck(deck).some((i) => i.rule === "morph-blocked")).toBe(false);
  });
});

describe("motion lint shares choreography's reading (D128, second amendment)", () => {
  const issuesOf = (slide: Slide) =>
    lint(createDeck({ title: "Motion", slides: [slide] })).filter(
      (i) => i.rule === "effect-misfit",
    );

  it("flags an entrance growing a layer past the slide, with the fix", () => {
    // A left-aligned title filling the slide grows from its box's middle: 2× is 3840 px.
    const wide = createSlide({ id: "w", children: [text("title", "Hi")] });
    const zoomed = issuesOf(withAnimations(wide, [anim("z", "title", "zoom-in")]));
    expect(zoomed).toHaveLength(1);
    expect(zoomed[0]?.message).toMatch(
      /zoom-in grows "title" to about 2\.00× \(3456×\d+ px\) from its middle, reaching about 768 px past the slide's left edge/,
    );
    expect(zoomed[0]?.fix).toMatch(/slide-in or fade-in.*center it \("align": "center"/);
    // Hugging its words, it grows from their middle and fits.
    const hugged = createSlide({ id: "h", children: [text("title", "Hi", { width: "hug" })] });
    expect(issuesOf(withAnimations(hugged, [anim("z", "title", "zoom-in")]))).toEqual([]);
    // A tank behind a diagram, 1000×700 in the slide's middle: zoomed 2× it covers the slide
    // (the water retest).
    const tankAt = (x: number, y: number) =>
      createSlide({
        id: "t",
        layout: { mode: "absolute" },
        children: [
          element(
            "shape",
            { shape: "rect" },
            { id: "tank", width: 1000, height: 700, position: { x, y } },
          ),
          element("shape", { shape: "rect" }, { id: "sand", width: 200, height: 100 }),
        ],
      });
    const tank = tankAt(460, 190);
    expect(
      issuesOf(withAnimations(tank, [anim("z", "tank", "zoom-in")])).map((i) => i.nodeIds),
    ).toEqual([["tank"]]);
    // pop-in springs a tenth past: in the middle of the slide it fits; flush with the slide's
    // corner, any growth from its middle passes the edge (D6: where it sits, not only its size).
    expect(issuesOf(withAnimations(tank, [anim("p", "tank", "pop-in")]))).toEqual([]);
    const corner = issuesOf(withAnimations(tankAt(0, 0), [anim("p", "tank", "pop-in")]));
    expect(corner[0]?.message).toMatch(/past the slide's (left|top) edge/);
    const band = createSlide({
      id: "b",
      layout: { mode: "absolute" },
      children: [element("shape", { shape: "rect" }, { id: "band", width: 1800, height: 300 })],
    });
    expect(issuesOf(withAnimations(band, [anim("p", "band", "pop-in")]))).toHaveLength(1);
    // A full-bleed layer zooming is a camera push (the slide clips it), and an exit growing
    // as it leaves flies past the viewer: neither is flagged.
    const bleed = createSlide({
      id: "f",
      layout: { mode: "absolute" },
      children: [element("shape", { shape: "rect" }, { id: "bg", width: 1920, height: 1080 })],
    });
    expect(issuesOf(withAnimations(bleed, [anim("z", "bg", "zoom-in")]))).toEqual([]);
    expect(issuesOf(withAnimations(tank, [anim("o", "tank", "zoom-out")]))).toEqual([]);
  });

  it("flags a loop on a connector, or on a part a connector joins", () => {
    const diagram = (animations: Animation[]) =>
      createSlide({
        id: "d",
        layout: { mode: "absolute" },
        animations,
        children: [
          frame({
            id: "chart",
            layout: { mode: "absolute" },
            width: 1200,
            height: 600,
            children: [
              element("shape", { shape: "rect" }, { id: "a", width: 200, height: 120 }),
              element(
                "shape",
                { shape: "rect" },
                { id: "b", width: 200, height: 120, position: { x: 600, y: 0 } },
              ),
              element(
                "line",
                { from: { x: 0, y: 0.5 }, to: { x: 1, y: 0.5 } },
                { id: "arrow", width: 400, height: 20, position: { x: 200, y: 50 } },
              ),
            ],
          }),
        ],
      });
    const loop = (target: string) => anim("l", target, "float", { repeat: "forever" });
    const onLine = issuesOf(diagram([loop("arrow")]));
    expect(onLine.map((i) => i.nodeIds)).toEqual([["arrow"]]);
    expect(onLine[0]?.message).toMatch(/connector between "a" and "b"/);
    const onPart = issuesOf(diagram([loop("b")]));
    expect(onPart[0]?.message).toMatch(/line "arrow" points at it/);
    expect(onPart[0]?.fix).toMatch(/loop a frame holding both/);
    // The frame holding the line and its parts carries them together: fine.
    expect(issuesOf(diagram([loop("chart")]))).toEqual([]);
  });

  it("flags count-up on a step's number, a year or two numbers, not on a figure", () => {
    const s = createSlide({
      id: "c",
      children: [
        text("step", "1. Screen"),
        text("year", "2026"),
        text("kpi", "42%"),
        text("ratio", "1 in 3 bites"),
      ],
    });
    const issues = issuesOf(
      withAnimations(
        s,
        ["step", "year", "kpi", "ratio"].map((id) => anim(`c-${id}`, id, "count-up")),
      ),
    );
    expect(issues.map((i) => i.nodeIds[0])).toEqual(["step", "year", "ratio"]);
    expect(issues[2]?.message).toMatch(/every number in it counts up at once \(1 and 3\)/);
    expect(issues[0]?.message).toMatch(/a step's number/);
    expect(issues[0]?.fix).toMatch(/fade-in or slide-in/);
  });
});

describe("the heat pump retest: lint reads where a layer grows, what's a figure, nested loops (D129)", () => {
  const heat = (() => {
    const file = new URL("./fixtures/choreography/heat-pump.json", import.meta.url);
    const valid = validateDeck(JSON.parse(readFileSync(file, "utf8")));
    if (!valid.ok) throw new Error(valid.errors[0]?.message);
    return valid.deck;
  })();
  const slideOf = (id: string) => heat.slides.find((s) => s.id === id) as Slide;
  const misfits = (slideId: string, animations: Animation[]) =>
    lint({ ...heat, slides: [withAnimations(slideOf(slideId), animations)] }).filter(
      (i) => i.rule === "effect-misfit",
    );

  it("3: a hugging, left-set title zoomed 1.3× is cut off at the slide's left edge", () => {
    // 1320 px of words at x = 96: grown 1.3× from its middle it starts about 102 px off the
    // slide, although 1716 px fits the slide's width.
    const zoom = (scale: number) => [
      { ...anim("z", "s8-title", "zoom-in"), effect: { name: "zoom-in", params: { scale } } },
    ];
    const cut = misfits("s8", zoom(1.3));
    expect(cut).toHaveLength(1);
    expect(cut[0]?.message).toMatch(
      /grows "s8-title" to about 1\.30× \(1716×\d+ px\) from its middle, reaching about 102 px past the slide's left edge/,
    );
    // From 1.1× it stays inside the slide.
    expect(misfits("s8", zoom(1.1))).toEqual([]);
  });

  it("4: count-up on a year of any era, a decade, a range or a heading led by a number", () => {
    const count = (id: string) => anim(`c-${id}`, id, "count-up");
    const found = misfits("s6", ["s6-title", "s6-y1", "s6-y2", "s6-y3", "s6-y4"].map(count)).map(
      (i) => [i.nodeIds[0], i.message.replace(/^Animation "[^"]+": /, "")],
    );
    expect(found).toEqual([
      ["s6-title", expect.stringMatching(/"s6-title", a heading led by a number/)],
      ["s6-y1", expect.stringMatching(/"s6-y1", a year/)], // 1856
      ["s6-y2", expect.stringMatching(/a year/)], // 1948
      ["s6-y3", expect.stringMatching(/"s6-y3", a decade/)], // 1970s
      ["s6-y4", expect.stringMatching(/a year/)], // 2024
    ]);
    // The stats: a range doesn't count up; "COP 3.5" and "50%" are figures.
    const stats = misfits("s5", ["s5-n1", "s5-n2", "s5-n3"].map(count));
    expect(stats.map((i) => i.nodeIds[0])).toEqual(["s5-n1"]);
    expect(stats[0]?.message).toMatch(/a range/);
  });

  it("6: a loop on a part inside a group a connector points at", () => {
    // The arrow from the condenser ends at the valve's group: the valve bouncing inside it
    // drifts off the arrow's head.
    const found = misfits("s3", [anim("b", "s3-valve", "bounce", { repeat: "forever" })]);
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toMatch(
      /"s3-valve" loops, but it's part of "s3-g-valve", which line "s3-a-\w+-valve\w*" points at/,
    );
    // A loop on the whole diagram carries the arrows along: fine.
    expect(misfits("s3", [anim("b", "s3-diagram", "bounce", { repeat: "forever" })])).toEqual([]);
    // A callout group ("Heat in" over its arrow) is a connector too: it never loops.
    const callout = misfits("s3", [anim("b", "s3-g-heat-in", "bounce", { repeat: "forever" })]);
    expect(callout[0]?.message).toMatch(
      /"s3-g-heat-in" loops, but (it's a connector|its end touches)/,
    );
  });
});

describe("retest 4: loops on a one-ended arrow and what it touches (D5, D129)", () => {
  const vaccines = (() => {
    const file = new URL("./fixtures/choreography/vaccines.json", import.meta.url);
    const valid = validateDeck(JSON.parse(readFileSync(file, "utf8")));
    if (!valid.ok) throw new Error(valid.errors[0]?.message);
    return valid.deck;
  })();
  const s10 = vaccines.slides.find((s) => s.id === "s10") as Slide;
  const loopOn = (target: string, effect: string) =>
    lint({
      ...vaccines,
      slides: [withAnimations(s10, [anim("l", target, effect, { repeat: "forever" })])],
    }).filter((i) => i.rule === "effect-misfit");

  it("flags a loop on the dot an arrow points at (its tail touching nothing)", () => {
    for (const effect of ["bounce", "pulse", "float"]) {
      const found = loopOn("s10-dot", effect);
      expect(found, effect).toHaveLength(1);
      expect(found[0]?.message).toMatch(/"s10-dot" loops, but line "s10-arr" points at it/);
    }
  });

  it("flags a loop on the arrow itself", () => {
    const found = loopOn("s10-arr", "float");
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toMatch(/"s10-arr" loops, but its end touches "s10-dot"/);
    // Looping the frame holding both carries the arrow along: fine.
    expect(loopOn("s10-pt", "float")).toEqual([]);
  });
});
