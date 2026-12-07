/**
 * Deck lint: the checks an agent runs to catch its own design mistakes (D12: lint first,
 * screenshot second). Structural rules only need the document; visual rules also need
 * `SlideMeasurement`s from the renderer and are skipped for slides without one.
 *
 * Every issue names the nodes involved and says how to fix it, so an agent can repair a
 * slide without guessing (or looking at a screenshot).
 */

import { countUpMisfit, FULL_BLEED, type SlideGeometry, slideGeometry } from "./choreography.js";
import { springOvershoot } from "./easing.js";
import { compileSlide, type EffectResolver } from "./evaluate.js";
import { sectionAt } from "./fields.js";
import { parentOf } from "./layout-motion.js";
import { paragraphBuildIssues } from "./lint-paragraphs.js";
import {
  type BoxPoint,
  contrastRatio,
  flattenLayers,
  type NodeMeasurement,
  parseCssColor,
  type Rect,
  type Rgba,
  type SlideMeasurement,
  type TextSample,
} from "./measure.js";
import { duplicateMatchKeys, morphPairs } from "./morph.js";
import { isRestMotion, type MotionState } from "./motion.js";
import { slideMotionTokens } from "./motion-tokens.js";
import { expandAnimation } from "./presets.js";
import type { EffectRef } from "./schema/animation.js";
import type { Deck, Slide } from "./schema/deck.js";
import {
  type ElementNode,
  type FrameStyle,
  isFreeLayer,
  type Layout,
  type Node,
} from "./schema/node.js";
import { TextContentSchema, toPlainText } from "./schema/rich-text.js";
import type { Theme } from "./schema/theme.js";
import { suggest } from "./suggest.js";
import { parseColorToken, parseTokenRef, resolveColor, resolveToken } from "./tokens.js";
import { morphPartners, transitionInto } from "./transition.js";
import { containsNode } from "./tree.js";
import { emptyGraphic, isGraphic } from "./vector/graphics.js";

export type LintSeverity = "error" | "warning" | "info";

export const LINT_RULES = {
  overflow: "Content spills out of its box or off the bottom of the slide.",
  "off-canvas": "An element is partly or fully outside the slide.",
  overlap: "Two content elements cover each other.",
  "low-contrast":
    "Text color is too close to its background (WCAG contrast). When only the part of a label outside the shape it sits on fails, it says the text runs off that shape.",
  "small-text": "Text is too small to read when presented.",
  "empty-slide": "The slide has nothing visible on it.",
  "too-much-text": "Too many words for one slide or one text box.",
  "alt-text": "An image's alt text is empty or looks like a file name.",
  "unknown-token": "Content references a theme token the theme doesn't define.",
  "empty-space": "Content is bunched at one edge, leaving a large empty band (layout balance).",
  "ignored-position":
    'A layer has a `position` (or `anchor`, or `constraints`) its frame ignores (a stack/grid child that isn\'t `positioning: "free"`).',
  "ignored-padding":
    "A free (absolute) frame has padding, which does nothing: free layers are measured from the frame's edges.",
  "section-field":
    "Text shows the section's name where that's wrong: on a slide in no section (it's empty), or as the title of a slide that doesn't start the section it names.",
  "duplicate-match-key":
    "Two layers on one slide share a morph match key, so morph pairs only the first of them.",
  "morph-unpaired":
    "A slide arrives with morph but no layer matches the slide before it (or there's none), so it plays as a fade.",
  "flat-depth":
    "A layer has a `depth` but its frame has no `perspective`, so the depth shows nothing (2.5D).",
  "depth-behind-viewer":
    "A layer's `depth` is at or past its frame's `perspective`: it's behind the viewer and isn't drawn.",
  "morph-blocked":
    "A layer a morph would glide has its own entrance (or a loop as the slide leaves), so it fades instead of gliding.",
  "flat-turn":
    "An animation turns a layer in 3D (a flip, rotateX/rotateY), but its frame has no `perspective`, so it draws as a flat squash.",
  "draws-nothing":
    "A shape, line or vector draws nothing: its box has no width or height, its fill is transparent with no stroke, its path has no area, its opacity is 0 with nothing animating it, or its two ends are the same point. Also one drawn so faintly it can't be seen: under 5% strength (its opacity, and its frames', times its strongest paint's alpha).",
  "invisible-graphic":
    "A line, shape or vector is painted in (nearly) the same color as what's behind it, so it can't be seen: a line in the background color, a check mark stroked in its disc's color.",
  "paragraph-build":
    "A text is built one paragraph per click (paragraph-in), but some of its paragraphs have no paragraph-in, so they show from the start (often after the text was edited: a bullet added).",
  "outside-frame":
    "A frame of fixed size that doesn't clip has free layers spilling well out of it: the parts outside add up to at least half the frame's own area and reach more than 24 px past an edge. Usually a frame resized (or a component copy given another size) while its layers stayed put. Lines, text, a layer covering the whole frame (a background), layers with depth and small bleeds (a sticker on a corner, a blob off an edge) aren't counted.",
  "line-crosses-text":
    "A line is drawn across a text's letters (a connector or rule running through a label). A line that only touches the text, like a callout ending at its label, isn't flagged.",
  "effect-misfit":
    'An effect plays on a layer it can\'t show on well: count-up on text with no number, or on what\'s never a figure (a step\'s number "1. Fill", a zero-padded label "01", a year "1856", a decade "1970s", a range "300–400%", an ordinal "1st", a name "5G", a code "mRNA-1273", two numbers "3 of 4" that count at once, a label "Phase 3", a run of digits, a heading led by a number "5 tips…", any text with a number that isn\'t a figure); an entrance or emphasis whose grown box, scaled from its middle, passes the slide\'s edge (a wide or left-set title zooming in, a pop springing past its size, a pulse); a loop on a line touching a layer at either end (a connector, or an arrow pointing at a dot) or on a part one touches, at any depth (the line stays while the part drifts off it).',
} as const;
export type LintRule = keyof typeof LINT_RULES;

export interface LintIssue {
  rule: LintRule;
  severity: LintSeverity;
  slideId: string;
  /** Nodes involved (empty for slide-level issues). */
  nodeIds: string[];
  message: string;
  /** What to change, concretely. */
  fix: string;
  /** The measured contrast ratio, for the contrast rules (so callers needn't read the message). */
  ratio?: number;
}

export interface LintOptions {
  /** Only lint these slides. Default: all. */
  slideIds?: readonly string[];
  /** Renderer measurements keyed by slide ID. Visual rules run only for measured slides. */
  measurements?: ReadonlyMap<string, SlideMeasurement>;
  /** The installed effects (`registry.motionLint`): motion rules run only with them (D126). */
  motion?: MotionLintHooks;
}

/** What motion lint needs from the plugins: how effects play, and their own warnings. */
export interface MotionLintHooks {
  effects: EffectResolver;
  /** An effect's warning about a layer it can play on but won't show well (count-up, no number). */
  effectWarning?: (effect: EffectRef, target: Node) => { message: string; fix: string } | undefined;
}

/** Thresholds, in pixels of a 1920-wide stage (scaled for other stage sizes). */
export const LINT_LIMITS = {
  /** Words in one text element / on one slide before we warn. */
  wordsPerElement: 50,
  wordsPerSlide: 90,
  /** Smallest readable font size. The theme's `$text.caption` is 20px. */
  minFontSize: 20,
  /** Text at least this big (or `largeBoldFontSize` and bold) needs contrast 3:1 instead of 4.5:1. */
  largeFontSize: 40,
  largeBoldFontSize: 32,
  /** Overflow/off-canvas tolerance (sub-pixel rounding, antialiasing). */
  tolerance: 2,
  /** Share of the slide height left empty above or below all content before we mention it. */
  emptyBand: 0.4,
  /**
   * The same inside a frame that fills the slide under its title (a layout's content area):
   * a short list at the top of it is the usual slide, so only a bare one is mentioned (one
   * line under a title).
   */
  emptyBandInArea: 0.7,
  /** Empty bands above and below closer than this (share of the height) are centred, not bunched. */
  balancedBands: 0.1,
  /** A painted frame this tall (share of the slide) is a backdrop, not content, for balance. */
  backdropShare: 0.9,
  /** Free layers shorter than this (share of the slide) don't count for balance (labels). */
  smallFreeShare: 0.08,
  /**
   * A graphic's paint this close to what's behind it (WCAG contrast) can't be seen, when the
   * colors are also alike (`invisibleChannels`). Under the 1.09–1.13 of every built-in
   * theme's surface on its background: a quiet panel is a look, not a mistake.
   */
  invisibleContrast: 1.05,
  /**
   * Most an RGB channel may differ (0–255) for the colors to count as alike: contrast only
   * measures lightness, and a red mark on a blue shape of the same lightness shows by hue.
   */
  invisibleChannels: 24,
  /**
   * A graphic drawn at under this strength (its opacity and its frames' times its strongest
   * paint's alpha) can't be seen: `$color.text/2`, `#ffffff05`, opacity 0.03. A faint glow
   * or watermark is a look from about 6–10% up.
   */
  faintStrength: 0.05,
} as const;

/**
 * Rules that need the renderer's measurements: a lint run without them can't report these,
 * so a caller that remembers what it showed must not forget them on such a run.
 */
export const MEASURED_LINT_RULES: ReadonlySet<LintRule> = new Set([
  "overflow",
  "off-canvas",
  "overlap",
  "low-contrast",
  "small-text",
  "empty-space",
  "invisible-graphic",
  "line-crosses-text",
  "outside-frame",
]);

const SEVERITY_ORDER: Record<LintSeverity, number> = { error: 0, warning: 1, info: 2 };

export function lintDeck(deck: Deck, options: LintOptions = {}): LintIssue[] {
  const only = options.slideIds ? new Set(options.slideIds) : null;
  const issues: LintIssue[] = [];
  deck.slides.forEach((slide, index) => {
    if (only && !only.has(slide.id)) return;
    const slideIssues = [
      ...structuralRules(slide),
      ...faintGraphicRules(slide, deck.theme),
      ...sectionFieldRules(deck, slide, index),
      ...positionRules(slide),
      ...matchKeyRules(slide),
      ...morphRules(deck, slide, index),
      ...depthRules(slide),
      ...paragraphBuildIssues(slide),
      ...(options.motion ? motionRules(deck, slide, options.motion) : []),
      ...tokenRules(slide, deck.theme),
      ...visualRules(slide, options.measurements?.get(slide.id)),
      ...invisibleGraphicRules(slide, deck.theme, options.measurements?.get(slide.id)),
      ...lineCrossesTextRules(slide, options.measurements?.get(slide.id)),
      ...outsideFrameRules(slide, options.measurements?.get(slide.id)),
      ...balanceRules(slide, options.measurements?.get(slide.id)),
    ];
    slideIssues.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
    issues.push(...slideIssues);
  });
  return issues;
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────

interface Visible {
  node: Node;
  /** IDs of the frames above this node, nearest last. */
  ancestors: string[];
}

/** Visible nodes (a hidden frame hides its whole subtree). */
function visibleNodes(slide: Slide): Visible[] {
  const out: Visible[] = [];
  const visit = (node: Node, ancestors: string[]) => {
    if (node.hidden) return;
    out.push({ node, ancestors });
    if (node.kind === "frame") {
      for (const child of node.children) visit(child, [...ancestors, node.id]);
    }
  };
  visit(slide.root, []);
  return out;
}

const isElement = (node: Node): node is ElementNode => node.kind === "element";

function describe(node: Node): string {
  const kind = node.kind === "frame" ? "frame" : node.type;
  return node.name ? `${kind} "${node.id}" (${node.name})` : `${kind} "${node.id}"`;
}

/**
 * A text layer by what it says (`text "Quarterly results"`, cut at 40 characters): the ID is in
 * the issue's node list, and the words are what the agent recognizes. Anything else, or text
 * with nothing in it, is described by ID as usual.
 */
function describeByContent(node: Node): string {
  if (node.kind !== "element" || node.type !== "text") return describe(node);
  const words = (textOf(node) ?? "").replace(/\s+/g, " ").trim();
  if (!words) return describe(node);
  const shown = words.length > 40 ? `${words.slice(0, 39).trimEnd()}…` : words;
  return `text "${shown.replaceAll('"', "'")}"`;
}

function textOf(node: ElementNode): string | null {
  const parsed = TextContentSchema.safeParse(node.props.content);
  return parsed.success ? toPlainText(parsed.data) : null;
}

const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

// ── Section fields (D97) ─────────────────────────────────────────────────────────────

/** Title-sized text styles: a title showing the section's name is a section header's. */
const TITLE_STYLES = new Set(["$text.display", "$text.h1", "$text.h2"]);

function showsSection(node: ElementNode): boolean {
  const content = TextContentSchema.safeParse(node.props.content);
  if (!content.success || typeof content.data === "string") return false;
  return content.data.some((p) => p.runs.some((r) => r.field === "section"));
}

/**
 * A `section` field is live, so it can go quietly wrong: before the first section it shows
 * nothing, and a section header whose section was ended (or that was moved) shows the name
 * of the section before it, as its title.
 */
function sectionFieldRules(deck: Deck, slide: Slide, index: number): LintIssue[] {
  const issues: LintIssue[] = [];
  const name = sectionAt(deck, index);
  for (const { node } of visibleNodes(slide)) {
    if (node.kind !== "element" || !showsSection(node)) continue;
    if (name === null) {
      issues.push({
        rule: "section-field",
        severity: "warning",
        slideId: slide.id,
        nodeIds: [node.id],
        message: `${describe(node)} shows the section's name, but slide "${slide.id}" is in no section: it shows nothing.`,
        fix: `Start a section on this slide or one before it (slide.update with "section": "<name>"), or take the field out.`,
      });
    } else if (slide.section === undefined && TITLE_STYLES.has(String(node.props.style))) {
      const start = deck.slides.findLastIndex((s, i) => i < index && s.section !== undefined);
      issues.push({
        rule: "section-field",
        severity: "warning",
        slideId: slide.id,
        nodeIds: [node.id],
        message: `${describe(node)} is a title showing the section's name, "${name}", which starts on slide ${start + 1}, not here.`,
        fix: `If this slide opens a new section, start it here (slide.update { "id": "${slide.id}", "set": { "section": "<name>" } }). Otherwise type the title, or remove the slide.`,
      });
    }
  }
  return issues;
}

// ── Structural rules (document only) ───────────────────────────────────────────────────

const FILE_NAME_ALT =
  /\.(?:png|jpe?g|gif|webp|svg|avif)$|^(?:img|image|dsc|photo|screenshot)[-_ ]?\d+$/i;

function structuralRules(slide: Slide): LintIssue[] {
  const issues: LintIssue[] = [];
  const issue = (i: Omit<LintIssue, "slideId">) => issues.push({ slideId: slide.id, ...i });
  const elements = visibleNodes(slide)
    .map((v) => v.node)
    .filter(isElement);

  if (elements.length === 0) {
    issue({
      rule: "empty-slide",
      severity: "warning",
      nodeIds: [],
      message: `Slide "${slide.id}" has no visible content.`,
      fix: "Add content to the slide, or remove it.",
    });
  }

  let slideWords = 0;
  const textNodes: string[] = [];
  for (const node of elements) {
    const text = textOf(node);
    if (text !== null) {
      const words = countWords(text);
      slideWords += words;
      if (words > 0) textNodes.push(node.id);
      if (words > LINT_LIMITS.wordsPerElement) {
        issue({
          rule: "too-much-text",
          severity: "warning",
          nodeIds: [node.id],
          message: `${describe(node)} has ${words} words (aim for under ${LINT_LIMITS.wordsPerElement}).`,
          fix: "Cut it to the key point, turn it into 3–5 short bullets, or move detail to speaker notes.",
        });
      }
    }
    const empty =
      emptyGraphic(node) ??
      (isGraphic(node) && node.opacity === 0
        ? {
            why: "its opacity is 0, and animations multiply a layer's opacity (a fade-in fades up to 0), so it never shows",
            fix: 'Set "opacity" above 0 (1 is fully shown); to have it appear, give it an entrance (fade-in) instead.',
          }
        : null);
    if (empty) {
      issue({
        rule: "draws-nothing",
        severity: "warning",
        nodeIds: [node.id],
        message: `${describe(node)} draws nothing: ${empty.why}.`,
        fix: empty.fix,
      });
    }
    const alt = node.props.alt;
    if (typeof alt === "string") {
      if (alt.trim() === "") {
        issue({
          rule: "alt-text",
          severity: "info",
          nodeIds: [node.id],
          message: `${describe(node)} has empty alt text.`,
          fix: 'Fine for purely decorative images; otherwise describe the image in "alt".',
        });
      } else if (FILE_NAME_ALT.test(alt.trim())) {
        issue({
          rule: "alt-text",
          severity: "warning",
          nodeIds: [node.id],
          message: `${describe(node)} has a file name as alt text ("${alt}").`,
          fix: 'Describe what the image shows in "alt", e.g. "Team photo at the 2026 offsite".',
        });
      }
    }
  }
  if (slideWords > LINT_LIMITS.wordsPerSlide) {
    issue({
      rule: "too-much-text",
      severity: "warning",
      nodeIds: textNodes,
      message: `Slide "${slide.id}" has ${slideWords} words (aim for under ${LINT_LIMITS.wordsPerSlide}).`,
      fix: "Split it into two slides or move detail to speaker notes (slide `notes`).",
    });
  }
  return issues;
}

/** A match key twice on one slide: morph would pair only the first layer (D109). */
function matchKeyRules(slide: Slide): LintIssue[] {
  return [...duplicateMatchKeys(slide)].map(([key, ids]) => ({
    rule: "duplicate-match-key",
    severity: "warning",
    slideId: slide.id,
    nodeIds: ids,
    message: `${ids.length} layers on slide "${slide.id}" share the match key "${key}" (${ids.map((id) => `"${id}"`).join(", ")}), so morph pairs only the first.`,
    fix: 'Give each a different "matchKey", or remove the key from the ones that shouldn\'t morph ("matchKey": null).',
  }));
}

/**
 * A morph with nothing to glide (D123): no slide before it in the show, or no layer on it
 * that matches one here. It still plays (as a fade), but that's rarely what was meant.
 */
function morphRules(deck: Deck, slide: Slide, index: number): LintIssue[] {
  if (slide.hidden || transitionInto(deck, slide)?.type !== "morph") return [];
  const before = deck.slides.slice(0, index).findLast((s) => !s.hidden);
  if (before && morphPairs(before, slide).length > 0) return [];
  return [
    {
      rule: "morph-unpaired",
      severity: "warning",
      slideId: slide.id,
      nodeIds: [],
      message: before
        ? `Slide "${slide.id}" morphs from "${before.id}", but no layer matches one there, so it plays as a fade.`
        : `Slide "${slide.id}" morphs, but it's the first slide shown: there's nothing to morph from, so it plays as a fade.`,
      fix: before
        ? `Give a layer here and its counterpart on "${before.id}" the same "matchKey" (e.g. "logo"), or set "transition": { "type": "fade" }.`
        : 'Use another transition ("fade", or null for the theme\'s), or move the slide after the one it should morph from.',
    },
  ];
}

/**
 * Motion that quietly doesn't show (D126): a morph partner with its own entrance or loop
 * fades instead of gliding, a 3D turn without perspective squashes flat, and an effect on a
 * layer it can't show (count-up with no number). Each plays without error, which is why
 * agents and people missed them: lint names them with the fix.
 */
function motionRules(deck: Deck, slide: Slide, hooks: MotionLintHooks): LintIssue[] {
  const animations = slide.animations ?? [];
  if (animations.length === 0) return [];
  const issues: LintIssue[] = [];
  const tokens = slideMotionTokens(deck, slide);
  const nodes = new Map(visibleNodes(slide).map(({ node }) => [node.id, node]));
  let geometry: SlideGeometry | undefined;

  // Morph partners: at rest when the slide arrives, and when it leaves.
  const { arriving, leaving } = morphPartners(deck, slide);
  if (arriving.size > 0 || leaving.size > 0) {
    const compiled = compileSlide(deck, slide, { effects: hooks.effects });
    const atStart = compiled.seek(0, 0);
    const last = compiled.steps.length - 1;
    const atEnd = compiled.seek(last, compiled.steps[last]?.duration ?? 0);
    const moved = (frame: typeof atStart, id: string) =>
      !isRestMotion(frame.get(id)?.motion as MotionState | undefined);
    for (const id of arriving) {
      if (!moved(atStart, id)) continue;
      issues.push({
        rule: "morph-blocked",
        severity: "warning",
        slideId: slide.id,
        nodeIds: [id],
        message: `"${id}" has its own entrance, so the morph into slide "${slide.id}" doesn't glide it: it fades in by its animation instead.`,
        fix: `Remove "${id}"'s entrance (the morph brings it in), or remove its matchKey if it shouldn't glide.`,
      });
    }
    for (const id of leaving) {
      // A loop on the partner or on anything inside it (a keyed frame carries its children).
      const partner = nodes.get(id);
      const loop = animations.find(
        (a) =>
          a.repeat === "forever" &&
          (a.target === id || (partner !== undefined && containsNode(partner, a.target))),
      );
      const loops = loop !== undefined;
      const who = loop && loop.target !== id ? `"${loop.target}" inside "${id}"` : `"${id}"`;
      if (!loops && !moved(atEnd, id)) continue;
      issues.push({
        rule: "morph-blocked",
        severity: "warning",
        slideId: slide.id,
        nodeIds: [id],
        message: `${loops ? `${who} loops` : `"${id}" has moved away`} as slide "${slide.id}" ends, so the morph to the next slide doesn't glide it.`,
        fix: `Remove its ${loops ? "loop" : "exit"} (a morph needs it at rest at the cut), or remove its matchKey.`,
      });
    }
  }

  for (const stored of animations) {
    const animation = expandAnimation(stored, deck.presets);
    const target = nodes.get(animation.target);
    if (!target) continue;
    const resolved = animation.effect
      ? hooks.effects(animation.effect, { animation, target, tokens })
      : null;
    const tracks = { ...resolved?.tracks, ...animation.tracks };
    // A 3D turn without perspective on the frame that draws it.
    if ("rotateX" in tracks || "rotateY" in tracks) {
      const frame = parentOf(slide.root, target.id);
      const space = animation.stagger && target.kind === "frame" ? target : frame;
      if (space && space.perspective === undefined) {
        const where = space.id === slide.root.id ? "the slide" : `frame "${space.id}"`;
        issues.push({
          rule: "flat-turn",
          severity: "warning",
          slideId: slide.id,
          nodeIds: [target.id],
          message: `Animation "${stored.id}" turns "${target.id}" in 3D, but ${where} has no perspective, so it draws as a flat squash.`,
          fix: `Give ${where} "perspective": 1200 (800 strong, 2000 gentle)${space.id === slide.root.id ? "" : ", or turn it without 3D (zoom-in)"}.`,
        });
      }
    }
    // The effect's own word on this layer.
    const warning = animation.effect && hooks.effectWarning?.(animation.effect, target);
    const misfit = (message: string, fix: string) =>
      issues.push({
        rule: "effect-misfit",
        severity: "warning",
        slideId: slide.id,
        nodeIds: [target.id],
        message: `Animation "${stored.id}": ${message}`,
        fix,
      });
    if (warning) misfit(warning.message, warning.fix);
    const name = typeof animation.effect === "string" ? animation.effect : animation.effect?.name;
    // Counting up what's never a figure (D8): a step's number, a year or a decade, a range,
    // a run of digits, a heading led by a number.
    if (!warning && name === "count-up" && target.kind === "element" && target.type === "text") {
      const style = typeof target.props.style === "string" ? target.props.style : "";
      const why = countUpMisfit(
        toPlainText((target.props.content ?? "") as never),
        style.startsWith("$text.") ? style.slice(6) : undefined,
      );
      if (why) {
        misfit(
          `count-up on "${target.id}", ${why}.`,
          `Use fade-in or slide-in on "${target.id}"; keep count-up for figures ("42%", "$4.2M").`,
        );
      }
    }
    geometry ??= slideGeometry(slide, deck.stage, deck.theme);
    // Growing past the slide (D6): each moving layer (a staggered frame's items) scales from
    // its box's middle, where its box sits, and must stay inside the stage. Only a layer
    // covering the stage may pass it (the slide clips it).
    const growth = growthOf(tracks, resolved?.easing ?? animation.easing);
    const movers =
      animation.stagger && target.kind === "frame"
        ? target.children.filter((c) => !c.hidden)
        : [target];
    const { width: stageW, height: stageH } = deck.stage;
    for (const mover of growth > 1 ? movers : []) {
      const reach = geometry.reach(mover.id);
      if (!reach || (reach.width >= stageW * FULL_BLEED && reach.height >= stageH * FULL_BLEED)) {
        continue;
      }
      const past = geometry.grownPast(mover.id, growth);
      if (!past) continue;
      const size = `${Math.round(past.width)}×${Math.round(past.height)}`;
      const across = past.side === "left" || past.side === "right";
      const text = mover.kind === "element" && mover.type === "text" && across;
      misfit(
        `${name ?? "it"} grows "${mover.id}" to about ${growth.toFixed(2)}× (${size} px) from its middle, reaching about ${Math.round(past.by)} px past the slide's ${past.side} edge, so it's cropped as it lands.`,
        `Use slide-in or fade-in on "${target.id}"${text ? `, or center it ("align": "center", its width left to fill its column) so it grows from the column's middle` : ""}, or a smaller "scale".`,
      );
      break;
    }
    // A loop on a connector, or on a part one joins: the line and the part drift apart.
    if (animation.repeat === "forever" && hasMotion(tracks)) {
      const joined = loopOnConnector(geometry, target, nodes);
      if (joined) misfit(joined.message, joined.fix);
    }
  }
  return issues;
}

/**
 * How big an animation grows its layer before it lands (D6): its largest scale on the way
 * (an exit's end aside: it's leaving; a pulse's peak counts), and a spring's overshoot: a
 * scale rising from below 1 to its size swings past it by the spring's overshoot of that
 * distance (pop-in from 0.2 at `lively` peaks near 1.11×, from 0 at `absurd` near 1.4×).
 */
function growthOf(tracks: Record<string, unknown>, easing: unknown): number {
  const scale = tracks.scale as { at: number; value: unknown }[] | undefined;
  let most = 1;
  let least = 1;
  for (const k of scale ?? []) {
    if (k.at < 1 && typeof k.value === "number") {
      most = Math.max(most, k.value);
      least = Math.min(least, k.value);
    }
  }
  const spring = (easing as { spring?: { bounce?: number } } | undefined)?.spring;
  if (least < 1 && spring)
    most = Math.max(most, 1 + (1 - least) * springOvershoot(spring.bounce ?? 0));
  return most;
}

/** Tracks that move a layer (not just fade or recolor it). */
const hasMotion = (tracks: Record<string, unknown>): boolean =>
  ["x", "y", "scale", "scaleX", "scaleY", "rotate", "rotateX", "rotateY"].some((k) => k in tracks);

/**
 * A loop on a connector, or on a layer one joins that doesn't carry the line with it (D5):
 * the end itself, anything inside it (a shape in the group the arrow points at), or a frame
 * holding it.
 */
function loopOnConnector(
  geometry: SlideGeometry,
  target: Slide["root"]["children"][number],
  nodes: ReadonlyMap<string, Slide["root"]["children"][number]>,
): { message: string; fix: string } | undefined {
  const own = geometry.connectors.get(target.id);
  if (own) {
    const names = own.map((id) => `"${id}"`);
    return {
      message:
        own.length > 1
          ? `"${target.id}" loops, but it's a connector between ${names.join(" and ")}: its ends drift off what they join.`
          : `"${target.id}" loops, but its end touches ${names[0]}: drifting, it leaves what it points at.`,
      fix: `Remove the loop on "${target.id}" (loop the whole drawing's frame instead, or a layer nothing points at).`,
    };
  }
  for (const [line, ends] of geometry.connectors) {
    if (containsNode(target, line)) continue; // the loop carries the line along
    const joined = ends.find((id) => id === target.id || containsNode(target, id));
    if (joined) {
      return {
        message: `"${target.id}" loops, but line "${line}" points at ${joined === target.id ? "it" : `"${joined}" in it`}: the line stays while it drifts off.`,
        fix: `Remove the loop on "${target.id}", or loop a frame holding both "${target.id}" and "${line}".`,
      };
    }
    // A part of what the connector points at (a shape in its group): it drifts off the line.
    const around = ends.find((id) => {
      const end = nodes.get(id);
      return end !== undefined && containsNode(end, target.id);
    });
    if (around) {
      return {
        message: `"${target.id}" loops, but it's part of "${around}", which line "${line}" points at: the line stays while it drifts off.`,
        fix: `Remove the loop on "${target.id}", or loop a frame holding both "${around}" and "${line}".`,
      };
    }
  }
  return undefined;
}

/**
 * 2.5D's two traps (D112): depth only shows inside a frame with perspective, and a layer at
 * or past the viewer's distance vanishes. Both look like a broken renderer, so say why.
 */
function depthRules(slide: Slide): LintIssue[] {
  const issues: LintIssue[] = [];
  for (const { node: frame } of visibleNodes(slide)) {
    if (frame.kind !== "frame") continue;
    for (const child of frame.children) {
      if (child.hidden || !child.depth) continue;
      const where = frame.id === slide.root.id ? "the slide" : `frame "${frame.id}"`;
      if (frame.perspective === undefined) {
        issues.push({
          rule: "flat-depth",
          severity: "warning",
          slideId: slide.id,
          nodeIds: [child.id],
          message: `${describe(child)} has depth ${child.depth}, but ${where} has no perspective, so it shows nothing.`,
          fix: `Give ${frame.id === slide.root.id ? `the slide's root frame "${frame.id}"` : `frame "${frame.id}"`} a perspective (e.g. "perspective": 1200), or remove the depth ("depth": null).`,
        });
      } else if (child.depth >= frame.perspective) {
        issues.push({
          rule: "depth-behind-viewer",
          severity: "error",
          slideId: slide.id,
          nodeIds: [child.id],
          message: `${describe(child)} has depth ${child.depth}, at or past ${where}'s perspective (${frame.perspective}): it's behind the viewer and isn't drawn.`,
          fix: `Use a depth well under ${frame.perspective} (e.g. ${Math.round(frame.perspective / 4)}), or a larger perspective.`,
        });
      }
    }
  }
  return issues;
}

/**
 * A `position` on a layer its frame lays out is silently ignored: almost always an agent
 * expecting the layer to sit there. Say so, and offer both readings of the intent.
 */
function positionRules(slide: Slide): LintIssue[] {
  const issues: LintIssue[] = [];
  const visit = (node: Node, parent: Layout | null) => {
    if (parent !== null && node.position && !isFreeLayer(node, parent)) {
      issues.push({
        rule: "ignored-position",
        severity: "warning",
        slideId: slide.id,
        nodeIds: [node.id],
        message: `${describe(node)} has position ${node.position.x},${node.position.y}, but its frame is a ${parent.mode}, so the position is ignored.`,
        fix: 'To place it there on top of the layout, add positioning: "free". To keep it in the flow, remove position.',
      });
    } else if (parent !== null && node.anchor && !isFreeLayer(node, parent)) {
      issues.push({
        rule: "ignored-position",
        severity: "warning",
        slideId: slide.id,
        nodeIds: [node.id],
        message: `${describe(node)} has an anchor, but its frame is a ${parent.mode} that places it, so the anchor is ignored.`,
        fix: 'To pin it to an edge of the frame, add positioning: "free" and a position. To keep it in the flow, remove anchor.',
      });
    } else if (parent !== null && node.constraints && !isFreeLayer(node, parent)) {
      issues.push({
        rule: "ignored-position",
        severity: "warning",
        slideId: slide.id,
        nodeIds: [node.id],
        message: `${describe(node)} has constraints, but its frame is a ${parent.mode} that places and sizes it, so they're ignored.`,
        fix: 'In a stack or grid, "fill" sizes follow the frame. For a layer that scales with its frame, add positioning: "free" and a position, or remove constraints.',
      });
    }
    if (
      node.kind === "frame" &&
      node.layout.mode === "absolute" &&
      node.layout.padding !== undefined
    ) {
      issues.push({
        rule: "ignored-padding",
        severity: "warning",
        slideId: slide.id,
        nodeIds: [node.id],
        message: `${describe(node)} is a free (absolute) frame with padding, but its children are placed from the frame's edges, so the padding does nothing.`,
        fix: "Remove the padding and add the inset to the children's positions, or make the frame a stack/grid if its children should be laid out inside the padding.",
      });
    }
    if (node.kind === "frame") for (const child of node.children) visit(child, node.layout);
  };
  visit(slide.root, null);
  return issues;
}

/** Free layers and everything inside them: placed by position, outside the slide's flow. */
function freeSubtrees(slide: Slide): Set<string> {
  const ids = new Set<string>();
  const visit = (node: Node, parent: Layout | null, inFree: boolean) => {
    const free = inFree || isFreeLayer(node, parent);
    if (free) ids.add(node.id);
    if (node.kind === "frame") for (const child of node.children) visit(child, node.layout, free);
  };
  visit(slide.root, null, false);
  return ids;
}

/** Every token reference must exist in the theme, or it silently renders with fallback styling. */
function tokenRules(slide: Slide, theme: Theme): LintIssue[] {
  const issues: LintIssue[] = [];
  const check = (value: unknown, owner: string, nodeIds: string[]) => {
    for (const ref of tokenRefsIn(value)) {
      if (resolveToken(theme, ref) !== undefined) continue;
      const parsed = parseTokenRef(ref);
      if (!parsed) continue;
      const names = Object.keys(themeGroup(theme, parsed.group));
      const valid = names.map((n) => `$${parsed.group}.${n}`);
      // Match on the name alone: the shared "$group." prefix would make far-off names look close.
      const close = suggest(parsed.name, names).map((n) => `$${parsed.group}.${n}`);
      issues.push({
        rule: "unknown-token",
        severity: "error",
        slideId: slide.id,
        nodeIds,
        message: `${owner} uses "${ref}", which the theme "${theme.name}" doesn't define.`,
        fix: close.length
          ? `Did you mean ${close.map((c) => `"${c}"`).join(" or ")}?`
          : `Use one of: ${valid.map((v) => `"${v}"`).join(", ")}.`,
      });
    }
  };
  check(slide.background, `Slide "${slide.id}" background`, []);
  for (const { node } of visibleNodes(slide)) {
    const fields = node.kind === "frame" ? { layout: node.layout, style: node.style } : node.props;
    check(fields, describe(node), [node.id]);
  }
  return issues;
}

/**
 * Token references (`"$group.name"`) anywhere inside a JSON value. A color at an opacity
 * (`"$color.primary/30"`) counts as its token, so a misspelled one is caught too.
 */
function tokenRefsIn(value: unknown, into = new Set<string>()): Set<string> {
  if (typeof value === "string") {
    const ref = parseColorToken(value)?.token ?? (parseTokenRef(value) ? value : null);
    if (ref) into.add(ref);
  } else if (Array.isArray(value)) {
    for (const item of value) tokenRefsIn(item, into);
  } else if (value !== null && typeof value === "object") {
    for (const item of Object.values(value)) tokenRefsIn(item, into);
  }
  return into;
}

const THEME_KEYS: Record<string, keyof Theme> = {
  color: "colors",
  font: "fonts",
  text: "text",
  space: "space",
  radius: "radius",
  shadow: "shadow",
};

function themeGroup(theme: Theme, group: string): Record<string, unknown> {
  const key = THEME_KEYS[group];
  return key ? (theme[key] as Record<string, unknown>) : {};
}

// ── Visual rules (need measurements) ──────────────────────────────────────────────────

/**
 * Layout balance (info only: a design call, but agents that skip previews can't see it).
 * What counts as content: elements, and frames that draw something (a filled or stroked
 * card is content even where its text ends early). Not counted: frames that only arrange
 * (a "fill" frame spans the slide even when its content doesn't), a painted backdrop as tall
 * as the slide, and small free layers (a page number in a corner doesn't fill an empty
 * half). Big free layers, like a diagram's boxes in a Free frame, count.
 */
function balanceRules(slide: Slide, m: SlideMeasurement | undefined): LintIssue[] {
  if (!m) return [];
  const free = freeSubtrees(slide);
  const height = m.stage.height;
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const { node } of visibleNodes(slide)) {
    const bounds = m.nodes[node.id]?.bounds;
    if (!bounds || bounds.height <= 0) continue;
    if (node.kind === "frame") {
      if (node.id === slide.root.id || !paints(node.style)) continue;
      if (bounds.height >= height * LINT_LIMITS.backdropShare) continue;
    }
    if (free.has(node.id) && bounds.height < height * LINT_LIMITS.smallFreeShare) continue;
    top = Math.min(top, bounds.y);
    bottom = Math.max(bottom, bounds.y + bounds.height);
  }
  if (!Number.isFinite(top)) return [];
  const below = (height - bottom) / height;
  const above = top / height;
  const band = Math.max(above, below);
  // A frame that fills the slide's column (a layout's content slot, s3-content) holds the
  // content, from its top: space under a short list there is the usual look.
  const filler = slide.root.children.find(
    (c) => c.kind === "frame" && !c.hidden && c.height === "fill",
  );
  if (band <= (filler ? LINT_LIMITS.emptyBandInArea : LINT_LIMITS.emptyBand)) return [];
  // Equal space above and below is a centred slide (a title slide), not content at one edge.
  if (Math.abs(above - below) < LINT_LIMITS.balancedBands) return [];
  const where = below >= above ? "bottom" : "top";
  const ignore = "It's only a hint: leave it if the space is meant to be there.";
  return [
    {
      rule: "empty-space",
      severity: "info",
      slideId: slide.id,
      nodeIds: [filler?.id ?? slide.root.id],
      message: `The ${where} ${Math.round(band * 100)}% of slide "${slide.id}" is empty.`,
      fix: filler
        ? `The content is in "${filler.id}", which fills the slide under the title, and it's nearly empty: add points or a visual, use "$text.lead" for the text, or use a layout made for one line (Big number, Quote, Section header). Don't center it there: content floating mid-slide under a top title looks unfinished. ${ignore} Check with render_preview.`
        : `Center the content (justify: "center" on the slide), let cards grow (height: "fill"), use larger styles, or add a visual. ${ignore} Check with render_preview.`,
    },
  ];
}

/** A frame that draws something: a fill, a stroke or a shadow. */
function paints(style: FrameStyle | undefined): boolean {
  return Boolean(style && (style.fill !== undefined || style.stroke || style.shadow));
}

function visualRules(slide: Slide, m: SlideMeasurement | undefined): LintIssue[] {
  if (!m) return [];
  const issues: LintIssue[] = [];
  const issue = (i: Omit<LintIssue, "slideId">) => issues.push({ slideId: slide.id, ...i });
  const tol = LINT_LIMITS.tolerance;
  const scale = 1920 / m.stage.width; // compare font sizes as if on a 1920-wide stage
  const free = freeSubtrees(slide);
  const visible = visibleNodes(slide);
  const measured = visible.flatMap((v) => {
    const nm = m.nodes[v.node.id];
    return nm ? [{ ...v, m: nm }] : [];
  });

  // Overflow. Report the innermost node that overflows: if a text box overflows, the frames
  // around it often do too, and those reports would just be noise.
  const overflowing = measured.filter(
    (x) => (x.m.overflow?.x ?? 0) > tol || (x.m.overflow?.y ?? 0) > tol,
  );
  const hasOverflowingDescendant = new Set(overflowing.flatMap((x) => x.ancestors));
  for (const { node, m: nm } of overflowing) {
    if (hasOverflowingDescendant.has(node.id)) continue;
    const { x, y } = nm.overflow ?? { x: 0, y: 0 };
    const amount = y > tol ? `${Math.ceil(y)}px too tall` : `${Math.ceil(x)}px too wide`;
    if (node.id === slide.root.id) {
      issue({
        rule: "overflow",
        severity: "error",
        nodeIds: [node.id],
        message: `Slide "${slide.id}" content doesn't fit: it's ${amount} for the slide.`,
        fix: "Shorten or remove content, use smaller text styles, reduce gaps/padding, or split the slide.",
      });
    } else if (node.kind === "element") {
      issue({
        rule: "overflow",
        severity: "error",
        nodeIds: [node.id],
        message: `${describe(node)} content is ${amount} for its box.`,
        fix: 'Let it size to its content (height: "hug"), give it more room, shorten the text, or use a smaller style.',
      });
    } else {
      issue({
        rule: "overflow",
        severity: "error",
        nodeIds: [node.id],
        message: `${describe(node)}: its children are ${amount} for it.`,
        fix: 'Use height/width "hug" on the frame, reduce its gap/padding, or remove/shorten children.',
      });
    }
  }

  const elements = measured.filter((x) => isElement(x.node)) as Array<
    Visible & { node: ElementNode; m: NodeMeasurement }
  >;
  const stage: Rect = { x: 0, y: 0, width: m.stage.width, height: m.stage.height };

  // Off the slide: elements, and frames that draw something (a box in a diagram). Once a
  // box is reported, what's inside it isn't reported again.
  const offCanvas = new Set<string>();
  const drawn = measured.filter(
    (x) =>
      isElement(x.node) ||
      (x.node.kind === "frame" && x.node.id !== slide.root.id && paints(x.node.style)),
  );
  for (const { node, ancestors, m: nm } of drawn) {
    const b = nm.bounds;
    if (b.width <= 0 || b.height <= 0) {
      // No area: not "outside the slide", just nothing to see (a line laid out 0 px tall).
      if (isGraphic(node)) {
        const flat =
          b.width <= 0 && b.height <= 0 ? "wide or tall" : b.height <= 0 ? "tall" : "wide";
        issue({
          rule: "draws-nothing",
          severity: "warning",
          nodeIds: [node.id],
          message: `${describe(node)} is 0 px ${flat}, so it draws nothing.`,
          fix:
            node.kind === "element" && node.type === "line"
              ? 'Give it a size both ways: a line runs through its box (from and to are fractions of it), so a horizontal one needs a little height, like 24 ("hug" gives it none).'
              : `Give it a ${flat === "tall" ? "height" : flat === "wide" ? "width" : "width and height"} in pixels or "fill" ("hug" gives a drawing no size: it has no content to hug).`,
        });
      }
      continue;
    }
    if (ancestors.some((id) => offCanvas.has(id))) continue;
    const before = issues.length;
    const inside = intersectionArea(b, stage);
    if (inside === 0) {
      issue({
        rule: "off-canvas",
        severity: "error",
        nodeIds: [node.id],
        message: `${describe(node)} is entirely outside the slide, so it's invisible.`,
        fix: "Move it inside the slide (position within the stage), or remove it.",
      });
    } else if (
      b.x < -tol ||
      b.y < -tol ||
      b.x + b.width > stage.width + tol ||
      b.y + b.height > stage.height + tol
    ) {
      issue({
        rule: "off-canvas",
        severity: "warning",
        nodeIds: [node.id],
        message: `${describe(node)} sticks out of the slide (bounds ${fmtRect(b)}, slide ${stage.width}×${stage.height}).`,
        fix: "Move or shrink it so it stays inside the slide, or put it in an auto-layout frame.",
      });
    } else if (node.kind === "element" && node.type === "line") {
      // A line's ends are fractions of its box, and may lie outside it: check where it draws.
      const ends = lineEnds(node, b);
      const outside = ends.filter(
        (e) => e.x < -tol || e.y < -tol || e.x > stage.width + tol || e.y > stage.height + tol,
      );
      if (outside.length > 0) {
        const where = outside.map((e) => `${Math.round(e.x)},${Math.round(e.y)}`);
        const [a, b] = ends as [Point, Point];
        const slide = `(slide ${stage.width}×${stage.height})`;
        const fix =
          '"from" and "to" are fractions of the line\'s box (0–1 stays inside it): bring them back between 0 and 1, and size the box to where the line should run.';
        if (outside.length === 2 && !segmentCrosses(a, b, stage)) {
          issue({
            rule: "off-canvas",
            severity: "error",
            nodeIds: [node.id],
            message: `${describe(node)} is drawn entirely off the slide, from ${where[0]} to ${where[1]} ${slide}, so it's invisible.`,
            fix,
          });
        } else if (outside.length === 2) {
          // Crossing the slide: it shows, but its ends (and any heads) are cut off.
          issue({
            rule: "off-canvas",
            severity: "warning",
            nodeIds: [node.id],
            message: `${describe(node)} crosses the slide, but both its ends lie past the slide's edges, at ${where[0]} and ${where[1]} ${slide}: only its middle part shows, and its ends (and any arrowheads) are cut off.`,
            fix: `If it should run edge to edge, give it the slide's width (or the frame's, "fill") with "from" and "to" at 0 and 1. Otherwise: ${fix}`,
          });
        } else {
          issue({
            rule: "off-canvas",
            severity: "warning",
            nodeIds: [node.id],
            message: `${describe(node)} runs off the slide: an end is drawn at ${where[0]} ${slide}.`,
            fix,
          });
        }
      }
    }
    if (issues.length > before) offCanvas.add(node.id);
  }

  // Overlap between content elements. Graphics are excluded: shapes are usually backgrounds
  // or decor, lines and arrows point at things, and icons sit on cards (D127).
  const content = elements.filter((x) => !isGraphic(x.node));
  for (let i = 0; i < content.length; i++) {
    for (let j = i + 1; j < content.length; j++) {
      const a = content[i];
      const b = content[j];
      if (!a || !b) continue;
      const overlap = intersectionArea(a.m.bounds, b.m.bounds);
      const smaller = Math.min(area(a.m.bounds), area(b.m.bounds));
      if (overlap > 100 && overlap > smaller * 0.05) {
        issue({
          rule: "overlap",
          severity: "warning",
          nodeIds: [a.node.id, b.node.id],
          message: `${describe(a.node)} and ${describe(b.node)} overlap (${Math.round((overlap / smaller) * 100)}% of the smaller one).`,
          fix:
            free.has(a.node.id) || free.has(b.node.id)
              ? "One of them is a free layer. If the other is text, it fills its frame's width by default: give it width: \"hug\" so it stops before the free layer. Otherwise move the free layer (position, anchor). Ignore if it's intentional (e.g. a badge over an image)."
              : "Put them in a stack/grid frame instead of absolute or free positions, or move one. Ignore if it's intentional (e.g. a caption over an image).",
        });
      }
    }
  }

  for (const { node, m: nm } of elements) {
    if (!nm.text?.length) continue;
    // Drawn over by another layer: that's the problem to report, not the contrast under it.
    const cover = nm.text.find((t) => t.coveredBy)?.coveredBy;
    if (cover) {
      issue({
        rule: "overlap",
        severity: "warning",
        nodeIds: [node.id, cover],
        message: `"${cover}" is drawn over ${describe(node)}, hiding part of it.`,
        fix: `Move one of them, or put "${cover}" before the text in its frame so it's drawn behind it (layer order decides what's in front).`,
      });
      continue;
    }
    const rated: { sample: TextSample; ratio: number; needed: number }[] = [];
    let smallest = Number.POSITIVE_INFINITY;
    for (const sample of nm.text) {
      const size = sample.fontSize * scale;
      smallest = Math.min(smallest, size);
      const fg = parseCssColor(sample.color);
      const bg = sample.background === null ? null : parseCssColor(sample.background);
      if (!fg || !bg) continue;
      const opaqueBg = flattenLayers([bg]);
      const ratio = contrastRatio(flattenLayers([fg, opaqueBg]), opaqueBg);
      const large =
        size >= LINT_LIMITS.largeFontSize ||
        (size >= LINT_LIMITS.largeBoldFontSize && sample.fontWeight >= 700);
      rated.push({ sample, ratio, needed: large ? 3 : 4.5 });
    }
    const failing = rated.filter((r) => r.ratio < r.needed);
    const worst = failing.reduce<(typeof failing)[number] | undefined>(
      (w, r) => (!w || r.ratio < w.ratio ? r : w),
      undefined,
    );
    // Off its shape: the text reads fine on the shape it sits on, and fails only where it's
    // on nothing (the slide, its frame). That's a label too long for its shape, not a color
    // to change, so say that (still low-contrast: the part outside is what can't be read).
    const shape = rated.find((r) => r.sample.on && r.ratio >= r.needed)?.sample.on;
    const offShape =
      shape !== undefined &&
      failing.every((r) => !r.sample.on) &&
      rated.every((r) => r.sample.on !== shape || r.ratio >= r.needed);
    if (worst && offShape) {
      const base = visible.find((v) => v.node.id === shape)?.node;
      const what = base ? describeLayer(base) : `"${shape}"`;
      issue({
        rule: "low-contrast",
        severity: worst.ratio < 2 ? "error" : "warning",
        nodeIds: [node.id, shape],
        ratio: worst.ratio,
        message: `${describeByContent(node)} runs off the ${what} it sits on: the part outside it has a contrast of ${worst.ratio.toFixed(2)}:1 against what's behind it there (needs ${worst.needed}:1).`,
        fix: `Keep the text inside the outline: shorten it, use a smaller text style, make "${shape}" bigger, or give the text a fixed width narrower than the shape so it wraps onto more lines. Check with render_preview.`,
      });
    } else if (worst) {
      issue({
        rule: "low-contrast",
        severity: worst.ratio < 2 ? "error" : "warning",
        nodeIds: [node.id],
        ratio: worst.ratio,
        message: `${describeByContent(node)} has a contrast of ${worst.ratio.toFixed(2)}:1 against what's behind it (needs ${worst.needed}:1).`,
        fix: worst.sample.gradient
          ? "A gradient behind it is too close to the text color where the text sits. Move the text to the part that contrasts, change that stop's color or opacity, or use a text color that contrasts with it."
          : 'Use "$color.text" or "$color.muted" on the slide background and "$color.surface" cards, "$color.on-primary" on "$color.primary" fills, or change the background.',
      });
    }
    if (smallest < LINT_LIMITS.minFontSize) {
      issue({
        rule: "small-text",
        severity: "warning",
        nodeIds: [node.id],
        message: `${describe(node)} has ${Math.round(smallest)}px text, too small to read when presented.`,
        fix: `Use "$text.caption" (${LINT_LIMITS.minFontSize}px) or a larger text style.`,
      });
    }
  }
  return issues;
}

// ── Faint graphics (D127 §14) ─────────────────────────────────────────────────────────

/** A paint's alpha, 0–1: a color's, a gradient's strongest stop's; an image counts as 1. */
function paintAlpha(theme: Theme, paint: unknown): number {
  if (typeof paint === "string") {
    if (paint === "transparent") return 0;
    const css = resolveColor(theme, paint);
    const rgba = css === undefined ? null : parseCssColor(css);
    return rgba ? rgba[3] : 1; // unreadable: not this rule's to judge
  }
  if (paint && typeof paint === "object" && Array.isArray((paint as { stops?: unknown }).stops)) {
    const stops = (paint as { stops: { color?: unknown }[] }).stops;
    return Math.max(0, ...stops.map((stop) => paintAlpha(theme, stop.color)));
  }
  return 1;
}

/** A graphic's paints by part, the plugins' defaults included (see `graphicPaints`). */
function paintsOf(node: ElementNode): { part: string; prop: string; paint: unknown }[] {
  const props = node.props;
  if (node.type === "line") {
    return [{ part: "color", prop: "color", paint: props.color ?? "$color.text" }];
  }
  const stroke = (props.stroke ?? undefined) as { color?: unknown; width?: unknown } | undefined;
  return [
    {
      part: "fill",
      prop: "fill",
      paint: props.fill ?? (node.type === "shape" ? "$color.primary" : "$color.text"),
    },
    ...(stroke && (typeof stroke.width !== "number" || stroke.width > 0)
      ? [{ part: "stroke", prop: "stroke.color", paint: stroke.color }]
      : []),
  ];
}

/**
 * A graphic drawn too faintly to see: its opacity (and its frames') times its strongest
 * paint's alpha under `LINT_LIMITS.faintStrength`. One at exactly 0 is the other
 * `draws-nothing` checks' (a /0 color, opacity 0). An animation that keyframes a paint to a
 * visible color brings it in, so it isn't flagged; opacity can't (motion multiplies it, and
 * stays at most 1).
 */
function faintGraphicRules(slide: Slide, theme: Theme): LintIssue[] {
  const issues: LintIssue[] = [];
  const opacityOf = new Map<string, number>();
  const visit = (node: Node, above: number) => {
    if (node.hidden) return;
    const own = above * (node.opacity ?? 1);
    opacityOf.set(node.id, own);
    if (node.kind === "frame") for (const child of node.children) visit(child, own);
  };
  visit(slide.root, 1);
  const pct = (v: number) => `${Number((v * 100).toPrecision(2))}%`;
  for (const { node } of visibleNodes(slide)) {
    if (node.kind !== "element" || !isGraphic(node)) continue;
    const opacity = opacityOf.get(node.id) ?? 1;
    const paints = paintsOf(node).map((p) => ({ ...p, alpha: paintAlpha(theme, p.paint) }));
    const alpha = Math.max(0, ...paints.map((p) => p.alpha));
    const strength = opacity * alpha;
    if (strength <= 0 || strength >= LINT_LIMITS.faintStrength) continue;
    // Brought in by an animation that keyframes one of its paints to a color that shows.
    const raised = (slide.animations ?? []).some(
      (a) =>
        a.target === node.id &&
        Object.entries(a.tracks ?? {}).some(
          ([key, frames]) =>
            paints.some((p) => key === `props.${p.prop}`) &&
            frames.some((f) => opacity * paintAlpha(theme, f.value) >= LINT_LIMITS.faintStrength),
        ),
    );
    if (raised) continue;
    const strongest = paints.reduce((a, b) => (b.alpha > a.alpha ? b : a));
    const written =
      typeof strongest.paint === "string" ? ` (${JSON.stringify(strongest.paint)})` : "";
    const parts = [
      opacity < 1 &&
        `opacity ${Number(opacity.toPrecision(2))}${(node.opacity ?? 1) === opacity ? "" : " (with its frames')"}`,
      alpha < 1 && `its ${strongest.part}${written} at ${pct(alpha)} alpha`,
    ].filter(Boolean);
    issues.push({
      rule: "draws-nothing",
      severity: "warning",
      slideId: slide.id,
      nodeIds: [node.id],
      message: `${describeLayer(node)} is too faint to see: ${parts.join(" and ")} draw it at ${pct(strength)} strength (under ${pct(LINT_LIMITS.faintStrength)}).`,
      fix:
        alpha < 1
          ? `For a faint glow or watermark, use 10–30%: "${strongest.prop}": "$color.text/20" (or opacity 0.2); otherwise give it a full color. Remove it if it isn't meant to show.`
          : 'For a faint glow or watermark, use an "opacity" of 0.1–0.3; otherwise 1. Remove it if it isn\'t meant to show.',
    });
  }
  return issues;
}

// ── Invisible graphics (D127 §13) ─────────────────────────────────────────────────────

/** Where probes go along a line, from its start (fractions of the way to its end). */
const LINE_PROBES = [0.1, 0.3, 0.5, 0.7, 0.9];
/**
 * Where probes go on a shape or a vector: its middle, a cross around it, and near its edge
 * all round (an ellipse at 90% of its box), so a disc drawn over a glow's dark centre but
 * cutting its bright ring shows. Points just past an outline (a star between its tips)
 * sample what's beside it, which is as good: what the shape must stand out from.
 */
const AREA_PROBES: readonly BoxPoint[] = [
  { x: 0.5, y: 0.5 },
  { x: 0.25, y: 0.5 },
  { x: 0.75, y: 0.5 },
  { x: 0.5, y: 0.25 },
  { x: 0.5, y: 0.75 },
  ...Array.from({ length: 8 }, (_, i) => {
    const angle = (i * Math.PI) / 4;
    const round = (v: number) => Math.round(v * 1000) / 1000;
    return { x: round(0.5 + 0.45 * Math.cos(angle)), y: round(0.5 + 0.45 * Math.sin(angle)) };
  }),
];

/** A busy slide's shapes get its middle and four points near its edge, not all 13. */
const FEW_AREA_PROBES: readonly BoxPoint[] = [
  { x: 0.5, y: 0.5 },
  { x: 0.95, y: 0.5 },
  { x: 0.5, y: 0.95 },
  { x: 0.05, y: 0.5 },
  { x: 0.5, y: 0.05 },
];

/** Graphics on a slide past which each shape gets `FEW_AREA_PROBES` (measuring stays fast). */
export const MANY_GRAPHICS = 40;

/**
 * Points (fractions of its box) where a graphic paints, for the renderer to sample what's
 * behind: along a line from its start to its end, and on a shape or vector its middle, a
 * cross around it and points near its edge (`few`: the middle and four near the edge, for
 * a slide with more than `MANY_GRAPHICS`). Null for anything else. Lint `invisible-graphic`
 * compares the graphic's paint with those colors.
 */
export function graphicProbes(node: Node, few = false): BoxPoint[] | null {
  if (node.kind !== "element" || !isGraphic(node)) return null;
  if (node.type !== "line") return [...(few ? FEW_AREA_PROBES : AREA_PROBES)];
  const end = (v: unknown, fallback: BoxPoint): BoxPoint => {
    const p = (v ?? {}) as { x?: unknown; y?: unknown };
    return {
      x: typeof p.x === "number" ? p.x : fallback.x,
      y: typeof p.y === "number" ? p.y : fallback.y,
    };
  };
  const from = end(node.props.from, { x: 0, y: 0.5 });
  const to = end(node.props.to, { x: 1, y: 0.5 });
  return LINE_PROBES.map((t) => ({
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
  }));
}

/**
 * What a graphic paints with, by part, the plugins' defaults included (a line is
 * "$color.text", a shape's fill "$color.primary", a vector's "$color.text"; plugins/shape,
 * plugins/vector). Paints that draw nothing (transparent, at /0) are left out:
 * `draws-nothing` covers them. A gradient gives one paint per stop (it blends in only when
 * every stop does). Null when a paint can't be judged as colors (an image) or isn't one the
 * theme has.
 */
function graphicPaints(
  node: ElementNode,
  theme: Theme,
): { part: string; prop: string; written: string; rgba: Rgba }[] | null {
  const props = node.props;
  const stroke = (props.stroke ?? undefined) as { color?: unknown; width?: unknown } | undefined;
  const raw: [part: string, prop: string, value: unknown][] =
    node.type === "line"
      ? [["color", "color", props.color ?? "$color.text"]]
      : [
          [
            "fill",
            "fill",
            props.fill ?? (node.type === "shape" ? "$color.primary" : "$color.text"),
          ],
          ...(stroke && (typeof stroke.width !== "number" || stroke.width > 0)
            ? [["stroke", "stroke.color", stroke.color] as [string, string, unknown]]
            : []),
        ];
  const paints: { part: string; prop: string; written: string; rgba: Rgba }[] = [];
  for (const [part, prop, value] of raw) {
    // A gradient is judged stop by stop: invisible only when every stop is (D127 §14).
    const stops = gradientStops(value);
    if (stops) {
      for (const stop of stops) {
        const css = typeof stop === "string" ? resolveColor(theme, stop) : undefined;
        const rgba = css === undefined ? null : parseCssColor(css);
        if (!rgba) return null;
        if (rgba[3] === 0) continue;
        paints.push({ part: `${part} gradient`, prop, written: stop as string, rgba });
      }
      continue;
    }
    if (typeof value !== "string") return null; // an image
    const css = resolveColor(theme, value);
    const rgba = css === undefined ? null : parseCssColor(css);
    if (!rgba) return null;
    if (rgba[3] === 0) continue;
    paints.push({ part, prop, written: value, rgba });
  }
  return paints;
}

/** A gradient paint's stop colors, or null for any other paint. */
function gradientStops(paint: unknown): unknown[] | null {
  if (!paint || typeof paint !== "object") return null;
  const { type, stops } = paint as { type?: unknown; stops?: unknown };
  if (typeof type !== "string" || !type.endsWith("-gradient") || !Array.isArray(stops)) return null;
  return stops.map((s) => (s as { color?: unknown })?.color);
}

/** A paint at full strength: its own alpha left out. */
const opaque = (c: Rgba): Rgba => [c[0], c[1], c[2], 1];

/** Colors alike in lightness and in each channel: one can't be told from the other. */
function alike(a: Rgba, b: Rgba): boolean {
  const channels = [0, 1, 2].every(
    (i) => Math.abs((a[i] ?? 0) - (b[i] ?? 0)) <= LINT_LIMITS.invisibleChannels,
  );
  return channels && contrastRatio(opaque(a), opaque(b)) < LINT_LIMITS.invisibleContrast;
}

/** The theme color a color is (`$color.background`), to say what's behind in its terms. */
function themeColorName(theme: Theme, color: Rgba): string | undefined {
  for (const [name, value] of Object.entries(theme.colors)) {
    const c = parseCssColor(value);
    if (
      c &&
      c[3] === 1 &&
      [0, 1, 2].every((i) => Math.round(c[i] ?? 0) === Math.round(color[i] ?? 0))
    ) {
      return `$color.${name}`;
    }
  }
  return undefined;
}

/**
 * A graphic that can't be seen against what's painted behind it: every paint it has (a
 * line's color; a shape's or vector's fill and stroke; every stop of a gradient) is alike
 * the color behind it at every probe point (`graphicProbes`), all of them flat colors (what's
 * behind; the graphic's own gradient is judged by its stops). A paint is judged at full
 * strength, its own
 * opacity and the layer's left out: a faint glow is a look, but a color that matches the
 * background stays invisible at any opacity. A fill with a stroke that shows isn't flagged:
 * the outline shows the shape.
 */
function invisibleGraphicRules(
  slide: Slide,
  theme: Theme,
  m: SlideMeasurement | undefined,
): LintIssue[] {
  if (!m) return [];
  const issues: LintIssue[] = [];
  for (const { node } of visibleNodes(slide)) {
    if (node.kind !== "element" || !isGraphic(node)) continue;
    // Every point must be known: one gradient, image or cover behind it, and what shows
    // there can't be judged simply, so the graphic isn't (a white hub on a sky gradient read
    // as invisible from the one point that fell on the white tower).
    const sampled = m.nodes[node.id]?.behind ?? [];
    const behind = sampled.flatMap((c) => {
      const rgba = c === null ? null : parseCssColor(c);
      return rgba ? [rgba] : [];
    });
    if (behind.length === 0 || behind.length < sampled.length) continue;
    const paints = graphicPaints(node, theme);
    if (!paints || paints.length === 0) continue;
    if (!paints.every((p) => behind.every((b) => alike(p.rgba, b)))) continue;
    const [back] = behind as [Rgba];
    const backName = themeColorName(theme, back);
    const backText =
      backName ??
      `#${[0, 1, 2]
        .map((i) =>
          Math.round(back[i] ?? 0)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")}`;
    const ratio = Math.max(
      ...paints.flatMap((p) => behind.map((b) => contrastRatio(opaque(p.rgba), b))),
    );
    // A gradient's stops in one: "its fill gradient ("$color.background", "#0b0d12")".
    const byPart = new Map<string, string[]>();
    for (const p of paints) {
      const written = byPart.get(p.part) ?? [];
      if (!written.includes(JSON.stringify(p.written))) written.push(JSON.stringify(p.written));
      byPart.set(p.part, written);
    }
    const what = [...byPart].map(([part, w]) => `its ${part} (${w.join(", ")})`).join(" and ");
    // Colors that stand out from what's behind it, from the theme's own.
    const standOut = ["$color.text", "$color.primary", "$color.accent", "$color.on-primary"].filter(
      (token) => {
        const css = resolveColor(theme, token);
        const c = css === undefined ? null : parseCssColor(css);
        return c !== null && c[3] === 1 && contrastRatio(c, back) >= 3;
      },
    );
    const props = [...new Set(paints.map((p) => `"${p.prop}"`))].join(" or ");
    issues.push({
      rule: "invisible-graphic",
      severity: "warning",
      slideId: slide.id,
      nodeIds: [node.id],
      ratio,
      message: `${describeLayer(node)} can't be seen: ${what} ${byPart.size === 1 ? "is" : "are"} the same as what's behind it (${backText}), a contrast of ${ratio.toFixed(2)}:1.`,
      fix: `Give it a color that stands out from ${backText} behind it (${props}), e.g. ${(standOut.length > 0 ? standOut.slice(0, 2) : ["$color.text"]).map((t) => `"${t}"`).join(" or ")}.`,
    });
  }
  return issues;
}

// ── Lines through text (D127 §14) ─────────────────────────────────────────────────────

/**
 * The most of a line's drawn segment (stage pixels) that may lie inside a text's glyph boxes
 * before it counts as through the letters: a callout whose end touches or pokes into its label
 * isn't. Also capped at half the text's line height, so a rule crossing small text is caught.
 */
const MAX_TOUCH = 16;
/**
 * Share of a text line's box height trimmed off its top and bottom before a line counts as
 * through its letters: a line's box spans the font's ascent and descent, taller than the
 * glyphs, and a rule grazing the descenders reads as underlining, not striking.
 */
const GLYPH_INSET = 0.2;

/**
 * A line drawn across a text's letters: the part of its drawn segment inside the text's glyph
 * boxes (`textLines`, trimmed by `GLYPH_INSET`) is more than a touch (`MAX_TOUCH`, or half the
 * text's line height when that's smaller). That catches a strike-through that starts at the
 * label's edge and a callout that ends well inside it, and leaves a callout that stops at its
 * label alone. Rotated lines or text (their own, or an ancestor's) are skipped: the measured
 * boxes are the rotated shape's bounds, not its glyphs, so the geometry here would be wrong.
 * Graphics don't count for overlap (D127 §10), so a connector through a
 * label had no lint. A line hidden where it crosses (a solid layer painted between the two,
 * like the card under a label) can't be told from here and is still reported: that's rare,
 * and moving the line is the fix either way.
 */
function lineCrossesTextRules(slide: Slide, m: SlideMeasurement | undefined): LintIssue[] {
  if (!m) return [];
  const issues: LintIssue[] = [];
  const visible = visibleNodes(slide).map((v) => v.node);
  const texts = visible.filter(
    (n): n is ElementNode => isElement(n) && !isGraphic(n) && Boolean(m.nodes[n.id]?.textLines),
  );
  if (texts.length === 0) return [];
  const turned = turnedIds(slide);
  // Each text's lines' union box, once: a line that misses it can't cross any glyph, and
  // most lines × texts pairs on a busy slide are far apart.
  const boxes = new Map<string, Rect>();
  for (const text of texts) {
    const lines = m.nodes[text.id]?.textLines ?? [];
    const x0 = Math.min(...lines.map((r) => r.x));
    const y0 = Math.min(...lines.map((r) => r.y));
    const x1 = Math.max(...lines.map((r) => r.x + r.width));
    const y1 = Math.max(...lines.map((r) => r.y + r.height));
    if (lines.length > 0) boxes.set(text.id, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  }
  for (const node of visible) {
    if (node.kind !== "element" || node.type !== "line" || turned.has(node.id)) continue;
    const b = m.nodes[node.id]?.bounds;
    if (!b || (b.width <= 0 && b.height <= 0)) continue;
    const [a, z] = lineEnds(node, b);
    const lx0 = Math.min(a.x, z.x);
    const lx1 = Math.max(a.x, z.x);
    const ly0 = Math.min(a.y, z.y);
    const ly1 = Math.max(a.y, z.y);
    for (const text of texts) {
      const tm = m.nodes[text.id];
      if (!tm?.textLines || turned.has(text.id)) continue;
      const box = boxes.get(text.id);
      if (!box) continue;
      if (lx1 < box.x || lx0 > box.x + box.width || ly1 < box.y || ly0 > box.y + box.height) {
        continue;
      }
      // By the text's glyphs, not its box, which may run far past them (a label 680 px
      // wide holding 400 px of words): the length of the segment inside each line's glyph box.
      let inGlyphs = 0;
      let lineHeight = 0;
      for (const r of tm.textLines) {
        const inset = r.height * GLYPH_INSET;
        const glyphs = { x: r.x, y: r.y + inset, width: r.width, height: r.height - 2 * inset };
        lineHeight = Math.max(lineHeight, r.height);
        if (glyphs.width > 0 && glyphs.height > 0) inGlyphs += lengthInside(a, z, glyphs);
      }
      if (inGlyphs <= Math.min(MAX_TOUCH, lineHeight * 0.5)) continue;
      const words = textOf(text) ?? "";
      const quote = words.length > 40 ? `${words.slice(0, 37)}…` : words;
      issues.push({
        rule: "line-crosses-text",
        severity: "warning",
        slideId: slide.id,
        nodeIds: [node.id, text.id],
        message: `${describe(node)} is drawn through the letters of ${describe(text)}${quote ? ` ("${quote}")` : ""}.`,
        fix: `Move the line or the text so the line passes beside it, or end the line at the text's edge (a callout ends just before its label). Lines don't move out of the way of text: "from" and "to" are fractions of the line's box.`,
      });
    }
  }
  return issues;
}

/** Where a line is drawn from and to, in stage pixels: `from` and `to` are fractions of its box. */
function lineEnds(node: ElementNode, b: Rect): [Point, Point] {
  const end = (p: unknown, fallback: Point): Point => {
    const q = (p ?? fallback) as { x?: unknown; y?: unknown };
    const fx = typeof q.x === "number" ? q.x : fallback.x;
    const fy = typeof q.y === "number" ? q.y : fallback.y;
    return { x: b.x + fx * b.width, y: b.y + fy * b.height };
  };
  return [end(node.props.from, { x: 0, y: 0.5 }), end(node.props.to, { x: 1, y: 0.5 })];
}

// ── Layers outside their frame (D132) ─────────────────────────────────────────────────

/** Most a layer's free layers may spill, as a share of the frame's own area (D132 §11). */
const OUTSIDE_FRAME_SHARE = 0.5;

/**
 * A fixed-size frame that doesn't clip, with free layers spilling well out of it (D132 §11):
 * what a frame resized (or a component copy given another size) leaves when its layers stay
 * put. "Well out" is measured as the parts of its layers outside the frame adding up to at
 * least half the frame's own area, one of them reaching more than 24 px (of a 1920-wide
 * stage) past an edge. Only the axes the frame fixes in pixels count. Left out as deliberate
 * design: lines and text (callouts and labels start past a card's edge), a layer covering the
 * whole frame (an oversized background), layers with `depth` or in a frame with `perspective`
 * (their drawn box is projected), and turned frames (their boxes aren't axis-aligned). A
 * blob bleeding off a corner spills far less than half a card.
 */
function outsideFrameRules(slide: Slide, m: SlideMeasurement | undefined): LintIssue[] {
  if (!m) return [];
  const issues: LintIssue[] = [];
  const turned = turnedIds(slide);
  const minimum = (24 * m.stage.width) / 1920;
  const tol = LINT_LIMITS.tolerance;
  for (const { node } of visibleNodes(slide)) {
    if (node.kind !== "frame" || node.id === slide.root.id || node.style?.clip) continue;
    if (turned.has(node.id) || node.perspective) continue;
    const fixedW = typeof node.width === "number";
    const fixedH = typeof node.height === "number";
    const box = m.nodes[node.id]?.bounds;
    if ((!fixedW && !fixedH) || !box || box.width <= 0 || box.height <= 0) continue;
    // The frame as a clip on the axes it fixes; unbounded on the others.
    const far = 1e9;
    const clip: Rect = {
      x: fixedW ? box.x : -far,
      y: fixedH ? box.y : -far,
      width: fixedW ? box.width : 2 * far,
      height: fixedH ? box.height : 2 * far,
    };
    const covers = (b: Rect) =>
      (!fixedW || (b.x <= box.x + tol && b.x + b.width >= box.x + box.width - tol)) &&
      (!fixedH || (b.y <= box.y + tol && b.y + b.height >= box.y + box.height - tol));
    const layers = node.children.flatMap((child) => {
      if (child.hidden || !isFreeLayer(child, node.layout) || child.depth) return [];
      if (child.kind === "element" && (child.type === "line" || child.type === "text")) return [];
      const b = m.nodes[child.id]?.bounds;
      if (!b || b.width <= 0 || b.height <= 0 || covers(b)) return [];
      const outside = area(b) - intersectionArea(b, clip);
      return outside > 0 ? [{ child, b, outside }] : [];
    });
    const spill = layers.reduce((sum, l) => sum + l.outside, 0);
    if (spill < OUTSIDE_FRAME_SHARE * area(box)) continue;
    const past = (b: Rect) => ({
      left: fixedW ? box.x - b.x : 0,
      right: fixedW ? b.x + b.width - (box.x + box.width) : 0,
      top: fixedH ? box.y - b.y : 0,
      bottom: fixedH ? b.y + b.height - (box.y + box.height) : 0,
    });
    // How far the farthest layer reaches past each edge.
    const edges = { left: 0, right: 0, top: 0, bottom: 0 };
    for (const { b } of layers) {
      const p = past(b);
      for (const k of Object.keys(edges) as (keyof typeof edges)[]) {
        edges[k] = Math.max(edges[k], p[k]);
      }
    }
    const where = (Object.keys(edges) as (keyof typeof edges)[])
      .filter((k) => edges[k] > minimum)
      .map((k) => `${Math.round(edges[k])} px past its ${k} edge`);
    if (where.length === 0) continue;
    const out = [...layers].sort((a, b) => b.outside - a.outside);
    const all = layers.map(({ b }) => b);
    const x0 = Math.min(box.x, ...all.map((b) => b.x));
    const y0 = Math.min(box.y, ...all.map((b) => b.y));
    const x1 = Math.max(box.x + box.width, ...all.map((b) => b.x + b.width));
    const y1 = Math.max(box.y + box.height, ...all.map((b) => b.y + b.height));
    const names = out.slice(0, 3).map(({ child }) => `"${child.id}"`);
    const more = out.length > 3 ? ` and ${out.length - 3} more` : "";
    const scaled = out.every(({ child }) => child.constraints);
    const fitted = `${Math.round(x1 - x0)}×${Math.round(y1 - y0)}`;
    issues.push({
      rule: "outside-frame",
      severity: "warning",
      slideId: slide.id,
      nodeIds: [node.id, ...out.map(({ child }) => child.id)],
      message: `${describe(node)} is ${Math.round(box.width)}×${Math.round(box.height)}, but its layer${out.length === 1 ? "" : "s"} ${names.join(", ")}${more} spill out of it, reaching ${where.join(" and ")} (it doesn't clip): more of them is outside it than half its own area.`,
      fix: scaled
        ? `Size the frame to its layers (${fitted}). Its layers have constraints, so a new size moves them with it: set the size they were drawn for, then the one you want. If the bleed is meant, ignore this.`
        : `If the frame was resized (or a component copy given another size) and its layers should follow: put its old size back, give the layers "constraints": { "x": "scale", "y": "scale" } (or "stretch" for one that spans it), then set the new size: they're re-placed with it. Otherwise size the frame to its layers (${fitted}). If the bleed is meant, ignore this.`,
    });
  }
  return issues;
}

/** IDs of layers that are rotated, or sit in a frame that is (their boxes aren't axis-aligned). */
function turnedIds(slide: Slide): Set<string> {
  const out = new Set<string>();
  const visit = (node: Node, turned: boolean) => {
    const here = turned || (node.rotation !== undefined && node.rotation % 360 !== 0);
    if (here) out.add(node.id);
    if (node.kind === "frame") for (const child of node.children) visit(child, here);
  };
  visit(slide.root, false);
  return out;
}

/** A layer as people name it: a shape by its kind ("star "lamp-star""). */
function describeLayer(node: Node): string {
  if (node.kind === "element" && node.type === "shape" && typeof node.props.shape === "string") {
    const label = `${node.props.shape} "${node.id}"`;
    return node.name ? `${label} (${node.name})` : label;
  }
  return describe(node);
}

type Point = { x: number; y: number };

/** Whether the segment a–b passes through the rect (Liang–Barsky clipping). */
function segmentCrosses(a: Point, b: Point, r: Rect): boolean {
  return clipSegment(a, b, r) !== null;
}

/** How much of the segment a–b (in pixels) lies inside the rect. */
function lengthInside(a: Point, b: Point, r: Rect): number {
  const t = clipSegment(a, b, r);
  return t ? (t[1] - t[0]) * Math.hypot(b.x - a.x, b.y - a.y) : 0;
}

/** The part of the segment a–b inside the rect as [t0, t1] (0 = a, 1 = b), or null. */
function clipSegment(a: Point, b: Point, r: Rect): [number, number] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const edges: [number, number][] = [
    [-dx, a.x - r.x],
    [dx, r.x + r.width - a.x],
    [-dy, a.y - r.y],
    [dy, r.y + r.height - a.y],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

function area(r: Rect): number {
  return Math.max(0, r.width) * Math.max(0, r.height);
}

function intersectionArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

const fmtRect = (r: Rect) =>
  `x ${Math.round(r.x)}, y ${Math.round(r.y)}, ${Math.round(r.width)}×${Math.round(r.height)}`;
