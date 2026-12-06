/**
 * Motion lint (D126): motion that plays without error but quietly doesn't show, found by
 * agents testing the animation tools. Each rule names the layer and the fix.
 */
import { describe, expect, it } from "vitest";
import { createDeck, createSlide, element, frame } from "../builders.js";
import type { EffectResolver } from "../evaluate.js";
import { type LintIssue, lintDeck } from "../lint.js";
import type { Animation } from "../schema/animation.js";
import type { Deck, Slide } from "../schema/deck.js";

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
          scale: [{ at: 0, value: 2 }],
          opacity: [{ at: 0, value: 0 }],
        },
      };
    case "pop-in":
      return {
        duration: 400,
        easing: { spring: { bounce: 0.4 } },
        tracks: { scale: [{ at: 0, value: 0.5 }], opacity: [{ at: 0, value: 0 }] },
      };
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
    expect(zoomed[0]?.message).toMatch(/zoom-in grows "title" to about 2\.00×.*past the 1920×1080/);
    expect(zoomed[0]?.fix).toMatch(/slide-in or fade-in.*hug its width/);
    // Hugging its words, it grows from their middle and fits.
    const hugged = createSlide({ id: "h", children: [text("title", "Hi", { width: "hug" })] });
    expect(issuesOf(withAnimations(hugged, [anim("z", "title", "zoom-in")]))).toEqual([]);
    // A tank behind a diagram, 1000×700: zoomed 2× it covers the slide (the water retest).
    const tank = createSlide({
      id: "t",
      layout: { mode: "absolute" },
      children: [
        element("shape", { shape: "rect" }, { id: "tank", width: 1000, height: 700 }),
        element("shape", { shape: "rect" }, { id: "sand", width: 200, height: 100 }),
      ],
    });
    expect(
      issuesOf(withAnimations(tank, [anim("z", "tank", "zoom-in")])).map((i) => i.nodeIds),
    ).toEqual([["tank"]]);
    // pop-in springs a tenth past: only a layer already nearly the slide's size is flagged.
    expect(issuesOf(withAnimations(tank, [anim("p", "tank", "pop-in")]))).toEqual([]);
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
    expect(onPart[0]?.message).toMatch(/connector "arrow" points at it/);
    expect(onPart[0]?.fix).toMatch(/loop a frame holding both/);
    // The frame holding the line and its parts carries them together: fine.
    expect(issuesOf(diagram([loop("chart")]))).toEqual([]);
  });

  it("flags count-up on a step's number or a year, not on a figure or a ratio", () => {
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
    expect(issues.map((i) => i.nodeIds[0])).toEqual(["step", "year"]);
    expect(issues[0]?.message).toMatch(/a step's number/);
    expect(issues[0]?.fix).toMatch(/fade-in or slide-in/);
  });
});
