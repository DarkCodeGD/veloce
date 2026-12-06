/**
 * Choreography from intent (D121): roles and units read from a real-looking slide, how much
 * moves at each level, and when it plays for each pacing.
 */
import { describe, expect, it } from "vitest";
import { createDeck, createSlide, element, frame } from "../builders.js";
import {
  choreograph,
  choreographDeck,
  choreographyUnits,
  replaceAnimationsOps,
} from "../choreography.js";
import type { Animation } from "../schema/animation.js";
import type { MotionLevel } from "../schema/motion.js";
import type { Node } from "../schema/node.js";
import { scheduleSlide } from "../timeline.js";
import { applyTransaction } from "../transaction.js";

const text = (id: string, content: string, style = "body") =>
  element("text", { content, style: `$text.${style}` }, { id });
const card = (id: string, figure: string, label: string) =>
  frame({
    id,
    style: { fill: "$color.surface" },
    layout: { mode: "stack", direction: "column" },
    children: [text(`${id}-n`, figure, "display"), text(`${id}-l`, label, "caption")],
  });

function slide(children?: Node[]) {
  return createSlide({
    id: "s",
    children: children ?? [
      element(
        "shape",
        { shape: "rect" },
        { id: "bg", positioning: "free", position: { x: 0, y: 0 }, width: 1920, height: 1080 },
      ),
      text("title", "Quarterly results", "h1"),
      text("sub", "Q3 2026, all regions", "lead"),
      frame({
        id: "stats",
        layout: { mode: "stack", direction: "row" },
        children: [
          card("c1", "42%", "Growth"),
          card("c2", "$4.2M", "Revenue"),
          card("c3", "12k", "Users"),
        ],
      }),
      frame({
        id: "points",
        layout: { mode: "stack", direction: "column" },
        children: [
          text("p1", "Strong Q3", "lead"),
          text("p2", "New markets", "lead"),
          text("p3", "Costs down", "lead"),
        ],
      }),
      element("image", {}, { id: "hero", width: 600, height: 400 }),
      element("shape", { shape: "rect" }, { id: "rule", width: 200, height: 4 }),
    ],
  });
}

function run(level: MotionLevel, intent: Parameters<typeof choreograph>[2] = {}, s = slide()) {
  let n = 0;
  const deck = createDeck({ title: "t", slides: [s] });
  return choreograph({ ...deck, motionLevel: level }, s, intent, { newId: () => `a${++n}` });
}

const targets = (animations: Animation[]) => [...new Set(animations.map((a) => a.target))];
const stepsOf = (animations: Animation[], s = slide()) =>
  scheduleSlide({ ...s, animations }).map((step) => step.animations.map((a) => a.animation.target));

describe("reading a slide (D121)", () => {
  it("finds units in reading order, each with its role", () => {
    const deck = createDeck({ title: "t" });
    const units = choreographyUnits(slide(), deck.stage);
    expect(units.map((u) => [u.node.id, u.role, u.items?.length])).toEqual([
      ["bg", "backdrop", undefined],
      ["title", "title", undefined],
      ["sub", "title", undefined], // a subtitle right under the title: part of the heading
      ["stats", "number", 3], // a row of cards: a list, its strongest role a figure
      ["points", "body", 3],
      ["hero", "visual", undefined],
      ["rule", "accent", undefined],
    ]);
  });
});

describe("how much moves, by level (D111 §7)", () => {
  it("calm: only the heading and the main point, with soft fades", () => {
    const { animations, notes } = run("calm");
    expect(targets(animations)).toEqual(["title", "sub", "stats"]);
    expect(animations.every((a) => a.effect?.name === "fade-in")).toBe(true);
    expect(animations.some((a) => a.stagger)).toBe(false); // a list comes in whole
    // Named, with the reason and how to move them anyway (retest 6).
    expect(notes[0]).toBe(
      '"bg", "points", "hero", "rule" stay still at "calm": "calm" moves only the title and the main point. Name them in "emphasize" to move them anyway, or pick a livelier level.',
    );
  });

  it("subtle: the content in reading order, one effect each, nothing decorative", () => {
    const { animations } = run("subtle");
    expect(targets(animations)).toEqual(["title", "sub", "stats", "points", "hero"]);
    expect(animations.find((a) => a.target === "points")?.stagger).toEqual({}); // one by one
    expect(animations.some((a) => a.repeat)).toBe(false);
    // Everything as the slide appears, cascading $motion.fast apart.
    expect(stepsOf(animations)).toHaveLength(1);
    expect(animations.slice(1).every((a) => a.delay === "$motion.fast")).toBe(true);
  });

  it("lively: accents too, cards pop, and the slide's visual keeps drifting", () => {
    const { animations } = run("lively");
    expect(targets(animations)).toContain("rule");
    expect(targets(animations)).not.toContain("bg");
    expect(animations.find((a) => a.target === "stats")?.effect?.name).toBe("pop-in");
    const loops = animations.filter((a) => a.repeat === "forever");
    // The visual drifts, not the figures: reading text never loops below absurd (D126).
    expect(loops.map((a) => [a.target, a.effect?.name])).toEqual([["hero", "float"]]);
  });

  it("intense and absurd: everything, and more keeps moving", () => {
    const intense = run("intense").animations;
    expect(targets(intense)).toContain("bg");
    expect(intense.filter((a) => a.repeat === "forever").map((a) => a.target)).toEqual([
      "stats",
      "hero",
    ]);
    expect(intense.find((a) => a.target === "stats")?.stagger).toEqual({ from: "center" });
    const absurd = run("absurd").animations;
    expect(absurd.filter((a) => a.repeat === "forever")).toHaveLength(7);
  });

  it("counts figures up when they're text, one by one", () => {
    const stats = frame({
      id: "nums",
      layout: { mode: "stack", direction: "row" },
      children: [text("n1", "42%", "h2"), text("n2", "3×", "h2")],
    });
    const { animations } = run("lively", {}, slide([text("t", "Results", "h1"), stats]));
    expect(animations.filter((a) => a.effect?.name === "count-up").map((a) => a.target)).toEqual([
      "n1",
      "n2",
    ]);
  });

  it("plays a plain fade when an effect isn't installed", () => {
    let n = 0;
    const s = slide([text("t", "Results", "h1"), text("n", "42%", "display")]);
    const { animations } = choreograph(
      { ...createDeck({ title: "t" }), motionLevel: "lively" },
      s,
      {},
      { hasEffect: (name) => name !== "count-up", newId: () => `a${++n}` },
    );
    expect(animations.find((a) => a.target === "n")?.tracks).toEqual({
      opacity: [{ at: 0, value: 0 }],
    });
  });
});

describe("pacing and focus (D121)", () => {
  it("build: the title with the slide, then one point per click, lists one item a click", () => {
    const { animations } = run("subtle", { pacing: "build" });
    expect(stepsOf(animations)).toEqual([
      ["title", "sub"],
      ["c1"],
      ["c2"],
      ["c3"],
      ["p1"],
      ["p2"],
      ["p3"],
      ["hero"],
    ]);
  });

  it("focus: everything in, then a click punches the main point", () => {
    const lively = run("lively", { pacing: "focus" }).animations;
    const steps = stepsOf(lively);
    expect(steps).toHaveLength(2);
    expect(steps[1]).toEqual(["stats"]);
    expect(lively.at(-1)?.effect?.name).toBe("pulse");
    // One effect per layer (subtle): the main point enters on that click instead.
    const subtle = stepsOf(run("subtle", { pacing: "focus" }).animations);
    expect(subtle[0]).not.toContain("stats");
    expect(subtle[1]).toEqual(["stats"]);
  });

  it("emphasizes the layers asked for, by the unit that plays them", () => {
    const { animations, notes } = run("lively", { emphasize: ["p2", "nope"] });
    expect(animations.filter((a) => a.effect?.name === "pulse").map((a) => a.target)).toEqual([
      "points",
    ]);
    expect(notes).toContain(
      "\"nope\" isn't a layer on this slide that animates, so it's not emphasized.",
    );
    // At calm the layer is moved even though calm's reach leaves it, but gets no extra punch.
    const calm = run("calm", { emphasize: ["hero"] });
    expect(targets(calm.animations)).toContain("hero");
    expect(calm.notes.some((n) => n.includes('pacing "focus"'))).toBe(true);
  });

  it("replaces the slide's animations in one transaction, undone in one step", () => {
    const old: Animation = { id: "old", target: "title", effect: { name: "fade-in" } };
    const s = { ...slide(), animations: [old] };
    const deck = createDeck({ title: "t", slides: [s] });
    const { animations } = run("subtle", {}, s);
    const result = applyTransaction(deck, {
      origin: "user",
      label: "Animate slide",
      ops: replaceAnimationsOps(s, animations),
    });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.deck.slides[0]?.animations?.map((a) => a.id)).toEqual(
      animations.map((a) => a.id),
    );
    const undone = applyTransaction(result.deck, {
      origin: "user",
      label: "Undo",
      ops: result.inverse,
    });
    expect(undone.ok && undone.deck.slides[0]?.animations).toEqual([old]);
  });
});

describe("animating the whole deck (D121)", () => {
  const two = () => {
    const tuned: Animation = { id: "mine", target: "t2", effect: { name: "pulse" } };
    return createDeck({
      title: "t",
      slides: [
        {
          ...createSlide({ id: "s1", children: [text("t1", "One", "h1"), text("b1", "Body")] }),
          motionLevel: "calm" as const,
        },
        createSlide({ id: "s2", children: [text("t2", "Two", "h1")], animations: [tuned] }),
        createSlide({ id: "s3", children: [text("t3", "Three", "h1"), text("b3", "Body")] }),
      ],
    });
  };

  it("animates every slide at its own level, in one transaction, undone in one step", () => {
    const deck = two();
    const { ops, slides } = choreographDeck(deck, { pacing: "auto" });
    expect(slides.map((s) => [s.slideId, s.kept, s.moving])).toEqual([
      ["s1", false, 2], // calm: the title and the main point
      ["s2", false, 1],
      ["s3", false, 2],
    ]);
    const result = applyTransaction(deck, { origin: "user", label: "Animate deck", ops });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.deck.slides.every((s) => (s.animations?.length ?? 0) > 0)).toBe(true);
    expect(result.deck.slides[1]?.animations?.some((a) => a.id === "mine")).toBe(false);
    const undone = applyTransaction(result.deck, {
      origin: "user",
      label: "Undo",
      ops: result.inverse,
    });
    expect(undone.ok && undone.deck).toEqual(deck);
  });

  it("keeps the slides someone already animated, when asked", () => {
    const { ops, slides } = choreographDeck(two(), { keepAnimated: true });
    expect(slides.find((s) => s.slideId === "s2")?.kept).toBe(true);
    expect(ops.some((op) => op.op === "animation.remove")).toBe(false);
  });
});

describe("agents' retest findings (D126)", () => {
  const effectOf = (animations: Animation[], target: string) =>
    animations.find((a) => a.target === target)?.effect?.name;

  it("counts up a figure with a longer unit word, but not a year heading", () => {
    const s = slide([
      text("kpi", "70 cherries", "display"),
      text("year", "2026 roadmap", "h1"),
      text("heat", "1,200 °C", "display"),
    ]);
    const roles = choreographyUnits(s, { width: 1920, height: 1080 });
    expect(roles.find((u) => u.node.id === "kpi")?.role).toBe("number");
    expect(roles.find((u) => u.node.id === "heat")?.role).toBe("number");
    expect(roles.find((u) => u.node.id === "year")?.role).toBe("title");
    expect(effectOf(run("lively", {}, s).animations, "kpi")).toBe("count-up");
  });

  it("zooms instead of flipping where there's no perspective, and says how to flip", () => {
    const flat = run("absurd");
    expect(effectOf(flat.animations, "title")).toBe("zoom-in");
    expect(flat.animations.some((a) => a.effect?.name === "flip-in")).toBe(false);
    expect(flat.notes.join(" ")).toMatch(/"title".*zoom in instead of flipping[\s\S]*perspective/);

    const base = slide();
    const deep = { ...base, root: { ...base.root, perspective: 1200 } };
    const turned = run("absurd", {}, deep);
    expect(effectOf(turned.animations, "title")).toBe("flip-in");
    // Only the slide's own children are in its perspective: the cards in the stats row
    // still have none, and the note names that frame.
    expect(turned.notes.join(" ")).not.toMatch(/"title"/);
    expect(turned.notes.join(" ")).toMatch(/"stats" zoom in instead of flipping/);
  });
});

describe("agents' second animation test (D126)", () => {
  const stage = { width: 1920, height: 1080 };
  const effectOf = (animations: Animation[], target: string) =>
    animations.find((a) => a.target === target)?.effect?.name;
  const loops = (animations: Animation[]) =>
    animations.filter((a) => a.repeat === "forever").map((a) => a.target);
  const star = (id: string, size = 300) =>
    element("shape", { shape: "ellipse" }, { id, width: size, height: size, matchKey: "star" });
  const drawing = frame({
    id: "art",
    layout: { mode: "absolute" },
    children: [
      element(
        "shape",
        { shape: "ellipse" },
        { id: "shell", positioning: "free", position: { x: 0, y: 0 }, width: 600, height: 600 },
      ),
      element(
        "shape",
        { shape: "ellipse" },
        { id: "core", positioning: "free", position: { x: 260, y: 260 }, width: 80, height: 80 },
      ),
      element(
        "text",
        { content: "Earth's orbit", style: "$text.small" },
        { id: "label", positioning: "free", position: { x: 0, y: 0 } },
      ),
    ],
  });

  it("reads big shapes and drawings as the visual, kickers and subtitles as the heading", () => {
    const s = slide([
      frame({
        id: "left",
        layout: { mode: "stack", direction: "column" },
        children: [
          text("kicker", "Stage 1 · Nebula", "caption"),
          text("title", "Born in a cloud", "h1"),
          text("sub", "Gravity does the rest", "h3"),
          text("body", "Gas clumps and spins.", "body"),
        ],
      }),
      drawing,
      star("star"),
      element("shape", { shape: "ellipse" }, { id: "dot", width: 12, height: 12 }),
    ]);
    const units = choreographyUnits(s, stage);
    const role = (id: string) => units.find((u) => u.node.id === id);
    expect(role("kicker")).toMatchObject({ role: "title", companion: true });
    expect(role("sub")).toMatchObject({ role: "title", companion: true });
    expect(role("body")?.role).toBe("body");
    expect(role("art")).toMatchObject({ role: "visual", drawing: true });
    expect(role("star")?.role).toBe("visual");
    expect(role("dot")?.role).toBe("accent");

    // Build: the heading together, then the points; the drawing comes whole on its click.
    const steps = stepsOf(run("lively", { pacing: "build" }, s).animations);
    expect(steps[0]).toEqual(expect.arrayContaining(["kicker", "title", "sub"]));
    expect(steps[0]).not.toContain("body");
    expect(steps.slice(1).map((step) => step[0])).toEqual(["body", "art", "star"]);
  });

  it("reads vectors like shapes and lines as accents; a drawing of them is one visual (D127)", () => {
    const at = (x: number, y: number) => ({ positioning: "free" as const, position: { x, y } });
    const s = slide([
      text("title", "How it flows", "h1"),
      element("vector", { d: "M0 0 L10 10" }, { id: "logo", width: 400, height: 400 }),
      element("vector", { d: "M0 0 L10 10" }, { id: "icon", width: 48, height: 48 }),
      element("line", { end: "triangle" }, { id: "arrow", width: 600, height: 40 }),
      frame({
        id: "diagram",
        layout: { mode: "absolute" },
        children: [
          element(
            "vector",
            { d: "M0 0 L10 10" },
            { id: "a", width: 200, height: 200, ...at(0, 0) },
          ),
          element("line", {}, { id: "link", width: 200, height: 40, ...at(200, 80) }),
          element(
            "vector",
            { d: "M0 0 L10 10" },
            { id: "b", width: 200, height: 200, ...at(400, 0) },
          ),
        ],
      }),
    ]);
    const units = choreographyUnits(s, stage);
    const role = (id: string) => units.find((u) => u.node.id === id);
    expect(role("logo")?.role).toBe("visual");
    expect(role("icon")?.role).toBe("accent");
    expect(role("arrow")?.role).toBe("accent"); // however long: a connector isn't the hero
    expect(role("diagram")).toMatchObject({ role: "visual", drawing: true });
  });

  it("loops one thing to look at: not a faint glow or a row of steps; lines fade in (retest)", () => {
    const step = (id: string) =>
      frame({
        id,
        width: 320,
        height: 200,
        layout: { mode: "absolute" },
        children: [
          element("shape", { shape: "chevron" }, { id: `${id}-s`, width: 320, height: 200 }),
        ],
      });
    const s = slide([
      text("title", "Launch sequence", "h1"),
      element(
        "vector",
        { d: "M0 0 H10 V10 Z", fill: "$color.primary/20" },
        { id: "glow", width: 900, height: 900 },
      ),
      frame({
        id: "steps",
        layout: { mode: "stack", direction: "row" },
        children: [step("a"), step("b")],
      }),
      element("vector", { d: "M0 0 H10 V10 Z" }, { id: "rocket", width: 300, height: 300 }),
      element("line", { end: "triangle" }, { id: "arrow", width: 600, height: 40 }),
    ]);
    const units = choreographyUnits(s, stage);
    expect(units.find((u) => u.node.id === "glow")?.role).toBe("accent");
    const { animations } = run("lively", {}, s);
    expect(loops(animations)).toEqual(["rocket"]);
    const arrow = animations.find((a) => a.target === "arrow");
    expect(arrow?.effect).toMatchObject({ name: "fade-in" });
  });

  it("loops the biggest visual, never a part of a connected diagram (retest 3)", () => {
    const at = (x: number, y: number) => ({ positioning: "free" as const, position: { x, y } });
    const icons = slide([
      text("title", "Two imports", "h1"),
      element("vector", { d: "M0 0 H9 V9 Z" }, { id: "thermo", width: 200, height: 200 }),
      element("vector", { d: "M0 0 H9 V9 Z" }, { id: "machine", width: 500, height: 600 }),
    ]);
    expect(loops(run("lively", {}, icons).animations)).toEqual(["machine"]);

    const diagram = slide([
      text("title", "Flow", "h1"),
      frame({
        id: "canvas",
        layout: { mode: "absolute" },
        children: [
          frame({
            id: "pump",
            width: 300,
            height: 300,
            ...at(0, 0),
            layout: { mode: "absolute" },
            children: [
              element("shape", { shape: "ellipse" }, { id: "pump-s", width: 300, height: 300 }),
            ],
          }),
          element(
            "vector",
            { d: "M0 0 H9 V9 Z" },
            { id: "boiler", width: 300, height: 300, ...at(600, 0) },
          ),
          element(
            "line",
            { end: "triangle" },
            { id: "pipe", width: 300, height: 24, ...at(300, 140) },
          ),
          text("caption", "Water flows", "body"),
        ],
      }),
    ]);
    expect(loops(run("lively", {}, diagram).animations)).toEqual([]);
  });

  it("reads a free-form diagram in flow order: box, label, arrow, box (retest 4)", () => {
    const at = (x: number, y: number) => ({ positioning: "free" as const, position: { x, y } });
    const box = (id: string, x: number) =>
      element("shape", { shape: "rect" }, { id, width: 200, height: 200, ...at(x, 300) });
    const label = (id: string, x: number) =>
      element("text", { content: id, style: "$text.body" }, { id, width: 200, ...at(x, 520) });
    const arrow = (id: string, x: number) =>
      element("line", { end: "triangle" }, { id, width: 100, height: 24, ...at(x, 390) });
    const s = slide([
      text("title", "Flow", "h1"),
      frame({
        id: "canvas",
        layout: { mode: "absolute" },
        // Written the way agents write diagrams: every box, then every arrow, then labels.
        children: [
          box("wind", 0),
          box("blades", 300),
          arrow("a1", 200),
          label("Wind", 0),
          label("Blades", 300),
        ],
      }),
    ]);
    const order = choreographyUnits(s, stage).map((u) => u.node.id);
    expect(order).toEqual(["title", "wind", "Wind", "a1", "blades", "Blades"]);
  });

  it("loops the visual, never reading text, below absurd", () => {
    const s = slide([
      text("title", "Black holes", "h1"),
      text("sub", "Where light ends", "lead"),
      drawing,
    ]);
    expect(loops(run("lively", {}, s).animations)).toEqual(["art"]);
    expect(
      loops(
        run("lively", {}, slide([text("title", "Hi", "h1"), text("b", "Text only")])).animations,
      ),
    ).toEqual([]);
  });

  it("opens a big-number slide with the number and its caption", () => {
    const s = slide([
      text("kicker", "Stage 2", "caption"),
      text("kpi", "15,000,000 °C", "display"),
      text("cap", "at the Sun's core", "h3"),
    ]);
    const { animations } = run("lively", { pacing: "build" }, s);
    expect(stepsOf(animations)).toEqual([["kicker", "kpi", "cap"]]);
    expect(effectOf(animations, "kpi")).toBe("count-up");
  });

  it("leaves morph partners to the morph: no entrance arriving, no loop leaving", () => {
    const one = createSlide({ id: "one", children: [text("t1", "A star", "h1"), star("s1-star")] });
    const two = createSlide({
      id: "two",
      transition: { type: "morph" },
      children: [text("t2", "Nebula", "h1"), text("b2", "Gas", "body"), star("s2-star")],
    });
    const deck = {
      ...createDeck({ title: "Motion", slides: [one, two] }),
      motionLevel: "lively" as const,
    };
    const first = choreograph(deck, one, {}, { hasEffect: () => true });
    expect(loops(first.animations)).not.toContain("s1-star"); // it glides on into "two"
    const second = choreograph(deck, two, {}, { hasEffect: () => true });
    expect(second.animations.map((a) => a.target)).not.toContain("s2-star");
    expect(second.notes.join(" ")).toMatch(/"s2-star" comes in by the morph/);
    // Without the deck's slides (an editor preview of one slide), nothing is skipped.
    expect(
      choreograph({ ...deck, slides: undefined }, two).animations.map((a) => a.target),
    ).toContain("s2-star");
  });

  it("moves a badge with its label, counts no step digits, keeps a keyed frame's insides still (retest 2)", () => {
    const badge = (id: string, label: string, extra = {}) =>
      frame({
        id,
        width: 400,
        height: 400,
        layout: { mode: "absolute" },
        ...extra,
        children: [
          element("shape", { shape: "star" }, { id: `${id}-shape`, width: 400, height: 400 }),
          text(`${id}-label`, label, "display"),
        ],
      });
    const s = slide([text("title", "Efficiency", "h1"), badge("badge", "22%")]);
    const units = choreographyUnits(s, stage);
    expect(units.map((u) => u.node.id)).toEqual(["title", "badge"]); // one unit, label included
    expect(loops(run("intense", {}, s).animations)).not.toContain("badge-shape");

    const steps = slide([text("title", "Journey", "h1"), badge("one", "1"), badge("two", "2")]);
    const effects = run("lively", {}, steps).animations.map((a) => a.effect?.name);
    expect(effects).not.toContain("count-up");

    // A frame keyed for morph carries its children: none of them loop as it leaves.
    const keyed = createSlide({
      id: "a",
      children: [
        text("t1", "Badge", "h1"),
        frame({
          id: "holder",
          matchKey: "badge",
          layout: { mode: "stack" },
          children: [
            element("vector", { d: "M0 0 H9 V9 Z" }, { id: "art", width: 400, height: 400 }),
          ],
        }),
      ],
    });
    const next = createSlide({
      id: "b",
      transition: { type: "morph" },
      children: [
        text("t2", "Next", "h1"),
        frame({ id: "holder-2", matchKey: "badge", layout: { mode: "stack" }, children: [] }),
      ],
    });
    const deck = {
      ...createDeck({ title: "m", slides: [keyed, next] }),
      motionLevel: "lively" as const,
    };
    expect(loops(choreograph(deck, keyed).animations)).toEqual([]);
  });
});

describe("a drawing on a free-form canvas (D127, retest 6)", () => {
  const shape = (id: string, kind: string, x: number, y: number, w: number, h: number) =>
    element(
      "shape",
      { shape: kind, fill: "$color.accent" },
      { id, position: { x, y }, width: w, height: h },
    );
  const line = (id: string, x: number, y: number, w: number) =>
    element("line", { end: "arrow" }, { id, position: { x, y }, width: w, height: 40 });
  const free = (node: Node, x: number, y: number) => ({
    ...node,
    positioning: "free" as const,
    position: { x, y },
  });
  /** The lighthouse slide the agent built: a canvas of shapes, a tower group, callouts. */
  const lighthouse = () =>
    createSlide({
      id: "s2",
      children: [
        text("s2-title", "Anatomy of a lighthouse", "h1"),
        frame({
          id: "canvas",
          width: "fill",
          height: "fill",
          layout: { mode: "absolute" },
          children: [
            shape("rocks", "ellipse", 205, 690, 560, 70),
            shape("beam-l", "arrow", 10, 209, 300, 70),
            frame({
              id: "tower",
              width: 170,
              height: 400,
              position: { x: 395, y: 310 },
              layout: { mode: "absolute" },
              children: [
                // Filling its group: 170 × 400, not the slide's backdrop.
                element(
                  "shape",
                  { shape: "rect", fill: "$color.text" },
                  {
                    id: "tower-shape",
                    width: "fill",
                    height: "fill",
                  },
                ),
                shape("tower-stripe1", "rect", 0, 150, 170, 60),
                shape("tower-stripe2", "rect", 0, 280, 170, 60),
                free(text("tower-label", "TOWER"), 0, 50),
              ],
            }),
            frame({
              id: "lamp",
              width: 120,
              height: 120,
              position: { x: 420, y: 164 },
              layout: { mode: "absolute" },
              children: [
                element(
                  "shape",
                  { shape: "polygon", sides: 6 },
                  {
                    id: "lamp-shape",
                    width: "fill",
                    height: "fill",
                  },
                ),
                free(text("lamp-label", "LAMP"), 0, 0),
              ],
            }),
            shape("roof", "triangle", 405, 84, 150, 80),
            shape("beacon", "star", 448, 14, 64, 64),
            free(
              text("note-tower", "Tower: height decides how far the beam reaches", "lead"),
              1000,
              385,
            ),
            line("call-tower", 575, 400, 415),
            line("call-rocks", 745, 700, 245),
          ],
        }),
      ],
    });

  it("animates every part: the tower group enters whole, its parts cascading, nothing still", () => {
    const s = lighthouse();
    const units = choreographyUnits(s, createDeck({ title: "t" }).stage);
    const tower = units.find((u) => u.node.id === "tower");
    expect(tower).toMatchObject({ role: "visual", drawing: true });
    expect(tower?.items?.map((i) => i.id)).toEqual([
      "tower-shape",
      "tower-label",
      "tower-stripe1",
      "tower-stripe2",
    ]);
    const { animations, notes } = run("lively", { pacing: "auto" }, s);
    expect(notes).toEqual([]); // nothing stays still at lively
    // The group plays on its children in turn: none of them is drawn before it starts.
    expect(animations.find((a) => a.target === "tower")?.stagger).toBeDefined();
    expect(targets(animations).filter((t) => t.startsWith("tower-"))).toEqual([]);
    // Every layer on the slide is in something that enters.
    const entering = new Set(targets(animations));
    const covered = (node: Node, inside: boolean): string[] => {
      const self = inside || entering.has(node.id);
      const missing = node.kind === "element" && !self ? [node.id] : [];
      return node.kind === "frame"
        ? [...missing, ...node.children.flatMap((c) => covered(c, self))]
        : missing;
    };
    expect(covered(s.root, false)).toEqual([]);
  });

  it("cascades in flow order: each entrance starts $motion.fast after the one before", () => {
    const s = lighthouse();
    const { animations } = run("lively", { pacing: "auto" }, s);
    const [step] = scheduleSlide({ ...s, animations });
    const entrances = (step?.animations ?? []).filter((a) => !a.forever);
    // A chain of equal delays on "withPrevious" counts from each previous start: a cascade.
    const starts = entrances.map((a) => a.start);
    expect(starts).toEqual([...starts].sort((x, y) => x - y));
    expect(new Set(starts).size).toBe(starts.length);
    // Flow order: left to right by middles, then top to bottom; the lighthouse top down.
    expect(entrances.map((a) => a.animation.target).slice(0, 8)).toEqual([
      "s2-title",
      "beam-l",
      "beacon",
      "roof",
      "lamp",
      "tower",
      "rocks",
      "call-tower",
    ]);
  });

  it("names the layers that stay still, with the reason", () => {
    const { notes } = run("subtle", { pacing: "auto" }, lighthouse());
    expect(notes).toEqual([
      '"beam-l", "beacon", "roof", "rocks", "call-tower", "call-rocks" stay still at "subtle": each is an accent (a small shape, a line or an icon), which "subtle" doesn\'t move. Name them in "emphasize" to move them anyway, or pick a livelier level.',
    ]);
    const bg = slide([
      element(
        "shape",
        { shape: "rect" },
        {
          id: "bg",
          positioning: "free",
          width: "fill",
          height: "fill",
        },
      ),
      text("t", "Hello", "h1"),
    ]);
    expect(run("lively", {}, bg).notes).toEqual([
      '"bg" stays still at "lively": it\'s a backdrop (a free layer covering half the slide or more), which "lively" doesn\'t move. Name it in "emphasize" to move it anyway, or pick a livelier level.',
    ]);
  });

  /** A ring chart on a canvas: track, arc and dot, and its figure. */
  const ring = (figureStyle: string) =>
    frame({
      id: "ring",
      width: 300,
      height: 300,
      position: { x: 100, y: 100 },
      layout: { mode: "absolute" },
      children: [
        shape("ring-track", "ellipse", 0, 0, 300, 300),
        shape("ring-arc", "ellipse", 0, 0, 300, 300),
        shape("ring-dot", "ellipse", 140, 0, 20, 20),
        free(text("ring-figure", "72%", figureStyle), 0, 120),
      ],
    });
  const canvas = (...children: Node[]) =>
    frame({
      id: "canvas",
      width: "fill",
      height: "fill",
      layout: { mode: "absolute" },
      children,
    });

  it("keeps a ring chart's figure counting up, and a card's role (review, round 6)", () => {
    const stage = createDeck({ title: "t" }).stage;
    for (const style of ["h3", "lead"]) {
      const s = slide([text("t", "Uptime", "h1"), canvas(ring(style))]);
      const units = choreographyUnits(s, stage);
      expect(units.find((u) => u.node.id === "ring")).toBeUndefined(); // not one drawing
      expect(units.find((u) => u.node.id === "ring-figure")?.role).toBe("number");
      const { animations } = run("lively", {}, s);
      expect(animations.find((a) => a.target === "ring-figure")?.effect?.name).toBe("count-up");
    }
    // A card (a frame with a look) on a canvas keeps the role inside it, as one unit.
    const card = frame({
      id: "card",
      width: 400,
      height: 200,
      position: { x: 600, y: 100 },
      style: { fill: "$color.surface" },
      layout: { mode: "absolute" },
      children: [
        shape("card-a", "ellipse", 10, 10, 40, 40),
        shape("card-b", "ellipse", 60, 10, 40, 40),
        shape("card-c", "ellipse", 110, 10, 40, 40),
        free(text("card-label", "Fast"), 10, 80),
      ],
    });
    const [unit] = choreographyUnits(slide([canvas(card)]), stage);
    expect(unit).toMatchObject({ role: "body" });
    expect(unit?.node.id).toBe("card");
    expect(unit?.drawing).toBeUndefined();
  });

  it("moves a drawing's parts together at calm, but not a layout's (review, round 6)", () => {
    // The ring's figure is the main point: its track, arc and dot come with it.
    const ringSlide = slide([text("t", "Uptime", "h1"), canvas(ring("h3"))]);
    expect(targets(run("calm", {}, ringSlide).animations).sort()).toEqual(
      ["t", "ring-figure", "ring-track", "ring-arc", "ring-dot"].sort(),
    );
    // A group holding the title and a picture is a layout: at calm only the title (and
    // the main point, a figure elsewhere) move, not the picture or the text beside it.
    const layout = createSlide({
      id: "s",
      layout: { mode: "absolute" },
      children: [
        frame({
          id: "hero",
          width: 1200,
          height: 400,
          position: { x: 0, y: 0 },
          layout: { mode: "absolute" },
          children: [
            free(text("hero-title", "Coastline", "h1"), 0, 0),
            free(element("image", {}, { id: "hero-img", width: 500, height: 300 }), 600, 0),
            free(text("hero-body", "Built on rock, away from the harbour"), 0, 200),
          ],
        }),
        free(text("stat", "42%", "h2"), 100, 600),
      ],
    });
    expect(targets(run("calm", {}, layout).animations).sort()).toEqual(["hero-title", "stat"]);
    // The tower is one drawing, so it enters whole at calm too (it's the slide's visual).
    expect(targets(run("calm", {}, lighthouse()).animations)).toContain("tower");
  });

  it("sizes fill layers by their frame: exact when free, a share in a stack (review, round 6)", () => {
    const stage = createDeck({ title: "t" }).stage;
    // Two fill shapes in a row: their size isn't known exactly, so they stay accents.
    const row = slide([
      frame({
        id: "row",
        width: "fill",
        height: "fill",
        layout: { mode: "stack", direction: "row" },
        children: [
          element("shape", { shape: "rect" }, { id: "left", width: "fill", height: "fill" }),
          element("shape", { shape: "rect" }, { id: "right", width: "fill", height: "fill" }),
        ],
      }),
    ]);
    expect(choreographyUnits(row, stage).map((u) => [u.node.id, u.role])).toEqual([
      ["row", "accent"],
    ]);
    const split = slide([
      text("t", "Two halves", "h1"),
      frame({
        id: "halves",
        width: "fill",
        height: 600,
        layout: { mode: "stack", direction: "row" },
        children: [
          element("shape", { shape: "rect" }, { id: "left", width: "fill", height: "fill" }),
          text("mid", "and"),
          element("shape", { shape: "rect" }, { id: "right", width: "fill", height: "fill" }),
        ],
      }),
    ]);
    const roles = Object.fromEntries(
      choreographyUnits(split, stage).map((u) => [u.node.id, u.role]),
    );
    expect(roles).toMatchObject({ left: "accent", right: "accent" });
    // A free fill shape in a 400 px group fills it exactly: big enough to be the visual
    // (the group isn't a badge or a drawing: three shapes and a sentence).
    const group = slide([
      canvas(
        frame({
          id: "g",
          width: 400,
          height: 400,
          position: { x: 0, y: 0 },
          layout: { mode: "absolute" },
          children: [
            element("shape", { shape: "rect" }, { id: "g-fill", width: "fill", height: "fill" }),
            shape("g-dot1", "ellipse", 10, 10, 20, 20),
            shape("g-dot2", "ellipse", 40, 10, 20, 20),
            free(text("g-text", "A sentence too long to be a label on it"), 0, 0),
          ],
        }),
      ),
    ]);
    expect(choreographyUnits(group, stage).find((u) => u.node.id === "g-fill")?.role).toBe(
      "visual",
    );
  });
});
