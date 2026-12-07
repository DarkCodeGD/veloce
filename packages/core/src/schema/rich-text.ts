/**
 * Rich text model, shared by the text plugin, lint rules and the editor (TipTap maps to it).
 *
 * Text content is either a plain string (paragraphs separated by "\n"), which is the cheapest
 * form for an AI to write, or a list of paragraphs made of styled runs.
 */
import { z } from "zod";
import { ColorSchema, tokenRefSchema } from "./primitives.js";

/** Only web and mail links. Never `javascript:` or `data:` (XSS). */
export const LinkSchema = z
  .string()
  .max(2048)
  .regex(/^(?:https?:\/\/|mailto:)/i, {
    error: "Links must start with http://, https:// or mailto:",
  });

/**
 * Fields (D97): values the renderer fills in where the text is drawn, so they stay right
 * when slides move, the deck is renamed or the day changes.
 */
export const FIELD_NAMES = ["slideNumber", "slideCount", "date", "deckTitle", "section"] as const;
export const FieldNameSchema = z.enum(FIELD_NAMES);
export type FieldName = z.infer<typeof FieldNameSchema>;

export const TextRunSchema = z.strictObject({
  /** For a field run: the value it showed when it was written (search, copy, fallback). */
  text: z
    .string({
      error: (issue) =>
        issue.input === undefined
          ? 'A run needs "text" (or a "field" for a live value, e.g. { "field": "slideNumber" })'
          : undefined,
    })
    .max(100_000),
  /** Draws this field's current value instead of `text` (D97). */
  field: FieldNameSchema.optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  strike: z.boolean().optional(),
  /** Inline code (monospace). */
  code: z.boolean().optional(),
  color: ColorSchema.optional(),
  link: LinkSchema.optional(),
});
export type TextRun = z.infer<typeof TextRunSchema>;

export const ParagraphSchema = z.strictObject({
  runs: z.array(TextRunSchema).max(1000),
  align: z.enum(["left", "center", "right", "justify"]).optional(),
  /** Makes the paragraph a list item. */
  list: z.enum(["bullet", "number"]).optional(),
  /** List nesting level, 0 = top. */
  level: z.number().int().min(0).max(8).optional(),
  /** Override the element's text style for this paragraph, e.g. `"$text.h2"`. */
  style: tokenRefSchema("text").optional(),
});
export type Paragraph = z.infer<typeof ParagraphSchema>;

export const RichTextSchema = z.array(ParagraphSchema).max(1000);
export type RichText = z.infer<typeof RichTextSchema>;

export const TextContentSchema = z.union([z.string().max(100_000), RichTextSchema]);
export type TextContent = z.infer<typeof TextContentSchema>;

/** Normalize either content form into paragraphs. */
export function toParagraphs(content: TextContent): Paragraph[] {
  if (typeof content !== "string") return content;
  return content.split("\n").map((line) => ({ runs: line ? [{ text: line }] : [] }));
}

/** Plain text of any content form (for search, lint word counts, accessibility). */
export function toPlainText(content: TextContent): string {
  if (typeof content === "string") return content;
  return content.map((p) => p.runs.map((r) => r.text).join("")).join("\n");
}

/** A paragraph with nothing to show: no runs, or only empty text (a field always shows). */
function isBlank(paragraph: Paragraph): boolean {
  return paragraph.runs.every((run) => run.field === undefined && run.text === "");
}

/**
 * Paragraph builds (D130): which build group each paragraph is in, 0-based, as PowerPoint's
 * "by 1st level paragraph". A paragraph starts a group; a deeper list paragraph after a
 * list paragraph (a sub-bullet) joins its parent's group, and a blank line joins the group
 * before it (spacing, not a point; blank lines before any text join the first group). A
 * plain paragraph right before a list paragraph is the list's lead ("Pros:", a column's
 * heading): the list paragraph joins it, so the lead comes with its first point rather than
 * on a click of its own. The `paragraph-in` effect and choreography count groups the same
 * way through this function.
 */
export function paragraphGroups(content: TextContent): number[] {
  const groups: number[] = [];
  let group = -1;
  /** The level of the group's first list paragraph; null for a plain one. */
  let groupLevel: number | null = null;
  let groupHasText = false;
  /** The group holds only a plain paragraph so far: a lead, if a list paragraph follows. */
  let leadOnly = false;
  for (const paragraph of toParagraphs(content)) {
    const blank = isBlank(paragraph);
    const level = paragraph.list ? (paragraph.level ?? 0) : null;
    const joins =
      group >= 0 &&
      (blank ||
        !groupHasText ||
        (level !== null && (leadOnly || (groupLevel !== null && level > groupLevel))));
    if (!joins) {
      group++;
      groupHasText = false;
      groupLevel = null;
      leadOnly = false;
    }
    if (!blank && !groupHasText) {
      groupLevel = level;
      groupHasText = true;
      leadOnly = level === null;
    } else if (!blank && leadOnly && level !== null) {
      groupLevel = level;
      leadOnly = false;
    }
    groups.push(group);
  }
  return groups;
}

/** How many build groups a text has (D130): what `paragraph-in` counts as paragraphs. */
export function paragraphGroupCount(content: TextContent): number {
  const groups = paragraphGroups(content);
  return groups.length === 0 ? 0 : (groups.at(-1) ?? 0) + 1;
}
