/**
 * Constraints (D132): the pure helper on its own (property tests over seeded random boxes),
 * then `node.update` re-placing a resized frame's layers in the same op with an exact
 * inverse, then components and SVG import.
 */
import { describe, expect, it } from "vitest";
import { createDeck, createSlide, element, frame } from "../builders.js";
import { instantiateComponent } from "../components.js";
import {
  CONSTRAINT_STEP,
  constrainBox,
  constrainResized,
  frameResize,
  type LayerBox,
  type LayerPlacement,
} from "../constraints.js";
import { DeckDocument } from "../document.js";
import { VeloceError } from "../errors.js";
import { deepEqual } from "../json.js";
import { lintDeck } from "../lint.js";
import { applyOp } from "../ops/apply.js";
import type { Op } from "../ops/schema.js";
import { randomAt } from "../random.js";
import type { Deck } from "../schema/deck.js";
import {
  type Anchor,
  type Constraints,
  type FrameNode,
  type Node,
  NodeSchema,
} from "../schema/node.js";
import { applyTransaction } from "../transaction.js";
import { findNode } from "../tree.js";
import { importSvg } from "../vector/svg.js";
import { deepFreeze } from "./fixtures.js";

// ── The helper ─────────────────────────────────────────────────────────────────────────

/** Seeded numbers: the same run every time, many cases. */
const rand = (seed: number) => {
  let i = 0;
  return (min: number, max: number) => min + randomAt(seed, i++) * (max - min);
};
const two = (v: number) => Math.round(v * 100) / 100;

/** Where a layer's left edge is, from its anchored `x` (anchor.ts's meaning). */
function leftOf(x: number, w: number, frameW: number, edge: Anchor["x"]): number {
  if (edge === "end") return frameW - x - w;
  if (edge === "center") return frameW / 2 + x - w / 2;
  return x;
}

describe("constrainBox", () => {
  it("leaves a layer with no constraint (or no change on its axis) as it is", () => {
    const box: LayerBox = { position: { x: 10, y: 20 }, width: 100, height: 50 };
    expect(constrainBox(box, undefined, { x: { from: 200, to: 400 } })).toBe(box);
    expect(constrainBox(box, { y: "scale" }, { x: { from: 200, to: 400 } })).toBe(box);
  });

  it("scale is proportional: place and size times the factor, from any anchor", () => {
    const r = rand(1);
    for (let n = 0; n < 300; n++) {
      const from = two(r(20, 2000));
      const to = two(r(20, 2000));
      const box = { position: { x: two(r(-200, 800)), y: 7 }, width: two(r(1, 600)), height: 30 };
      const out = constrainBox(box, { x: "scale" }, { x: { from, to } });
      const k = to / from;
      expect(out.position?.x).toBeCloseTo(box.position.x * k, 1);
      expect(out.width as number).toBeCloseTo(Math.max(0.01, box.width * k), 1);
      expect(out.position?.y).toBe(7); // the other axis is untouched
      expect(out.height).toBe(30);
      // Whatever edge the position is measured from, the layer's left edge scaled too.
      for (const edge of ["start", "center", "end"] as const) {
        const left0 = leftOf(box.position.x, box.width, from, edge);
        const left1 = leftOf(out.position?.x ?? 0, out.width as number, to, edge);
        expect(left1).toBeCloseTo(left0 * k, 1);
      }
    }
  });

  it("stretch keeps both margins, from any anchor", () => {
    const r = rand(2);
    for (let n = 0; n < 300; n++) {
      const from = two(r(200, 2000));
      const to = two(r(200, 2000));
      const w = two(r(1, 150));
      const box = { position: { x: 3, y: two(r(0, 40)) }, width: 50, height: w };
      const out = constrainBox(box, { y: "stretch" }, { y: { from, to } });
      if (w + to - from < CONSTRAINT_STEP) continue; // squeezed to nothing: clamped
      expect(out.height as number).toBeCloseTo(w + to - from, 6);
      for (const edge of ["start", "center", "end"] as const) {
        const top0 = leftOf(box.position.y, w, from, edge);
        const top1 = leftOf(out.position?.y ?? 0, out.height as number, to, edge);
        expect(top1).toBeCloseTo(top0, 6); // the top margin…
        expect(to - top1 - (out.height as number)).toBeCloseTo(from - top0 - w, 6); // …and the bottom
      }
    }
  });

  it("center keeps the offset from the middle under stretch, and scales it under scale", () => {
    const box = { position: { x: 40, y: 0 }, width: 100, height: 10 };
    expect(constrainBox(box, { x: "stretch" }, { x: { from: 400, to: 600 } })).toEqual({
      position: { x: 40, y: 0 },
      width: 300,
      height: 10,
    });
    expect(constrainBox(box, { x: "scale" }, { x: { from: 400, to: 600 } })).toEqual({
      position: { x: 60, y: 0 },
      width: 150,
      height: 10,
    });
  });

  it("resize then resize back is the identity, within the rounding rule", () => {
    const r = rand(3);
    const modes: Constraints["x"][] = ["scale", "stretch"];
    for (let n = 0; n < 400; n++) {
      const a = Math.round(r(50, 2000));
      const b = Math.round(r(50, 2000));
      const box = {
        position: { x: two(r(-100, 1000)), y: two(r(-100, 1000)) },
        width: two(r(1, 800)),
        height: two(r(1, 800)),
      };
      const c = { x: modes[n % 2], y: modes[(n >> 1) % 2] } as Constraints;
      const there = constrainBox(box, c, { x: { from: a, to: b }, y: { from: a, to: b } });
      const back = constrainBox(there, c, { x: { from: b, to: a }, y: { from: b, to: a } });
      // Stretch squeezed below a step was clamped: no way back (undo is exact instead).
      if (c.x === "stretch" && box.width + b - a < CONSTRAINT_STEP) continue;
      if (c.y === "stretch" && box.height + b - a < CONSTRAINT_STEP) continue;
      // Rounding to 0.01 px on the way there is magnified by the way back's factor.
      const tolerance = CONSTRAINT_STEP * (1 + Math.max(1, a / b)) + 1e-9;
      expect(Math.abs((back.width as number) - box.width)).toBeLessThanOrEqual(tolerance);
      expect(Math.abs((back.height as number) - box.height)).toBeLessThanOrEqual(tolerance);
      expect(Math.abs((back.position?.x ?? 0) - box.position.x)).toBeLessThanOrEqual(tolerance);
      expect(Math.abs((back.position?.y ?? 0) - box.position.y)).toBeLessThanOrEqual(tolerance);
    }
  });

  it("rounds to hundredths of a pixel, never to binary noise, and keeps sizes valid", () => {
    const out = constrainBox(
      { position: { x: 10, y: 10 }, width: 10, height: 10 },
      { x: "scale", y: "stretch" },
      { x: { from: 3, to: 1 }, y: { from: 500, to: 100 } },
    );
    expect(out).toEqual({ position: { x: 3.33, y: 10 }, width: 3.33, height: CONSTRAINT_STEP });
    const huge = constrainBox({ width: 90_000 }, { x: "scale" }, { x: { from: 10, to: 100 } });
    expect(huge.width).toBe(100_000); // the schema's largest
  });

  it("hug and fill sizes keep their sizing; only a position follows", () => {
    const out = constrainBox(
      { position: { x: 50, y: 50 }, width: "hug", height: "fill" },
      { x: "scale", y: "stretch" },
      { x: { from: 100, to: 200 }, y: { from: 100, to: 200 } },
    );
    expect(out).toEqual({ position: { x: 100, y: 50 }, width: "hug", height: "fill" });
  });

  it("frameResize counts only a change from one pixel size to another", () => {
    expect(frameResize({ width: 100, height: 50 }, { width: 100, height: 50 })).toBeNull();
    expect(frameResize({ width: "hug" }, { width: 300 })).toBeNull();
    expect(frameResize({ width: 300 }, { width: "fill" })).toBeNull();
    expect(frameResize({ width: 100, height: 50 }, { width: 200, height: 50 })).toEqual({
      x: { from: 100, to: 200 },
    });
  });
});

describe("constrainResized", () => {
  it("re-places free layers with constraints, recursively, and records each move", () => {
    const inner = frame({
      id: "inner",
      layout: { mode: "absolute" },
      width: 100,
      height: 100,
      position: { x: 100, y: 100 },
      constraints: { x: "scale", y: "scale" },
      children: [
        element(
          "shape",
          {},
          {
            id: "dot",
            position: { x: 50, y: 50 },
            width: 10,
            height: 10,
            constraints: { x: "scale", y: "scale" },
          },
        ),
      ],
    });
    const before = frame({
      id: "f",
      layout: { mode: "absolute" },
      width: 400,
      height: 400,
      children: [
        inner,
        element("shape", {}, { id: "pinned", position: { x: 8, y: 8 }, width: 20, height: 20 }),
      ],
    });
    const placed: LayerPlacement[] = [];
    const after = constrainResized(before, { ...before, width: 800, height: 200 }, placed);
    expect(findIn(after, "inner")).toMatchObject({
      position: { x: 200, y: 50 },
      width: 200,
      height: 50,
    });
    expect(findIn(after, "dot")).toMatchObject({
      position: { x: 100, y: 25 },
      width: 20,
      height: 5,
    });
    expect(findIn(after, "pinned")).toBe(before.children[1]); // no constraint: untouched
    expect(placed.map((p) => p.id)).toEqual(["inner", "dot"]);
    expect(placed[0]?.before).toEqual({ position: { x: 100, y: 100 }, width: 100, height: 100 });
  });

  it("ignores constraints on layers a stack places (they're not free)", () => {
    const child = element(
      "shape",
      {},
      { id: "c", width: 50, height: 50, constraints: { x: "scale" } },
    );
    const before = frame({ id: "row", layout: { mode: "stack" }, width: 300, children: [child] });
    const after = constrainResized(before, { ...before, width: 600 });
    expect(findIn(after, "c")).toBe(child);
    const free = { ...child, positioning: "free" as const };
    const withFree = { ...before, children: [free] };
    expect(findIn(constrainResized(withFree, { ...withFree, width: 600 }), "c")).toMatchObject({
      width: 100,
    });
  });
});

function findIn(node: FrameNode, id: string): unknown {
  for (const child of node.children) {
    if (child.id === id) return child;
    if (child.kind === "frame") {
      const found = findIn(child, id);
      if (found) return found;
    }
  }
  return undefined;
}

// ── node.update ────────────────────────────────────────────────────────────────────────

/** A slide with a drawing: an absolute frame of three scaled layers, one a nested frame. */
function drawingDeck(): Deck {
  const scale = { x: "scale", y: "scale" } as const;
  const drawing = frame({
    id: "art",
    layout: { mode: "absolute" },
    width: 200,
    height: 100,
    children: [
      element(
        "vector",
        { d: "M0 0L10 10" },
        { id: "art-1", position: { x: 20, y: 10 }, width: 60, height: 40, constraints: scale },
      ),
      element(
        "line",
        {},
        {
          id: "art-2",
          position: { x: 0, y: 90 },
          width: 200,
          height: 10,
          constraints: { x: "stretch" },
          anchor: { y: "end" },
        },
      ),
      frame({
        id: "art-g",
        layout: { mode: "absolute" },
        position: { x: 100, y: 0 },
        width: 100,
        height: 50,
        constraints: scale,
        children: [
          element(
            "shape",
            { shape: "ellipse" },
            {
              id: "art-g-1",
              position: { x: 10, y: 10 },
              width: 30,
              height: 30,
              constraints: scale,
            },
          ),
          element(
            "text",
            { content: "Hi" },
            { id: "label", position: { x: 0, y: 0 }, width: "hug" },
          ),
        ],
      }),
    ],
  });
  const slide = createSlide({
    id: "s1",
    rootId: "root",
    layout: { mode: "absolute" },
    children: [drawing],
  });
  return deepFreeze(createDeck({ id: "d", title: "Drawing", slides: [slide] }));
}

const node = (deck: Deck, id: string) => findNode(deck, id)?.node;

describe("node.update re-places a resized frame's layers (D132)", () => {
  it("scales and stretches them in the same op, and its inverse restores every one exactly", () => {
    const deck = drawingDeck();
    const op: Op = { op: "node.update", id: "art", set: { width: 400, height: 50 } };
    const { deck: next, inverse } = applyOp(deck, op);
    expect(node(next, "art-1")).toMatchObject({
      position: { x: 40, y: 5 },
      width: 120,
      height: 20,
    });
    expect(node(next, "art-2")).toMatchObject({
      position: { x: 0, y: 90 },
      width: 400,
      height: 10,
    });
    expect(node(next, "art-g")).toMatchObject({
      position: { x: 200, y: 0 },
      width: 200,
      height: 25,
    });
    expect(node(next, "art-g-1")).toMatchObject({
      position: { x: 20, y: 5 },
      width: 60,
      height: 15,
    });
    expect(node(next, "label")).toEqual(node(deck, "label")); // no constraints: stays
    // The inverse names every layer it moved, with its old box.
    expect(inverse).toMatchObject({
      op: "node.update",
      id: "art",
      set: { width: 200, height: 100 },
    });
    expect((inverse as { layers: unknown[] }).layers).toHaveLength(4);
    const { deck: back, inverse: redo } = applyOp(deepFreeze(next), inverse);
    expect(deepEqual(back, deck)).toBe(true);
    // Redo puts the moved boxes back exactly too, without re-deriving them.
    expect(deepEqual(applyOp(deepFreeze(back), redo).deck, next)).toBe(true);
  });

  it("is one undo step in a document, for people and agents alike", () => {
    const deck = drawingDeck();
    const result = applyTransaction(deck, {
      origin: "agent:a",
      label: "Resize",
      ops: [{ op: "node.update", id: "art", set: { width: 300, height: 150 } }],
    });
    if (!result.ok) throw new Error(result.error.message);
    expect(node(result.deck, "art-1")).toMatchObject({ width: 90, height: 60 });
    const undone = applyTransaction(result.deck, {
      origin: "agent:a",
      label: "Undo",
      ops: result.inverse,
    });
    if (!undone.ok) throw new Error(undone.error.message);
    expect(deepEqual(undone.deck, deck)).toBe(true);
  });

  it("a frame with no constrained layers (older imports) resizes alone", () => {
    const deck = drawingDeck();
    const plain = applyOp(deck, {
      op: "node.update",
      id: "art-g",
      set: { width: 50 },
      layers: [],
    });
    expect(node(plain.deck, "art-g-1")).toEqual(node(deck, "art-g-1"));
    // The inverse says `layers: []` too, so undo doesn't scale anything either.
    expect(plain.inverse).toEqual({
      op: "node.update",
      id: "art-g",
      set: { width: 100 },
      layers: [],
    });
  });

  it("does nothing to layers for a size that isn't pixels, or other fields", () => {
    const deck = drawingDeck();
    for (const set of [{ width: "hug" }, { name: "Art" }, { opacity: 0.5 }]) {
      const { deck: next, inverse } = applyOp(deck, { op: "node.update", id: "art", set });
      expect(node(next, "art-1")).toEqual(node(deck, "art-1"));
      expect(inverse).not.toHaveProperty("layers");
    }
  });

  it("checks `layers`: layers of this frame only, box fields only, valid values", () => {
    const deck = drawingDeck();
    const fail = (op: Op) => {
      try {
        applyOp(deck, op);
      } catch (error) {
        if (error instanceof VeloceError) return error;
        throw error;
      }
      throw new Error("expected a failure");
    };
    const outside = fail({
      op: "node.update",
      id: "art-g",
      set: {},
      layers: [{ id: "art-1", set: { width: 5 } }],
    });
    expect(outside.code).toBe("NOT_FOUND");
    expect(outside.path).toBe("layers[0].id");
    const notBox = fail({
      op: "node.update",
      id: "art",
      set: {},
      layers: [{ id: "art-1", set: { opacity: 0 } }],
    });
    expect(notBox.code).toBe("FORBIDDEN");
    expect(notBox.hint).toContain('node.update { "id": "art-1" }');
    const bad = fail({
      op: "node.update",
      id: "art",
      set: {},
      layers: [{ id: "art-1", set: { width: -1 } }],
    });
    expect(bad.code).toBe("INVALID");
    const onElement = fail({ op: "node.update", id: "art-1", set: {}, layers: [] });
    expect(onElement.path).toBe("layers");
  });

  it("validates constraints with a fix that points pins at anchor", () => {
    const deck = drawingDeck();
    const result = applyTransaction(deck, {
      origin: "user",
      label: "x",
      ops: [{ op: "node.update", id: "art-1", set: { constraints: { x: "right" } } }],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain('{ "anchor": { "x": "end" } }');
    expect(
      NodeSchema.safeParse({ ...node(deck, "art-1"), constraints: { x: "scale" } }).success,
    ).toBe(true);
  });
});

// ── Components and SVG import ─────────────────────────────────────────────────────────

describe("undoing a resize alongside other origins (D132 §10)", () => {
  const resize = (doc: DeckDocument, origin: "user" | "agent:a") =>
    doc.apply({
      origin,
      label: "Resize",
      ops: [{ op: "node.update", id: "art", set: { width: 400 } }],
    });

  it("still undoes (and redoes) when another origin removed or moved out a re-placed layer", () => {
    for (const other of [
      { op: "node.remove", id: "art-1" },
      { op: "node.move", id: "art-1", parentId: "root" },
    ] as Op[]) {
      const doc = new DeckDocument(drawingDeck());
      expect(resize(doc, "user").ok).toBe(true);
      expect(doc.apply({ origin: "agent:a", label: "Other", ops: [other] }).ok).toBe(true);
      const undone = doc.undo("user");
      expect(undone?.ok).toBe(true);
      expect(node(doc.deck, "art")).toMatchObject({ width: 200 });
      expect(node(doc.deck, "art-g")).toMatchObject({ position: { x: 100, y: 0 }, width: 100 });
      expect(doc.redo("user")?.ok).toBe(true);
      expect(node(doc.deck, "art-g")).toMatchObject({ position: { x: 200, y: 0 }, width: 200 });
    }
  });

  it("leaves a layer's field another origin changed since, and restores the rest", () => {
    const doc = new DeckDocument(drawingDeck());
    resize(doc, "agent:a");
    expect(node(doc.deck, "art-1")).toMatchObject({ position: { x: 40, y: 10 }, width: 120 });
    doc.apply({
      origin: "user",
      label: "Nudge",
      ops: [{ op: "node.update", id: "art-1", set: { position: { x: 333, y: 10 } } }],
    });
    expect(doc.undo("agent:a")?.ok).toBe(true);
    // The user's position stays; the width the resize gave is taken back.
    expect(node(doc.deck, "art-1")).toMatchObject({ position: { x: 333, y: 10 }, width: 60 });
    // And the user's own undo still works on top.
    expect(doc.undo("user")?.ok).toBe(true);
    expect(node(doc.deck, "art-1")).toMatchObject({ position: { x: 40, y: 10 } });
  });

  it("is strict for hand-written layers, lenient for replayed ones, and stays invertible", () => {
    const deck = drawingDeck();
    expect(() =>
      applyOp(deck, {
        op: "node.update",
        id: "art",
        set: {},
        layers: [{ id: "gone", set: { width: 5 } }],
      }),
    ).toThrow(/isn't a layer inside frame "art"/);
    const replay = applyOp(deck, {
      op: "node.update",
      id: "art",
      set: {},
      layers: [
        { id: "gone", set: { width: 5 }, from: { width: 9 } },
        { id: "art-1", set: { width: 10, height: 11 }, from: { width: 60, height: 999 } },
      ],
    });
    expect(node(replay.deck, "art-1")).toMatchObject({ width: 10, height: 40 });
    expect(replay.inverse).toEqual({
      op: "node.update",
      id: "art",
      set: {},
      layers: [{ id: "art-1", set: { width: 60 }, from: { width: 10 } }],
    });
    expect(deepEqual(applyOp(replay.deck, replay.inverse).deck, deck)).toBe(true);
  });
});

describe("component copies at another size (D127 §12)", () => {
  const template = frame({
    id: "logo",
    layout: { mode: "absolute" },
    width: 100,
    height: 100,
    children: [
      element(
        "shape",
        { shape: "ellipse" },
        {
          id: "logo-ring",
          position: { x: 10, y: 10 },
          width: 80,
          height: 80,
          constraints: { x: "scale", y: "scale" },
        },
      ),
      element(
        "shape",
        { shape: "rect" },
        {
          id: "logo-bar",
          position: { x: 0, y: 90 },
          width: 100,
          height: 10,
          constraints: { x: "stretch" },
        },
      ),
    ],
  });
  const component = {
    node: template,
    params: { size: { targets: ["logo.width", "logo.height"] } },
  };

  it("a size param scales its layers by their constraints", () => {
    const copy = instantiateComponent("Logo", component, {
      id: "big",
      with: { size: 300 },
    }) as FrameNode;
    expect(copy).toMatchObject({ id: "big", width: 300, height: 300 });
    expect(copy.children[0]).toMatchObject({
      id: "big-ring",
      position: { x: 30, y: 30 },
      width: 240,
      height: 240,
    });
    expect(copy.children[1]).toMatchObject({
      id: "big-bar",
      position: { x: 0, y: 90 },
      width: 300,
      height: 10,
    });
  });

  it("a size given beside use scales the template's layers, never the slot's children", () => {
    const panel = {
      node: frame({
        id: "panel",
        layout: { mode: "absolute" },
        width: 100,
        height: 100,
        children: [],
      }),
      slot: "panel",
    };
    const child = element(
      "shape",
      {},
      {
        id: "dot",
        position: { x: 50, y: 50 },
        width: 20,
        height: 20,
        constraints: { x: "scale", y: "scale" },
      },
    );
    const copy = instantiateComponent("Panel", panel, {
      id: "p",
      size: { width: 200, height: 200 },
      children: [child],
    }) as FrameNode;
    expect(copy).toMatchObject({ width: 200, height: 200 });
    expect(copy.children[0]).toMatchObject({ position: { x: 50, y: 50 }, width: 20, height: 20 });
    const sized = instantiateComponent("Logo", component, {
      id: "s",
      size: { width: 300, height: 300 },
    }) as FrameNode;
    expect(sized.children[0]).toMatchObject({ position: { x: 30, y: 30 }, width: 240 });
  });

  it("at the template's size, nothing moves", () => {
    const copy = instantiateComponent("Logo", component, { id: "same" }) as FrameNode;
    expect(copy.children[0]).toMatchObject({ position: { x: 10, y: 10 }, width: 80 });
  });
});

describe("SVG import gives its layers scale (D132)", () => {
  it("a multi-layer drawing's layers scale with its frame; a single vector has no frame", () => {
    const two = importSvg(
      '<svg viewBox="0 0 100 100"><rect width="40" height="40" fill="red"/><circle cx="70" cy="70" r="20" fill="blue"/></svg>',
      { width: 200 },
    );
    if (!two.ok || two.node.kind !== "frame") throw new Error("expected a frame");
    for (const layer of two.node.children) {
      expect(layer.constraints).toEqual({ x: "scale", y: "scale" });
    }
    const slide = createSlide({
      id: "s",
      rootId: "r",
      layout: { mode: "absolute" },
      children: [{ ...two.node, id: "pic" }],
    });
    const deck = createDeck({ id: "d", title: "t", slides: [slide] });
    const { deck: next } = applyOp(deck, {
      op: "node.update",
      id: "pic",
      set: { width: 400, height: 400 },
    });
    const scaled = (findNode(next, "pic")?.node as FrameNode | undefined)?.children ?? [];
    two.node.children.forEach((layer, i) => {
      expect(scaled[i]?.width).toBeCloseTo((layer.width as number) * 2, 2);
      expect(scaled[i]?.position?.x).toBeCloseTo((layer.position?.x ?? 0) * 2, 2);
    });
    const one = importSvg('<svg viewBox="0 0 24 24"><path d="M2 2L22 22" stroke="red"/></svg>');
    expect(one.ok && one.node.kind).toBe("element");
  });
});

describe("lint: outside-frame (D132 §8, §11)", () => {
  const card = (children: Node[], fields: Partial<FrameNode> = {}) =>
    createDeck({
      id: "d",
      title: "t",
      slides: [
        createSlide({
          id: "s",
          rootId: "root",
          layout: { mode: "absolute" },
          children: [
            frame({
              id: "card",
              layout: { mode: "absolute" },
              width: 200,
              height: 200,
              ...fields,
              children,
            }),
          ],
        }),
      ],
    });
  const layer = (id: string, extra: Record<string, unknown> = {}) =>
    element(
      "shape",
      { shape: "rect" },
      { id, position: { x: 0, y: 0 }, width: 10, height: 10, ...extra },
    );
  const lint = (
    deck: Deck,
    nodes: Record<string, { bounds: { x: number; y: number; width: number; height: number } }>,
  ) =>
    lintDeck(deck, {
      measurements: new Map([["s", { slideId: "s", stage: { width: 1920, height: 1080 }, nodes }]]),
    }).filter((i) => i.rule === "outside-frame");
  const at = (x: number, y: number, width: number, height: number) => ({
    bounds: { x, y, width, height },
  });

  it("reports a drawing left behind by a resize, with constraints in the fix", () => {
    const deck = card(["a", "b", "c", "d"].map((id) => layer(id)));
    // The frame shrank to 200×200 while its four squares stayed where 400×400 had them.
    const [issue, ...rest] = lint(deck, {
      card: at(100, 100, 200, 200),
      a: at(100, 100, 180, 180),
      b: at(320, 100, 180, 180),
      c: at(100, 320, 180, 180),
      d: at(320, 320, 180, 180),
    });
    expect(rest).toEqual([]);
    expect(issue?.nodeIds).toEqual(["card", "b", "c", "d"]);
    expect(issue?.message).toContain(
      "reaching 200 px past its right edge and 200 px past its bottom edge",
    );
    expect(issue?.fix).toContain('"constraints": { "x": "scale", "y": "scale" }');
    expect(issue?.fix).toContain("(400×400)");
  });

  it("leaves deliberate bleeds alone: corners, blobs, callouts, backgrounds, depth, clips", () => {
    const one = (extra: Record<string, unknown>, bounds: ReturnType<typeof at>, fields = {}) =>
      lint(card([layer("a", extra)], fields), { card: at(100, 100, 200, 200), a: bounds });
    expect(one({}, at(80, 80, 40, 40))).toEqual([]); // a sticker over a corner
    expect(one({}, at(220, 40, 160, 160))).toEqual([]); // a blob bleeding off an edge
    expect(one({}, at(0, 0, 400, 400))).toEqual([]); // an oversized background
    const far = at(320, 100, 300, 300);
    expect(one({}, far)).toHaveLength(1);
    expect(one({ depth: 200 }, far)).toEqual([]);
    expect(one({}, far, { style: { clip: true } })).toEqual([]);
    expect(one({}, far, { width: "hug", height: "hug" })).toEqual([]);
    const callout = lint(
      card([element("line", {}, { id: "a" }), element("text", { content: "Hi" }, { id: "t" })]),
      {
        card: at(100, 100, 200, 200),
        a: at(300, 150, 400, 20),
        t: at(700, 120, 400, 60),
      },
    );
    expect(callout).toEqual([]);
  });
});
