/**
 * Lint for paragraph builds (D130): a text built by `paragraph-in` one paragraph per click
 * whose builds don't cover its paragraphs. Edited after it was animated, a text with a new
 * paragraph shows that paragraph from the start, in the middle of a build that hides the
 * others; the opposite (a paragraph past the text's last) is the effect's own check
 * (effect-misfit: its click shows nothing), so a text whose every paragraph-in is past its
 * end isn't reported here.
 */
import type { LintIssue } from "./lint.js";
import type { Slide } from "./schema/deck.js";
import { paragraphGroupCount, TextContentSchema } from "./schema/rich-text.js";
import { walkNodes } from "./tree.js";

/** The text plugin's paragraph build (D130). */
const PARAGRAPH_IN = "paragraph-in";

export function paragraphBuildIssues(slide: Slide): LintIssue[] {
  // Per text: the paragraphs its paragraph-in animations bring in, or "all" (no `paragraph`).
  const built = new Map<string, Set<number> | "all">();
  for (const animation of slide.animations ?? []) {
    if (animation.effect?.name !== PARAGRAPH_IN) continue;
    const paragraph = animation.effect.params?.paragraph;
    const seen = built.get(animation.target);
    if (seen === "all") continue;
    if (typeof paragraph !== "number") built.set(animation.target, "all");
    else built.set(animation.target, new Set([...(seen ?? []), paragraph]));
  }
  if (built.size === 0) return [];
  const issues: LintIssue[] = [];
  for (const { node } of walkNodes(slide.root)) {
    const paragraphs = built.get(node.id);
    if (!paragraphs || paragraphs === "all" || node.kind !== "element") continue;
    const content = TextContentSchema.safeParse(node.props.content);
    if (!content.success) continue;
    const count = paragraphGroupCount(content.data);
    // None lands on a real paragraph (all past its end): that's the effect's own warning
    // (effect-misfit: those clicks show nothing), not a build that leaves some out.
    if (![...paragraphs].some((n) => n >= 1 && n <= count)) continue;
    const missing: number[] = [];
    for (let n = 1; n <= count; n++) if (!paragraphs.has(n)) missing.push(n);
    if (missing.length === 0) continue;
    const list = missing.map(String);
    const named = list.length === 1 ? `paragraph ${list[0]}` : `paragraphs ${list.join(", ")}`;
    const shown = [...paragraphs].filter((n) => n <= count).sort((a, b) => a - b);
    const next = missing[0];
    issues.push({
      rule: "paragraph-build",
      severity: "warning",
      slideId: slide.id,
      nodeIds: [node.id],
      message: `"${node.id}" builds ${shown.length > 0 ? `paragraph${shown.length === 1 ? "" : "s"} ${shown.join(", ")}` : "paragraphs"} one per click with paragraph-in, but ${named} of its ${count} ${list.length === 1 ? "has" : "have"} no paragraph-in, so ${list.length === 1 ? "it shows" : "they show"} from the start (a sub-bullet or a blank line counts with the paragraph before it; an intro before the bullets is a paragraph of its own: bring it in with the slide's first step).`,
      fix: `Add a step { "target": "${node.id}", "effect": { "name": "paragraph-in", "params": { "paragraph": ${next} } } }${list.length > 1 ? " (and one for each other paragraph listed)" : ""}, or use one paragraph-in without "paragraph" to bring them all in turn.`,
    });
  }
  return issues;
}
