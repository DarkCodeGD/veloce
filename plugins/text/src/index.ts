/**
 * Built-in `text` element: headings, paragraphs, bullet/numbered lists and inline rich text.
 *
 * Security: all text goes in through `textContent` (never innerHTML), and links are re-checked
 * at render time (http/https/mailto only), so deck content can't inject markup or scripts.
 */
import {
  ColorSchema,
  DEFAULT_THEME,
  type EffectContext,
  type FieldValues,
  type Paragraph,
  paragraphGroupCount,
  paragraphGroups,
  runText,
  type TextContent,
  TextContentSchema,
  type TextRun,
  type TokenRef,
  type Tracks,
  textStyleCss,
  tokenCssVar,
  tokenRefSchema,
  toParagraphs,
  toPlainText,
} from "@veloce/core";
import { cssColor, defineEffect, defineElement, definePlugin, z } from "@veloce/plugin-api";

/** A build group's key in `build`: `p1` is the first group (D130). */
const BuildKeySchema = z.string().regex(/^p[1-9]\d{0,3}$/, 'A build group is "p1", "p2"…');
const OFFSET = z.number().min(-10_000).max(10_000);
/** One build group mid-arrival: absent fields are at rest (shown, in place). */
const BuildStateSchema = z.strictObject({
  opacity: z.number().min(0).max(1).optional(),
  x: OFFSET.optional(),
  y: OFFSET.optional(),
});
export type BuildState = z.infer<typeof BuildStateSchema>;

/** The `build` key of the 0-based group `index`. */
export const buildKey = (index: number) => `p${index + 1}`;

export const TextPropsSchema = z.strictObject({
  /** A string ("\n" separates paragraphs) or rich paragraphs with styled runs. */
  content: TextContentSchema,
  /** Theme text style. Default: `"$text.body"`. */
  style: tokenRefSchema("text").optional(),
  /** Default: `"$color.text"`. */
  color: ColorSchema.optional(),
  /** Default: `"left"`. */
  align: z.enum(["left", "center", "right", "justify"]).optional(),
  /** Where text sits when the box is taller than the text. Default: `"top"`. */
  verticalAlign: z.enum(["top", "middle", "bottom"]).optional(),
  /** Overrides of the theme text style (use sparingly; prefer another `style`). */
  fontSize: z.number().positive().max(2000).optional(),
  fontWeight: z.number().int().min(100).max(900).optional(),
  font: tokenRefSchema("font").optional(),
  italic: z.boolean().optional(),
  lineHeight: z.number().positive().max(10).optional(),
  /**
   * Animation only (the typewriter effect, D117): the share of characters shown, 0 to 1;
   * the rest keep their place, invisible, so nothing reflows while it types. Default 1.
   */
  reveal: z.number().min(0).max(1).meta({ animationOnly: true }).optional(),
  /**
   * Animation only (the count-up effect, D117): how far every number in the text has
   * counted up from 0, 0 to 1, keeping its decimals and thousands separators. Default 1.
   */
  countUp: z.number().min(0).max(1).meta({ animationOnly: true }).optional(),
  /**
   * Animation only (the paragraph-in effect, D130): how far each build group (a paragraph
   * with its sub-bullets, core's `paragraphGroups`), keyed `p1`, `p2`… from the first, has
   * come in: its opacity and its offset from its place, in stage pixels. A group not listed
   * is simply there; a hidden one keeps its place, so nothing reflows.
   */
  build: z.record(BuildKeySchema, BuildStateSchema).meta({ animationOnly: true }).optional(),
});
export type TextProps = z.infer<typeof TextPropsSchema>;

const DEFAULT_STYLE: TokenRef<"text"> = "$text.body";
const SAFE_LINK = /^(?:https?:\/\/|mailto:)/i;

/** The default theme's text sizes, for the docs: "display 120px, h1 80px, …". */
const DEFAULT_SIZES = Object.entries(DEFAULT_THEME.text)
  .map(([name, style]) => `${name} ${style.size}px`)
  .join(", ");

const AI_DOCS = `# text

Headings, body copy, captions and bullet lists. Size and font come from theme text styles. Use \`style\` and avoid raw font sizes.

**Props**
- \`content\`: a string (\`"\\n"\` starts a new paragraph) or rich paragraphs: \`[{ runs: [...], list?: "bullet" | "number", level?: 0–8, align?, style? }]\` (a paragraph \`style\` overrides the layer's for that paragraph)
  - a run: \`{ text, bold?, italic?, underline?, strike?, code?, color?, link? }\`: every run has \`text\`, except a field run, which has \`field\` instead (\`code\`: inline monospace; \`link\`: https/mailto, drawn in the text's color, underlined)
  - a field run draws a live value: \`{ "field": "slideNumber" | "slideCount" | "date" | "deckTitle" | "section" }\`, e.g. "Slide 3 of 12" is \`[{ "text": "Slide " }, { "field": "slideNumber" }, { "text": " of " }, { "field": "slideCount" }]\`. For a number on every slide, set the deck's footer instead (get_docs("sections")).
- \`style\`: \`"$text.display" | "$text.h1" | "$text.h2" | "$text.h3" | "$text.lead" | "$text.body" | "$text.small" | "$text.caption" | "$text.code"\` (default body). Headings (display, h1–h3) are bold; \`"$text.lead"\` is large regular-weight body text, for bullets and short paragraphs that fill a content slide (the layouts' text uses it). Sizes in the default theme, on the 1920×1080 stage: ${DEFAULT_SIZES}; a deck's own theme may differ, and get_docs("theme") lists each style's font (heading or body), size, weight and case (caption may be UPPERCASE).
- \`color\`: a color token such as \`"$color.muted"\` (default \`"$color.text"\`)
- \`align\`: \`"left" | "center" | "right" | "justify"\`; \`verticalAlign\`: \`"top" | "middle" | "bottom"\`
- Overrides of the style, used sparingly: \`fontSize\`, \`fontWeight\`, \`font\` (\`"$font.heading"\`…), \`italic\`, \`lineHeight\` (\`lineHeight\` spaces every paragraph, even one with its own \`style\`; the others give way to a paragraph's style)

**Example:** a title
\`{ "type": "text", "props": { "content": "Q3 Results", "style": "$text.h1" } }\`

**Example:** bullets
\`{ "content": [{ "runs": [{ "text": "Faster" }], "list": "bullet" }, { "runs": [{ "text": "Cheaper" }], "list": "bullet" }] }\`

**Animating bullets:** a list in one text layer builds a paragraph per click with the \`paragraph-in\` effect (\`"params": { "paragraph": 2 }\`), its sub-bullets with it; see get_docs("animation").

**Tips:** One idea per slide. Keep body text under ~40 words. Default width is "fill" and height is "hug", so text wraps to its frame.`;

export const textElement = defineElement<TextProps>({
  type: "text",
  title: "Text",
  description: "Headings, paragraphs and lists styled by the theme's text styles.",
  propsSchema: TextPropsSchema,
  defaultProps: { content: "Text", style: DEFAULT_STYLE },
  defaultSize: { width: "fill", height: "hug" },
  deterministic: true,
  aiDocs: AI_DOCS,
  mount(container, props, ctx) {
    const root = document.createElement("div");
    root.className = "v-text";
    container.append(root);
    const render = (p: TextProps) => {
      applyBoxStyle(root, p);
      root.replaceChildren(
        ...renderParagraphs(
          p.content,
          ctx.fields?.(),
          { reveal: p.reveal, countUp: p.countUp, build: p.build },
          { lineHeight: p.lineHeight },
        ),
      );
    };
    render(props);
    return {
      update: render,
      seek: () => {}, // static element: nothing changes over time
      dispose: () => root.remove(),
    };
  },
});

// ── Text effects (D117) ──────────────────────────────────────────────────────────────

/** The characters a text layer shows, fields as their own text (a fair length estimate). */
function characterCount(target: EffectContext["target"]): number {
  if (target.kind !== "element") return 0;
  const parsed = TextContentSchema.safeParse(target.props.content);
  if (!parsed.success) return 0;
  return toParagraphs(parsed.data).reduce(
    (sum, p) => sum + p.runs.reduce((n, run) => n + Array.from(runText(run, null)).length, 0),
    0,
  );
}

/** The longest a typewriter takes by default, however long the text. */
const MAX_TYPING_MS = 8000;

export const typewriterEffect = defineEffect({
  name: "typewriter",
  title: "Typewriter",
  description: "Types the text out, character by character.",
  kind: "entrance",
  targets: ["text"],
  paramsSchema: z.strictObject({}),
  defaultParams: {},
  aiDocs:
    "Types a text layer out character by character; the text keeps its final layout, so nothing jumps. Its duration follows the text's length (about a tenth of `$motion.normal` per character, so it follows the level, up to 8 s); set `duration` to choose. Best on short lines: a title, a quote, a command.",
  resolve: (_, { target, tokens }) => ({
    duration: Math.round(
      Math.min(
        MAX_TYPING_MS,
        Math.max(tokens.normal, (characterCount(target) * tokens.normal) / 10),
      ),
    ),
    easing: "linear",
    tracks: {
      "props.reveal": [
        { at: 0, value: 0 },
        { at: 1, value: 1 },
      ],
    },
  }),
});

export const countUpEffect = defineEffect({
  name: "count-up",
  title: "Count up",
  description: "Counts the numbers in the text up from zero.",
  kind: "entrance",
  targets: ["text"],
  paramsSchema: z.strictObject({}),
  defaultParams: {},
  aiDocs:
    'Counts every number in a text layer up from 0 to its value, keeping its format: "$4.2M" counts 0.0 → 4.2, "12,500 users" keeps its comma. For stats and key numbers; every number in the layer counts, so keep the year out of it.',
  resolve: () => ({
    duration: "$motion.slow",
    easing: "$motion.enter",
    tracks: {
      "props.countUp": [
        { at: 0, value: 0 },
        { at: 1, value: 1 },
      ],
      // An entrance: hidden until it plays, then in quickly while the numbers run (D126).
      opacity: [
        { at: 0, value: 0 },
        { at: 0.15, value: 1 },
      ],
    },
  }),
  check: (target) => {
    if (target.kind !== "element" || target.type !== "text") return undefined;
    const content = (target.props as { content?: unknown }).content;
    let text = "";
    try {
      text = toPlainText(content as never);
    } catch {
      return undefined;
    }
    return /\d/.test(text)
      ? undefined
      : {
          message: `count-up has no number to count in "${target.id}" ("${text.slice(0, 40)}"): nothing counts, it only fades the text in quickly.`,
          fix: 'Use it on text with a figure ("75 %", "$4.2M"), or another entrance for words: fade-in, slide-in, typewriter.',
        };
  },
});

/** How far a paragraph travels at `subtle`, in stage pixels: the level multiplies it. */
const PARAGRAPH_TRAVEL = 24;

/** The build groups a text layer has (a paragraph with its sub-bullets), at least 1. */
function groupCount(target: EffectContext["target"]): number {
  if (target.kind !== "element") return 1;
  const parsed = TextContentSchema.safeParse(target.props.content);
  return parsed.success ? Math.max(1, paragraphGroupCount(parsed.data)) : 1;
}

const ParagraphInParams = z.strictObject({
  paragraph: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .describe(
      "The paragraph it brings in, 1 being the first; a sub-bullet comes with its parent, and an intro line before the bullets is a paragraph of its own (default: every paragraph, one after another)",
    )
    .optional(),
  direction: z.enum(["up", "down", "left", "right"]).describe("Which way it moves").optional(),
  distance: z
    .number()
    .min(0)
    .max(10_000)
    .describe("How far it travels, in stage pixels; 0 fades only (default: set by the level)")
    .optional(),
});
type ParagraphInParams = z.infer<typeof ParagraphInParams>;

/** One group's tracks: in from hidden and `offset` away on `channel`, between `from` and `to`. */
function arrival(
  group: number,
  from: number,
  to: number,
  channel: "x" | "y",
  offset: number,
): Tracks {
  const key = `props.build.${buildKey(group)}`;
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const span = (a: number, b: number) => [
    { at: round(from), value: a },
    { at: round(to), value: b },
  ];
  return {
    [`${key}.opacity`]: span(0, 1),
    ...(offset !== 0 && { [`${key}.${channel}`]: span(round(offset), 0) }),
  };
}

export const paragraphInEffect = defineEffect<ParagraphInParams>({
  name: "paragraph-in",
  title: "Paragraph in",
  description: "Brings a text's paragraphs in one by one: one per animation, or all in turn.",
  kind: "entrance",
  targets: ["text"],
  paramsSchema: ParagraphInParams,
  defaultParams: { direction: "up" },
  aiDocs:
    "Builds ONE text layer paragraph by paragraph (bullets in a single text, as PowerPoint's \"by paragraph\"). `paragraph`: the one it brings in, 1 being the first; a sub-bullet (a deeper `level`) and a blank line come with the paragraph before them, and a plain paragraph before the bullets (an intro, a column's heading) is a paragraph of its own (paragraph 1), so it can come with the slide's first step, before bullet 1. One animation per click, `paragraph` 1, 2, 3…, builds the list a click at a time; without `paragraph`, every paragraph comes in one after another (`$motion.stagger` apart) in one animation. Until its animation plays a paragraph is hidden but keeps its place, so nothing below it moves; a paragraph no animation brings in is simply there. Each one fades in rising from a little below (`direction`, `distance`: 24 px at `subtle`, 12 at `calm`, 96 at `absurd`; `distance: 0` fades only). For a stack of separate text layers, animate the layers instead.",
  resolve: (p, { target, tokens }) => {
    const { channel, sign } = {
      up: { channel: "y", sign: -1 },
      down: { channel: "y", sign: 1 },
      left: { channel: "x", sign: -1 },
      right: { channel: "x", sign: 1 },
    }[p.direction ?? "up"] as { channel: "x" | "y"; sign: 1 | -1 };
    // Arriving while moving up starts below its place (+y).
    const offset = -sign * (p.distance ?? PARAGRAPH_TRAVEL * tokens.distance);
    if (p.paragraph !== undefined) {
      return {
        duration: "$motion.normal",
        easing: "$motion.enter",
        tracks: arrival(p.paragraph - 1, 0, 1, channel, offset),
      };
    }
    // Every paragraph in turn: each takes `normal` to arrive, `stagger` after the one before.
    const count = groupCount(target);
    const total = tokens.normal + (count - 1) * tokens.stagger;
    const tracks: Tracks = {};
    for (let group = 0; group < count; group++) {
      const start = group * tokens.stagger;
      Object.assign(
        tracks,
        arrival(group, start / total, (start + tokens.normal) / total, channel, offset),
      );
    }
    return { duration: Math.round(total), easing: "$motion.enter", tracks };
  },
  check: (target, params) => {
    if (target.kind !== "element" || target.type !== "text") return undefined;
    const { paragraph } = params;
    const count = groupCount(target);
    if (paragraph === undefined || paragraph <= count) return undefined;
    return {
      message: `paragraph-in brings in paragraph ${paragraph} of "${target.id}", which has ${count} (a sub-bullet or a blank line counts with the paragraph before it; an intro before the bullets is one of its own), so it shows nothing.`,
      fix: `Use a paragraph from 1 to ${count}, or remove this animation.`,
    };
  },
});

export const textPlugin = definePlugin({
  manifest: {
    id: "veloce.text",
    name: "Text",
    version: "0.1.0",
    description: "Built-in text element, and the effects only text has.",
    license: "Apache-2.0",
  },
  elements: [textElement],
  effects: [typewriterEffect, countUpEffect, paragraphInEffect],
});

// ── Rendering ─────────────────────────────────────────────────────────────────────────

function applyBoxStyle(el: HTMLElement, p: TextProps): void {
  const style = p.style ?? DEFAULT_STYLE;
  const s = el.style;
  s.cssText = "";
  s.boxSizing = "border-box";
  s.width = "100%";
  s.height = "100%";
  s.display = "flex";
  s.flexDirection = "column";
  s.justifyContent = { top: "flex-start", middle: "center", bottom: "flex-end" }[
    p.verticalAlign ?? "top"
  ];
  s.whiteSpace = "pre-wrap";
  s.overflowWrap = "break-word";
  s.textAlign = p.align ?? "left";
  s.color = cssColor(p.color ?? "$color.text");
  s.fontFamily = p.font ? tokenCssVar(p.font) : tokenCssVar(style, "font");
  s.fontSize = p.fontSize ? `${p.fontSize}px` : tokenCssVar(style, "size");
  s.fontWeight = p.fontWeight ? String(p.fontWeight) : tokenCssVar(style, "weight");
  s.lineHeight = p.lineHeight ? String(p.lineHeight) : tokenCssVar(style, "line-height");
  s.letterSpacing = tokenCssVar(style, "letter-spacing");
  s.textTransform = tokenCssVar(style, "transform");
  if (p.italic) s.fontStyle = "italic";
}

/** Mid-animation states of the text (D117). Absent or 1: the text as it is. */
export interface TextProgress {
  /** Share of characters shown (typewriter). */
  reveal?: number | undefined;
  /** How far numbers have counted up from 0 (count-up). */
  countUp?: number | undefined;
  /** Build groups mid-arrival (paragraph-in), keyed `p1`, `p2`…; absent: all shown. */
  build?: Readonly<Record<string, BuildState>> | undefined;
}

/** A number as written in text: `12,500`, `4.2`, `99`. */
const NUMBER = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g;

/**
 * `text` with every number at `progress` of its value, written the same way: as many
 * decimals, and thousands separators if it had them. Deterministic (no locale).
 */
export function countedText(text: string, progress: number): string {
  if (progress >= 1) return text;
  return text.replace(NUMBER, (match) => {
    const plain = match.replaceAll(",", "");
    const decimals = plain.split(".")[1]?.length ?? 0;
    const [whole = "0", fraction] = (Number(plain) * Math.max(0, progress))
      .toFixed(decimals)
      .split(".");
    const grouped = match.includes(",") ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : whole;
    return fraction === undefined ? grouped : `${grouped}.${fraction}`;
  });
}

/** What the layer sets for all its paragraphs, styled or not. */
export interface LayerText {
  /** The layer's `lineHeight`: it wins over a paragraph style's line height. */
  lineHeight?: number | undefined;
}

/**
 * Paragraphs → DOM. Consecutive list paragraphs are grouped into real <ul>/<ol> elements
 * (nested by `level`), so lists stay semantic for screen readers and copy/paste.
 */
export function renderParagraphs(
  content: TextContent,
  fields?: FieldValues | null,
  progress: TextProgress = {},
  layer: LayerText = {},
): Node[] {
  const out: Node[] = [];
  const stack: Array<{ list: HTMLElement; type: "bullet" | "number"; level: number }> = [];
  const paragraphs = toParagraphs(content);
  const count = progress.countUp ?? 1;
  const texts = paragraphs.map((p) =>
    p.runs.map((run) => countedText(runText(run, fields), count)),
  );
  // Characters the typewriter has shown so far, spent run by run in reading order.
  const reveal = progress.reveal ?? 1;
  const total = texts.flat().reduce((n, t) => n + Array.from(t).length, 0);
  const budget = { left: reveal >= 1 ? Number.POSITIVE_INFINITY : Math.floor(reveal * total) };
  const elements: HTMLElement[] = [];
  const element = (tag: "p" | "li", i: number) => {
    const el = paragraphElement(tag, paragraphs[i] as Paragraph, texts[i] ?? [], budget, layer);
    elements[i] = el;
    return el;
  };

  for (const [i, paragraph] of paragraphs.entries()) {
    if (!paragraph.list) {
      stack.length = 0;
      out.push(element("p", i));
      continue;
    }
    const level = paragraph.level ?? 0;
    let top = stack.at(-1);
    while (top && (top.level > level || (top.level === level && top.type !== paragraph.list))) {
      stack.pop();
      top = stack.at(-1);
    }
    if (!top || top.level < level) {
      const list = document.createElement(paragraph.list === "number" ? "ol" : "ul");
      list.style.margin = "0";
      // Markers hang in the padding: "1." is twice a bullet's width, so numbers get more room
      // (else they sit flush with the frame's edge while bullets are indented).
      list.style.paddingLeft = paragraph.list === "number" ? "1.8em" : "1.2em";
      if (top) (top.list.lastElementChild ?? top.list).append(list);
      else out.push(list);
      top = { list, type: paragraph.list, level };
      stack.push(top);
    }
    top.list.append(element("li", i));
  }
  if (progress.build) applyBuild(content, elements, progress.build);
  return out;
}

/**
 * Draws build groups mid-arrival (D130): each paragraph of a group takes the group's
 * opacity and offset, except one inside another of its group (a sub-bullet in its parent's
 * <li>), which rides with it rather than fading twice. A hidden group keeps its place.
 */
function applyBuild(
  content: TextContent,
  elements: readonly HTMLElement[],
  build: Readonly<Record<string, BuildState>>,
): void {
  const groups = paragraphGroups(content);
  /** The elements styled so far in the current group: a group's paragraphs are adjacent. */
  let styled: HTMLElement[] = [];
  for (const [i, el] of elements.entries()) {
    const group = groups[i] ?? 0;
    if (i > 0 && groups[i - 1] !== group) styled = [];
    const state = build[buildKey(group)];
    if (!state || styled.some((parent) => parent.contains(el))) continue;
    styled.push(el);
    const opacity = state.opacity ?? 1;
    if (opacity < 1) el.style.opacity = String(opacity);
    if (opacity <= 0) el.style.visibility = "hidden"; // links in it can't be clicked
    const x = state.x ?? 0;
    const y = state.y ?? 0;
    if (x !== 0 || y !== 0) el.style.transform = `translate(${x}px, ${y}px)`;
  }
}

function paragraphElement(
  tag: "p" | "li",
  paragraph: Paragraph,
  texts: readonly string[],
  budget: { left: number },
  layer: LayerText = {},
): HTMLElement {
  const el = document.createElement(tag);
  el.style.margin = "0";
  // Not typed yet: kept in place but invisible, its bullet or number too.
  if (budget.left <= 0) el.style.visibility = "hidden";
  if (paragraph.align) el.style.textAlign = paragraph.align;
  if (paragraph.style) {
    // The whole style (letter-spacing and case too), so a "display" paragraph inside a body
    // layer looks exactly like a "display" layer.
    // The layer's own line height spaces every paragraph, styled ones too: it's set on the
    // layer to space the whole text (5 numbered "lead" points at 1.8).
    for (const [prop, value] of Object.entries(textStyleCss(paragraph.style))) {
      if (prop === "line-height" && layer.lineHeight) continue;
      el.style.setProperty(prop, value);
    }
  }
  if (texts.every((t) => t === "")) {
    el.append(document.createElement("br")); // keep empty lines one line tall
  } else {
    el.append(
      ...paragraph.runs.map((run, i) => {
        const text = texts[i] ?? "";
        const shown = Math.min(budget.left, Array.from(text).length);
        budget.left -= shown;
        return runElement(run, text, shown);
      }),
    );
  }
  return el;
}

/** A run, its first `shown` characters visible and the rest holding their place. */
function runElement(run: TextRun, text: string, shown = Number.POSITIVE_INFINITY): HTMLElement {
  const isLink = run.link !== undefined && SAFE_LINK.test(run.link);
  const el = document.createElement(isLink ? "a" : "span");
  const chars = Array.from(text);
  if (shown >= chars.length) {
    el.textContent = text;
  } else {
    const rest = document.createElement("span");
    rest.style.visibility = "hidden";
    rest.textContent = chars.slice(shown).join("");
    el.append(chars.slice(0, shown).join(""), rest);
  }
  if (run.field) el.dataset.vField = run.field;
  if (isLink && el instanceof HTMLAnchorElement && run.link) {
    el.href = run.link;
    el.rel = "noopener noreferrer";
    el.target = "_blank";
  }
  const s = el.style;
  if (run.bold) s.fontWeight = "700";
  if (run.italic) s.fontStyle = "italic";
  // Links read like the text around them, underlined (never the browser's blue, which
  // ignores the theme and fails contrast on dark slides); a run color still applies.
  if (isLink) s.color = "inherit";
  const underline = run.underline || isLink;
  const decorations = [underline && "underline", run.strike && "line-through"].filter(Boolean);
  if (decorations.length) s.textDecorationLine = decorations.join(" ");
  if (run.code) {
    s.fontFamily = "var(--v-font-mono, monospace)";
    s.fontSize = "0.9em";
  }
  if (run.color) s.color = cssColor(run.color);
  return el;
}
