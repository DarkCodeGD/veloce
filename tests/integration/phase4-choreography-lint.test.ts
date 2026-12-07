/**
 * Choreography and lint read a slide one way (D128 I14, D129): over every reference deck and
 * every real deck the choreography fixtures hold, at every level and pacing, lint (with the
 * real built-in effects, not a stand-in) never flags what choreography wrote as a misfit.
 * Real effects matter: a pulse grows its layer (1 + 0.06 × distance) and a pop-in springs
 * past its size by as much as the level's bounce takes it. Real decks aren't enough: a
 * seeded set of synthetic slides (free layers of every kind on the slide's root, and on a
 * canvas under a title) holds the two to one reading where no deck went yet (retest 5:
 * free lines on the root were tied by lint, not by choreography).
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createBuiltinRegistry } from "@veloce/builtins";
import {
  CHOREOGRAPHY_PACINGS,
  choreograph,
  createDeck,
  createSlide,
  type Deck,
  element,
  frame,
  lintDeck,
  MOTION_LEVELS,
  type Node,
  type Slide,
  validateDeck,
} from "@veloce/core";
import { migrateDocument, type RawDocument } from "@veloce/format";
import { describe, expect, it } from "vitest";

const registry = createBuiltinRegistry();
const ctx = registry.applyContext();
const load = (dir: string): [string, Deck][] => {
  const path = fileURLToPath(new URL(dir, import.meta.url));
  return readdirSync(path)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const raw = JSON.parse(readFileSync(path + f, "utf8")) as RawDocument;
      const doc = raw.formatVersion ? migrateDocument(raw, Number(raw.formatVersion)) : raw;
      const valid = validateDeck(doc, ctx);
      if (!valid.ok) throw new Error(`${f}: ${valid.errors[0]?.message}`);
      return [f.replace(/\.json$/, ""), valid.deck];
    });
};
const decks = [
  ...load("../visual/decks/"),
  ...load("../../packages/core/src/__tests__/fixtures/choreography/"),
];

/** Misfits lint finds in what choreography wrote for `slide`, every level and pacing. */
function misfits(name: string, deck: Deck, slide: Slide): string[] {
  const problems: string[] = [];
  for (const motionLevel of MOTION_LEVELS) {
    for (const pacing of CHOREOGRAPHY_PACINGS) {
      const d = { ...deck, motionLevel };
      const s = { ...slide, motionLevel: undefined, transition: undefined };
      const { animations } = choreograph(d, s, { pacing });
      const issues = lintDeck(
        { ...d, slides: [{ ...s, animations }] },
        { motion: registry.motionLint },
      );
      for (const i of issues) {
        if (i.rule === "effect-misfit") {
          problems.push(`${name} ${slide.id} ${motionLevel} ${pacing}: ${i.message}`);
        }
      }
    }
  }
  return problems;
}

/** Synthetic slides of free layers (seeded: the same every run). */
function synthetic(count: number): Slide[] {
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const int = (a: number, b: number) => Math.floor(a + rnd() * (b - a + 1));
  const pick = <T>(xs: readonly T[]): T => xs[int(0, xs.length - 1)] as T;
  const words = ["Phase 3", "42%", "$4.2M", "vs", "→", "+", "3× faster", "Plain words", "2026"];
  const free = (x: number, y: number, width: number, height?: number) => ({
    positioning: "free" as const,
    position: { x, y },
    width,
    ...(height !== undefined && { height }),
  });
  const layer = (id: string, w: number, h: number): Node => {
    const [x, y, k] = [int(0, w), int(0, h), rnd()];
    if (k < 0.3) {
      return element(
        "shape",
        { shape: "rect", fill: "$color.primary" },
        { id, ...free(x, y, int(40, 400), int(30, 300)) },
      );
    }
    if (k < 0.4) {
      return element(
        "shape",
        { shape: "ellipse", fill: "$color.accent" },
        { id, ...free(x, y, int(20, 200), int(20, 200)) },
      );
    }
    if (k < 0.65) {
      const style = pick(["caption", "body", "display", "h2", "small"]);
      return element(
        "text",
        { content: pick(words), style: `$text.${style}` },
        { id, ...free(x, y, int(40, 300)) },
      );
    }
    return element("line", rnd() < 0.5 ? { end: "arrow" } : {}, {
      id,
      ...free(x, y, int(10, 600), int(0, 200)),
    });
  };
  const title = element("text", { content: "Title here", style: "$text.h1" }, { id: "t" });
  return Array.from({ length: count }, (_, i) => {
    const layers = Array.from({ length: int(2, 10) }, (_, j) => layer(`n${j}`, 1700, 900));
    if (i % 2 === 0) return createSlide({ id: `root${i}`, children: [title, ...layers] });
    const canvas = frame({
      id: "d",
      layout: { mode: "absolute" },
      ...free(100, 200, 1000, 450),
      children: layers.map((n) => ({ ...n, position: { x: int(0, 900), y: int(0, 400) } })),
    });
    return createSlide({ id: `canvas${i}`, children: [title, canvas] });
  });
}

describe("choreography never writes what lint flags, with the real effects (D129)", () => {
  it("no effect misfit on synthetic slides of free layers, root or canvas (retest 5)", () => {
    const slides = synthetic(120);
    const deck = createDeck({ title: "synthetic", slides });
    const problems = slides.flatMap((slide) => misfits("synthetic", deck, slide));
    expect(problems).toEqual([]);
  }, 60_000);

  it("no effect misfit on any slide, level or pacing", () => {
    const problems: string[] = [];
    let slides = 0;
    for (const [name, deck] of decks) {
      for (const slide of deck.slides) {
        slides++;
        problems.push(...misfits(name, deck, slide));
      }
    }
    expect(slides).toBeGreaterThan(80);
    expect(problems).toEqual([]);
  }, 60_000); // every deck × 5 levels × 3 pacings: seconds on a busy machine
});
