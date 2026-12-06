import { describe, expect, it } from "vitest";
import { z } from "zod";
import { assetUsage } from "../assets.js";
import { element, frame } from "../builders.js";
import type { ElementValidator } from "../checks.js";
import {
  componentProblem,
  componentTargetProblem,
  instantiateComponent,
  instantiateSlide,
} from "../components.js";
import { formatIssues } from "../errors.js";
import { BUILTIN_LAYOUTS, findComponent, slideLayouts } from "../layouts.js";
import type { Op } from "../ops/schema.js";
import { type Component, ComponentNameSchema } from "../schema/component.js";
import type { Deck } from "../schema/deck.js";
import { BUILTIN_THEMES } from "../themes.js";
import { isTokenRef, resolveToken } from "../tokens.js";
import { applyTransaction } from "../transaction.js";
import { collectIds, walkNodes } from "../tree.js";
import { validateDeck } from "../validate.js";
import { restoreOps } from "../versions.js";
import { deepFreeze, fixtureDeck, IMAGE_ID } from "./fixtures.js";

/** A card: a frame with a title and a body, and params for both texts and the fill. */
const CARD: Component = deepFreeze({
  description: "A feature card",
  params: {
    title: { targets: ["card-title.props.content"] },
    body: { description: "One line", targets: ["card-body.props.content"] },
    color: { targets: ["card.style.fill"] },
  },
  node: frame({
    id: "card",
    layout: { mode: "stack", gap: 8 },
    style: { fill: "$color.surface" },
    children: [
      element("text", { content: "Title" }, { id: "card-title" }),
      element("text", { content: "Body" }, { id: "card-body" }),
    ],
  }),
});

function apply(deck: Deck, ...ops: Op[]) {
  const result = applyTransaction(deck, { origin: "user", label: "Test", ops });
  if (!result.ok) throw new Error(result.error.message);
  return result;
}

function applyError(deck: Deck, ...ops: Op[]) {
  const result = applyTransaction(deck, { origin: "user", label: "Test", ops });
  if (result.ok) throw new Error("expected the transaction to fail");
  return result.error;
}

const ids = (node: { id: string }) =>
  [...walkNodes(node as never)].map(({ node: n }) => (n as { id: string }).id);

describe("component names", () => {
  it("are words joined by single separators, in any script", () => {
    for (const ok of ["Card", "Feature card", "kpi-tile", "level_2", "Équipe", "カード"]) {
      expect(ComponentNameSchema.safeParse(ok).success).toBe(true);
    }
    for (const bad of ["", " card", "card ", "a  b", "card!", "__proto__", "a".repeat(61)]) {
      expect(ComponentNameSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("saving and removing components (D94)", () => {
  it("saves one as an undoable op, and removing it is undoable too", () => {
    const deck = fixtureDeck();
    const saved = apply(deck, { op: "component.save", name: "Card", component: CARD });
    expect(saved.deck.components?.Card).toEqual(CARD);
    expect(saved.inverse).toEqual([{ op: "component.remove", name: "Card" }]);

    const removed = apply(saved.deck, { op: "component.remove", name: "Card" });
    // The last one gone: the field goes too.
    expect("components" in removed.deck).toBe(false);
    const back = apply(removed.deck, ...removed.inverse);
    expect(back.deck.components?.Card).toEqual(CARD);
  });

  it("replacing one gives back the old one on undo", () => {
    const deck = apply(fixtureDeck(), { op: "component.save", name: "Card", component: CARD }).deck;
    const plain: Component = { node: element("text", { content: "Hi" }, { id: "t" }) };
    const replaced = apply(deck, { op: "component.save", name: "Card", component: plain });
    expect(replaced.inverse).toEqual([{ op: "component.save", name: "Card", component: CARD }]);
  });

  it("refuses a name that only differs in case, and says which one exists", () => {
    const deck = apply(fixtureDeck(), { op: "component.save", name: "Card", component: CARD }).deck;
    const error = applyError(deck, { op: "component.save", name: "card", component: CARD });
    expect(error.code).toBe("CONFLICT");
    expect(error.message).toContain('"Card"');
  });

  it("suggests the nearest name when removing one that isn't there", () => {
    const deck = apply(fixtureDeck(), { op: "component.save", name: "Card", component: CARD }).deck;
    const error = applyError(deck, { op: "component.remove", name: "Crad" });
    expect(error.code).toBe("NOT_FOUND");
    expect(error.hint).toContain('"Card"');
  });

  it("checks params against the template", () => {
    const target = (t: string): Component => ({
      ...CARD,
      params: { x: { targets: [t] } },
    });
    expect(componentProblem(target("nope.props.content"))?.message).toContain('"nope"');
    expect(componentProblem(target("card-title.id"))?.code).toBe("FORBIDDEN");
    expect(componentProblem(target("card-title.children"))?.code).toBe("FORBIDDEN");
    expect(componentProblem(target("card-title.style.fill"))?.hint).toContain("props");
    expect(componentProblem(target("card.props.content"))?.hint).toContain("style");
    expect(componentProblem(target("card.constructor.prototype"))?.code).toBe("FORBIDDEN");
    expect(componentProblem(CARD)).toBeNull();
  });

  it("refuses a template with a repeated ID", () => {
    const twice: Component = {
      node: frame({
        id: "a",
        children: [
          element("text", { content: "1" }, { id: "b" }),
          element("text", {}, { id: "b" }),
        ],
      }),
    };
    expect(
      applyError(fixtureDeck(), { op: "component.save", name: "X", component: twice }).code,
    ).toBe("CONFLICT");
  });

  it("counts a component's image as a use: the asset can't be removed under it", () => {
    const withImage: Component = {
      node: element("image", { src: `asset:${IMAGE_ID}` }, { id: "pic" }),
    };
    const deck = apply(
      { ...fixtureDeck(), assets: { [IMAGE_ID]: { mime: "image/png", bytes: 3 } } },
      { op: "component.save", name: "Logo", component: withImage },
    ).deck;
    expect(assetUsage(deck).get(IMAGE_ID)).toEqual(["component:Logo"]);
    expect(applyError(deck, { op: "asset.remove", id: IMAGE_ID }).code).toBe("FORBIDDEN");
    // …and it has to exist to be saved.
    const missing = applyError(fixtureDeck(), {
      op: "component.save",
      name: "Logo",
      component: withImage,
    });
    expect(missing.code).toBe("NOT_FOUND");
  });

  it("validates components in a whole deck, and restores them with a version", () => {
    const deck = apply(fixtureDeck(), { op: "component.save", name: "Card", component: CARD }).deck;
    expect(validateDeck(deck).ok).toBe(true);
    const broken = {
      ...deck,
      components: { Card: { ...CARD, params: { x: { targets: ["nope.props.content"] } } } },
    };
    const result = validateDeck(broken);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]?.path).toBe("components.Card");

    // A version without the component, restored over a deck with it (and back).
    const without = fixtureDeck();
    const restored = apply(deck, ...restoreOps(deck, without));
    expect(restored.deck.components).toBeUndefined();
    expect(apply(without, ...restoreOps(without, deck)).deck.components).toEqual({ Card: CARD });
  });
});

describe("inserting a copy", () => {
  it("names a copy without an ID after its component, numbered when taken", () => {
    const taken = new Set(["card", "card-title"]);
    expect(ids(instantiateComponent("Card", CARD, { taken }))).toEqual([
      "card-2",
      "card-2-title",
      "card-2-body",
    ]);
    expect(instantiateComponent("Über Karte", CARD).id).toBe("uber-karte");
    expect(instantiateComponent("★", CARD).id).toMatch(/^nd_/); // nothing readable left
  });

  it("is a plain node with readable fresh IDs, the params written in", () => {
    const copy = instantiateComponent("Card", CARD, {
      id: "c1",
      with: { title: "Faster", color: "$color.primary" },
    });
    expect(ids(copy)).toEqual(["c1", "c1-title", "c1-body"]);
    expect(copy).toMatchObject({
      kind: "frame",
      style: { fill: "$color.primary" },
      children: [{ props: { content: "Faster" } }, { props: { content: "Body" } }],
    });
    // The template is untouched (it's frozen: a write would have thrown).
    expect(CARD.node).toMatchObject({ style: { fill: "$color.surface" } });
  });

  it("avoids IDs in use, and records the ones it takes", () => {
    const taken = new Set(["c1-title"]);
    const copy = instantiateComponent("Card", CARD, { id: "c1", taken });
    const [, title, body] = ids(copy);
    expect(title).toMatch(/^nd_/);
    expect(body).toBe("c1-body");
    expect(taken).toEqual(new Set(["c1", "c1-title", "c1-body", title]));
    // Without an ID, the root gets a generated one and the rest follow it.
    const other = instantiateComponent("Card", CARD, { taken });
    expect(ids(other)[1]).toBe(`${other.id}-title`);
  });

  it("names an unknown param and suggests the right one", () => {
    expect(() => instantiateComponent("Card", CARD, { with: { titel: "x" }, at: "node" })).toThrow(
      expect.objectContaining({ path: "node.with.titel", hint: 'Did you mean "title"?' }),
    );
  });

  it("blames a value that doesn't fit on its param", () => {
    expect(() => instantiateComponent("Card", CARD, { with: { color: 42 } })).toThrow(
      expect.objectContaining({ path: "with.color", message: expect.stringContaining('"color"') }),
    );
    const validate: ElementValidator = (_type, props) =>
      typeof props.content === "string" && props.content.length > 5
        ? { ok: false, reason: "invalid-props", message: "content: too long" }
        : { ok: true };
    expect(() =>
      instantiateComponent("Card", CARD, {
        with: { body: "Much too long" },
        validateElement: validate,
      }),
    ).toThrow(expect.objectContaining({ path: "with.body" }));
  });

  it("says a wrong kind of value for text content wants text or rich paragraphs", () => {
    const content = z.object({
      content: z.union([z.string(), z.array(z.object({ text: z.string() }))]),
    });
    const validateElement: ElementValidator = (_type, props) => {
      const r = content.safeParse(props);
      return r.success
        ? { ok: true }
        : { ok: false, reason: "invalid-props", message: formatIssues(r.error.issues, ["props"]) };
    };
    const label: Component = {
      params: { label: { targets: ["t.props.content"] } },
      node: element("text", { content: "x" }, { id: "t" }),
    };
    try {
      instantiateComponent("Label", label, { with: { label: 5 }, validateElement });
      throw new Error("expected a failure");
    } catch (e) {
      expect((e as Error).message).toMatch(
        /props\.content: expected text \(a string\) or rich text paragraphs/,
      );
      expect((e as Error).message).not.toMatch(/Invalid input$/);
    }
    // Other unions name the kinds their branches wanted.
    const other = z.object({ size: z.union([z.string(), z.number()]) });
    const r = other.safeParse({ size: true });
    expect(r.success ? "" : formatIssues(r.error.issues, ["props"])).toMatch(
      /props\.size: Invalid input: expected text \(a string\) or a number/,
    );
  });

  it("removes a field for a null value", () => {
    const copy = instantiateComponent("Card", CARD, { with: { color: null } });
    expect(copy.kind === "frame" && copy.style).toEqual({});
  });
});

describe("slide layouts (D95)", () => {
  const tokensIn = (value: unknown): string[] =>
    typeof value === "string"
      ? isTokenRef(value)
        ? [value]
        : []
      : value && typeof value === "object"
        ? Object.values(value).flatMap(tokensIn)
        : [];

  it("are sound, and every token they use exists in every built-in theme", () => {
    for (const [name, layout] of Object.entries(BUILTIN_LAYOUTS)) {
      expect(componentProblem(layout), name).toBeNull();
      expect(layout.slide, name).toBeDefined();
      for (const theme of Object.values(BUILTIN_THEMES)) {
        for (const ref of tokensIn(layout)) {
          expect(resolveToken(theme, ref), `${name}: ${ref} in ${theme.name}`).toBeDefined();
        }
      }
    }
  });

  it("make a whole slide, IDs from the slide's, children in the slot", () => {
    const deck = fixtureDeck();
    const layout = findComponent(deck, "Title and content");
    if (!layout) throw new Error("no layout");
    const cards = [element("text", { content: "One" }, { id: "one" })];
    const slide = instantiateSlide("Title and content", layout, "s3", {
      with: { title: "Why now" },
      children: cards,
      taken: collectIds(deck),
    });
    expect(ids(slide.root)).toEqual([slide.root.id, "s3-title", "s3-content", "one"]);
    expect(slide.root.children[0]).toMatchObject({ props: { content: "Why now" } });
    const added = apply(deck, { op: "slide.insert", slide });
    expect(added.deck.slides.at(-1)?.id).toBe("s3");

    const section = findComponent(deck, "Section header");
    if (!section) throw new Error("no layout");
    expect(instantiateSlide("Section header", section, "s4").background).toBe("$color.primary");
  });

  it("say what's wrong: a component as a slide, children without a slot", () => {
    expect(() => instantiateSlide("Card", CARD, "s9")).toThrow(/a component, not a slide layout/);
    expect(() =>
      instantiateComponent("Card", CARD, { children: [element("text", {}, { id: "x" })] }),
    ).toThrow(expect.objectContaining({ path: "children" }));
    expect(componentProblem({ ...CARD, slot: "card-title" })?.message).toContain("isn't a frame");
  });

  it("a deck's own layout replaces the built-in, whatever its case", () => {
    const own: Component = { node: frame({ id: "root" }), slide: {} };
    const deck = apply(fixtureDeck(), { op: "component.save", name: "title", component: own }).deck;
    expect(findComponent(deck, "title")).toEqual(own);
    expect(findComponent(deck, "Title")).toBeUndefined();
    expect(slideLayouts(deck).map((l) => l.name)).not.toContain("Title");
    expect(findComponent(fixtureDeck(), "constructor")).toBeUndefined();
  });

  it("count a layout's background image as a use", () => {
    const withBackground: Component = {
      node: frame({ id: "root" }),
      slide: { background: { type: "image", asset: `asset:${IMAGE_ID}` } as never },
    };
    const deck = apply(
      { ...fixtureDeck(), assets: { [IMAGE_ID]: { mime: "image/png", bytes: 3 } } },
      { op: "component.save", name: "Photo", component: withBackground },
    ).deck;
    expect(assetUsage(deck).get(IMAGE_ID)).toEqual(["component:Photo"]);
  });
});

describe("built-in layout names", () => {
  it("are valid component names (agents type them in use)", () => {
    for (const name of Object.keys(BUILTIN_LAYOUTS)) {
      expect(ComponentNameSchema.safeParse(name).success, name).toBe(true);
    }
  });
});

describe("param targets are real fields (save-time check)", () => {
  const drawing = (params: Component["params"]): Component => ({
    params,
    node: frame({
      id: "g",
      layout: { mode: "absolute" },
      children: [
        element("shape", { shape: "rect" }, { id: "g-box" }),
        element("text", { content: "x" }, { id: "title" }),
        element("mystery.thing", {}, { id: "odd" }),
        frame({ id: "g-in", layout: { mode: "stack" }, children: [] }),
      ],
    }),
  });
  const keys = (type: string) =>
    type === "shape"
      ? ["shape", "fill", "stroke"]
      : type === "text"
        ? ["content", "color"]
        : undefined;
  const problem = (params: Component["params"]) => componentTargetProblem(drawing(params), keys);

  it("accepts real fields, nested paths, node fields and layout keys", () => {
    expect(
      problem({
        a: { targets: ["g-box.props.stroke.color", "g-box.props.fill", "g-box.opacity"] },
        b: { targets: ["g.style.fill", "g.style.stroke.color", "g.layout.gap", "g.width"] },
        c: { targets: ["odd.props.anything"] }, // unknown element type: props unchecked
      }),
    ).toBeNull();
  });

  it("names the bad field with a did-you-mean and the valid fields", () => {
    const e = problem({
      a: { targets: ["g-box.props.fill"] },
      b: { targets: ["g-box.props.fil"] },
    });
    expect(e?.message).toMatch(/Param "b" targets "g-box\.props\.fil"/);
    expect(e?.hint).toMatch(/Did you mean "g-box\.props\.fill"\?/);
    expect(e?.path).toBe("component.params.b.targets[0]");
    const layout = problem({ a: { targets: ["g.layout.gapp"] } });
    expect(layout?.hint).toMatch(/Did you mean "g\.layout\.gap"\?/);
    const multi = problem({ a: { targets: ["g-box.props.fill", "g-box.props.nope"] } });
    expect(multi?.message).toMatch(/"g-box\.props\.nope"/);
    expect(multi?.path).toBe("component.params.a.targets[1]");
    expect(multi?.hint?.match(/"props"/g)).toBeNull();
  });

  it("reports every bad target at once, numbered", () => {
    const e = problem({
      a: { targets: ["g-box.props.fil"] },
      b: { targets: ["g.layout.gapp", "g-box.props.fill"] },
      c: { targets: ["title.props.colour"] },
    });
    expect(e?.message).toMatch(/^3 param targets are wrong:/);
    expect(e?.message).toMatch(/1\. Param "a" targets "g-box\.props\.fil"/);
    expect(e?.message).toMatch(/2\. Param "b" targets "g\.layout\.gapp"/);
    expect(e?.message).toMatch(/3\. Param "c" targets "title\.props\.colour"/);
    expect(e?.hint).toMatch(/1\. Did you mean "g-box\.props\.fill"\?/);
    expect(e?.hint).toMatch(/3\. Did you mean "title\.props\.color"\?/);
    expect(e?.path).toBe("component.params.a.targets[0]");
  });

  it("rejects a param into an object prop the template node doesn't have", () => {
    const fields = (type: string, key: string) =>
      type === "shape" && key === "stroke" ? ["color", "width"] : undefined;
    const run = (params: Component["params"]) =>
      componentTargetProblem(
        drawing(params),
        (t) => (t === "shape" ? ["shape", "fill", "stroke"] : undefined),
        fields,
      );
    const e = run({ weight: { targets: ["g-box.props.stroke.width"] } });
    expect(e?.message).toContain(
      '"g-box" has no stroke: give it one ({ "color": …, "width": … }) before making stroke.width a param',
    );
    expect(e?.path).toBe("component.params.weight.targets[0]");
    // Targeting the whole prop, or an optional object, is fine.
    expect(run({ s: { targets: ["g-box.props.stroke"] } })).toBeNull();
    expect(run({ f: { targets: ["g-box.props.fill"] } })).toBeNull();
    // With the stroke on the template node, its fields can be params.
    const withStroke: Component = {
      params: { weight: { targets: ["g-box.props.stroke.width"] } },
      node: frame({
        id: "g",
        layout: { mode: "absolute" },
        children: [
          element("shape", { shape: "rect", stroke: { color: "#fff", width: 2 } }, { id: "g-box" }),
        ],
      }),
    };
    expect(componentTargetProblem(withStroke, () => ["shape", "stroke"], fields)).toBeNull();
  });

  it("lists each valid node field once", () => {
    const e = problem({ a: { targets: ["title.nope"] } });
    expect(e?.hint?.match(/"props"/g)).toHaveLength(1);
  });

  it("component.save applies it for every caller, and keeps the pointed hints", () => {
    const ctx = { propKeys: keys };
    const run = (params: Component["params"], withCtx = true) =>
      applyTransaction(
        fixtureDeck(),
        {
          origin: "user",
          label: "t",
          ops: [{ op: "component.save", name: "Drawing", component: drawing(params) }],
        },
        withCtx ? ctx : {},
      );
    const bad = run({ a: { targets: ["g-box.props.nothing"] } });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.message).toMatch(/no field "props\.nothing"/);
    // Without prop keys (no registry), props keys aren't checked.
    expect(run({ a: { targets: ["g-box.props.nothing"] } }, false).ok).toBe(true);
    // Style on a text element: the pointed hint, not a field list.
    const style = run({ a: { targets: ["title.style.color"] } });
    if (style.ok) throw new Error("expected a failure");
    expect(style.error.hint).toMatch(/its look is in props[\s\S]*Only frames have style/);
    // The example is a props key the element really has: text's color, a shape's fill.
    expect(style.error.hint).toContain('"title.props.color"');
    const shape = run({ a: { targets: ["g-box.style.color"] } });
    if (shape.ok) throw new Error("expected a failure");
    expect(shape.error.hint).toContain('"g-box.props.fill"');
    const sameName = run({ a: { targets: ["g-box.style.stroke"] } });
    if (sameName.ok) throw new Error("expected a failure");
    expect(sameName.error.hint).toContain('"g-box.props.stroke"');
    const props = run({ a: { targets: ["g.props.x"] } });
    if (props.ok) throw new Error("expected a failure");
    expect(props.error.hint).toMatch(/is a frame/);
  });
});

describe("a param of the wrong kind says what is valid (review round 7)", () => {
  it("names the paint kinds when a fill gets a number", () => {
    const tinted: Component = {
      params: { tint: { targets: ["card.style.fill"] } },
      node: frame({ id: "card" }),
    };
    try {
      instantiateComponent("Tinted", tinted, { with: { tint: 5 } });
      throw new Error("expected a failure");
    } catch (e) {
      const message = (e as Error).message;
      expect(message).toMatch(/"tint" doesn't fit card\.style\.fill/);
      expect(message).toMatch(/hex color.*color token.*transparent/s);
      expect(message).not.toMatch(/Invalid input$/);
    }
  });
});
