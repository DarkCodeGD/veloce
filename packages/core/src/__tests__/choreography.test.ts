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
    // Each card pops in as its figure counts up (D7, D8), card by card.
    for (const card of ["c1", "c2", "c3"]) {
      expect(animations.find((a) => a.target === card)?.effect?.name).toBe("pop-in");
      const figure = animations.find((a) => a.target === `${card}-n`);
      expect(figure?.effect?.name).toBe("count-up");
      expect(figure?.trigger).toBe("withPrevious");
      expect(figure?.delay).toBeUndefined();
    }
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
    // A list of cards counting up plays card by card (one animation each), not staggered.
    expect(intense.find((a) => a.target === "points")?.stagger).toEqual({ from: "center" });
    expect(intense.filter((a) => a.effect?.name === "count-up").map((a) => a.target)).toEqual([
      "c1-n",
      "c2-n",
      "c3-n",
    ]);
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
    // The point asked for pulses, not the whole list it's in (D128, second amendment).
    const { animations, notes } = run("lively", { emphasize: ["p2", "nope"] });
    expect(animations.filter((a) => a.effect?.name === "pulse").map((a) => a.target)).toEqual([
      "p2",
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
    // A centered title: grown 2× from the slide's middle, its words still fit the slide
    // (D6), so it may zoom.
    const hugged = (s: ReturnType<typeof slide>) => ({
      ...s,
      root: {
        ...s.root,
        children: s.root.children.map((c) =>
          c.id === "title" && c.kind === "element"
            ? { ...c, props: { ...c.props, align: "center" } }
            : c,
        ),
      },
    });
    const flat = run("absurd", {}, hugged(slide()));
    expect(effectOf(flat.animations, "title")).toBe("zoom-in");
    expect(flat.animations.some((a) => a.effect?.name === "flip-in")).toBe(false);
    expect(flat.notes.join(" ")).toMatch(/"title".*zoom in instead of flipping[\s\S]*perspective/);

    const base = hugged(slide());
    const deep = { ...base, root: { ...base.root, perspective: 1200 } };
    const turned = run("absurd", {}, deep);
    expect(effectOf(turned.animations, "title")).toBe("flip-in");
    // Only the slide's own children are in its perspective: the cards in the stats row
    // (each entering with its figure counting up) still have none, and the note names them.
    expect(turned.notes.join(" ")).not.toMatch(/"title"/);
    expect(turned.notes.join(" ")).toMatch(/"c1", "c2", "c3" zoom in instead of flipping/);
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

    // Build: the heading together, then the points; the drawing comes whole on its click,
    // part by part, the label right after the shell it sits on (D128).
    const steps = stepsOf(run("lively", { pacing: "build" }, s).animations);
    expect(steps[0]).toEqual(expect.arrayContaining(["kicker", "title", "sub"]));
    expect(steps[0]).not.toContain("body");
    expect(steps.slice(1).map((step) => step[0])).toEqual(["body", "shell", "star"]);
    expect(steps[2]).toEqual(["shell", "label", "core"]);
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
    const units = choreographyUnits(s, stage);
    // A canvas of graphics and short labels is one drawing (D128): its parts enter in
    // flow order, and the arrow once both boxes it joins are in, never before the box it
    // points at.
    expect(units.map((u) => u.node.id)).toEqual(["title", "canvas"]);
    // The arrow waits for the labels beside the boxes it joins too (D3: each label follows
    // the part it names).
    expect(units[1]?.items?.map((n) => n.id)).toEqual(["wind", "Wind", "blades", "Blades", "a1"]);
    expect(units[1]?.links).toEqual([{ line: "a1", ends: ["wind", "blades"] }]);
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

  it("animates every part: the canvas's picture enters as one, the tower group whole", () => {
    const s = lighthouse();
    const units = choreographyUnits(s, createDeck({ title: "t" }).stage);
    // The canvas holds a paragraph, so its graphics, groups and lines are its picture (D128).
    const picture = units.find((u) => u.picture);
    expect(picture).toMatchObject({ role: "visual", drawing: true });
    expect(picture?.node.id).toBe("canvas");
    expect(picture?.items?.map((i) => i.id)).toContain("tower");
    expect(units.find((u) => u.node.id === "call-tower")?.touches).toEqual(["tower", "note-tower"]);
    const { animations, notes } = run("lively", { pacing: "auto" }, s);
    expect(notes).toEqual([]); // nothing stays still at lively
    // A group in a drawing enters whole: none of its parts on its own.
    expect(targets(animations)).toContain("tower");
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
    // A callout comes right after the later of the layers at its ends: the rocks' line
    // after the rocks, the tower's after its note (D127 §14).
    // The picture's parts are `$motion.stagger` apart, a callout right after the rocks it
    // points at (D128); the tower's callout waits for its note.
    expect(entrances.map((a) => a.animation.target)).toEqual([
      "s2-title",
      "beam-l",
      "beacon",
      "roof",
      "lamp",
      "tower",
      "rocks",
      "call-rocks",
      "note-tower",
      "call-tower",
    ]);
  });

  it("names the layers that stay still, with the reason", () => {
    // At subtle the picture (a visual) and the note move; at calm only the main point (the
    // picture) and the title, and the tower's callout with the picture, not before its note.
    expect(run("subtle", { pacing: "auto" }, lighthouse()).notes).toEqual([]);
    const calm = run("calm", { pacing: "auto" }, lighthouse());
    expect(calm.notes).toEqual([
      '"note-tower" stays still at "calm": "calm" moves only the title and the main point. Name it in "emphasize" to move it anyway, or pick a livelier level.',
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
      // One drawing (D128), never split: its figure makes it the slide's number, and the
      // figure counts up as its part.
      expect(units.find((u) => u.node.id === "ring")).toMatchObject({
        drawing: true,
        role: "number",
      });
      expect(units.find((u) => u.node.id === "ring-figure")).toBeUndefined();
      const { animations } = run("lively", {}, s);
      expect(animations.find((a) => a.target === "ring-figure")?.effect?.name).toBe("count-up");
      expect(animations.find((a) => a.target === "ring-track")?.effect?.name).toBe("zoom-in");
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
    // The ring is the main point: at calm it fades in whole, one thing moving (D128).
    const ringSlide = slide([text("t", "Uptime", "h1"), canvas(ring("h3"))]);
    expect(targets(run("calm", {}, ringSlide).animations).sort()).toEqual(["ring", "t"]);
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
    // The tower is in the canvas's picture, so it enters at calm too (the slide's visual).
    expect(targets(run("calm", {}, lighthouse()).animations)).toContain("tower");
  });

  it("sizes fill layers by their frame: exact when free, a share in a stack (review, round 6)", () => {
    const stage = createDeck({ title: "t" }).stage;
    // Two fill shapes in a row beside a hugging caption: their share isn't known exactly
    // (the caption takes an unknown part), so they stay accents.
    const shapes = [
      element("shape", { shape: "rect" }, { id: "left", width: "fill", height: "fill" }),
      element("shape", { shape: "rect" }, { id: "right", width: "fill", height: "fill" }),
    ];
    const rowOf = (children: Node[]) =>
      slide([
        frame({
          id: "row",
          width: "fill",
          height: "fill",
          layout: { mode: "stack", direction: "row" },
          children,
        }),
      ]);
    const row = rowOf([...shapes, { ...text("cap", "A caption"), width: "hug" } as Node]);
    const parts = choreographyUnits(row, stage).map((u) => [u.node.id, u.role]);
    expect(parts).toContainEqual(["left", "accent"]);
    expect(parts).toContainEqual(["right", "accent"]);
    // With only fills (and numbers) beside them, the share is exact (D129): two halves of
    // the slide are a visual.
    expect(choreographyUnits(rowOf(shapes), stage).map((u) => [u.node.id, u.role])).toEqual([
      ["row", "visual"],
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
          { ...text("mid", "and"), width: "hug" } as Node,
          element("shape", { shape: "rect" }, { id: "right", width: "fill", height: "fill" }),
        ],
      }),
    ]);
    const roles = Object.fromEntries(
      choreographyUnits(split, stage).map((u) => [u.node.id, u.role]),
    );
    expect(roles).toMatchObject({ left: "accent", right: "accent" });
    // A free fill shape in a 400 px group fills it exactly: big enough to be the visual
    // (the group isn't a badge or a drawing: three shapes and a sentence). Its shapes are
    // the group's picture (D128), a visual because the fill shape is one.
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
    const picture = choreographyUnits(group, stage).find((u) => u.picture);
    expect(picture?.items?.map((n) => n.id)).toContain("g-fill");
    expect(picture?.role).toBe("visual");
  });
});

describe("diagrams (D127 §14, the rocket retest)", () => {
  const stage = createDeck({ title: "t" }).stage;
  const shape = (id: string, kind: string, x: number, y: number, w: number, h: number) =>
    element("shape", { shape: kind }, { id, position: { x, y }, width: w, height: h });
  const free = (node: Node, x: number, y: number) => ({
    ...node,
    positioning: "free" as const,
    position: { x, y },
  });
  /** The rocket diagram the agent built: stacked stage groups, then callouts to labels. */
  const rocket = () =>
    slide([
      text("title", "A rocket is mostly fuel tanks", "h2"),
      frame({
        id: "canvas",
        width: "fill",
        height: 760,
        layout: { mode: "absolute" },
        children: [
          frame({
            id: "fairing",
            width: 200,
            height: 150,
            position: { x: 420, y: 0 },
            layout: { mode: "absolute" },
            children: [
              shape("fairing-shape", "triangle", 0, 0, 200, 150),
              shape("fairing-window", "ellipse", 78, 55, 44, 44),
            ],
          }),
          frame({
            id: "stage1",
            width: 340,
            height: 330,
            position: { x: 350, y: 386 },
            layout: { mode: "absolute" },
            children: [
              shape("fin-l", "triangle", 0, 130, 70, 130),
              shape("fin-r", "triangle", 270, 130, 70, 130),
              shape("stage1-body", "rect", 70, 0, 200, 260),
              frame({
                id: "badge",
                width: 90,
                height: 90,
                position: { x: 125, y: 30 },
                layout: { mode: "absolute" },
                children: [
                  element(
                    "shape",
                    { shape: "star" },
                    { id: "badge-star", width: "fill", height: "fill" },
                  ),
                  free(text("badge-num", "9", "h3"), 0, 3),
                ],
              }),
              { ...free(text("stage1-label", "STAGE 1", "caption"), 70, 170), width: 200 },
              shape("nozzle", "triangle", 110, 260, 120, 60),
            ],
          }),
          // Written the way agents write them: every line, then every label.
          element(
            "line",
            {},
            { id: "call-1", position: { x: 580, y: 78 }, width: 400, height: 24 },
          ),
          element(
            "line",
            {},
            { id: "call-4", position: { x: 620, y: 498 }, width: 360, height: 24 },
          ),
          element(
            "text",
            { content: "Payload fairing: shields the satellite", style: "$text.body" },
            { id: "lab-1", position: { x: 1010, y: 70 }, width: 680 },
          ),
          element(
            "text",
            { content: "Stage 1: nine engines", style: "$text.body" },
            { id: "lab-4", position: { x: 1010, y: 490 }, width: 680 },
          ),
        ],
      }),
    ]);

  it("enters a group of groups as one part of the picture, whole (D128)", () => {
    const units = choreographyUnits(rocket(), stage);
    // The canvas holds a paragraph (lab-1), so the rest is its picture: the stage groups,
    // the short label lab-4 and the line joining it to stage 1.
    const picture = units.find((u) => u.picture);
    expect(picture?.items?.map((i) => i.id)).toEqual(["fairing", "stage1", "lab-4", "call-4"]);
    // None of a group's parts is a unit of its own, and the group enters in one animation.
    expect(units.some((u) => ["fin-l", "badge", "nozzle"].includes(u.node.id))).toBe(false);
    const { animations } = run("lively", {}, rocket());
    expect(targets(animations)).toContain("stage1");
    expect(targets(animations).some((t) => ["fin-l", "badge", "badge-star"].includes(t))).toBe(
      false,
    );
    // Alone on its canvas, the stage is a drawing of its own, nested badge and all: its parts
    // in flow order, the label right after the body it sits on.
    const stage1 = (rocket().root.children[1] as Extract<Node, { kind: "frame" }>).children[1];
    const alone = choreographyUnits(
      slide([frame({ id: "c", layout: { mode: "absolute" }, children: [stage1 as Node] })]),
      stage,
    );
    expect(alone[0]?.items?.map((i) => i.id)).toEqual([
      "fin-l",
      "stage1-body",
      "stage1-label",
      "badge",
      "nozzle",
      "fin-r",
    ]);
    // Groups nest at any depth: two badges are still one group (D127 §14 allowed one).
    const twice = rocket();
    const canvas = twice.root.children[1] as Extract<Node, { kind: "frame" }>;
    const group = canvas.children[1] as Extract<Node, { kind: "frame" }>;
    const badge = group.children[3] as Extract<Node, { kind: "frame" }>;
    group.children.push({
      ...badge,
      id: "badge-2",
      children: badge.children.map((c) => ({ ...c, id: `${c.id}-2` })),
    });
    const again = choreographyUnits(twice, stage).find((u) => u.picture);
    expect(again?.items?.map((i) => i.id)).toContain("stage1");
  });

  it("brings a callout in right after the later of its ends, never all lines first", () => {
    const units = choreographyUnits(rocket(), stage);
    expect(units.map((u) => u.node.id)).toEqual(["title", "canvas", "call-1", "lab-1"]);
    const call = units.find((u) => u.node.id === "call-1");
    expect(call?.touches).toEqual(["fairing", "lab-1"]);
    expect(call?.ends?.map((u) => u.node.id)).toEqual(["canvas", "lab-1"]);
    // auto: the line cascades in right after its label.
    const auto = run("lively", { pacing: "auto" }, rocket()).animations.map((a) => a.target);
    expect(auto.indexOf("call-1")).toBe(auto.indexOf("lab-1") + 1);
    // build: the line is an accent, but it comes on its label's click, not with the slide.
    const build = run("lively", { pacing: "build" }, rocket()).animations;
    const steps = stepsOf(build, rocket());
    const stepOf = (id: string) => steps.findIndex((s) => s.includes(id));
    expect(stepOf("call-1")).toBe(stepOf("lab-1"));
    expect(stepOf("call-1")).toBeGreaterThan(stepOf("fairing"));
    expect(build.find((a) => a.target === "call-1")?.trigger).toBe("withPrevious");
    // Inside the picture, the short label follows the stage it names, its line after it.
    expect(steps[stepOf("stage1")]?.slice(-3)).toEqual(["stage1", "lab-4", "call-4"]);
    // subtle doesn't move accents, but a line pointing at a label that enters does.
    expect(targets(run("subtle", {}, rocket()).animations)).toContain("call-1");
    // focus at calm: a label punched on its own click brings its callout along.
    const focus = run("calm", { pacing: "focus", emphasize: ["lab-1"] }, rocket()).animations;
    const focusSteps = stepsOf(focus, rocket());
    expect(focusSteps[1]).toEqual(["lab-1", "call-1"]);
  });

  it("waits for the end that enters last, not the one read last (review)", () => {
    // A dot (an accent: with the slide under build) and a paragraph (a point: its own click),
    // joined by a line drawn from the paragraph to the dot.
    const s = slide([
      text("title", "Where it starts", "h1"),
      frame({
        id: "c",
        width: 1600,
        height: 600,
        layout: { mode: "absolute" },
        children: [
          element(
            "text",
            { content: "The spring that feeds the whole river", style: "$text.body" },
            { id: "para", position: { x: 0, y: 100 }, width: 500 },
          ),
          element("line", {}, { id: "ln", position: { x: 520, y: 100 }, width: 300, height: 24 }),
          shape("dot", "ellipse", 840, 100, 24, 24),
        ],
      }),
    ]);
    const ln = choreographyUnits(s, stage).find((u) => u.node.id === "ln");
    expect(ln?.ends?.map((u) => u.node.id)).toEqual(["para", "dot"]);
    const steps = stepsOf(run("lively", { pacing: "build" }, s).animations, s);
    expect(steps[0]).toEqual(["title", "dot"]);
    expect(steps[1]).toEqual(["para", "ln"]); // not on the dot's moment, a click early
    // subtle: the dot stays still, the paragraph enters, and the line with it, not before.
    const subtle = stepsOf(run("subtle", {}, s).animations, s);
    expect(subtle[0]?.slice(-2)).toEqual(["para", "ln"]);
  });

  it("joins a stack's steps by the arrows along it, never a rule across it", () => {
    const step = (id: string) =>
      frame({
        id,
        style: { fill: "$color.surface" },
        layout: { mode: "stack" },
        children: [text(`${id}-t`, id, "body")],
      });
    const arrow = (id: string) =>
      element("line", { end: "triangle" }, { id, width: 80, height: 24 });
    const s = slide([
      text("title", "Three steps", "h1"),
      frame({
        id: "row",
        layout: { mode: "stack", direction: "row" },
        children: [step("a"), arrow("a-b"), step("b"), arrow("b-c"), step("c")],
      }),
      frame({
        id: "col",
        layout: { mode: "stack", direction: "column" },
        children: [text("p1", "One", "body"), arrow("rule"), text("p2", "Two", "body")],
      }),
    ]);
    const units = choreographyUnits(s, stage);
    expect(units.find((u) => u.node.id === "a-b")?.touches).toEqual(["a", "b"]);
    expect(units.find((u) => u.node.id === "rule")?.ends).toBeUndefined();
    const steps = stepsOf(run("lively", { pacing: "build" }, s).animations, s);
    const stepOf = (id: string) => steps.findIndex((st) => st.includes(id));
    expect(stepOf("a-b")).toBe(stepOf("b"));
    expect(stepOf("b-c")).toBe(stepOf("c"));
    expect(stepOf("rule")).toBe(0); // a divider is scenery, as before
  });

  it("loops a drawing only whole, and nothing a connector touches (D128)", () => {
    const loops = (level: "lively" | "intense" | "absurd", s: ReturnType<typeof slide>) =>
      run(level, {}, s)
        .animations.filter((a) => a.repeat === "forever")
        .map((a) => a.target);
    // intense: the rocket picture's parts don't drift apart; the callouts' label doesn't
    // float away from its line; no line loops.
    for (const level of ["intense", "absurd"] as const) {
      const looping = loops(level, rocket());
      expect(looping).not.toContain("stage1");
      expect(looping).not.toContain("lab-1");
      expect(looping).not.toContain("call-1");
      expect(looping).not.toContain("fairing");
    }
    // A drawing of its own loops as a whole at intense (its frame), never part by part.
    const art = slide([
      text("title", "A drum", "h1"),
      frame({
        id: "drum",
        width: 640,
        height: 340,
        layout: { mode: "absolute" },
        children: [
          shape("drum-body", "rect", 0, 0, 600, 340),
          shape("drum-cap", "ellipse", 560, 0, 80, 340),
          frame({
            id: "drum-badge",
            width: 170,
            height: 56,
            position: { x: 300, y: 142 },
            layout: { mode: "absolute" },
            children: [
              shape("drum-badge-bg", "rect", 0, 0, 170, 56),
              free(text("drum-badge-label", "220 C"), 0, 0),
            ],
          }),
        ],
      }),
    ]);
    expect(loops("intense", art)).toEqual(["drum"]);
    // …and the drum is one unit: its badge with a figure on it doesn't split it (retest).
    expect(choreographyUnits(art, stage).map((u) => u.node.id)).toEqual(["title", "drum"]);
    const steps = stepsOf(run("lively", { pacing: "build" }, art).animations, art);
    // A drawing with a label on it is something to explain: one click, all its parts.
    expect(steps).toEqual([["title"], ["drum-body", "drum-badge", "drum-cap", "drum"]]); // then its loop
  });

  /** A timeline over an altitude curve spanning the canvas, painted first (behind). */
  const timeline = (curveFirst = true) => {
    const curve = element(
      "vector",
      { d: "M0 300 C400 280 900 120 1728 0" },
      { id: "curve", position: { x: 0, y: 400 }, width: 1728, height: 340 },
    );
    const milestones = [0, 1, 2].flatMap((i) => [
      shape(`m${i}`, "rect", 126 + i * 432, 26, 180, 80),
      element(
        "text",
        { content: `Milestone ${i}`, style: "$text.h3" },
        {
          id: `l${i}`,
          position: { x: 26 + i * 432, y: 140 },
          width: 380,
        },
      ),
    ]);
    return slide([
      text("title", "Nine minutes from pad to orbit", "h2"),
      frame({
        id: "tl",
        width: "fill",
        height: 760,
        layout: { mode: "absolute" },
        children: curveFirst ? [curve, ...milestones] : [...milestones, curve],
      }),
    ]);
  };

  it("puts a graphic spanning the drawing before the row it's behind, after one it's over", () => {
    const order = (s: ReturnType<typeof slide>) =>
      choreographyUnits(s, stage)
        .find((u) => u.node.id === "tl")
        ?.items?.map((n) => n.id);
    expect(order(timeline())).toEqual(["curve", "m0", "l0", "m1", "l1", "m2", "l2"]);
    expect(order(timeline(false))).toEqual(["m0", "l0", "m1", "l1", "m2", "l2", "curve"]);
  });

  it("doesn't grow a layer past the slide: atmosphere fades, the rest slides (D128)", () => {
    // The curve grown 1.4× at lively is wider than the slide: the whole drawing zooms from
    // the most that fits (D6), one feel for all its parts, and the note says so.
    const lively = run("lively", {}, timeline());
    const zoomOf = (id: string) => lively.animations.find((a) => a.target === id)?.effect;
    expect(zoomOf("curve")?.name).toBe("zoom-in");
    const from = (zoomOf("curve")?.params as { scale?: number } | undefined)?.scale ?? 0;
    expect(from).toBeGreaterThanOrEqual(1.1);
    expect(from).toBeLessThan(1.4);
    expect(zoomOf("m0")).toEqual(zoomOf("curve"));
    expect(lively.notes.join(" ")).toMatch(/zooms in from less than "lively" does \(1\.40×\)/);
    // At absurd, a box as wide as the curve can't zoom from even 1.1× in place: it slides.
    const absurd = run("absurd", {}, timeline());
    expect(absurd.animations.find((a) => a.target === "m0")?.effect?.name).not.toBe("pop-in");
    // A visual of a modest size still zooms, at absurd too while its grown size fits.
    const planet = (size: number) =>
      slide([
        text("title", "Planet", "h1"),
        element("shape", { shape: "ellipse" }, { id: "planet", width: size, height: size }),
      ]);
    const effect = (level: "lively" | "absurd", s: ReturnType<typeof slide>) =>
      run(level, {}, s).animations.find((a) => a.target === "planet")?.effect?.name;
    expect(effect("lively", planet(500))).toBe("zoom-in");
    expect(effect("absurd", planet(500))).toBe("zoom-in"); // 1000 px grown, the slide is 1080
    // 1200 px grown passes the slide: it zooms from the most that fits instead.
    const big = run("absurd", {}, planet(600)).animations.find((a) => a.target === "planet");
    expect(big?.effect?.name).toBe("zoom-in");
    expect((big?.effect?.params as { scale?: number } | undefined)?.scale ?? 2).toBeLessThan(2);
    // A full-bleed band or a glow fades instead.
    const band = slide([
      text("t", "Hello", "h1"),
      element(
        "shape",
        { shape: "rect" },
        { id: "band", positioning: "free", width: 1920, height: 300 },
      ),
      element(
        "shape",
        {
          shape: "ellipse",
          fill: {
            type: "radial-gradient",
            stops: [
              { offset: 0, color: "$color.primary/40" },
              { offset: 1, color: "$color.primary/0" },
            ],
          },
        },
        { id: "glow", width: 800, height: 800 },
      ),
    ]);
    const intense = run("intense", {}, band).animations;
    expect(intense.find((a) => a.target === "band")?.effect?.name).toBe("fade-in");
    expect(intense.find((a) => a.target === "glow")?.effect?.name).toBe("fade-in");
    // A text grows from its box's middle (D6): set left, its words reach the box's edge, so
    // a short word in a slide-wide box still flies past the slide; centered, only its ink
    // (estimated from its characters) does, so it pops.
    const wide = (align: "left" | "center") =>
      slide([
        element("text", { content: "Hi", style: "$text.body", align }, { id: "w", width: 1900 }),
      ]);
    const popOf = (align: "left" | "center") =>
      run("absurd", {}, wide(align)).animations.find((a) => a.target === "w")?.effect?.name;
    expect(popOf("center")).toBe("pop-in");
    expect(popOf("left")).toBe("slide-in");
    // A backdrop still zooms at intense: it covers the slide anyway.
    const bg = slide([
      element(
        "shape",
        { shape: "rect" },
        { id: "bg", positioning: "free", width: 1920, height: 1080 },
      ),
      text("t", "Hello", "h1"),
    ]);
    expect(run("intense", {}, bg).animations.find((a) => a.target === "bg")?.effect?.name).toBe(
      "zoom-in",
    );
  });

  it("stays linear on a canvas of a thousand groups and lines (review: perf)", () => {
    // A picture of n two-shape groups in a grid, each joined to the next by a line, beside n
    // paragraphs each with a callout: the work must grow about linearly with n.
    const canvasOf = (n: number) => {
      const children: Node[] = [];
      for (let i = 0; i < n; i++) {
        const x = (i % 40) * 200;
        const y = Math.floor(i / 40) * 400;
        children.push(
          frame({
            id: `g${i}`,
            width: 100,
            height: 100,
            position: { x, y },
            layout: { mode: "absolute" },
            children: [
              shape(`g${i}-a`, "rect", 0, 0, 100, 100),
              shape(`g${i}-b`, "ellipse", 20, 20, 60, 60),
            ],
          }),
          element(
            "line",
            {},
            { id: `j${i}`, position: { x: x + 100, y: y + 40 }, width: 100, height: 20 },
          ),
          element(
            "text",
            { content: `A paragraph long enough to be read, number ${i}`, style: "$text.body" },
            { id: `p${i}`, position: { x, y: y + 250 }, width: 400 },
          ),
          element(
            "line",
            { from: { x: 0, y: 0 }, to: { x: 0, y: 1 } },
            { id: `k${i}`, position: { x: x + 10, y: y + 100 }, width: 2, height: 150 },
          ),
        );
      }
      return slide([
        text("title", "Many", "h1"),
        frame({ id: "c", layout: { mode: "absolute" }, children }),
      ]);
    };
    const time = (n: number) => {
      const s = canvasOf(n);
      let best = Number.POSITIVE_INFINITY;
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now();
        run("lively", { pacing: "build" }, s);
        best = Math.min(best, performance.now() - t0);
      }
      return best;
    };
    time(100); // warm up
    const small = time(100);
    const big = time(1000);
    // 10× the layers: linear work takes ~10×, quadratic ~100×. Allow generous noise.
    expect(big / Math.max(small, 1)).toBeLessThan(35);
    // And it reads right: every paragraph's callout waits for it.
    const units = choreographyUnits(canvasOf(50), stage);
    expect(units.filter((u) => u.ends).length).toBe(50);
  });
});

describe("a text of bullets builds paragraph by paragraph (D130)", () => {
  const bullet = (t: string, level?: number) => ({
    runs: [{ text: t }],
    list: "bullet" as const,
    ...(level !== undefined && { level }),
  });
  /** "Title and content": the title, then the text in the content frame. */
  const bullets = (content: unknown, inFrame = true) => {
    const body = element("text", { content, style: "$text.lead" }, { id: "body" });
    return slide([
      text("title", "Why it works", "h1"),
      inFrame
        ? frame({ id: "content", layout: { mode: "stack", direction: "column" }, children: [body] })
        : body,
    ]);
  };
  const listSlide = bullets([
    bullet("Alpha one"),
    bullet("Alpha detail", 1),
    bullet("Beta"),
    bullet("Gamma"),
  ]);
  const paragraphs = (animations: Animation[]) =>
    animations
      .filter((a) => a.effect?.name === "paragraph-in")
      .map((a) => a.effect?.params?.paragraph ?? "all");

  it("build: the title with the slide, then one paragraph per click, a sub-bullet with its parent", () => {
    const { animations, moving } = run("subtle", { pacing: "build" }, listSlide);
    expect(stepsOf(animations, listSlide)).toEqual([["title"], ["body"], ["body"], ["body"]]);
    expect(paragraphs(animations)).toEqual([1, 2, 3]);
    expect(moving).toBe(4); // the title and three points
    // Right under the title, a lead text of bullets is the content, not a subtitle.
    const under = bullets([bullet("One"), bullet("Two")], false);
    expect(paragraphs(run("subtle", { pacing: "build" }, under).animations)).toEqual([1, 2]);
    // At calm too: build is about clicks, not how much moves.
    expect(paragraphs(run("calm", { pacing: "build" }, listSlide).animations)).toEqual([1, 2, 3]);
  });

  it("auto: the paragraphs cascade in one animation; calm brings the text in whole", () => {
    const lively = run("lively", {}, listSlide).animations;
    expect(stepsOf(lively, listSlide)).toEqual([["title", "body"]]);
    expect(paragraphs(lively)).toEqual(["all"]);
    expect(paragraphs(run("calm", {}, listSlide).animations)).toEqual([]);
  });

  it("plain paragraphs build too; one paragraph, a title, or no paragraph-in enters whole", () => {
    const plain = bullets("Costs fell for the third quarter\nWe opened two new markets");
    expect(paragraphs(run("subtle", { pacing: "build" }, plain).animations)).toEqual([1, 2]);
    const one = bullets([bullet("Only one"), bullet("its detail", 1)]);
    expect(paragraphs(run("subtle", { pacing: "build" }, one).animations)).toEqual([]);
    let n = 0;
    const deck = createDeck({ title: "t", slides: [listSlide] });
    const without = choreograph(
      { ...deck, motionLevel: "subtle" },
      listSlide,
      { pacing: "build" },
      {
        newId: () => `a${++n}`,
        hasEffect: (name) => name !== "paragraph-in",
      },
    );
    expect(paragraphs(without.animations)).toEqual([]);
    expect(stepsOf(without.animations, listSlide)).toEqual([["title"], ["body"]]);
  });

  it("builds the bullets of each column in turn, the first column's points first", () => {
    const columns = (left: unknown, right: unknown) =>
      slide([
        text("title", "Two sides", "h1"),
        frame({
          id: "columns",
          layout: { mode: "grid", columns: 2 },
          children: [
            element("text", { content: left, style: "$text.lead" }, { id: "l" }),
            element("text", { content: right, style: "$text.lead" }, { id: "r" }),
          ],
        }),
      ]);
    const s = columns(
      [bullet("Cheap"), bullet("Fast"), bullet("Quiet")],
      [bullet("Loud"), bullet("Slow")],
    );
    const build = run("subtle", { pacing: "build" }, s);
    expect(stepsOf(build.animations, s)).toEqual([["title"], ["l"], ["l"], ["l"], ["r"], ["r"]]);
    expect(paragraphs(build.animations)).toEqual([1, 2, 3, 1, 2]);
    expect(build.moving).toBe(6);
    // Auto: one column's cascade, then the other's.
    const auto = run("lively", {}, s).animations.filter((a) => a.target !== "title");
    expect(auto.map((a) => [a.target, a.effect?.name, a.trigger ?? "onClick"])).toEqual([
      ["l", "paragraph-in", "withPrevious"],
      ["r", "paragraph-in", "afterPrevious"],
    ]);
    // A real list of one-liners still builds an item per click.
    const short = columns("Cheap", "Loud");
    expect(stepsOf(run("subtle", { pacing: "build" }, short).animations, short)).toEqual([
      ["title"],
      ["l"],
      ["r"],
    ]);
  });

  it("builds only points: never a contact block, a caption or short plain lines", () => {
    const none = (content: string, style = "lead") => {
      const s = slide([
        text("title", "About", "h1"),
        frame({
          id: "content",
          layout: { mode: "stack", direction: "column" },
          children: [element("text", { content, style: `$text.${style}` }, { id: "body" })],
        }),
      ]);
      return paragraphs(run("subtle", { pacing: "build" }, s).animations);
    };
    expect(none("Jane Doe\njane@acme.com\n+1 555 0100", "body")).toEqual([]);
    expect(
      none("Golden hour over the quiet bay\nPhoto taken from the north pier", "caption"),
    ).toEqual([]);
    expect(none("Golden hour over the quiet bay\nPhoto taken from the north pier", "h3")).toEqual(
      [],
    );
    expect(none("Golden hour over the quiet bay\nPhoto taken from the north pier")).toEqual([1, 2]);
  });

  it("reads a subtitle as a line or two: three paragraphs under the title are the content", () => {
    const under = (content: string) => {
      const s = slide([text("title", "Why", "h1"), text("body", content, "lead")]);
      return stepsOf(run("subtle", { pacing: "build" }, s).animations, s);
    };
    expect(under("A short subtitle line\nand its second line here")).toEqual([["title", "body"]]);
    expect(
      under("Costs fell for the third quarter\nWe opened two new markets\nHiring is on plan now"),
    ).toEqual([["title"], ["body"], ["body"], ["body"]]);
  });
});
