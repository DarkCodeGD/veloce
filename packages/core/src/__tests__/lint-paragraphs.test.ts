/**
 * Paragraph-build lint (D130, retest 4): it reports a build that leaves some of a text's
 * paragraphs out, never a build whose every paragraph-in is past the text's end (the
 * effect's own warning says so: those clicks show nothing).
 */
import { describe, expect, it } from "vitest";
import { createDeck, createSlide, element } from "../builders.js";
import { lintDeck } from "../lint.js";
import type { Animation } from "../schema/animation.js";

const bullets = (...texts: string[]) =>
  texts.map((text) => ({ runs: [{ text }], list: "bullet" as const }));

const lintBuild = (paragraphs: string[], built: number[]) => {
  const slide = createSlide({
    id: "s",
    children: [element("text", { content: bullets(...paragraphs) }, { id: "body" })],
  });
  const animations: Animation[] = built.map((paragraph, i) => ({
    id: `p${i}`,
    target: "body",
    trigger: "onClick",
    effect: { name: "paragraph-in", params: { paragraph } },
  }));
  const deck = createDeck({ title: "t", slides: [{ ...slide, animations }] });
  return lintDeck(deck).filter((i) => i.rule === "paragraph-build");
};

describe("paragraph-build lint", () => {
  it("reports the paragraphs a build leaves out", () => {
    const [issue] = lintBuild(["Alpha", "Beta", "Gamma"], [1, 2]);
    expect(issue?.message).toMatch(/paragraph 3 of its 3 has no paragraph-in/);
  });

  it("stays quiet when no paragraph-in lands on a real paragraph", () => {
    // One paragraph, built as "paragraph 2": the effect warns that the click shows nothing;
    // "paragraph 1 of its 1 has no paragraph-in" would send the agent the wrong way.
    expect(lintBuild(["Only one"], [2])).toEqual([]);
    expect(lintBuild(["Alpha", "Beta"], [3, 4])).toEqual([]);
    // One real and one past the end: the real build leaves paragraph 2 out.
    expect(lintBuild(["Alpha", "Beta"], [1, 3])).toHaveLength(1);
  });
});
