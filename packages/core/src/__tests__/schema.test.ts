import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createDeck } from "../builders.js";
import { DEFAULT_THEME } from "../default-theme.js";
import { formatIssues, parseOrThrow, VeloceError } from "../errors.js";
import { RepeatSchema } from "../schema/animation.js";
import { DeckSchema } from "../schema/deck.js";
import { isFreeLayer, NodeSchema } from "../schema/node.js";
import { PaintSchema } from "../schema/paint.js";
import {
  paragraphGroupCount,
  paragraphGroups,
  RichTextSchema,
  TextContentSchema,
  toParagraphs,
  toPlainText,
} from "../schema/rich-text.js";
import { ThemeSchema } from "../schema/theme.js";
import { fixtureDeck } from "./fixtures.js";

function errorOf(schema: Parameters<typeof parseOrThrow>[0], value: unknown): VeloceError {
  try {
    parseOrThrow(schema, value);
  } catch (error) {
    if (error instanceof VeloceError) return error;
    throw error;
  }
  throw new Error("expected parse to fail");
}

describe("document schema", () => {
  it("accepts decks made by the builders and the default theme", () => {
    expect(DeckSchema.safeParse(fixtureDeck()).success).toBe(true);
    expect(DeckSchema.safeParse(createDeck({ title: "Empty" })).success).toBe(true);
    expect(ThemeSchema.safeParse(DEFAULT_THEME).success).toBe(true);
  });

  it("rejects unknown keys so typos are caught (e.g. `colour`)", () => {
    const err = errorOf(NodeSchema, {
      id: "x",
      kind: "frame",
      layout: { mode: "stack", colour: "red" },
      children: [],
    });
    expect(err.message).toMatch(/layout/);
    expect(err.message).toMatch(/colour/);
  });

  it("gives friendly messages for common value unions", () => {
    const err = errorOf(NodeSchema, {
      id: "x",
      kind: "element",
      type: "text",
      props: {},
      width: "wide",
    });
    expect(err.message).toBe(
      'width: Expected a size in pixels, "hug" (fit content) or "fill" (use available space)',
    );
    expect(err.path).toBe("width");
  });

  it("reports the branch the caller meant inside a paint union", () => {
    const result = PaintSchema.safeParse({ type: "linear-gradient", angle: 90 });
    expect(result.success).toBe(false);
    if (!result.success) expect(formatIssues(result.error.issues)).toMatch(/^stops:/);
  });

  it("accepts conic (angular) gradients with tokens at an opacity", () => {
    const conic = {
      type: "conic-gradient",
      angle: 90,
      center: { x: 0.5, y: 0.25 },
      stops: [
        { offset: 0, color: "$color.primary" },
        { offset: 0.5, color: "$color.accent/40" },
        { offset: 1, color: "$color.primary" },
      ],
    };
    expect(PaintSchema.safeParse(conic).success).toBe(true);
    const oneStop = { ...conic, stops: conic.stops.slice(0, 1) };
    const result = PaintSchema.safeParse(oneStop);
    expect(result.success).toBe(false);
    if (!result.success) expect(formatIssues(result.error.issues)).toMatch(/^stops:/);
  });

  it("places gradients freely: a linear ramp's ends, a radial size and an outside center (D88)", () => {
    const stops = [
      { offset: 0, color: "$color.primary" },
      { offset: 1, color: "$color.accent" },
    ];
    const ok = (paint: unknown) => PaintSchema.safeParse(paint).success;
    expect(ok({ type: "linear-gradient", angle: 90, start: -0.5, end: 1.5, stops })).toBe(true);
    expect(ok({ type: "linear-gradient", start: 20, stops })).toBe(false);
    const radial = { type: "radial-gradient", center: { x: -0.2, y: 1.3 }, stops };
    expect(ok({ ...radial, radius: { x: 0.3, y: 0.6 } })).toBe(true);
    expect(ok({ ...radial, radius: { x: 0, y: 0.6 } })).toBe(false);
    expect(ok({ ...radial, radius: { x: 0.3 } })).toBe(false);
  });

  it("says what's wrong with a bad color, an opacity or an anchor (agent report B8)", () => {
    const message = (
      schema: { safeParse(v: unknown): { success: boolean; error?: unknown } },
      value: unknown,
    ) => {
      const result = schema.safeParse(value);
      return result.success ? "" : formatIssues((result.error as { issues: never }).issues);
    };
    expect(message(PaintSchema, "$color.primary/150")).toMatch(
      /The opacity in "\$color\.primary\/150" must be a whole percent from 0 to 100/,
    );
    expect(message(PaintSchema, "blue")).toMatch(/^Expected a hex color/);
    expect(message(PaintSchema, "rgb(1,2,3)")).toMatch(
      /named colors, rgb\(\) and hsl\(\) work only inside imported SVG text/,
    );
    const free = { id: "n", kind: "element", type: "text", props: {}, positioning: "free" };
    expect(message(NodeSchema, { ...free, anchor: { x: "right" } })).toMatch(
      /anchor\.x: Expected "start", "center" or "end" \(for "right", use "end"\)/,
    );
  });

  it("validates theme font references", () => {
    const bad = {
      ...DEFAULT_THEME,
      text: { h1: { font: "nope", size: 10, weight: 400, lineHeight: 1 } },
    };
    const err = errorOf(ThemeSchema, bad);
    expect(err.message).toMatch(/text\.h1\.font: Unknown font "nope"/);
  });

  it("knows which layers are placed by their own position", () => {
    const stack = { mode: "stack" } as const;
    const absolute = { mode: "absolute" } as const;
    expect(isFreeLayer({}, stack)).toBe(false);
    expect(isFreeLayer({ positioning: "auto" }, stack)).toBe(false);
    expect(isFreeLayer({ positioning: "free" }, stack)).toBe(true);
    expect(isFreeLayer({ positioning: "free" }, { mode: "grid", columns: 2 })).toBe(true);
    expect(isFreeLayer({}, absolute)).toBe(true);
    expect(isFreeLayer({ positioning: "free" }, null)).toBe(false); // the root fills the stage
    const node = { id: "x", kind: "element", type: "text", props: {}, positioning: "floating" };
    expect(errorOf(NodeSchema, node).path).toBe("positioning");
  });

  it("only allows web and mail links in rich text (no javascript: URLs)", () => {
    const withLink = (link: string) => [{ runs: [{ text: "hi", link }] }];
    expect(RichTextSchema.safeParse(withLink("javascript:alert(1)")).success).toBe(false);
    expect(RichTextSchema.safeParse(withLink("https://veloce.dev")).success).toBe(true);
    expect(RichTextSchema.safeParse(withLink("mailto:hi@veloce.dev")).success).toBe(true);
  });
});

describe("text content helpers", () => {
  it("normalizes plain strings into paragraphs and back", () => {
    expect(toParagraphs("a\n\nb")).toEqual([
      { runs: [{ text: "a" }] },
      { runs: [] },
      { runs: [{ text: "b" }] },
    ]);
    expect(toPlainText(toParagraphs("a\nb"))).toBe("a\nb");
  });

  it("groups paragraphs for a build: sub-bullets with their parent, blank lines with the one before (D130)", () => {
    const b = (text: string, level?: number) => ({
      runs: [{ text }],
      list: "bullet" as const,
      ...(level !== undefined && { level }),
    });
    expect(
      paragraphGroups([
        { runs: [] }, // blank before any text: joins the first group
        { runs: [{ text: "Intro" }] }, // a plain lead: its first point joins it (retest 5)
        b("One"),
        b("One.a", 1),
        b("One.a.i", 2),
        { runs: [{ text: "" }] },
        b("Two"),
        { runs: [{ text: "", field: "slideNumber" }] }, // a field shows: a paragraph, a lead
        b("Deep first", 1),
        b("Shallower", 0),
      ]),
    ).toEqual([0, 0, 0, 0, 0, 0, 1, 2, 2, 3]);
    // A column's heading over its bullets comes with the first; a closing line after a
    // list is a point of its own, and plain prose stays one paragraph a group.
    expect(
      paragraphGroups([
        { runs: [{ text: "Pros", bold: true }] },
        b("Fast"),
        b("Cheap"),
        { runs: [{ text: "Cons" }] },
        b("Loud"),
        { runs: [{ text: "That's all." }] },
      ]),
    ).toEqual([0, 0, 1, 2, 2, 3]);
    expect(paragraphGroups("First sentence here.\nSecond one here.")).toEqual([0, 1]);
    expect(paragraphGroups("a\n\nb")).toEqual([0, 0, 1]);
    expect(paragraphGroupCount("a\nb\nc")).toBe(3);
    expect(paragraphGroupCount([])).toBe(0);
  });
});

describe("union errors (review, round 6)", () => {
  const message = (schema: z.ZodType, value: unknown, path: PropertyKey[] = []) => {
    const r = schema.safeParse(value);
    return r.success ? "" : formatIssues(r.error.issues, path);
  };

  it('names a literal branch too: a number or "forever"', () => {
    expect(message(RepeatSchema, "foreverr", ["repeat"])).toBe(
      'repeat: Invalid input: expected a number or "forever"',
    );
    const keyword = z.union([z.literal("hug"), z.literal("fill"), z.number()]);
    expect(message(keyword, "fil")).toBe('Invalid input: expected a number or "hug" or "fill"');
  });

  it("stays vague when a branch failed on something other than its type", () => {
    // Each branch failed on its pattern: naming only types would mislead.
    const either = z.union([z.string().regex(/^#/), z.string().regex(/^\$/)]);
    expect(message(either, "red")).toBe("Invalid input");
    // Two branches failed on their pattern, one on its type: "expected a number" would hide
    // the two that were nearly right.
    const mixed = z.union([z.string().regex(/^#/), z.string().regex(/^\$/), z.number()]);
    expect(message(mixed, "red")).toBe("Invalid input");
  });

  it("says text content plainly only for text content, not any field named content", () => {
    expect(message(TextContentSchema, 5, ["props", "content"])).toBe(
      "props.content: expected text (a string) or rich text paragraphs (an array of paragraph objects)",
    );
    const other = z.object({ content: z.union([z.number(), z.boolean()]) });
    expect(message(other, { content: "x" })).toBe(
      "content: Invalid input: expected a number or true or false",
    );
  });
});
