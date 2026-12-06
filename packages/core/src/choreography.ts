/**
 * Choreography from intent (D104 §3, D111 §7, D121): "Animate this slide". A rule-based
 * engine, no AI, that turns a small intent (how it's paced, what to punch) into ordinary,
 * editable animations, from each layer's role on the slide, reading order, the slide's
 * motion level and the theme's `$motion` tokens. The editor's button and MCP call the same
 * function, so a person (one click) and an agent (one call) get the same slide (golden
 * rule 1). Pure: the same slide and intent give the same animations, IDs aside.
 *
 * How it reads a slide:
 * 1. **Units, in reading order.** Each layer that would animate on its own: a text, an
 *    image, a shape, a card (a frame with a fill, stroke or shadow, animated whole), or a
 *    list (a stack or grid of two or more alike children, played one by one). Plain frames
 *    are see-through: their children are the units.
 * 2. **Roles.** `title` (the first display/h1 heading, else the first h2), `number` (a
 *    short, large text that's mostly a figure: "42%", "$4.2M"), `body` (other text),
 *    `visual` (images, and plugin elements like charts), `accent` (shapes: icons,
 *    dividers) and `backdrop` (a free layer covering most of the slide). A card or list
 *    takes the strongest role inside it.
 * 3. **The level decides how much moves** (`MOTION_LEVEL_SCALES`): its reach picks the
 *    roles that animate (calm: the title and the main point only), its effects-per-layer
 *    cap bounds entrance + emphasis + loop, and its ambient reach picks what keeps moving.
 * 4. **The intent decides when:** `auto` plays everything as the slide appears, cascading;
 *    `build` brings the title in with the slide, then one point per click (lists one item
 *    per click); `focus` brings everything in, then punches the main point on a click.
 *    `emphasize` names the layers to punch (else the main point: a number, a visual, or
 *    the first body text).
 *
 * Effects are the built-in effect presets by name (the effects and text plugins). When the
 * caller says one isn't installed, a plain fade stands in, so the result always applies.
 */
import { createId } from "./ids.js";
import { parentOf } from "./layout-motion.js";
import { MOTION_LEVEL_SCALES, slideMotionLevel } from "./motion-tokens.js";
import type { Op } from "./ops/schema.js";
import type { Animation } from "./schema/animation.js";
import type { Deck, Slide } from "./schema/deck.js";
import type { MotionLevel, Time } from "./schema/motion.js";
import { type ElementNode, type FrameNode, isFreeLayer, type Node } from "./schema/node.js";
import { toPlainText } from "./schema/rich-text.js";
import { morphPartners } from "./transition.js";
import { walkNodes } from "./tree.js";
import { isGraphic } from "./vector/graphics.js";

type StaggerFrom = NonNullable<NonNullable<Animation["stagger"]>["from"]>;

// ── Intent ────────────────────────────────────────────────────────────────────────────

export const CHOREOGRAPHY_PACINGS = ["auto", "build", "focus"] as const;
export type ChoreographyPacing = (typeof CHOREOGRAPHY_PACINGS)[number];

export interface ChoreographyIntent {
  /** Default `auto`. */
  pacing?: ChoreographyPacing;
  /** Layers to punch (an emphasis after they enter, or their own click). */
  emphasize?: readonly string[];
}

export interface ChoreographyOptions {
  /** Whether an effect is installed; effects that aren't fall back to a plain fade. */
  hasEffect?: (name: string) => boolean;
  /** New animation IDs (default: `createId("an")`); tests pass a counter. */
  newId?: () => string;
}

export interface Choreography {
  /** The slide's new animations, in play order: they replace its current ones. */
  animations: Animation[];
  level: MotionLevel;
  /** How many layers move (a list counts its items). */
  moving: number;
  /** Plain notes for people and agents: what was left still, and why. */
  notes: string[];
}

// ── Roles and units ───────────────────────────────────────────────────────────────────

export type LayerRole = "title" | "number" | "body" | "visual" | "accent" | "backdrop";

/** Strongest first: a card or list takes the strongest role inside it. */
const ROLE_STRENGTH: readonly LayerRole[] = [
  "title",
  "number",
  "visual",
  "body",
  "accent",
  "backdrop",
];
const stronger = (a: LayerRole, b: LayerRole) =>
  ROLE_STRENGTH.indexOf(a) <= ROLE_STRENGTH.indexOf(b) ? a : b;

/** Something the engine animates as one: a layer, or a list played one by one. */
export interface ChoreographyUnit {
  /**
   * A kicker above the title (or the big number) or a subtitle under it: plays as part of
   * the heading, with it (D126).
   */
  companion?: boolean;
  /** A drawing (a free-form frame of shapes): its parts cascade in, but it's one point. */
  drawing?: boolean;
  node: Node;
  role: LayerRole;
  /** A list's items in reading order (the frame staggers them); absent for one layer. */
  items?: Node[];
}

const HEADINGS = new Set(["display", "h1"]);
const LARGE = new Set(["display", "h1", "h2", "h3", "lead"]);
/**
 * A figure: digits with at most a few symbols or one unit word around them ("42%",
 * "$4.2M", "3×", "12k users", "70 cherries", "1,200 °C"). A year with a word ("2026 roadmap") is a
 * heading, not a figure: counting a year up from 0 looks broken.
 */
const FIGURE = /^[^\p{L}\d]{0,3}[\d.,]+\s?[\p{L}%×x+°]{0,12}$/u;
const YEAR_HEADING = /^(?:19|20)\d\d\s+\p{L}/u;
const STEP_NUMBER = /^\s*\d[.)]?\s*$/;

/** A figure, not a year heading or a step's lone digit. */
const isFigure = (text: string) =>
  FIGURE.test(text) && !YEAR_HEADING.test(text) && !STEP_NUMBER.test(text);

/** A text layer that reads as a figure, in any style. */
const isFigureText = (node: Node): boolean =>
  node.kind === "element" && node.type === "text" && isFigure(textOf(node));

const textStyle = (node: ElementNode): string | undefined => {
  const style = node.props.style;
  return typeof style === "string" && style.startsWith("$text.") ? style.slice(6) : undefined;
};

const textOf = (node: ElementNode): string => {
  try {
    return toPlainText(node.props.content as never).trim();
  } catch {
    return "";
  }
};

/** A layer's size in stage pixels, where the slide says it (unknown for `hug`). */
interface Box {
  width?: number;
  height?: number;
  /**
   * Both sizes are known exactly: numbers, or `fill` as a free layer of a frame whose size
   * is exact (it fills it). Otherwise they're the most the layer can get.
   */
  exact: boolean;
}

/**
 * Every layer's size, with `fill` resolved against its frame (the root fills the stage).
 * **Why:** `fill` used to count as big everywhere, so a rect filling a small group (a
 * lighthouse's tower) read as the slide's backdrop and stayed still while the stripes on it
 * animated in.
 *
 * A free layer's `fill` is its frame's size, exactly. In a stack, `fill` along the stack
 * shares what fixed-size siblings leave among the `fill` siblings, and across it is the
 * frame's size; gaps, padding and `hug` siblings aren't known here, so that's an upper
 * bound (`exact: false`). In a grid it's unknown (the tracks decide). An upper bound is
 * fine for "too small to be a backdrop" (an inner frame's free layers); being the slide's
 * visual or its hero needs an exact size, as before, so a `fill` shape in a row stays an
 * accent.
 */
function layerBoxes(slide: Slide, stage: Deck["stage"]): Map<string, Box> {
  const boxes = new Map<string, Box>();
  const fixed = (size: unknown) => (typeof size === "number" ? size : undefined);
  const visit = (node: Node, frame: FrameNode, parent: Box) => {
    let width = fixed(node.width);
    let height = fixed(node.height);
    // Each axis is exact when it's a number, or a free layer's fill of an exact frame.
    let exactWidth = width !== undefined;
    let exactHeight = height !== undefined;
    const layout = frame.layout;
    if (isFreeLayer(node, layout)) {
      if (node.width === "fill") [width, exactWidth] = [parent.width, parent.exact];
      if (node.height === "fill") [height, exactHeight] = [parent.height, parent.exact];
    } else if (layout.mode === "stack") {
      const row = (layout.direction ?? "column") === "row";
      const main = row ? "width" : "height";
      const share = () => {
        const flow = frame.children.filter((c) => !c.hidden && !isFreeLayer(c, layout));
        const taken = flow.reduce((sum, c) => sum + (fixed(c[main]) ?? 0), 0);
        const fills = flow.filter((c) => c[main] === "fill").length;
        const room = parent[main];
        return room === undefined ? undefined : Math.max(0, room - taken) / Math.max(1, fills);
      };
      if (node.width === "fill") width = row ? share() : parent.width;
      if (node.height === "fill") height = row ? parent.height : share();
    }
    const exact = exactWidth && exactHeight && width !== undefined && height !== undefined;
    const box: Box = { width, height, exact };
    boxes.set(node.id, box);
    if (node.kind === "frame") for (const child of node.children) visit(child, node, box);
  };
  const stageBox: Box = { width: stage.width, height: stage.height, exact: true };
  boxes.set(slide.root.id, stageBox);
  for (const child of slide.root.children) visit(child, slide.root, stageBox);
  return boxes;
}

/** A free layer that covers at least half the stage both ways: it sets the scene. */
function isBackdrop(node: Node, parent: FrameNode, box: Box, stage: Deck["stage"]): boolean {
  if (!isFreeLayer(node, parent.layout)) return false;
  return (box.width ?? 0) >= stage.width / 2 && (box.height ?? 0) >= stage.height / 2;
}

const hasLook = (frame: FrameNode): boolean =>
  Boolean(frame.style?.fill || frame.style?.stroke || frame.style?.shadow);

/** Children alike enough to be a list: all text, all cards, all images… */
const kindOf = (node: Node): string =>
  node.kind === "frame" ? (hasLook(node) ? "card" : "frame") : node.type;

/**
 * A slide's units in reading order, each with its role. The footer and hidden layers never
 * animate.
 */
export function choreographyUnits(slide: Slide, stage: Deck["stage"]): ChoreographyUnit[] {
  const units: ChoreographyUnit[] = [];
  let titled = false;
  const boxes = layerBoxes(slide, stage);
  const boxOf = (node: Node): Box => boxes.get(node.id) ?? { exact: false };
  const backdrop = (node: Node, parent: FrameNode) => isBackdrop(node, parent, boxOf(node), stage);
  const sized = (node: Node, min: number) => {
    const { width, height, exact } = boxOf(node);
    return exact && width !== undefined && height !== undefined && Math.min(width, height) >= min;
  };

  const elementRole = (node: ElementNode, parent: FrameNode): LayerRole => {
    if (backdrop(node, parent)) return "backdrop";
    // A shape or a drawing big enough to look at is the slide's visual (a planet, a logo);
    // small ones (dots, rules, badges, icons) decorate, and so do lines and arrows.
    // A faint one (a glow, a watermark) is atmosphere, not the thing to look at.
    if (node.type === "line") return "accent";
    if (isGraphic(node)) return sized(node, HERO_SHAPE) && !faint(node) ? "visual" : "accent";
    if (node.type !== "text") return "visual";
    const style = textStyle(node) ?? "body";
    const text = textOf(node);
    // A lone digit is a step's number ("1" in a circle), not a figure to count up to.
    if (LARGE.has(style) && text.length <= 16 && isFigure(text)) {
      return "number";
    }
    if (!titled && (HEADINGS.has(style) || style === "h2")) {
      titled = true;
      return "title";
    }
    return "body";
  };

  /** The strongest role inside a frame (a card, or a list's items). */
  const roleInside = (frame: FrameNode): LayerRole => {
    let role: LayerRole = "backdrop";
    const visit = (node: Node, parent: FrameNode) => {
      if (node.hidden) return;
      if (node.kind === "frame") for (const child of node.children) visit(child, node);
      else role = stronger(role, elementRole(node, parent));
    };
    for (const child of frame.children) visit(child, frame);
    return role === "backdrop" ? "accent" : role;
  };

  const visit = (node: Node, parent: FrameNode) => {
    if (node.hidden) return;
    if (node.kind === "element") {
      units.push({ node, role: elementRole(node, parent) });
      return;
    }
    const shown = node.children.filter((c) => !c.hidden);
    if (shown.length === 0) return;
    if (backdrop(node, parent)) {
      units.push({ node, role: "backdrop" });
      return;
    }
    // A drawing: a free-form frame of shapes (labels allowed). One visual, built in parts.
    if (isDrawing(node, shown)) {
      units.push({ node, role: "visual", items: [...flowOrder(node, shown)], drawing: true });
      return;
    }
    // A badge: shapes with their label on them (a star with "22%", a numbered circle, a
    // chevron step). One unit, so the label never drifts off its shape.
    if (isBadge(node, shown)) {
      units.push({ node, role: roleInside(node) });
      return;
    }
    // A group on a canvas (a lighthouse's tower: a rect, its stripes and "TOWER" on it) is a
    // drawing too, whatever its labels are set in: too many shapes for a badge, but its
    // parts belong together. One unit whose parts cascade in (D127 §13): played as separate
    // units, the level's reach could leave one part still while the rest enter, so a
    // shape hung on the slide before the parts drawn on it. Not a card (it has a look of
    // its own, and keeps the role inside it), nor a group with a figure on it (a ring
    // chart's "72%" is the slide's number, and counts up on its own).
    if (
      isFreeLayer(node, parent.layout) &&
      !hasLook(node) &&
      !shown.some(isFigureText) &&
      isDrawing(node, shown, true)
    ) {
      units.push({ node, role: "visual", items: [...flowOrder(node, shown)], drawing: true });
      return;
    }
    // A stack or grid of alike children reads as a list: bullets, a row of stats, cards.
    const kinds = new Set(shown.map(kindOf));
    const flowing = shown.every((c) => !isFreeLayer(c, node.layout));
    if (node.layout.mode !== "absolute" && shown.length >= 2 && kinds.size === 1 && flowing) {
      const [only] = kinds;
      // A list of headings isn't a list: the first is the title, the rest its subtitle.
      const headings =
        only === "text" &&
        shown.some((c) => c.kind === "element" && HEADINGS.has(textStyle(c) ?? ""));
      if (!headings) {
        const role = roleInside(node);
        units.push({ node, role: role === "title" ? "body" : role, items: shown });
        return;
      }
    }
    if (hasLook(node)) {
      units.push({ node, role: roleInside(node) });
      return;
    }
    for (const child of flowOrder(node, shown)) visit(child, node);
  };

  for (const child of slide.root.children) visit(child, slide.root);
  markCompanions(slide, units);
  return units;
}

/** Shapes at least this big both ways are visuals (stage pixels). */
const HERO_SHAPE = 160;

/** Drawn at under half strength: the layer's opacity, or its fill's ("$color.primary/30"). */
function faint(node: ElementNode): boolean {
  if ((node.opacity ?? 1) < 0.5) return true;
  const fill = node.props.fill;
  const alpha = typeof fill === "string" ? /\/(\d+)$/.exec(fill) : null;
  return alpha !== null && Number(alpha[1]) < 50;
}

/** Small text styles that label rather than say: kickers, captions on drawings. */
const LABELS = new Set(["caption", "small", "overline", "label", "eyebrow"]);
/** Styles a subtitle under a title is set in. */
const SUBTITLES = new Set(["h2", "h3", "lead"]);

/**
 * A drawing: a free-form frame of two or more shapes (or images), and labels. Labels are
 * small text styles; with `anyLabel` (a group sitting on a canvas), any short text that
 * isn't a heading ("TOWER" in body on a tower).
 */
function isDrawing(frame: FrameNode, shown: readonly Node[], anyLabel = false): boolean {
  const free = frame.layout.mode === "absolute" || shown.every((c) => isFreeLayer(c, frame.layout));
  if (!free || shown.length < 2) return false;
  let shapes = 0;
  for (const child of shown) {
    if (child.kind !== "element") return false;
    if (isGraphic(child) || child.type === "image") shapes++;
    else if (child.type !== "text" || !isLabel(child, anyLabel)) return false;
  }
  return shapes >= 2;
}

/** Short enough to be a label on a shape, not something to read. */
const SHORT_LABEL = 24;

function isLabel(node: ElementNode, anyStyle: boolean): boolean {
  const style = textStyle(node) ?? "body";
  if (LABELS.has(style)) return true;
  return anyStyle && !HEADINGS.has(style) && style !== "h2" && textOf(node).length <= SHORT_LABEL;
}

/** Columns this close (stage pixels, by their middles) read as one. */
const FLOW_COLUMN = 40;

/**
 * A free-form canvas's layers in the order a diagram reads: left to right by their middles,
 * then top to bottom, so a box, its label and the arrow after it come in together rather
 * than every box, then every arrow, then every label (layer order is paint order, not flow).
 * Other frames keep their order: a stack already reads in it.
 */
function flowOrder(frame: FrameNode, shown: readonly Node[]): readonly Node[] {
  if (frame.layout.mode !== "absolute") return shown;
  const middle = (n: Node) =>
    (n.position?.x ?? 0) + (typeof n.width === "number" ? n.width / 2 : 0);
  const column = (n: Node) => Math.round(middle(n) / FLOW_COLUMN);
  return [...shown].sort(
    (a, b) => column(a) - column(b) || (a.position?.y ?? 0) - (b.position?.y ?? 0),
  );
}

/**
 * A badge: a label on its shape (a star with "22%" and a caption, a numbered circle, a
 * chevron step). At most two shapes and three texts, and no lines: more, or a connector,
 * makes it a diagram, which builds in parts.
 */
function isBadge(frame: FrameNode, shown: readonly Node[]): boolean {
  const free = frame.layout.mode === "absolute" || shown.every((c) => isFreeLayer(c, frame.layout));
  if (!free) return false;
  const graphics = shown.filter(isGraphic);
  const texts = shown.filter((c) => c.kind === "element" && c.type === "text").length;
  const lines = graphics.some((g) => g.kind === "element" && g.type === "line");
  return (
    !lines &&
    graphics.length > 0 &&
    graphics.length <= 2 &&
    texts > 0 &&
    texts <= 3 &&
    graphics.length + texts === shown.length
  );
}

/**
 * A kicker ("Stage 1 · Nebula") right before the title or the big number, and a subtitle
 * right after the title, in the same frame: they come with the heading, not on a click.
 */
function markCompanions(slide: Slide, units: ChoreographyUnit[]): void {
  const parent = (u: ChoreographyUnit | undefined) => u && parentOf(slide.root, u.node.id);
  const style = (u: ChoreographyUnit) =>
    u.node.kind === "element" && u.node.type === "text" && !u.items
      ? (textStyle(u.node) ?? "body")
      : undefined;
  units.forEach((unit, i) => {
    const next = units[i + 1];
    const prev = units[i - 1];
    const s = style(unit);
    if (!s || unit.role === "title") return;
    const kicker =
      next &&
      LABELS.has(s) &&
      (next.role === "title" || next.role === "number") &&
      parent(next) === parent(unit);
    const subtitle =
      prev?.role === "title" &&
      !prev.companion &&
      SUBTITLES.has(s) &&
      parent(prev) === parent(unit);
    if (kicker || subtitle) {
      unit.role = "title";
      unit.companion = true;
    }
  });
}

// ── What each level plays ─────────────────────────────────────────────────────────────

interface Move {
  effect: string;
  params?: Record<string, unknown>;
  duration?: Time;
}

/** Entrances per level and role: calm fades, subtle rises, then bigger and wilder. */
const ENTRANCES: Record<MotionLevel, Record<LayerRole, Move>> = {
  calm: {
    title: { effect: "fade-in" },
    number: { effect: "fade-in" },
    body: { effect: "fade-in" },
    visual: { effect: "fade-in" },
    accent: { effect: "fade-in" },
    backdrop: { effect: "fade-in" },
  },
  subtle: {
    title: { effect: "slide-in" },
    number: { effect: "scale-in" },
    body: { effect: "slide-in" },
    visual: { effect: "scale-in" },
    accent: { effect: "fade-in" },
    backdrop: { effect: "fade-in" },
  },
  lively: {
    title: { effect: "slide-in" },
    number: { effect: "count-up" },
    body: { effect: "slide-in" },
    visual: { effect: "zoom-in" },
    accent: { effect: "scale-in" },
    backdrop: { effect: "fade-in", duration: "$motion.slow" },
  },
  intense: {
    title: { effect: "blur-in" },
    number: { effect: "count-up" },
    body: { effect: "slide-in" },
    visual: { effect: "zoom-in" },
    accent: { effect: "pop-in" },
    backdrop: { effect: "zoom-in", duration: "$motion.slow" },
  },
  absurd: {
    title: { effect: "flip-in" },
    number: { effect: "count-up" },
    body: { effect: "pop-in" },
    visual: { effect: "flip-in" },
    accent: { effect: "pop-in" },
    backdrop: { effect: "zoom-in", duration: "$motion.slow" },
  },
};

/** A card (a frame) can't count up: it enters like a visual. */
const CARD_NUMBER: Record<MotionLevel, Move> = {
  calm: { effect: "fade-in" },
  subtle: { effect: "scale-in" },
  lively: { effect: "pop-in" },
  intense: { effect: "pop-in" },
  absurd: { effect: "flip-in" },
};

const EMPHASIS: Record<MotionLevel, Move> = {
  calm: { effect: "pulse" },
  subtle: { effect: "pulse" },
  lively: { effect: "pulse" },
  intense: { effect: "pulse" },
  absurd: { effect: "bounce" },
};

/** Keeps moving once it's in: a slow drift, made to loop. */
const AMBIENT: Move = { effect: "float", duration: 3000 };

/** Roles each reach (and ambient reach) covers (D111 §7). */
const REACH: Record<string, ReadonlySet<LayerRole>> = {
  none: new Set(),
  content: new Set(["title", "number", "body", "visual"]),
  most: new Set(["title", "number", "body", "visual", "accent"]),
  all: new Set(ROLE_STRENGTH),
};
/** Loops only on things that carry the slide, never on reading text below absurd. */
const AMBIENT_CONTENT: ReadonlySet<LayerRole> = new Set(["number", "visual"]);

const STAGGER_FROM: Record<MotionLevel, StaggerFrom> = {
  calm: "start",
  subtle: "start",
  lively: "start",
  intense: "center",
  absurd: "random",
};

/** The step a unit's play goes in, and what punches it. */
interface Planned {
  unit: ChoreographyUnit;
  entrance: Move;
  emphasis: boolean;
  ambient: boolean;
}

// ── The engine ────────────────────────────────────────────────────────────────────────

/**
 * Animate a slide from an intent: the animations that replace its current ones. Throws
 * nothing: names in `emphasize` that aren't on the slide are left out with a note.
 */
export function choreograph(
  deck: Pick<Deck, "motionLevel" | "stage"> & Partial<Pick<Deck, "slides" | "theme">>,
  slide: Slide,
  intent: ChoreographyIntent = {},
  options: ChoreographyOptions = {},
): Choreography {
  const level = slideMotionLevel(deck, slide);
  const scale = MOTION_LEVEL_SCALES[level];
  const pacing = intent.pacing ?? "auto";
  const newId = options.newId ?? (() => createId("an"));
  const installed = options.hasEffect ?? (() => true);
  const notes: string[] = [];

  const units = choreographyUnits(slide, deck.stage);
  const owner = (id: string) =>
    units.find((u) => u.node.id === id || u.items?.some((i) => i.id === id || contains(i, id)));
  const contains = (node: Node, id: string): boolean =>
    node.kind === "frame" && node.children.some((c) => c.id === id || contains(c, id));

  // The main point: what calm still moves, and what focus punches by default.
  const main =
    units.find((u) => u.role === "number") ??
    units.find((u) => u.role === "visual") ??
    units.find((u) => u.role === "body") ??
    units.find((u) => u.role === "title");

  // Morph partners (D123): an arriving one comes in by the morph, so it gets no entrance; a
  // leaving one must be at rest at the cut, so it gets no loop. Either would turn its glide
  // into a fade (D126).
  const partners =
    deck.slides && deck.theme
      ? morphPartners(
          { slides: deck.slides, theme: deck.theme, motionLevel: deck.motionLevel },
          slide,
        )
      : { arriving: new Set<string>(), leaving: new Set<string>() };
  // A unit holds a partner when it is one, has one inside, or sits inside one (a frame
  // keyed for morph carries its children with it).
  const carried = (ids: ReadonlySet<string>) => {
    const inside = new Set<string>();
    for (const { node } of walkNodes(slide.root)) {
      if (!ids.has(node.id)) continue;
      for (const { node: inner } of walkNodes(node)) if (inner !== node) inside.add(inner.id);
    }
    return inside;
  };
  const carriedBy = { arriving: carried(partners.arriving), leaving: carried(partners.leaving) };
  const holds = (unit: ChoreographyUnit, side: "arriving" | "leaving") =>
    partners[side].has(unit.node.id) ||
    [...partners[side]].some((id) => contains(unit.node, id)) ||
    carriedBy[side].has(unit.node.id);
  const morphed = units.filter((u) => holds(u, "arriving"));
  if (morphed.length > 0) {
    notes.push(
      `${morphed.map((u) => `"${u.node.id}"`).join(", ")} ${morphed.length === 1 ? "comes" : "come"} in by the morph from the slide before, so ${morphed.length === 1 ? "it gets" : "they get"} no entrance.`,
    );
  }

  // Who to punch: the layers asked for, by the unit that plays them.
  const punched = new Set<ChoreographyUnit>();
  for (const id of intent.emphasize ?? []) {
    const unit = owner(id);
    if (unit) punched.add(unit);
    else notes.push(`"${id}" isn't a layer on this slide that animates, so it's not emphasized.`);
  }
  if (pacing === "focus" && punched.size === 0 && main) punched.add(main);

  // What moves: the level's reach, plus anything asked to be punched.
  const reach =
    scale.reach === "key"
      ? new Set(units.filter((u) => u.role === "title" || u === main))
      : new Set(units.filter((u) => REACH[scale.reach]?.has(u.role)));
  for (const unit of punched) reach.add(unit);
  // A group's parts move together: when one of them enters, they all do, so a shape never
  // waits fully drawn while the parts on it fly in (or a label floats before its shape).
  for (const group of groupsOf(slide, units)) {
    if (group.some((u) => reach.has(u))) for (const u of group) reach.add(u);
  }
  for (const unit of morphed) reach.delete(unit);
  notes.push(
    ...stillNotes(
      units.filter((u) => !reach.has(u) && !morphed.includes(u)),
      level,
    ),
  );

  const cap = scale.effectsPerLayer ?? Number.POSITIVE_INFINITY;
  // What keeps moving: the slide's visual (key), what carries the slide (content), or all.
  // Reading text never drifts below absurd, and nothing a morph carries on loops. The hero
  // is one thing to look at (a drawing counts): a whole row of steps floating forever reads
  // as a glitch, so a list is never it.
  // The hero is the biggest visual (a small icon listed first isn't it), never a part of a
  // connected diagram: lines in its frame point at it, and would detach as it drifted.
  const boxes = layerBoxes(slide, deck.stage);
  const size = (n: Node) => {
    const box = boxes.get(n.id);
    return box?.exact ? (box.width ?? 0) * (box.height ?? 0) : 0;
  };
  const connected = (u: ChoreographyUnit) => {
    // Up the frames it's placed freely in: a canvas with a line on it is a diagram.
    let node: Node = u.node;
    for (let frame = parentOf(slide.root, node.id); frame; frame = parentOf(slide.root, node.id)) {
      // In a stack a line is a divider; on a free-form canvas it's a connector.
      if (!isFreeLayer(node, frame.layout)) return false;
      const self = node;
      if (frame.children.some((c) => c !== self && c.kind === "element" && c.type === "line")) {
        return true;
      }
      if (frame === slide.root) return false;
      node = frame;
    }
    return false;
  };
  const hero = units
    .filter(
      (u) =>
        u.role === "visual" && (!u.items || u.drawing) && !holds(u, "leaving") && !connected(u),
    )
    .reduce<ChoreographyUnit | undefined>(
      (best, u) => (!best || size(u.node) > size(best.node) ? u : best),
      undefined,
    );
  const keepsMoving = (unit: ChoreographyUnit) =>
    !holds(unit, "leaving") &&
    (scale.ambient === "all" ||
      (scale.ambient === "content" && AMBIENT_CONTENT.has(unit.role)) ||
      (scale.ambient === "key" && unit === hero));
  const planned: Planned[] = units
    .filter((u) => reach.has(u))
    .map((unit) => {
      const loops = keepsMoving(unit);
      const emphasis = punched.has(unit) && cap >= 2;
      return {
        unit,
        entrance: entranceFor(unit, level),
        emphasis,
        ambient: loops && cap >= (emphasis ? 3 : 2),
      };
    });
  if (punched.size > 0 && cap < 2 && pacing !== "focus") {
    notes.push(
      `"${level}" gives each layer one effect, so the emphasized layers get no extra punch. Use pacing "focus" to give them their own click, or a livelier level.`,
    );
  }

  // ── Timing ──────────────────────────────────────────────────────────────────────
  const out: Animation[] = [];
  const flattened = new Set<string>();
  const play = (
    target: string,
    move: Move,
    timing: Pick<Animation, "trigger" | "delay" | "stagger" | "repeat">,
  ): Animation => {
    // A flip turns in 3D: without a perspective on the layer's frame it draws as a flat
    // squash, so it zooms instead, and a note says how to get the flip (D126).
    // A staggered list flips its items, which sit in the list's own frame.
    const space = timing.stagger
      ? units.find((u) => u.node.id === target)?.node
      : parentOf(slide.root, target);
    const flat = move.effect === "flip-in" && !(space?.kind === "frame" && space.perspective);
    if (flat) flattened.add(target);
    const wanted: Move = flat ? { ...move, effect: "zoom-in" } : move;
    // An effect that isn't installed: a plain fade in its place, so the result applies.
    const m: Move = installed(wanted.effect) ? wanted : { effect: "", duration: wanted.duration };
    const animation: Animation = {
      id: newId(),
      target,
      ...(timing.trigger !== "onClick" && { trigger: timing.trigger }),
      ...(timing.delay !== undefined && { delay: timing.delay }),
      ...(m.duration !== undefined && { duration: m.duration }),
      ...(timing.stagger && { stagger: timing.stagger }),
      ...(timing.repeat !== undefined && { repeat: timing.repeat }),
      ...(m.effect
        ? { effect: { name: m.effect, ...(m.params && { params: m.params }) } }
        : { tracks: { opacity: [{ at: 0, value: 0 }] } }),
    };
    out.push(animation);
    return animation;
  };

  /** A unit's entrance: the frame staggers a list, or one animation per item when an item's effect can't play on the frame (count-up). */
  const enter = (p: Planned, first: Animation["trigger"], delay?: Time) => {
    const { unit } = p;
    // Calm brings a list in whole: one thing moving, not one per item.
    if (!unit.items || level === "calm") {
      return play(unit.node.id, p.entrance, { trigger: first, delay });
    }
    if (p.entrance.effect === "count-up") {
      unit.items.forEach((item, i) => {
        play(item.id, p.entrance, {
          trigger: i === 0 ? first : "withPrevious",
          delay: i === 0 ? delay : "$motion.stagger",
        });
      });
      return;
    }
    const from = STAGGER_FROM[level];
    return play(unit.node.id, p.entrance, {
      trigger: first,
      delay,
      stagger: from === "start" ? {} : { from },
    });
  };
  const emphasize = (p: Planned, trigger: Animation["trigger"]) =>
    play(p.unit.node.id, EMPHASIS[level], { trigger });
  const loop = (p: Planned, trigger: Animation["trigger"], delay?: Time) =>
    play(p.unit.node.id, AMBIENT, { trigger, delay, repeat: "forever" });

  /** Units cascade in as the slide appears (or on one click), then punches, then loops. */
  const cascade = (list: Planned[], firstTrigger: Animation["trigger"], punch = true) => {
    list.forEach((p, i) => {
      enter(p, i === 0 ? firstTrigger : "withPrevious", i === 0 ? undefined : "$motion.fast");
    });
    const punches = punch ? list.filter((p) => p.emphasis) : [];
    punches.forEach((p, i) => {
      emphasize(p, i === 0 ? "afterPrevious" : "withPrevious");
    });
    list
      .filter((p) => p.ambient)
      .forEach((p, i) => {
        loop(p, i === 0 ? "afterPrevious" : "withPrevious");
      });
  };

  if (pacing === "auto") {
    cascade(planned, "withPrevious");
  } else if (pacing === "build") {
    // The heading and the scenery come with the slide; then each point on its own click.
    // With no heading, the big number is the headline: it comes with the slide, its
    // caption with it, so the slide never opens empty (D126).
    const heading = units.some((u) => u.role === "title" && !u.companion);
    const headline = !heading && main?.role === "number" ? main : undefined;
    const after = headline ? units[units.indexOf(headline) + 1] : undefined;
    const caption =
      after && after.node.kind === "element" && after.node.type === "text" && !after.items
        ? after
        : undefined;
    // A visual with nothing else to say beside the heading (a title slide's art) is scenery.
    const points = units.filter((u) => u.role === "body" || u.role === "number").length;
    const withSlide = planned.filter(
      (p) =>
        ["title", "accent", "backdrop"].includes(p.unit.role) ||
        (p.unit.role === "visual" && points === 0) ||
        p.unit === headline ||
        p.unit === caption,
    );
    cascade(withSlide, "withPrevious");
    for (const p of planned.filter((q) => !withSlide.includes(q))) {
      if (p.unit.items && !p.unit.drawing) {
        for (const item of p.unit.items) play(item.id, p.entrance, { trigger: "onClick" });
      } else {
        enter(p, "onClick");
      }
      if (p.emphasis) emphasize(p, "afterPrevious");
      if (p.ambient) loop(p, "afterPrevious");
    }
  } else {
    // Focus: everything in as the slide appears; then a click punches the main point.
    // One effect per layer (calm, subtle): the punched layer enters on that click instead.
    const ownClick = cap < 2;
    cascade(
      planned.filter((p) => !(ownClick && punched.has(p.unit))),
      "withPrevious",
      false,
    );
    const punches = planned.filter((p) => punched.has(p.unit));
    punches.forEach((p, i) => {
      const trigger = i === 0 ? "onClick" : "withPrevious";
      if (ownClick) enter(p, trigger);
      else emphasize(p, trigger);
    });
  }

  const oneByOne = pacing === "build" || level !== "calm";
  const moving = planned.reduce((n, p) => n + (oneByOne ? (p.unit.items?.length ?? 1) : 1), 0);
  if (planned.length === 0) notes.push("Nothing on this slide animates at this level.");
  if (flattened.size > 0) {
    notes.push(
      `${[...flattened].map((id) => `"${id}"`).join(", ")} zoom in instead of flipping: a flip turns in 3D, which needs a perspective on its frame. Give the slide (or that frame) "perspective": 1200 and animate again to flip.`,
    );
  }
  return { animations: out, level, moving, notes };
}

/**
 * Units that are parts of one drawing on a canvas: the units inside a frame that sits freely
 * in a free-form frame, is itself free-form, and holds only graphics and short labels
 * (figures included; not images or headings) but wasn't taken as one unit (a ring chart with its "72%", a group
 * of groups). A group with a heading, body text or an image in it is a layout, not a drawing: at calm,
 * its title entering mustn't pull the picture beside it along. A big free frame is a
 * backdrop unit, never a group.
 */
function groupsOf(slide: Slide, units: readonly ChoreographyUnit[]): ChoreographyUnit[][] {
  const drawn = (node: Node): boolean =>
    node.hidden === true ||
    (node.kind === "frame"
      ? node.children.every(drawn)
      : isGraphic(node) || (node.type === "text" && isLabel(node, true)));
  const freeForm = (frame: FrameNode) =>
    (frame.layout.mode === "absolute" ||
      frame.children.every((c) => isFreeLayer(c, frame.layout))) &&
    drawn(frame);
  const groups = new Map<string, ChoreographyUnit[]>();
  for (const unit of units) {
    // The outermost group it's in: a group inside a group moves with the outer one.
    let group: FrameNode | undefined;
    let frame = parentOf(slide.root, unit.node.id);
    while (frame && frame !== slide.root) {
      const above = parentOf(slide.root, frame.id);
      if (above && freeForm(frame) && isFreeLayer(frame, above.layout)) group = frame;
      frame = above;
    }
    if (group) groups.set(group.id, [...(groups.get(group.id) ?? []), unit]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

/** Why a role stays still at a level whose reach leaves it out. */
const STILL_ROLE: Record<LayerRole, string> = {
  title: "a title",
  number: "a figure",
  body: "text",
  visual: "a visual",
  accent: "an accent (a small shape, a line or an icon)",
  backdrop: "a backdrop (a free layer covering half the slide or more)",
};

/**
 * Notes naming the layers that stay still, and why: one per reason, with how to move them
 * anyway. **Why by name:** "1 layer stays still" left the agent to guess which, and the one
 * it was (a tower's rect, read as a backdrop) was the bug.
 */
function stillNotes(still: readonly ChoreographyUnit[], level: MotionLevel): string[] {
  if (still.length === 0) return [];
  const names = (list: readonly ChoreographyUnit[]) => {
    const ids = list.map((u) => `"${u.node.id}"`);
    const shown = ids.length > 6 ? [...ids.slice(0, 5), `and ${ids.length - 5} more`] : ids;
    return `${shown.join(", ")} ${list.length === 1 ? "stays" : "stay"} still at "${level}"`;
  };
  const anyway = `Name ${still.length === 1 ? "it" : "them"} in "emphasize" to move ${still.length === 1 ? "it" : "them"} anyway, or pick a livelier level.`;
  if (MOTION_LEVEL_SCALES[level].reach === "key") {
    return [`${names(still)}: "${level}" moves only the title and the main point. ${anyway}`];
  }
  const byRole = new Map<LayerRole, ChoreographyUnit[]>();
  for (const unit of still) byRole.set(unit.role, [...(byRole.get(unit.role) ?? []), unit]);
  return [...byRole].map(
    ([role, list]) =>
      `${names(list)}: ${list.length === 1 ? "it's" : "each is"} ${STILL_ROLE[role]}, which "${level}" doesn't move. ${anyway}`,
  );
}

/** The entrance a unit plays at a level: a card or list can't count up, its items can. */
function entranceFor(unit: ChoreographyUnit, level: MotionLevel): Move {
  // Lines and arrows fade in: growing from their middle, or popping, reads as a glitch.
  const lines = unit.items ?? [unit.node];
  if (lines.every((i) => i.kind === "element" && i.type === "line")) return { effect: "fade-in" };
  const move = ENTRANCES[level][unit.role];
  if (move.effect !== "count-up") return move;
  const texts = unit.items
    ? unit.items.every((i) => i.kind === "element" && i.type === "text")
    : unit.node.kind === "element";
  return texts ? move : CARD_NUMBER[level];
}

/**
 * The ops that give a slide `animations` in place of its own: one transaction, so
 * "Animate this slide" is one undo step and every animation it wrote stays editable.
 */
export function replaceAnimationsOps(slide: Slide, animations: readonly Animation[]): Op[] {
  return [
    ...(slide.animations ?? []).map((a): Op => ({ op: "animation.remove", id: a.id })),
    ...animations.map(
      (animation): Op => ({ op: "animation.insert", slideId: slide.id, animation }),
    ),
  ];
}

/** One slide's share of a whole deck animated at once. */
export interface SlideChoreography {
  slideId: string;
  /** Left as it was: it already had animations and `keepAnimated` was on. */
  kept: boolean;
  moving: number;
  notes: string[];
}

/**
 * "Animate whole deck": every slide choreographed with the same pacing, each at its own
 * level, as one transaction (one undo step). `keepAnimated` leaves slides that already have
 * animations as they are, so hand-tuned slides survive. Nothing is punched by name: each
 * slide's main point is its own.
 */
export function choreographDeck(
  deck: Deck,
  intent: Pick<ChoreographyIntent, "pacing"> & { keepAnimated?: boolean } = {},
  options: ChoreographyOptions = {},
): { ops: Op[]; slides: SlideChoreography[] } {
  const ops: Op[] = [];
  const slides = deck.slides.map((slide): SlideChoreography => {
    if (intent.keepAnimated && (slide.animations?.length ?? 0) > 0) {
      return { slideId: slide.id, kept: true, moving: 0, notes: [] };
    }
    const result = choreograph(deck, slide, { pacing: intent.pacing }, options);
    ops.push(...replaceAnimationsOps(slide, result.animations));
    return { slideId: slide.id, kept: false, moving: result.moving, notes: result.notes };
  });
  return { ops, slides };
}
