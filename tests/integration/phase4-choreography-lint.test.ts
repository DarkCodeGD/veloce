/**
 * Choreography and lint read a slide one way (D128 I14, D129): over every reference deck and
 * every real deck the choreography fixtures hold, at every level and pacing, lint (with the
 * real built-in effects, not a stand-in) never flags what choreography wrote as a misfit.
 * Real effects matter: a pulse grows its layer (1 + 0.06 × distance) and a pop-in springs
 * past its size by as much as the level's bounce takes it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createBuiltinRegistry } from "@veloce/builtins";
import {
  CHOREOGRAPHY_PACINGS,
  choreograph,
  type Deck,
  lintDeck,
  MOTION_LEVELS,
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

describe("choreography never writes what lint flags, with the real effects (D129)", () => {
  it("no effect misfit on any slide, level or pacing", () => {
    const problems: string[] = [];
    let slides = 0;
    for (const [name, deck] of decks) {
      for (const slide of deck.slides) {
        slides++;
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
      }
    }
    expect(slides).toBeGreaterThan(80);
    expect(problems).toEqual([]);
  }, 60_000); // every deck × 5 levels × 3 pacings: seconds on a busy machine
});
