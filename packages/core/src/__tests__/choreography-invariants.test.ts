/**
 * Choreography's drawing rules (D128), proven as invariants over real agent decks: every
 * slide of the fixture decks (agents' own drawings, plus stack, list, big-number and
 * full-bleed slides to guard against regressions), at every level and pacing.
 *
 * - I1: a drawing enters as one: none of its parts is shown before the others start, and
 *   none stays still while the others enter (unless the whole drawing is still).
 * - I2: a connector starts no earlier than the later of the layers it touches; a still one
 *   touches only still layers (else it points at nothing until they come).
 * - I3: a drawing never spans more than one click; a timeline under build (D3: markers on
 *   a line) spans one click per event, each event within one, in order.
 * - I4: nothing a connector touches loops, nor a connector, nor a part of a drawing.
 * - I5: the same slide and intent give the same animations.
 * - I6: slides with no drawing or connector keep their choreography (a snapshot, reviewed
 *   against the engine before D128 when it was taken; D129's changes listed there).
 * - I7: nothing with a look (a card, a framed drawing) shows empty: what's in it enters with
 *   it, within its entrance, never after it on a later click or once it has landed (a
 *   section, I13, aside).
 * - I8: count-up plays only on a figure ("42%", "1,200 °C"), never a label ("1. Fill").
 * - I9: alike siblings (copies of one component) enter with the same effects.
 * - I10: no zoom or pop whose grown size (estimated here independently) passes the stage;
 *   only a layer covering the stage may (a drawing's parts are judged one by one).
 * - I11: a free label never shows before the drawn layer painted under it.
 * - I12: a ground (a graphic behind two or more drawn layers it holds) shows first.
 * - I13: a section's look (a filled wrapper: half the stage, the title, two cards) never
 *   changes the choreography: its bullets still build one by one.
 * - I14: lint never flags choreography's own output as an effect misfit (one reading).
 * - I15: a free label in a drawing that sits on no part and that no line touches never shows
 *   before the nearest drawn part beside it (within 80 px, the ground aside; D3, D129).
 * - I16: a callout group (lines and their labels) never shows before the parts its lines'
 *   ends touch (D3, D129).
 * - I17: at the levels where figures count up, a card entering whole counts up the figures
 *   in it, as it enters (D7, D8, D129).
 * - I18: no zoom or pop grows a layer, from its box's middle, past the stage's edges, where
 *   its place is plain (a free layer of free frames, or a child of the slide's column; D6,
 *   D129).
 * - I2 is judged by geometry too, not only by the engine's own ends: at each end of a free
 *   line, the nearest drawn layer there shows no later than the line (unless the end is on
 *   another line: a tree's bus, D4).
 *
 * The fixtures are `.veloce` documents from `decks/` (our own test output), with their
 * components, speaker notes and animations stripped.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createDeck, createSlide, element, frame } from "../builders.js";
import {
  CHOREOGRAPHY_PACINGS,
  type ChoreographyUnit,
  choreograph,
  choreographyUnits,
  countUpMisfit,
  isFigure,
  slideGeometry,
} from "../choreography.js";
import { springOvershoot } from "../easing.js";
import type { EffectResolver } from "../evaluate.js";
import { staggerTargets } from "../layout-motion.js";
import { lintDeck } from "../lint.js";
import { MOTION_LEVEL_SCALES, slideMotionTokens } from "../motion-tokens.js";
import type { Animation } from "../schema/animation.js";
import type { Deck, Slide } from "../schema/deck.js";
import { MOTION_LEVELS } from "../schema/motion.js";
import { type FrameNode, isFreeLayer, type Node } from "../schema/node.js";
import { toPlainText } from "../schema/rich-text.js";
import { scheduleSlide } from "../timeline.js";
import { resolveToken } from "../tokens.js";
import { walkNodes } from "../tree.js";
import { validateDeck } from "../validate.js";

// Each test sweeps every slide × level × pacing: about 1 s alone, but several times that when
// the machine is busy (CI neighbours, a game in the background). A generous budget keeps it
// from flaking; a real slowdown still shows in the timings.
vi.setConfig({ testTimeout: 30_000 });

const DIR = new URL("./fixtures/choreography/", import.meta.url);
const decks: [string, Deck][] = readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => {
    const valid = validateDeck(JSON.parse(readFileSync(new URL(f, DIR), "utf8")));
    if (!valid.ok) throw new Error(`${f}: ${valid.errors[0]?.message}`);
    return [f.replace(".json", ""), valid.deck];
  });

const ENTRANCES = new Set([
  "fade-in",
  "slide-in",
  "scale-in",
  "zoom-in",
  "pop-in",
  "blur-in",
  "flip-in",
  "count-up",
]);

/** When a layer shows: its click (step), then milliseconds into it. Still: [-1, 0]. */
type When = readonly [number, number];
const STILL: When = [-1, 0];
const later = (a: When, b: When) => (a[0] !== b[0] ? a[0] > b[0] : a[1] > b[1]);
const latest = (list: readonly When[]) => list.reduce((m, w) => (later(w, m) ? w : m), STILL);

/** When each layer of a slide shows, and what loops, as the schedule plays the animations. */
function playback(deck: Deck, slide: Slide, animations: Animation[]) {
  const tokens = slideMotionTokens(deck, slide);
  const steps = scheduleSlide({ ...slide, animations }, tokens);
  const nodes = new Map<string, Node>();
  const parents = new Map<string, string>();
  for (const { node } of walkNodes(slide.root)) {
    nodes.set(node.id, node);
    if (node.kind === "frame") for (const c of node.children) parents.set(c.id, node.id);
  }
  const enters = new Map<string, When>();
  /** When each layer's own entrance has landed: its click, then milliseconds into it. */
  const lands = new Map<string, When>();
  /** Each layer's entrance effect (a staggered item: its list's). */
  const effects = new Map<string, string>();
  /** The entrances that play, per layer they move (a staggered list: each item). */
  const growing: { id: string; effect: string; scale?: number; bounce?: number }[] = [];
  const loops: string[] = [];
  steps.forEach((step, i) => {
    for (const { animation: a, start, end, forever } of step.animations) {
      if (forever) {
        loops.push(a.target);
        continue;
      }
      const entrance = a.effect
        ? ENTRANCES.has(a.effect.name)
        : a.tracks?.opacity?.[0]?.value === 0;
      if (!entrance) continue;
      const set = (id: string, ms: number) => {
        const known = enters.get(id);
        if (!known || later(known, [i, ms])) {
          enters.set(id, [i, ms]);
          lands.set(id, [i, ms + (end - start)]);
          effects.set(id, a.effect?.name ?? "fade");
        }
        if (a.effect) {
          const { scale, bounce } = (a.effect.params ?? {}) as Record<string, unknown>;
          growing.push({
            id,
            effect: a.effect.name,
            ...(typeof scale === "number" && { scale }),
            ...(typeof bounce === "number" && { bounce }),
          });
        }
      };
      const target = nodes.get(a.target);
      if (a.stagger && target?.kind === "frame") {
        for (const t of staggerTargets(target, a, tokens)) set(t.node.id, start + t.delay);
      } else set(a.target, start);
    }
  });
  /** A layer shows once it and every frame around it have entered. */
  const shows = (id: string): When => {
    const chain: When[] = [];
    for (let at: string | undefined = id; at; at = parents.get(at)) {
      chain.push(enters.get(at) ?? STILL);
    }
    return latest(chain);
  };
  /**
   * When what a connector touches first shows: a plain frame (a step: its dot and its text)
   * shows with its first layer.
   */
  const appears = (id: string): When => {
    const own = shows(id);
    const node = nodes.get(id);
    if (node?.kind !== "frame") return own;
    const inner = [...walkNodes(node)].map((w) => shows(w.node.id)).filter((w) => !isStill(w));
    if (inner.length === 0) return own;
    const first = inner.reduce((m, w) => (later(m, w) ? w : m));
    return later(own, first) ? own : first;
  };
  return { shows, appears, loops, nodes, parents, enters, lands, effects, growing };
}

// The built-ins' shapes, as far as lint reads them (plugins/effects): zoom-in lands from
// 1 + 0.25 × distance, pop-in springs up from 1 − 0.5 × distance with the level's bounce,
// pulse swells to 1 + 0.06 × distance, loops move. tests/integration runs this with the
// real effects too.
const BUILTIN_SHAPES: EffectResolver = (effect, { tokens }): ReturnType<EffectResolver> => {
  const params = (effect.params ?? {}) as { scale?: number; bounce?: number };
  switch (effect.name) {
    case "zoom-in":
      return {
        tracks: { scale: [{ at: 0, value: params.scale ?? 1 + 0.25 * tokens.distance }] },
      };
    case "pop-in":
      return {
        easing: {
          spring: {
            bounce: params.bounce ?? Math.min(1, 0.4 * MOTION_LEVEL_SCALES[tokens.level].bounce),
          },
        },
        tracks: { scale: [{ at: 0, value: Math.max(0, 1 - 0.5 * tokens.distance) }] },
      };
    case "pulse":
      return {
        tracks: { scale: [{ at: 0.5, value: params.scale ?? 1 + 0.06 * tokens.distance }] },
      };
    case "float":
    case "bounce":
      return { tracks: { y: [{ at: 0.5, value: -8 }] } };
    default:
      return { tracks: { opacity: [{ at: 0, value: 0 }] } };
  }
};

// ── Independent estimates for I8–I10 (not the engine's) ───────────────────────────────

/**
 * How big a built-in move makes its layer (plugins/effects, the clock's spring): zoom-in from
 * 1 + 0.25 × distance, pop-in springing up from 1 − 0.5 × distance with a bounce of 0.4 ×
 * the level's (past its size by the spring's overshoot), pulse peaking at 1 + 0.06 ×
 * distance. Params override.
 */
function growthOf(
  g: { effect: string; scale?: number; bounce?: number },
  level: keyof typeof MOTION_LEVEL_SCALES,
): number {
  const { distance, bounce } = MOTION_LEVEL_SCALES[level];
  if (g.effect === "zoom-in") return g.scale ?? 1 + 0.25 * distance;
  if (g.effect === "pulse") return g.scale ?? 1 + 0.06 * distance;
  if (g.effect !== "pop-in") return 1;
  const start = Math.max(0, 1 - 0.5 * distance);
  return 1 + (1 - start) * springOvershoot(g.bounce ?? Math.min(1, 0.4 * bounce));
}

const textOf = (node: Node) =>
  node.kind === "element" && node.type === "text"
    ? toPlainText(node.props.content as never).trim()
    : "";
const isTextNode = (node: Node | undefined) => node?.kind === "element" && node.type === "text";
/**
 * A figure: a short text with a digit, of at most two words, that isn't a numbered label, a
 * heading led by a number (a word of four letters or more after it: "10 tips"; a short unit
 * like "60 min" or "4 km" is a figure's), a year, a decade or a range.
 */
const looksLikeFigure = (text: string) =>
  /\d/.test(text) &&
  text.length <= 16 &&
  text.split(/\s+/).length <= 2 &&
  !/^[#№]?\d+[.)]?(\s|$)\p{L}{4,}/u.test(text) &&
  !/^[#№]?\d+[.)]\s/.test(text) &&
  !/^[#№]\d/.test(text) &&
  !/^(1\d|2[01])\d\d$/.test(text) &&
  !/^\d+0s$|^['’]\d0s$/.test(text) &&
  !/\d\s?[-–—]\s?\D{0,3}\d/.test(text);

/** A text's font size from its style, at the deck's theme. */
const fontSize = (deck: Deck, node: Node) => {
  if (node.kind !== "element") return 32;
  if (typeof node.props.fontSize === "number") return node.props.fontSize;
  const style = resolveToken(deck.theme, String(node.props.style ?? "$text.body")) as
    | { size?: number }
    | undefined;
  return style?.size ?? 32;
};

/** A frame's padding on one axis, both sides (numbers or space tokens). */
const padding = (deck: Deck, frame: FrameNode) => {
  const p = (frame.layout as { padding?: unknown }).padding;
  const px = (v: unknown) =>
    typeof v === "number"
      ? v
      : typeof v === "string"
        ? Number(resolveToken(deck.theme, v) ?? 0)
        : 0;
  if (p === undefined || typeof p === "object") {
    const o = (p ?? {}) as Record<string, unknown>;
    return "x" in o ? 2 * px(o.x) : px(o.left) + px(o.right);
  }
  return 2 * px(p);
};

/**
 * A layer's width where the slide makes it plain: a number, or a text filling a column of
 * known width (the stage for the slide's own column). Undefined when it isn't plain.
 */
function plainWidth(deck: Deck, node: Node, parent: FrameNode | undefined, root: FrameNode) {
  if (typeof node.width === "number") return node.width;
  if (!parent || !isTextNode(node) || (node.width ?? "fill") !== "fill") return undefined;
  if (isFreeLayer(node, parent.layout)) return undefined;
  if (parent.layout.mode !== "stack" || (parent.layout.direction ?? "column") === "row") {
    return undefined;
  }
  const outer = parent === root ? deck.stage.width : parent.width;
  return typeof outer === "number" ? outer - padding(deck, parent) : undefined;
}

/** A frame's look that shows: a fill or stroke not transparent nor alpha 0, or a shadow. */
const hasLook = (frame: FrameNode) => {
  const style = frame.style as
    | { fill?: unknown; stroke?: { width?: number; color?: unknown }; shadow?: unknown }
    | undefined;
  const shows = (p: unknown) =>
    p !== undefined && p !== "transparent" && p !== "none" && !/\/0+$/.test(String(p));
  return Boolean(
    style &&
      (shows(style.fill) ||
        (style.stroke && (style.stroke.width ?? 1) > 0 && shows(style.stroke.color ?? "#000")) ||
        style.shadow),
  );
};

/** Structure, words aside: what makes two siblings copies of one component. */
function structure(node: Node): string {
  const own =
    node.kind === "element"
      ? `${node.type}:${String(node.props.style ?? "")}`
      : `${node.layout.mode}:${JSON.stringify(node.style ?? {})}[${node.children
          .map((c) => `${structure(c)}@${c.position?.x},${c.position?.y}`)
          .join(";")}]`;
  return `${node.kind}:${node.width}x${node.height}:${own}`;
}

const isStill = (w: When) => w[0] === -1;
const leavesOf = (nodes: readonly Node[]) =>
  nodes.flatMap((n) => [...walkNodes(n)].map(({ node }) => node));

/** Every slide × level × pacing of the fixtures, with its units and its two runs. */
function* cases() {
  for (const [name, deck] of decks) {
    for (const slide of deck.slides) {
      const units = choreographyUnits(slide, deck.stage);
      for (const motionLevel of MOTION_LEVELS) {
        for (const pacing of CHOREOGRAPHY_PACINGS) {
          const d = { ...deck, motionLevel };
          const s = { ...slide, motionLevel: undefined };
          const run = () => {
            let n = 0;
            return choreograph(d, s, { pacing }, { newId: () => `a${++n}` });
          };
          yield {
            where: `${name} ${slide.id} ${motionLevel} ${pacing}`,
            deck: d,
            slide: s,
            units,
            run,
          };
        }
      }
    }
  }
}

const isDrawing = (u: ChoreographyUnit) => u.drawing === true;
const isConnector = (u: ChoreographyUnit) => u.ends !== undefined;

describe("choreography invariants over real decks (D128)", () => {
  it("has the decks and slides it's meant to guard", () => {
    expect(decks.map(([name]) => name)).toEqual([
      "bees",
      "bicycle",
      "black-holes",
      "city-water",
      "coffee-roasted",
      "coffee",
      "heart",
      "heat-pump-first",
      "heat-pump",
      "internet",
      "life-of-a-star",
      "lighthouse",
      "online-shop",
      "rocket-orbit",
      "solar-panels",
      "vaccines",
      "water-treatment",
      "water",
    ]);
    const all = decks.flatMap(([, d]) => d.slides.map((s) => choreographyUnits(s, d.stage)));
    expect(all.filter((units) => units.some(isDrawing)).length).toBeGreaterThan(10);
    expect(all.filter((units) => units.some(isConnector)).length).toBeGreaterThan(4);
  });

  it("I1–I5 hold on every slide, level and pacing", () => {
    const problems: string[] = [];
    let checked = 0;
    for (const { where, deck, slide, units, run } of cases()) {
      checked++;
      const first = run();
      // I5: deterministic.
      if (JSON.stringify(run()) !== JSON.stringify(first))
        problems.push(`${where}: I5 not deterministic`);
      const { shows, appears, loops, nodes, parents } = playback(deck, slide, first.animations);
      const inside = (id: string, ancestor: string) => {
        for (let at = parents.get(id); at; at = parents.get(at)) if (at === ancestor) return true;
        return false;
      };
      for (const unit of units.filter(isDrawing)) {
        const parts = unit.items ?? [];
        const times = leavesOf(parts).map((n) => shows(n.id));
        const moving = times.filter((t) => !isStill(t));
        // I1: all or nothing.
        if (moving.length > 0 && moving.length < times.length) {
          const still = leavesOf(parts).filter((n) => isStill(shows(n.id)));
          problems.push(
            `${where}: I1 "${unit.node.id}" leaves ${still.map((n) => n.id).join(", ")} still`,
          );
        }
        // I3: one click (a timeline under build: one per event, in order).
        const clicks = new Set(moving.map((t) => t[0]));
        if (unit.events && where.endsWith(" build")) {
          let last = -1;
          for (const event of unit.events) {
            const at = new Set(leavesOf(event).map((n) => shows(n.id)[0]));
            const [click = last] = [...at];
            if (at.size > 1 || click < last) {
              problems.push(`${where}: I3 "${unit.node.id}" event ${event[0]?.id} out of turn`);
            }
            last = click;
          }
        } else if (clicks.size > 1) {
          problems.push(`${where}: I3 "${unit.node.id}" spans clicks ${[...clicks].join(", ")}`);
        }
        // I2 inside the drawing.
        for (const link of unit.links ?? []) {
          const line = shows(link.line);
          const ends = link.ends.map(shows);
          if (isStill(line) ? ends.some((e) => !isStill(e)) : later(latest(ends), line)) {
            problems.push(
              `${where}: I2 "${link.line}" in "${unit.node.id}" before ${link.ends.join(", ")}`,
            );
          }
        }
      }
      // I2 between units.
      const touchedIds = new Set<string>();
      const lines = new Set<string>();
      for (const unit of units.filter(isConnector)) {
        const line = shows(unit.node.id);
        const touches = unit.touches ?? [];
        for (const t of touches) touchedIds.add(t);
        lines.add(unit.node.id);
        const ends = touches.map(appears);
        if (isStill(line) ? ends.some((e) => !isStill(e)) : later(latest(ends), line)) {
          problems.push(`${where}: I2 "${unit.node.id}" before ${touches.join(", ")}`);
        }
      }
      for (const unit of units.filter(isDrawing)) {
        for (const link of unit.links ?? []) lines.add(link.line);
      }
      // I4: loops.
      for (const target of loops) {
        if (lines.has(target)) problems.push(`${where}: I4 connector "${target}" loops`);
        for (const t of touchedIds) {
          if (t === target || inside(t, target) || inside(target, t)) {
            problems.push(`${where}: I4 "${target}" loops, and a connector touches "${t}"`);
          }
        }
        for (const unit of units.filter(isDrawing)) {
          const part = unit.picture
            ? (unit.items ?? []).some((p) => p.id === target || inside(target, p.id))
            : inside(target, unit.node.id);
          if (part) problems.push(`${where}: I4 "${target}", a part of "${unit.node.id}", loops`);
        }
        if (!nodes.has(target)) problems.push(`${where}: loop on a missing layer "${target}"`);
      }
    }
    expect(checked).toBeGreaterThan(700);
    expect(problems).toEqual([]);
  });

  it("I7–I12 and geometric I2 hold on every slide, level and pacing", () => {
    const problems: string[] = [];
    for (const { where, deck, slide, run } of cases()) {
      const level = deck.motionLevel ?? "subtle";
      const { shows, enters, lands, effects, growing, nodes, parents } = playback(
        deck,
        slide,
        run().animations,
      );
      const parentOf = (id: string) => {
        const p = parents.get(id);
        return p ? (nodes.get(p) as FrameNode) : undefined;
      };
      const big = (n: Node) =>
        typeof n.width === "number" &&
        typeof n.height === "number" &&
        n.width >= deck.stage.width / 2 &&
        n.height >= deck.stage.height / 2;
      /** Only a layer covering the stage may grow past it (the slide clips it). */
      const fullBleed = (n: Node) =>
        typeof n.width === "number" &&
        typeof n.height === "number" &&
        n.width >= deck.stage.width * 0.95 &&
        n.height >= deck.stage.height * 0.95;
      const holdsSection = (frame: FrameNode) => {
        let cards = 0;
        for (const { node: inner } of walkNodes(frame)) {
          if (inner === frame || inner.hidden) continue;
          if (
            isTextNode(inner) &&
            /\$text\.(display|h1)$/.test(
              String((inner as { props: { style?: unknown } }).props.style),
            )
          )
            return true;
          if (inner.kind === "frame" && hasLook(inner) && ++cards >= 2) return true;
        }
        return false;
      };
      for (const { node } of walkNodes(slide.root)) {
        if (node.kind !== "frame" || node === slide.root || node.hidden) continue;
        // I7: a frame with a look never shows before what's in it starts to, unless it's a
        // section: half the slide or more, or holding the slide's title or two cards.
        if (hasLook(node) && !big(node) && !holdsSection(node)) {
          const frameShows = shows(node.id);
          const own = enters.get(node.id);
          const landed = own ? (lands.get(node.id) ?? own) : frameShows;
          for (const { node: inner } of walkNodes(node)) {
            if (inner === node || inner.hidden || !isTextNode(inner)) continue;
            const t = shows(inner.id);
            if (t[0] !== frameShows[0] || later(t, landed)) {
              problems.push(`${where}: I7 "${node.id}" shows before its text "${inner.id}"`);
              break;
            }
          }
        }
        // I9: alike sibling frames enter alike (figures aside: only they count up).
        const groups = new Map<string, Node[]>();
        for (const child of node.children) {
          if (child.kind !== "frame" || child.hidden) continue;
          const key = structure(child);
          groups.set(key, [...(groups.get(key) ?? []), child]);
        }
        for (const group of groups.values()) {
          if (group.length < 2) continue;
          const plan = (n: Node) =>
            [...walkNodes(n)].map(({ node: m }) =>
              looksLikeFigure(textOf(m)) ? "*" : (effects.get(m.id) ?? "-"),
            );
          const first = plan(group[0] as Node);
          for (const other of group.slice(1)) {
            const theirs = plan(other);
            if (theirs.some((e, i) => e !== "*" && first[i] !== "*" && e !== first[i])) {
              problems.push(
                `${where}: I9 "${group[0]?.id}" and "${other.id}" are alike but enter as ${first.join(",")} / ${theirs.join(",")}`,
              );
            }
          }
        }
      }
      // I8: count-up only on figures.
      for (const [id, effect] of effects) {
        if (effect !== "count-up") continue;
        const node = nodes.get(id);
        if (!node || !isTextNode(node) || !looksLikeFigure(textOf(node))) {
          problems.push(`${where}: I8 "${id}" counts up "${node ? textOf(node) : "?"}"`);
        }
      }
      // I10: no growing entrance (or pulse) past the stage.
      for (const g of growing) {
        const growth = growthOf(g, level);
        const node = nodes.get(g.id);
        const parent = parentOf(g.id);
        if (growth <= 1 || !node || fullBleed(node)) continue;
        let width = plainWidth(deck, node, parent, slide.root);
        if (width !== undefined && isTextNode(node) && node.kind === "element") {
          if (node.props.align === "center") {
            width = Math.min(width, textOf(node).length * fontSize(deck, node) * 0.55);
          }
        }
        const height = typeof node.height === "number" ? node.height : 0;
        if ((width ?? 0) * growth > deck.stage.width || height * growth > deck.stage.height) {
          problems.push(
            `${where}: I10 "${g.id}" ${g.effect} grows ${width}×${height} by ${growth}`,
          );
        }
      }
      // I2 by geometry: at each end of a free line, the nearest drawn layer (the smallest of
      // those about as near), where every layer near it has a plain size.
      for (const { node: frame } of walkNodes(slide.root)) {
        if (frame.kind !== "frame") continue;
        const free = frame.children.filter((c) => !c.hidden && isFreeLayer(c, frame.layout));
        const sized = (n: Node) => typeof n.width === "number" && typeof n.height === "number";
        const room = typeof frame.width === "number" ? frame.width : deck.stage.width;
        for (const line of free) {
          if (line.kind !== "element" || line.type !== "line" || !sized(line)) continue;
          if ((line.width as number) >= room * 0.6) continue; // an axis keeps its paint order
          const lineShows = shows(line.id);
          // So does a line through two or more layers, both its tips beyond them (an axis
          // along a chart's bars, a timeline's spine; D3, D130).
          const tip = (key: "from" | "to", fallback: { x: number; y: number }) => {
            const p = { ...fallback, ...(line.props[key] as object | undefined) } as {
              x: number;
              y: number;
            };
            return {
              x: (line.position?.x ?? 0) + p.x * (line.width as number),
              y: (line.position?.y ?? 0) + p.y * (line.height as number),
            };
          };
          const tips = [tip("from", { x: 0, y: 0.5 }), tip("to", { x: 1, y: 0.5 })];
          const through = free.filter((n) => {
            if (n === line || !sized(n) || isTextNode(n)) return false;
            const [x, y] = [n.position?.x ?? 0, n.position?.y ?? 0];
            const [w, h] = [n.width as number, n.height as number];
            const outside = (q: { x: number; y: number }) =>
              Math.hypot(Math.max(x - q.x, 0, q.x - (x + w)), Math.max(y - q.y, 0, q.y - (y + h))) >
              8;
            const [a, b] = tips as [{ x: number; y: number }, { x: number; y: number }];
            const crosses =
              Math.max(a.x, b.x) >= x &&
              Math.min(a.x, b.x) <= x + w &&
              Math.max(a.y, b.y) >= y &&
              Math.min(a.y, b.y) <= y + h;
            return crosses && outside(a) && outside(b);
          });
          if (through.length >= 2) continue;
          for (const [key, fallback] of [
            ["from", { x: 0, y: 0.5 }],
            ["to", { x: 1, y: 0.5 }],
          ] as const) {
            const p = { ...fallback, ...(line.props[key] as object | undefined) } as {
              x: number;
              y: number;
            };
            const at = {
              x: (line.position?.x ?? 0) + p.x * (line.width as number),
              y: (line.position?.y ?? 0) + p.y * (line.height as number),
            };
            // A tip on another line (a tree's root line ending on its bus) is at that line,
            // not at the box beyond it (D4 line networks, retest 7).
            const onLine = free.some((m) => {
              if (m === line || m.kind !== "element" || m.type !== "line" || !sized(m))
                return false;
              const [w, h] = [m.width as number, m.height as number];
              const end = (k: "from" | "to", f: { x: number; y: number }) => {
                const q = { ...f, ...(m.props[k] as object | undefined) } as {
                  x: number;
                  y: number;
                };
                return { x: (m.position?.x ?? 0) + q.x * w, y: (m.position?.y ?? 0) + q.y * h };
              };
              const [a, b] = [end("from", { x: 0, y: 0.5 }), end("to", { x: 1, y: 0.5 })];
              const [dx, dy] = [b.x - a.x, b.y - a.y];
              const len = dx * dx + dy * dy;
              const t =
                len === 0
                  ? 0
                  : Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / len));
              return Math.hypot(at.x - (a.x + t * dx), at.y - (a.y + t * dy)) <= 8;
            });
            if (onLine) continue;
            const near = free
              .filter(
                (n) => n !== line && !isTextNode(n) && !(n.kind === "element" && n.type === "line"),
              )
              .map((n) => {
                const x = n.position?.x ?? 0;
                const y = n.position?.y ?? 0;
                const w = typeof n.width === "number" ? n.width : 0;
                const h = typeof n.height === "number" ? n.height : 0;
                const d = Math.hypot(
                  Math.max(x - at.x, 0, at.x - (x + w)),
                  Math.max(y - at.y, 0, at.y - (y + h)),
                );
                return { n, d, area: w * h };
              })
              .filter((c) => c.d <= 80);
            if (near.length === 0 || !near.every((c) => sized(c.n))) continue;
            const nearest = Math.min(...near.map((c) => c.d));
            const end = near
              .filter((c) => c.d <= nearest + 24)
              .reduce((b, c) => (c.area < b.area ? c : b));
            const endShows = shows(end.n.id);
            if (isStill(lineShows) ? !isStill(endShows) : later(endShows, lineShows)) {
              problems.push(`${where}: I2 "${line.id}" shows before its end "${end.n.id}"`);
            }
          }
        }
        // I11 by geometry: a free label never shows before the drawn layer under it, the
        // smallest one painted below it in its frame that holds its anchor (where every
        // layer there has a plain size and the label a plain width).
        // I12: a ground (a graphic painted behind two or more drawn layers whose middles it
        // holds, bigger than each) never shows after them.
        const drawn = free.filter(
          (n) =>
            sized(n) &&
            !isTextNode(n) &&
            n.kind === "element" &&
            n.type !== "line" &&
            !(n.kind === "element" && n.type === "text"),
        );
        const rect = (n: Node) => ({
          x: n.position?.x ?? 0,
          y: n.position?.y ?? 0,
          w: n.width as number,
          h: n.height as number,
        });
        const holds = (n: Node, p: { x: number; y: number }) => {
          const r = rect(n);
          return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
        };
        const paint = (n: Node) => frame.children.indexOf(n);
        for (const label of free) {
          if (!isTextNode(label)) continue;
          // A hugging label is as wide as its words (about 0.55 em a letter, on one line).
          const width =
            typeof label.width === "number"
              ? label.width
              : label.width === "hug"
                ? textOf(label).length * fontSize(deck, label) * 0.55
                : undefined;
          if (width === undefined) continue;
          const lineHeight = fontSize(deck, label) * 1.3;
          const anchor = {
            x: (label.position?.x ?? 0) + width / 2,
            y: (label.position?.y ?? 0) + lineHeight / 2,
          };
          const under = drawn
            .filter((n) => paint(n) < paint(label) && holds(n, anchor))
            .sort((a, b) => rect(a).w * rect(a).h - rect(b).w * rect(b).h)[0];
          if (!under) continue;
          const labelShows = shows(label.id);
          const underShows = shows(under.id);
          if (!isStill(underShows) && (isStill(labelShows) || later(underShows, labelShows))) {
            problems.push(`${where}: I11 "${label.id}" shows before "${under.id}" under it`);
          }
        }
        for (const ground of drawn) {
          const area = rect(ground).w * rect(ground).h;
          const on = drawn.filter((n) => {
            const r = rect(n);
            return (
              n !== ground &&
              paint(n) > paint(ground) &&
              r.w * r.h < area &&
              holds(ground, { x: r.x + r.w / 2, y: r.y + r.h / 2 })
            );
          });
          if (on.length < 2) continue;
          const groundShows = shows(ground.id);
          for (const n of on) {
            const t = shows(n.id);
            if (!isStill(groundShows) && (isStill(t) || later(groundShows, t))) {
              problems.push(`${where}: I12 ground "${ground.id}" shows after "${n.id}" on it`);
              break;
            }
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("I13: a section's look never changes the choreography (a filled wrapper is see-through)", () => {
    // A section: a frame with a look covering half the stage or more both ways, or holding
    // the slide's title (an h1 or display text) or two frames with a look. Stripped of its
    // look, the slide plays the same: its bullets still build one by one.
    // The slide's title: its first h1 or display text that isn't a figure.
    const titleOf = (root: FrameNode) =>
      [...walkNodes(root)].find(({ node }) => {
        const style = node.kind === "element" ? String(node.props.style ?? "") : "";
        return (
          isTextNode(node) &&
          !node.hidden &&
          /\$text\.(display|h1)$/.test(style) &&
          !looksLikeFigure(textOf(node))
        );
      })?.node;
    let title: Node | undefined;
    const isSection = (deck: Deck, frame: FrameNode) => {
      if (!hasLook(frame)) return false;
      if (
        typeof frame.width === "number" &&
        typeof frame.height === "number" &&
        frame.width >= deck.stage.width / 2 &&
        frame.height >= deck.stage.height / 2
      ) {
        return true;
      }
      let cards = 0;
      for (const { node } of walkNodes(frame)) {
        if (node === frame || node.hidden) continue;
        if (node === title) return true;
        if (node.kind === "frame" && hasLook(node) && ++cards >= 2) return true;
      }
      return false;
    };
    const strip = (deck: Deck, node: Node): Node =>
      node.kind === "frame"
        ? {
            ...node,
            ...(isSection(deck, node) && { style: undefined }),
            children: node.children.map((c) => strip(deck, c)),
          }
        : node;
    const plan = (deck: Deck, slide: Slide, pacing: (typeof CHOREOGRAPHY_PACINGS)[number]) => {
      let n = 0;
      const { animations } = choreograph(deck, slide, { pacing }, { newId: () => `a${++n}` });
      return animations.map((a) => `${a.target}:${a.effect?.name}:${a.trigger}`);
    };
    // The fixtures have no section yet: these are the review's (a filled content frame, a
    // titled side panel, a panel holding two cards).
    const text = (id: string, content: string, style = "body") =>
      element("text", { content, style: `$text.${style}` }, { id });
    const bullets = frame({
      id: "list",
      layout: { mode: "stack", gap: 16 },
      children: [text("b1", "First point"), text("b2", "Second point"), text("b3", "Third")],
    });
    const card = (id: string) =>
      frame({
        id,
        layout: { mode: "stack", padding: 24 },
        width: 400,
        style: { fill: "$color.background" },
        children: [text(`${id}-t`, "Card", "h3"), text(`${id}-b`, "Words")],
      });
    const panel = (width: number | "fill", children: Node[]) =>
      frame({
        id: "panel",
        layout: { mode: "stack", padding: 48, gap: 24 },
        width,
        ...(width === "fill" && { height: "fill" as const }),
        style: { fill: "$color.surface", radius: 24 },
        children,
      });
    const synthetic = createDeck({
      title: "Sections",
      slides: [
        createSlide({ id: "fill", children: [panel("fill", [text("t", "Title", "h1"), bullets])] }),
        createSlide({ id: "side", children: [panel(700, [text("t", "Title", "h1"), bullets])] }),
        createSlide({
          id: "two",
          children: [text("t", "Title", "h1"), panel(1200, [card("c1"), card("c2"), bullets])],
        }),
      ],
    });
    const all = [
      ...cases(),
      ...synthetic.slides.flatMap((slide) =>
        MOTION_LEVELS.flatMap((motionLevel) =>
          CHOREOGRAPHY_PACINGS.map((pacing) => ({
            where: `sections ${slide.id} ${motionLevel} ${pacing}`,
            deck: { ...synthetic, motionLevel },
            slide,
          })),
        ),
      ),
    ];
    let sections = 0;
    const problems: string[] = [];
    for (const { where, deck, slide } of all) {
      title = titleOf(slide.root);
      const root = strip(deck, slide.root) as FrameNode;
      if (JSON.stringify(root) === JSON.stringify(slide.root)) continue;
      sections++;
      const pacing = where.split(" ").at(-1) as (typeof CHOREOGRAPHY_PACINGS)[number];
      const bare = plan(deck, { ...slide, root }, pacing);
      if (JSON.stringify(plan(deck, slide, pacing)) !== JSON.stringify(bare)) {
        problems.push(`${where}: I13 a section's look changes its choreography`);
      }
    }
    expect(problems).toEqual([]);
    expect(sections).toBeGreaterThan(0);
  });

  it("I14: lint never flags choreography's own motion as a misfit (one reading, D128)", () => {
    const problems: string[] = [];
    for (const { where, deck, slide, run } of cases()) {
      const animated = { ...slide, animations: run().animations };
      const issues = lintDeck(
        { ...deck, slides: [animated] },
        { motion: { effects: BUILTIN_SHAPES } },
      );
      for (const i of issues) {
        if (i.rule === "effect-misfit") problems.push(`${where}: ${i.message}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("I6: slides with no drawing or connector keep their choreography", async () => {
    const lines: string[] = [];
    for (const { where, deck, slide, units, run } of cases()) {
      if (units.some((u) => isDrawing(u) || isConnector(u))) continue;
      const tokens = slideMotionTokens(deck, slide);
      const steps = scheduleSlide({ ...slide, animations: run().animations }, tokens);
      const played = steps.map((step) =>
        step.animations
          .map(({ animation: a, start, forever }) => {
            const how = `${a.effect?.name ?? "fade"}${a.stagger ? `*${a.stagger.from ?? ""}` : ""}`;
            return `${a.target}[${how}${forever ? " loop" : ""}@${start}]`;
          })
          .join(" "),
      );
      lines.push(`${where}: ${played.join(" | ")}`);
    }
    expect(lines.length).toBeGreaterThan(300);
    await expect(`${lines.join("\n")}\n`).toMatchFileSnapshot(
      "./fixtures/choreography/non-drawing.snap.txt",
    );
  });
});

describe("drawing rules on the fixtures (D128)", () => {
  const unitsOf = (name: string, slideId: string) => {
    const deck = decks.find(([n]) => n === name)?.[1] as Deck;
    const slide = deck.slides.find((s) => s.id === slideId) as Slide;
    return { deck, slide, units: choreographyUnits(slide, deck.stage) };
  };
  const steps = (deck: Deck, slide: Slide, animations: Animation[]) =>
    scheduleSlide({ ...slide, animations }, slideMotionTokens(deck, slide)).map((s) =>
      s.animations.map((a) => a.animation.target),
    );

  it("joins a row of steps by its arrows: each arrow comes with the step it leads to", () => {
    const { deck, slide, units } = unitsOf("coffee-roasted", "s3");
    expect(units.find((u) => u.node.id === "ar1")?.touches).toEqual(["st1", "st2"]);
    const { animations } = choreograph({ ...deck, motionLevel: "lively" }, slide, {
      pacing: "build",
    });
    const clicks = steps(deck, slide, animations);
    const click = (id: string) => clicks.findIndex((s) => s.includes(id));
    expect(click("ar1")).toBe(click("st2"));
    expect(click("ar4")).toBe(click("st5"));
    expect(click("ar1")).toBeGreaterThan(0);
  });

  it("brings a whole machine in on one click, each label with its callout after it", () => {
    const { deck, slide, units } = unitsOf("coffee-roasted", "s2");
    const picture = units.find((u) => u.picture);
    expect(picture?.items?.slice(0, 3).map((n) => n.id)).toEqual([
      "roaster",
      "lbl-hopper",
      "line-hopper",
    ]);
    const { animations } = choreograph({ ...deck, motionLevel: "lively" }, slide, {
      pacing: "build",
    });
    expect(steps(deck, slide, animations).length).toBe(2); // the title, then the machine
  });

  it("finds a callout's ends: the label it starts at and the small part it points to", () => {
    const { units } = unitsOf("bicycle", "s2");
    const bike = units.find((u) => u.node.id === "bike");
    // The label's end also sits on the wheel: both count (D4), the label first.
    const ends = bike?.links?.find((l) => l.line === "ln-cog")?.ends ?? [];
    expect(ends[0]).toBe("lbl-cog");
    expect(ends).toEqual(expect.arrayContaining(["lbl-cog", "cog"]));
    const order = bike?.items?.map((n) => n.id) ?? [];
    expect(order.indexOf("lbl-cog")).toBe(order.indexOf("cog") + 1);
    expect(order.indexOf("ln-cog")).toBe(order.indexOf("lbl-cog") + 1);
  });

  it("fades a full-bleed scrim in, instead of growing or sliding it", () => {
    const { deck, slide } = unitsOf("black-holes", "s4");
    const { animations } = choreograph({ ...deck, motionLevel: "lively" }, slide);
    expect(animations.find((a) => a.target === "s4-scrim")?.effect?.name).toBe("fade-in");
  });
});

describe("connectors read real positions only (D128, review)", () => {
  it("doesn't pair a free line with stack children it isn't near", () => {
    const text = (id: string, content: string, style: string) =>
      element("text", { content, style: `$text.${style}` }, { id });
    const slide = createSlide({
      id: "s",
      children: [
        text("big", "42%", "display"),
        text("cap", "of energy is lost as heat", "h3"),
        element(
          "line",
          {},
          { id: "ln", positioning: "free", position: { x: 20, y: 20 }, width: 200, height: 24 },
        ),
        frame({
          id: "more",
          layout: { mode: "stack" },
          children: [text("p1", "First point", "body"), text("p2", "Second point", "body")],
        }),
      ],
    });
    const deck = { ...createDeck({ title: "t", slides: [slide] }), motionLevel: "lively" as const };
    const units = choreographyUnits(slide, deck.stage);
    expect(units.find((u) => u.node.id === "ln")?.ends).toBeUndefined();
    const { animations } = choreograph(deck, slide, { pacing: "build" });
    const clicks = scheduleSlide({ ...slide, animations }).map((s) =>
      s.animations.map((a) => a.animation.target),
    );
    // The headline opens with its caption; the line is scenery, not stolen into a pair.
    expect(clicks[0]).toEqual(expect.arrayContaining(["big", "cap", "ln"]));
  });
});

describe("the heart retest: cards, figures, icons, growing text (D128 amendment, D7–D10)", () => {
  const heart = decks.find(([n]) => n === "heart")?.[1] as Deck;
  const slideOf = (id: string) => heart.slides.find((s) => s.id === id) as Slide;
  const play = (
    id: string,
    motionLevel: Deck["motionLevel"],
    pacing: (typeof CHOREOGRAPHY_PACINGS)[number],
  ) => {
    const deck = { ...heart, motionLevel };
    const slide = { ...slideOf(id), motionLevel: undefined };
    const result = choreograph(deck, slide, { pacing });
    const steps = scheduleSlide(
      { ...slide, animations: result.animations },
      slideMotionTokens(deck, slide),
    );
    return { ...result, steps, clicks: steps.map((s) => s.animations.map((a) => a.animation)) };
  };
  const effectOf = (animations: readonly Animation[], target: string) =>
    animations.find((a) => a.target === target)?.effect?.name;

  it("D7: a card enters whole, one point under build, never its texts one by one", () => {
    const { clicks } = play("s4", "lively", "build");
    const targets = clicks.map((c) => c.map((a) => a.target));
    for (const card of ["st1", "st2", "st3", "st4"]) {
      expect(targets.filter((t) => t.includes(card))).toHaveLength(1);
    }
    expect(targets.flat()).not.toContain("st1-title");
    // Title, four cards, the trace, the closing line.
    expect(clicks).toHaveLength(7);
    const loop = play("s3", "lively", "build").clicks.map((c) => c.map((a) => a.target));
    expect(loop.flat()).not.toContain("n-rh-title");
    expect(loop.find((c) => c.includes("n-rh"))).toBeDefined();
  });

  it("D8, D9: numbered labels never count up, and alike cards enter alike", () => {
    for (const pacing of CHOREOGRAPHY_PACINGS) {
      const { animations } = play("s4", "intense", pacing);
      expect(animations.some((a) => a.effect?.name === "count-up")).toBe(false);
      const effects = ["st1", "st2", "st3", "st4"].map((id) => effectOf(animations, id));
      expect(new Set(effects).size).toBe(1);
    }
    const units = choreographyUnits(slideOf("s4"), heart.stage, heart.theme);
    expect(units.filter((u) => /^st\d$/.test(u.node.id)).map((u) => u.role)).toEqual([
      "body",
      "body",
      "body",
      "body",
    ]);
  });

  it("D4 by estimated size: a callout waits for the paragraph card it points at", () => {
    const units = choreographyUnits(slideOf("s2"), heart.stage, heart.theme);
    const callout = units.find((u) => u.node.id === "s2-callout");
    expect(callout?.ends?.map((u) => u.node.id)).toEqual(["heart-art", "s2-card"]);
    const { steps } = play("s2", "absurd", "auto");
    const at = (id: string) => steps[0]?.animations.find((a) => a.animation.target === id)?.start;
    expect(at("s2-callout")).toBeGreaterThan(at("s2-card") ?? Number.POSITIVE_INFINITY);
  });

  it("D6: a slide-wide title doesn't zoom 2× at absurd: it zooms from the most that fits", () => {
    const { animations, notes } = play("s2", "absurd", "auto");
    const zoom = animations.find((a) => a.target === "s2-title")?.effect;
    // 1728 px wide in the slide's middle: from its middle it fits up to 1920 / 1728 ≈ 1.11×.
    expect(zoom).toEqual({ name: "zoom-in", params: { scale: 1.11 } });
    expect(notes.join(" ")).toMatch(/"s2-title" \(1\.11×\).* in from less than "absurd"/);
  });

  it("D10: an imported icon enters whole, with its caption, and outlines fade", () => {
    const s1 = play("s1", "lively", "auto").animations;
    expect(effectOf(s1, "s1-icon")).toBe("zoom-in");
    expect(s1.some((a) => a.target.startsWith("s1-icon-"))).toBe(false);
    const s5 = play("s5", "lively", "build");
    const targets = s5.clicks.map((c) => c.map((a) => a.target));
    // The title, each valve with its label, then the closing line.
    expect(targets).toEqual([["s5-title"], ["s5-open"], ["s5-closed", "s5-arrow"], ["s5-body"]]);
    // In a drawing, a stroke-only part fades like a line instead of growing from small.
    // (At subtle: lively's 1.4× zoom of the heart's outline, from its middle, would pass the
    // slide's bottom edge, so the whole drawing slides there, D6.)
    const s2 = play("s2", "subtle", "auto").animations;
    expect(effectOf(s2, "ha-aorta")).toBe("fade-in");
    expect(effectOf(s2, "ha-ra")).toBe("scale-in");
  });

  it("a full-width trace is a visual, not an accent", () => {
    const units = choreographyUnits(slideOf("s4"), heart.stage, heart.theme);
    expect(units.find((u) => u.node.id === "s4-ecg")?.role).toBe("visual");
    const { animations, notes } = play("s4", "subtle", "auto");
    expect(effectOf(animations, "s4-ecg")).toBe("fade-in");
    expect(notes.join(" ")).not.toMatch(/s4-ecg/);
  });
});

describe("the review's cases (D128 amendment)", () => {
  const free = (x: number, y: number, width: number, height: number) => ({
    positioning: "free" as const,
    position: { x, y },
    width,
    height,
  });
  const rect = (id: string, x: number, y: number, w: number, h: number) =>
    element("shape", { shape: "rect", fill: "$color.primary" }, { id, ...free(x, y, w, h) });
  const run = (slide: Slide, motionLevel: Deck["motionLevel"] = "lively", pacing = "auto") => {
    const deck = { ...createDeck({ title: "t", slides: [slide] }), motionLevel };
    let n = 0;
    const result = choreograph(
      deck,
      slide,
      { pacing: pacing as "auto" },
      { newId: () => `a${++n}` },
    );
    const steps = scheduleSlide({ ...slide, animations: result.animations });
    return { ...result, order: steps.flatMap((s) => s.animations.map((a) => a.animation.target)) };
  };

  it("an arrow with a label by its head still waits for the box it points at", () => {
    const slide = createSlide({
      id: "s",
      children: [
        frame({
          id: "d",
          layout: { mode: "absolute" },
          width: 1000,
          height: 400,
          children: [
            rect("A", 0, 100, 100, 100),
            rect("B", 700, 100, 100, 100),
            element(
              "line",
              { from: { x: 0, y: 0.5 }, to: { x: 1, y: 0.5 } },
              { id: "arrow", ...free(100, 140, 600, 20) },
            ),
            element(
              "text",
              { content: "yes", style: "$text.caption" },
              { id: "yes", ...free(640, 110, 40, 20) },
            ),
          ],
        }),
      ],
    });
    const { order } = run(slide);
    expect(order.indexOf("arrow")).toBeGreaterThan(order.indexOf("B"));
    expect(order.indexOf("arrow")).toBeGreaterThan(order.indexOf("yes"));
  });

  it("a drawing with a look enters as itself: its frame never shows empty", () => {
    const tile = frame({
      id: "tile",
      layout: { mode: "absolute" },
      width: 400,
      height: 400,
      style: { fill: "$color.surface" },
      children: [
        rect("p1", 20, 20, 100, 100),
        rect("p2", 200, 20, 100, 100),
        element(
          "text",
          { content: "Tile", style: "$text.caption" },
          { id: "cap", ...free(20, 300, 100, 30) },
        ),
      ],
    });
    const slide = createSlide({
      id: "s",
      children: [element("text", { content: "Title", style: "$text.h1" }, { id: "t" }), tile],
    });
    const build = run(slide, "lively", "build");
    expect(build.animations.find((a) => a.target === "tile")).toBeDefined();
    expect(build.animations.some((a) => a.target === "p1")).toBe(false);
  });

  it("a stack whose every layer is free reads in flow order, like a canvas", () => {
    const slide = createSlide({
      id: "s",
      children: [
        frame({
          id: "d",
          layout: { mode: "stack" },
          width: 1000,
          height: 400,
          children: [
            rect("right", 800, 10, 50, 50),
            rect("left", 10, 10, 50, 50),
            rect("mid", 400, 10, 50, 50),
          ],
        }),
      ],
    });
    const units = choreographyUnits(slide, { width: 1920, height: 1080 });
    expect(units[0]?.items?.map((n) => n.id)).toEqual(["left", "mid", "right"]);
  });

  it("a drawing with a line deep inside it is a diagram: it never floats as the hero", () => {
    const group = frame({
      id: "g",
      layout: { mode: "absolute" },
      ...free(100, 50, 300, 200),
      children: [
        rect("g1", 0, 0, 100, 100),
        element("line", {}, { id: "gl", ...free(0, 100, 200, 20) }),
      ],
    });
    const slide = createSlide({
      id: "s",
      children: [
        element("text", { content: "Title", style: "$text.h1" }, { id: "t" }),
        frame({
          id: "d",
          layout: { mode: "absolute" },
          width: 1000,
          height: 400,
          children: [group, rect("x", 500, 100, 200, 200)],
        }),
      ],
    });
    const { animations } = run(slide, "lively");
    expect(animations.some((a) => a.repeat === "forever")).toBe(false);
  });

  it("stays linear on lines and shapes piled on one spot", () => {
    const pile = (n: number) =>
      createSlide({
        id: "s",
        children: [
          frame({
            id: "d",
            layout: { mode: "absolute" },
            width: 1920,
            height: 1080,
            children: [
              ...Array.from({ length: n }, (_, i) =>
                rect(`r${i}`, 500 + (i % 7), 500 + (i % 5), 60, 40),
              ),
              ...Array.from({ length: n }, (_, i) =>
                element("line", {}, { id: `l${i}`, ...free(500, 500, 100, 20) }),
              ),
              ...Array.from({ length: n }, (_, i) =>
                element(
                  "text",
                  { content: "lbl", style: "$text.caption" },
                  { id: `t${i}`, ...free(520, 510, 40, 20) },
                ),
              ),
            ],
          }),
        ],
      });
    const time = (n: number) => {
      const slide = pile(n);
      let best = Number.POSITIVE_INFINITY;
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now();
        run(slide);
        best = Math.min(best, performance.now() - t0);
      }
      return best;
    };
    time(200); // warm up
    const small = time(200);
    const big = time(2000);
    expect(big / Math.max(small, 1)).toBeLessThan(35);
    expect(big).toBeLessThan(1500);
  });
});

describe("the water retest and the second review (D128, second amendment)", () => {
  const STAGE = { width: 1920, height: 1080 };
  const free = (x: number, y: number, width: number | "hug", height?: number) => ({
    positioning: "free" as const,
    position: { x, y },
    width,
    ...(height !== undefined && { height }),
  });
  const rect = (id: string, x: number, y: number, w: number, h: number, fill = "$color.primary") =>
    element("shape", { shape: "rect", fill }, { id, ...free(x, y, w, h) });
  const txt = (id: string, content: string, style = "body", extra: Record<string, unknown> = {}) =>
    element("text", { content, style: `$text.${style}` }, { id, ...extra });
  const run = (
    slide: Slide,
    motionLevel: Deck["motionLevel"] = "lively",
    pacing: "auto" | "build" | "focus" = "auto",
    emphasize?: string[],
  ) => {
    const deck = { ...createDeck({ title: "t", slides: [slide] }), motionLevel };
    let n = 0;
    const result = choreograph(
      deck,
      slide,
      { pacing, ...(emphasize && { emphasize }) },
      { newId: () => `a${++n}` },
    );
    const steps = scheduleSlide({ ...slide, animations: result.animations });
    return {
      ...result,
      steps,
      order: steps.flatMap((s) => s.animations.map((a) => a.animation.target)),
    };
  };
  const water = () => {
    const deck = decks.find(([n]) => n === "water-treatment")?.[1] as Deck;
    return { deck, slide: deck.slides.find((s) => s.id === "s3") as Slide };
  };

  it("A: a label enters after the layer it sits on, not the one a passing arrow ends at", () => {
    const { deck, slide } = water();
    for (const motionLevel of MOTION_LEVELS) {
      for (const pacing of CHOREOGRAPHY_PACINGS) {
        let n = 0;
        const d = { ...deck, motionLevel };
        const { animations } = choreograph(d, slide, { pacing }, { newId: () => `a${++n}` });
        const { shows } = playback(d, slide, animations);
        for (const [label, under] of [
          ["lbl-water", "water"],
          ["lbl-sand", "sand"],
          ["lbl-gravel", "gravel"],
          ["lbl-clean", "clean"],
        ] as const) {
          const where = `${motionLevel} ${pacing} ${label}`;
          expect(later(shows(under), shows(label)), where).toBe(false);
        }
      }
    }
    const picture = choreographyUnits(slide, deck.stage).find((u) => u.picture);
    const items = picture?.items?.map((n) => n.id) ?? [];
    expect(items.indexOf("lbl-clean")).toBe(items.indexOf("clean") + 1);
  });

  it("B: the tank behind the layers enters first and never grows past the slide", () => {
    const { deck, slide } = water();
    for (const motionLevel of MOTION_LEVELS) {
      for (const pacing of CHOREOGRAPHY_PACINGS) {
        let n = 0;
        const d = { ...deck, motionLevel };
        const { animations } = choreograph(d, slide, { pacing }, { newId: () => `a${++n}` });
        const { shows, effects, loops } = playback(d, slide, animations);
        const where = `${motionLevel} ${pacing}`;
        for (const part of ["inlet", "water", "sand", "gravel", "clean", "outlet"]) {
          expect(later(shows("tank"), shows(part)), `${where} ${part}`).toBe(false);
        }
        expect(["zoom-in", "pop-in"], where).not.toContain(effects.get("tank"));
        expect(loops, where).not.toContain("tank");
      }
    }
  });

  it("1: a slide-wide filled frame is a section: its bullets still build one by one", () => {
    const bullets = (id: string) =>
      frame({
        id,
        layout: { mode: "stack", gap: 16 },
        children: [
          txt(`${id}-1`, "First point"),
          txt(`${id}-2`, "Second"),
          txt(`${id}-3`, "Third"),
        ],
      });
    const sections = [
      // Covering the slide (the root's content frame given a fill).
      frame({
        id: "panel",
        layout: { mode: "stack", padding: 64 },
        width: "fill",
        height: "fill",
        style: { fill: "$color.surface" },
        children: [txt("t", "Why it matters", "h1"), bullets("list")],
      }),
      // A left panel holding the title, narrower than half the slide.
      frame({
        id: "panel",
        layout: { mode: "stack", padding: 32 },
        width: 800,
        style: { fill: "$color.surface", stroke: { width: 1, color: "$color.border" } },
        children: [txt("t", "Why it matters", "h1"), bullets("list")],
      }),
    ];
    for (const panel of sections) {
      const slide = createSlide({ id: "s", children: [panel] });
      const { steps } = run(slide, "lively", "build");
      const clicks = steps.filter((st) =>
        st.animations.some((a) => a.animation.target.startsWith("list-")),
      );
      expect(clicks).toHaveLength(3);
    }
    // A small filled card is still a card: it enters whole.
    const card = frame({
      id: "card",
      layout: { mode: "stack", padding: 24 },
      width: 500,
      style: { fill: "$color.surface" },
      children: [txt("ct", "A card", "h3"), bullets("list")],
    });
    const slide = createSlide({ id: "s", children: [txt("t", "Title", "h1"), card] });
    expect(run(slide, "lively", "build").animations.some((a) => a.target === "card")).toBe(true);
  });

  it("2: emphasizing a text in a card, or one card of a grid, punches just that layer", () => {
    const card = (id: string, label: string) =>
      frame({
        id,
        layout: { mode: "stack", padding: 24 },
        width: 400,
        style: { fill: "$color.surface" },
        children: [txt(`${id}-t`, label, "h3"), txt(`${id}-b`, "Some words")],
      });
    const slide = createSlide({
      id: "s",
      children: [
        txt("t", "Title", "h1"),
        frame({
          id: "grid",
          layout: { mode: "grid", columns: 3, gap: 24 },
          children: [card("w1", "One"), card("w2", "Two"), card("w3", "Three")],
        }),
        card("solo", "Alone"),
      ],
    });
    const pulses = (ids: string[]) =>
      run(slide, "lively", "focus", ids)
        .animations.filter((a) => a.effect?.name === "pulse")
        .map((a) => a.target);
    expect(pulses(["w3"])).toEqual(["w3"]);
    expect(pulses(["solo-t"])).toEqual(["solo-t"]);
  });

  it("3: the hero never picks one of several alike cards", () => {
    const tile = (id: string) =>
      frame({
        id,
        layout: { mode: "absolute" },
        width: 400,
        height: 400,
        style: { fill: "$color.surface" },
        children: [rect(`${id}-a`, 20, 20, 160, 160), rect(`${id}-b`, 200, 200, 160, 160)],
      });
    const slide = createSlide({
      id: "s",
      children: [
        txt("t", "Title", "h1"),
        // Not a list (a text beside them): each card is a unit of its own.
        frame({
          id: "row",
          layout: { mode: "stack", direction: "row" },
          children: [txt("lead", "Three of a kind"), tile("x1"), tile("x2"), tile("x3")],
        }),
      ],
    });
    const { animations } = run(slide, "lively");
    expect(animations.filter((a) => a.repeat === "forever").map((a) => a.target)).toEqual([]);
  });

  it("4: seventy dots painted first don't hide a label's box from it", () => {
    const dots = Array.from({ length: 70 }, (_, i) =>
      element(
        "shape",
        { shape: "ellipse", fill: "$color.muted" },
        {
          id: `dot${i}`,
          // In the label's cell of the index, on the box, not under the label.
          ...free(330 + (i % 10) * 4, 330 + Math.floor(i / 10) * 4, 3, 3),
        },
      ),
    );
    const slide = createSlide({
      id: "s",
      children: [
        frame({
          id: "d",
          layout: { mode: "absolute" },
          width: 1600,
          height: 900,
          children: [
            ...dots,
            rect("box", 200, 200, 300, 300),
            element(
              "text",
              { content: "Box", style: "$text.caption" },
              {
                id: "lbl",
                ...free(380, 440, 60, 24),
              },
            ),
            rect("far", 1200, 300, 100, 100),
          ],
        }),
      ],
    });
    const items =
      choreographyUnits(slide, STAGE)
        .find((u) => u.drawing)
        ?.items?.map((n) => n.id) ?? [];
    expect(items.indexOf("lbl")).toBe(items.indexOf("box") + 1);
  });

  it("5: a vector-only frame is an icon only at icon size; a big one is a drawing", () => {
    // What an SVG import makes: an absolute frame of vector layers.
    const vectors = (id: string, w: number, h: number) =>
      frame({
        id,
        layout: { mode: "absolute" },
        width: w,
        height: h,
        children: [0, 1, 2].map((i) =>
          element(
            "vector",
            { path: "M0 0 L10 10 L0 10 Z", fill: "$color.primary" },
            {
              id: `${id}-v${i}`,
              ...free(i * (w / 3), 0, w / 3, h),
            },
          ),
        ),
      });
    const slide = createSlide({
      id: "s",
      children: [
        txt("t", "Title", "h1"),
        frame({
          id: "row",
          layout: { mode: "stack", direction: "row" },
          children: [
            vectors("icon", 120, 120),
            txt("b", "Words beside it"),
            vectors("art", 900, 700),
          ],
        }),
      ],
    });
    const units = choreographyUnits(slide, STAGE);
    // The icon enters whole, one layer; the illustration's parts enter in turn.
    const layers = units.flatMap((u) => u.items ?? [u.node]).map((n) => n.id);
    expect(layers).toContain("icon");
    expect(layers).not.toContain("icon-v0");
    expect(layers).toContain("art-v0");
    expect(layers).not.toContain("art");
  });

  it("6: an empty look (transparent fill, stroke width 0, alpha 0) doesn't make a card", () => {
    for (const style of [
      { fill: "transparent" },
      { fill: "$color.surface/0" },
      { stroke: { width: 0, color: "$color.border" } },
      { fill: "#ffffff00" },
    ]) {
      const slide = createSlide({
        id: "s",
        children: [
          txt("t", "Title", "h1"),
          frame({
            id: "list",
            layout: { mode: "stack" },
            style: style as never,
            children: [txt("p1", "One"), txt("p2", "Two"), txt("p3", "Three")],
          }),
        ],
      });
      const unit = choreographyUnits(slide, STAGE).find((u) => u.node.id === "list");
      expect(unit?.items?.length, JSON.stringify(style)).toBe(3);
    }
  });

  it("7: alike copies play alike even when one caption runs longer", () => {
    const tile = (id: string, caption: string) =>
      frame({
        id,
        layout: { mode: "stack" },
        children: [
          element("image", { src: "asset:abc" }, { id: `${id}-pic`, width: 160, height: 120 }),
          txt(`${id}-cap`, caption, "caption"),
        ],
      });
    const slide = createSlide({
      id: "s",
      children: [
        txt("t", "Title", "h1"),
        frame({
          id: "row",
          layout: { mode: "stack", direction: "row" },
          children: [
            txt("lead", "Three of a kind"),
            tile("c1", "Thirty characters of caption!!"),
            tile("c2", "Thirty characters of caption!!"),
            tile("c3", "Sixty characters of caption, which runs past the usual cap."),
          ],
        }),
      ],
    });
    const units = choreographyUnits(slide, STAGE);
    const shape = (id: string) => {
      const u = units.find((v) => v.node.id === id || v.items?.some((i) => i.id === id));
      return u ? `${u.node.id === id ? "own" : "in"}:${u.items ? "items" : "one"}` : "none";
    };
    expect(new Set(["c1", "c2", "c3"].map(shape)).size).toBe(1);
  });

  it("8: a photo beside a lead, or over a body sentence, is two units, not a captioned picture", () => {
    const pair = (direction: "row" | "column", style: string, words: string) =>
      createSlide({
        id: "s",
        children: [
          txt("t", "Title", "h1"),
          frame({
            id: "pair",
            layout: { mode: "stack", direction },
            children: [
              element("image", { src: "asset:abc" }, { id: "img", width: 400, height: 300 }),
              txt("words", words, style),
            ],
          }),
        ],
      });
    const isOne = (slide: Slide) =>
      choreographyUnits(slide, STAGE).some((u) => u.node.id === "pair" && !u.items);
    expect(isOne(pair("row", "lead", "A lead next to the photo"))).toBe(false);
    expect(isOne(pair("column", "body", "A sentence of body, 31 chars."))).toBe(false);
    expect(isOne(pair("column", "caption", "Fig. 1: the plant"))).toBe(true);
  });

  it("9: a figure is a well-formed number with a short unit, never a heading or a year", () => {
    for (const t of [
      "42%",
      "$4.2M",
      "3×",
      "12k",
      "1,200 °C",
      "2.1 billion",
      "1,000,000",
      "~40 kg",
    ]) {
      expect(isFigure(t), t).toBe(true);
    }
    for (const t of [
      "10 tips",
      "5 Ways",
      "7 Habits",
      "2026",
      "2026 roadmap",
      "1,2,3",
      "1.000.000",
      "1. Fill",
      "#2 Pick",
    ]) {
      expect(isFigure(t), t).toBe(false);
    }
    // The display style is the big-number style: any one word may follow there.
    expect(isFigure("70 cherries", true)).toBe(true);
    expect(countUpMisfit("1. Screen")).toMatch(/step's number/);
    expect(countUpMisfit("2026")).toMatch(/year/);
    // Two numbers both count up from 0 at once (D8, retest 4): mid-count it reads "0 in 1".
    expect(countUpMisfit("1 in 3 bites")).toMatch(
      /every number in it counts up at once \(1 and 3\)/,
    );
    const slide = createSlide({
      id: "s",
      children: [txt("h", "10 tips", "h1"), txt("b", "Words")],
    });
    expect(choreographyUnits(slide, STAGE).find((u) => u.node.id === "h")?.role).toBe("title");
  });

  it("10–11: the title is the first h1 or display, before any h2, whatever a card holds", () => {
    const slide = createSlide({
      id: "s",
      children: [
        txt("kicker", "Section 2", "h2"),
        frame({
          id: "card",
          layout: { mode: "stack", padding: 24 },
          width: 500,
          style: { fill: "$color.surface" },
          children: [txt("ch", "Card head", "h2"), txt("cb", "Words")],
        }),
        txt("real", "Real Title", "h1"),
      ],
    });
    const units = choreographyUnits(slide, STAGE);
    expect(units.find((u) => u.node.id === "real")?.role).toBe("title");
    expect(units.find((u) => u.node.id === "kicker")?.role).toBe("body");
    expect(units.filter((u) => u.role === "title")).toHaveLength(1);
  });

  it("12: a centered free fill is the frame less twice its offset, as the renderer draws it", () => {
    const slide = createSlide({
      id: "s",
      layout: { mode: "absolute" },
      children: [
        element(
          "text",
          { content: "Wide", style: "$text.h1" },
          {
            id: "w",
            positioning: "free",
            position: { x: 100, y: 0 },
            anchor: { x: "center" },
            width: "fill",
          },
        ),
      ],
    });
    expect(slideGeometry(slide, STAGE).reach("w")?.width).toBe(1920 - 200);
  });
});

describe("the heat pump retest (D129): labels beside parts, figures in cards, where layers grow", () => {
  const heat = (name: string) => decks.find(([n]) => n === name)?.[1] as Deck;
  const STAGE = { width: 1920, height: 1080 };
  const sized = (n: Node) => typeof n.width === "number" && typeof n.height === "number";
  const rectOf = (n: Node) => ({
    x: n.position?.x ?? 0,
    y: n.position?.y ?? 0,
    w: typeof n.width === "number" ? n.width : 0,
    h: typeof n.height === "number" ? n.height : 0,
  });
  const gap = (a: ReturnType<typeof rectOf>, b: ReturnType<typeof rectOf>) =>
    Math.hypot(
      Math.max(0, b.x - (a.x + a.w), a.x - (b.x + b.w)),
      Math.max(0, b.y - (a.y + a.h), a.y - (b.y + b.h)),
    );
  const isLineNode = (n: Node) => n.kind === "element" && n.type === "line";
  /** A callout group: a frame of lines and texts only, with a line. */
  const isCalloutGroup = (n: Node) =>
    n.kind === "frame" &&
    !hasLook(n) &&
    n.children.some(isLineNode) &&
    n.children.every((c) => c.hidden || isLineNode(c) || isTextNode(c));
  /** Where a line's ends are in its frame (`dx`, `dy`: its group's offset). */
  const tips = (line: Node, dx = 0, dy = 0) => {
    if (line.kind !== "element" || !sized(line)) return [];
    const r = rectOf(line);
    return (["from", "to"] as const).map((key) => {
      const fallback = key === "from" ? { x: 0, y: 0.5 } : { x: 1, y: 0.5 };
      const p = { ...fallback, ...(line.props[key] as object | undefined) } as {
        x: number;
        y: number;
      };
      return { x: dx + r.x + p.x * r.w, y: dy + r.y + p.y * r.h };
    });
  };
  const endsOf = (n: Node) =>
    isLineNode(n)
      ? tips(n)
      : n.kind === "frame"
        ? n.children
            .filter(isLineNode)
            .flatMap((l) => tips(l, n.position?.x ?? 0, n.position?.y ?? 0))
        : [];

  it("I15–I17 hold on every slide, level and pacing", () => {
    const problems: string[] = [];
    const judged = { labels: 0, callouts: 0, cards: 0 };
    for (const { where, deck, slide, units, run } of cases()) {
      const level = deck.motionLevel ?? "subtle";
      const { shows, enters, effects, nodes } = playback(deck, slide, run().animations);
      // The frames the engine draws as drawings (their parts enter in an order, D3).
      const drawings = new Set(units.filter((u) => u.drawing).map((u) => u.node.id));
      for (const { node: frame } of walkNodes(slide.root)) {
        if (frame.kind !== "frame" || !drawings.has(frame.id)) continue;
        const free = frame.children.filter((c) => !c.hidden && isFreeLayer(c, frame.layout));
        const paint = (n: Node) => frame.children.indexOf(n);
        const drawn = free.filter(
          (n) => sized(n) && !isTextNode(n) && !isLineNode(n) && !isCalloutGroup(n),
        );
        const holds = (n: Node, p: { x: number; y: number }) => {
          const r = rectOf(n);
          return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
        };
        const grounds = new Set(
          drawn.filter((g) => {
            const r = rectOf(g);
            return (
              drawn.filter((n) => {
                const m = rectOf(n);
                return (
                  n !== g &&
                  paint(n) > paint(g) &&
                  m.w * m.h < r.w * r.h &&
                  holds(g, { x: m.x + m.w / 2, y: m.y + m.h / 2 })
                );
              }).length >= 2
            );
          }),
        );
        const lineEnds = free.filter((n) => isLineNode(n) || isCalloutGroup(n)).flatMap(endsOf);
        // I15: a label beside its part.
        for (const label of free) {
          if (!isTextNode(label)) continue;
          // A label's box: its width (a hugging one as wide as its words, 0.55 em a letter),
          // its height or one line.
          const width =
            typeof label.width === "number"
              ? label.width
              : label.width === "hug"
                ? textOf(label).length * fontSize(deck, label) * 0.55
                : undefined;
          if (width === undefined) continue;
          // A centered label's words sit in its box's middle.
          const words = Math.min(width, textOf(label).length * fontSize(deck, label) * 0.55);
          const centered = label.kind === "element" && label.props.align === "center";
          const r = {
            ...rectOf(label),
            ...(centered && { x: (label.position?.x ?? 0) + (width - words) / 2 }),
            w: centered ? words : width,
            h: typeof label.height === "number" ? label.height : fontSize(deck, label) * 1.3,
          };
          const anchor = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
          const on = drawn.some(
            (n) => !grounds.has(n) && paint(n) < paint(label) && holds(n, anchor),
          );
          const touched = lineEnds.some((p) => gap(r, { x: p.x, y: p.y, w: 0, h: 0 }) <= 80);
          if (on || touched) continue;
          // The nearest part, clearly (the next one at least 24 px farther: else it's a toss-up).
          const [near, next] = drawn
            .filter((n) => !grounds.has(n))
            .map((n) => ({ n, d: gap(r, rectOf(n)), area: rectOf(n).w * rectOf(n).h }))
            .filter((c) => c.d <= 80 + 24)
            .sort((a, b) => a.d - b.d || a.area - b.area);
          if (!near || near.d > 80 || (next && next.d < near.d + 24)) continue;
          if (!near) continue;
          judged.labels++;
          const labelShows = shows(label.id);
          const partShows = shows(near.n.id);
          if (!isStill(partShows) && (isStill(labelShows) || later(partShows, labelShows))) {
            problems.push(`${where}: I15 "${label.id}" shows before "${near.n.id}" beside it`);
          }
        }
        // I16: a callout group after what its lines touch.
        for (const group of free.filter(isCalloutGroup)) {
          const groupShows = shows(group.id);
          for (const at of endsOf(group)) {
            const near = drawn
              .filter((n) => n !== group)
              .map((n) => ({
                n,
                d: gap(rectOf(n), { ...at, w: 0, h: 0 }),
                area: rectOf(n).w * rectOf(n).h,
              }))
              .filter((c) => c.d <= 80);
            if (near.length === 0) continue;
            const nearest = Math.min(...near.map((c) => c.d));
            const end = near.filter((c) => c.d <= nearest + 24).sort((a, b) => a.area - b.area)[0];
            if (!end) continue;
            judged.callouts++;
            const endShows = shows(end.n.id);
            if (isStill(groupShows) ? !isStill(endShows) : later(endShows, groupShows)) {
              problems.push(`${where}: I16 "${group.id}" shows before "${end.n.id}" it points at`);
            }
          }
        }
      }
      // I17: a card entering whole counts its figures up with it.
      if (level === "lively" || level === "intense" || level === "absurd") {
        const figure = /^[^\p{L}\d]{0,3}\d{1,3}(?:,\d{3})*(?:\.\d+)?\s?(?:%|\p{L}{1,3})?$/u;
        for (const { node: card } of walkNodes(slide.root)) {
          if (card.kind !== "frame" || card.hidden || !hasLook(card) || !enters.has(card.id)) {
            continue;
          }
          for (const { node: inner } of walkNodes(card)) {
            if (inner === card || inner.kind !== "element" || !isTextNode(inner)) continue;
            const style = String(inner.props.style ?? "");
            const text = textOf(inner);
            const large = /\$text\.(display|h1|h2|h3|lead)$/.test(style);
            if (
              !large ||
              !figure.test(text) ||
              /^\d+0s$/.test(text) ||
              /^(1\d|2[01])\d\d$/.test(text) ||
              /^\d[.)]?$/.test(text) || // a step's lone number
              /^0\d/.test(text) // a zero-padded step label ("01")
            ) {
              continue;
            }
            judged.cards++;
            if (effects.get(inner.id) !== "count-up") {
              problems.push(
                `${where}: I17 "${inner.id}" ("${text}") in card "${card.id}" doesn't count up`,
              );
            } else if (later(shows(inner.id), enters.get(card.id) ?? STILL)) {
              problems.push(`${where}: I17 "${inner.id}" counts up after its card "${card.id}"`);
            }
          }
        }
      }
      if (!nodes) problems.push(where);
    }
    expect(problems).toEqual([]);
    // Not vacuous: real labels beside parts, callout groups and stat cards were judged.
    expect(judged.labels).toBeGreaterThan(100);
    expect(judged.callouts).toBeGreaterThan(20);
    expect(judged.cards).toBeGreaterThan(20);
  });

  it("I18: no zoom or pop grows a layer past the stage's edges, judged where it sits", () => {
    const problems: string[] = [];
    let judged = 0;
    for (const { where, deck, slide, run } of cases()) {
      const level = deck.motionLevel ?? "subtle";
      const { growing, nodes, parents } = playback(deck, slide, run().animations);
      const root = slide.root;
      // A plain place: free layers of free frames up to the slide (start anchors), or a
      // child of the slide's own column (left-set, from its left padding).
      const placeOf = (n: Node): { x: number; y?: number; w: number; h?: number } | undefined => {
        const parent = nodes.get(parents.get(n.id) ?? "") as FrameNode | undefined;
        if (!parent) return undefined;
        if (isFreeLayer(n, parent.layout)) {
          if (!sized(n) || n.anchor) return undefined;
          const up = parent === root ? { x: 0, y: 0 } : placeOf(parent);
          if (!up || up.y === undefined) return undefined;
          const r = rectOf(n);
          return { x: up.x + r.x, y: up.y + r.y, w: r.w, h: r.h };
        }
        if (parent !== root || root.layout.mode !== "stack") return undefined;
        if ((root.layout.direction ?? "column") !== "column") return undefined;
        if (!["start", "stretch", undefined].includes(root.layout.align)) return undefined;
        const p = (root.layout as { padding?: unknown }).padding;
        const px = (v: unknown) =>
          typeof v === "number"
            ? v
            : typeof v === "string"
              ? Number(resolveToken(deck.theme, v))
              : 0;
        const o = (typeof p === "object" && p !== null ? p : {}) as Record<string, unknown>;
        const left = p === undefined ? 0 : typeof p === "object" ? px(o.left ?? o.x ?? 0) : px(p);
        if (typeof n.width === "number") return { x: left, w: n.width };
        if (!isTextNode(n) || n.kind !== "element" || n.props.align === "center") return undefined;
        if (n.width === "hug") {
          return { x: left, w: textOf(n).length * fontSize(deck, n) * 0.55 };
        }
        return undefined;
      };
      for (const g of growing) {
        const growth = growthOf(g, level);
        const node = nodes.get(g.id);
        if (growth <= 1 || !node) continue;
        const at = placeOf(node);
        if (!at || !Number.isFinite(at.x) || at.w <= 0) continue;
        if (at.w >= STAGE.width * 0.95 && (at.h ?? 0) >= STAGE.height * 0.95) continue;
        judged++;
        const cx = at.x + at.w / 2;
        const half = (at.w * growth) / 2;
        const past = Math.max(half - cx, cx + half - deck.stage.width);
        // The engine estimates text a little differently: allow a few pixels.
        if (past > 4) {
          problems.push(
            `${where}: I18 "${g.id}" ${g.effect} ${growth} passes the side by ${Math.round(past)} px`,
          );
        }
        if (at.y !== undefined && at.h !== undefined) {
          const cy = at.y + at.h / 2;
          const halfH = (at.h * growth) / 2;
          const pastY = Math.max(halfH - cy, cy + halfH - deck.stage.height);
          if (pastY > 4) {
            problems.push(
              `${where}: I18 "${g.id}" ${g.effect} ${growth} passes the top or bottom by ${Math.round(pastY)} px`,
            );
          }
        }
      }
    }
    expect(judged).toBeGreaterThan(100);
    expect(problems).toEqual([]);
  });

  it("1: the first build of slide 3: every note and label follows the part it names", () => {
    const deck = heat("heat-pump-first");
    const slide = deck.slides[0] as Slide;
    const items =
      choreographyUnits(slide, deck.stage, deck.theme)
        .find((u) => u.drawing)
        ?.items?.map((n) => n.id) ?? [];
    const after = (part: string, label: string) =>
      expect(items.indexOf(label), `${label} after ${part}`).toBeGreaterThan(items.indexOf(part));
    // The panel first; nothing floats on it before its part.
    expect(items[0]).toBe("s3-ground");
    for (const part of ["valve", "evap", "comp", "cond"]) {
      after(`s3-${part}`, `s3-${part}-label`); // on it
      after(`s3-${part}`, `s3-note-${part}`); // beside it
      expect(items.indexOf(`s3-note-${part}`) - items.indexOf(`s3-${part}`)).toBeLessThanOrEqual(2);
    }
    after("s3-house", "s3-house-label");
    // The "Heat in" and "Heat out" label + arrow groups wait for what their arrows touch.
    after("s3-evap", "s3-g-heat-in");
    after("s3-cond", "s3-g-heat-out");
    after("s3-house", "s3-g-heat-out");
  });

  it("1: the real slide 3: the callout groups wait for the groups they point at", () => {
    const deck = heat("heat-pump");
    const slide = deck.slides.find((s) => s.id === "s3") as Slide;
    const drawing = choreographyUnits(slide, deck.stage, deck.theme).find((u) => u.drawing);
    const items = drawing?.items?.map((n) => n.id) ?? [];
    expect(items.indexOf("s3-g-heat-in")).toBeGreaterThan(items.indexOf("s3-g-evap"));
    expect(items.indexOf("s3-g-heat-out")).toBeGreaterThan(items.indexOf("s3-g-house"));
    expect(drawing?.links).toEqual(
      expect.arrayContaining([
        { line: "s3-g-heat-in", ends: expect.arrayContaining(["s3-g-evap"]) },
        { line: "s3-g-heat-out", ends: expect.arrayContaining(["s3-g-cond", "s3-g-house"]) },
      ]),
    );
  });

  it("2: stat cards count their figures up as they enter; a range doesn't count", () => {
    const deck = heat("heat-pump");
    const slide = { ...(deck.slides.find((s) => s.id === "s5") as Slide), motionLevel: undefined };
    for (const motionLevel of ["lively", "intense", "absurd"] as const) {
      for (const pacing of CHOREOGRAPHY_PACINGS) {
        const d = { ...deck, motionLevel };
        const { animations } = choreograph(d, slide, { pacing });
        const { enters, effects } = playback(d, slide, animations);
        const where = `${motionLevel} ${pacing}`;
        const stats: [string, string][] = [
          ["s5-k2", "s5-n2"], // "COP 3.5"
          ["s5-k3", "s5-n3"], // "50%"
        ];
        for (const [card, figure] of stats) {
          expect(effects.get(figure), where).toBe("count-up");
          expect(enters.get(figure), where).toEqual(enters.get(card));
        }
        expect(effects.get("s5-n1"), where).not.toBe("count-up"); // "300–400%"
      }
    }
    // Below lively nothing counts up, in a card or alone.
    for (const motionLevel of ["calm", "subtle"] as const) {
      const { animations } = choreograph({ ...deck, motionLevel }, slide, { pacing: "build" });
      expect(animations.some((a) => a.effect?.name === "count-up")).toBe(false);
    }
    expect(isFigure("COP 3.5")).toBe(true);
    expect(isFigure("300–400%")).toBe(false);
  });

  it("3: a hugging, left-set title never grows past the slide's left edge", () => {
    const deck = heat("heat-pump");
    const slide = { ...(deck.slides.find((s) => s.id === "s8") as Slide), motionLevel: undefined };
    const geometry = slideGeometry(slide, deck.stage, deck.theme);
    // 1320 px of words at x = 96: grown 1.3× from its middle it starts 102 px off the slide.
    expect(geometry.grownPast("s8-title", 1.3)).toMatchObject({ side: "left" });
    expect(Math.round(geometry.grownPast("s8-title", 1.3)?.by ?? 0)).toBe(102);
    expect(geometry.grownPast("s8-title", 1.1)).toBeUndefined();
    for (const motionLevel of MOTION_LEVELS) {
      const { animations } = choreograph({ ...deck, motionLevel }, slide);
      const zoom = animations.find((a) => a.target === "s8-title" && a.effect?.name === "zoom-in");
      const from = (zoom?.effect?.params as { scale?: number } | undefined)?.scale;
      if (zoom) expect(geometry.grownPast("s8-title", from ?? 2), motionLevel).toBeUndefined();
    }
  });

  it("4: what D8 says is never a figure", () => {
    for (const t of ["COP 3.5", "USD 4.2M", "2000 users", "1500 kg", "60 min", "12,500"]) {
      expect(isFigure(t), t).toBe(true);
    }
    for (const t of [
      "1856",
      "1000",
      "2199",
      "1970s",
      "'90s",
      "300–400%",
      "3-4×",
      "$10 to $20",
      "TOP 10",
      "ISO 9001",
      "12,50",
    ]) {
      expect(isFigure(t), t).toBe(false);
    }
    expect(countUpMisfit("1856")).toMatch(/a year/);
    expect(countUpMisfit("2026 roadmap")).toMatch(/a year/);
    // Retest 7: a year with its era or "circa" is a date ("312 BC" read "63 BC" mid-count).
    for (const t of ["312 BC", "AD 79", "c. 850", "1500 BCE", "3000 BC", "ca. 1450s", "79 A.D."]) {
      expect(isFigure(t), t).toBe(false);
      expect(isFigure(t, true), t).toBe(false);
      expect(countUpMisfit(t, "h1"), t).toMatch(/a date/);
    }
    // Retest 8 review: the era is written in capitals; "3 ad" or "12 ce" aren't dates.
    for (const t of ["3 ad", "12 ce", "5 bc"]) {
      expect(countUpMisfit(t, "h1") ?? "", t).not.toMatch(/a date/);
    }
    expect(countUpMisfit("1970s")).toMatch(/a decade/);
    expect(countUpMisfit("'90s")).toMatch(/a decade/);
    expect(countUpMisfit("300–400%")).toMatch(/a range/);
    expect(countUpMisfit("1.000.000")).toMatch(/a run of digits/);
    expect(countUpMisfit("5 tips for choosing a heat pump", "h1")).toMatch(
      /a heading led by a number/,
    );
    // Not a heading: still not a figure, with a plain reason. In display, a figure.
    expect(countUpMisfit("5 tips for choosing a heat pump", "body")).toMatch(
      /words after the figure \("tips for choosing a heat pump"\) make it a phrase/,
    );
    expect(countUpMisfit("70 cherries", "display")).toBeUndefined();
    // The retest's mixed texts (vaccines deck): each gets the reason that fits it best.
    expect(countUpMisfit("3 of 4 doses", "display")).toMatch(/counts up at once \(3 and 4\)/);
    expect(countUpMisfit("Phase 3", "display")).toMatch(/a label \("Phase 3"\)/);
    expect(countUpMisfit("Step 2", "h3")).toMatch(/a label/);
    expect(countUpMisfit("mRNA-1273 in 2020", "h1")).toMatch(/a code or a name \("mRNA-1273"\)/);
    expect(countUpMisfit("COVID-19")).toMatch(/a code or a name/);
    // Text with no digit is the effect's own warning (it just fades in), not this one.
    expect(countUpMisfit("Words only", "h1")).toBeUndefined();
  });
});

describe("the D129 review: what grows, where boxes sit, what's a figure, labels between parts", () => {
  const deckOf = (slide: Slide, motionLevel: Deck["motionLevel"]) => ({
    ...createDeck({ title: "t", slides: [slide] }),
    motionLevel,
  });
  const misfits = (deck: Deck, slide: Slide, animations: Animation[]) =>
    lintDeck(
      { ...deck, slides: [{ ...slide, animations }] },
      { motion: { effects: BUILTIN_SHAPES } },
    ).filter((i) => i.rule === "effect-misfit");
  const effectOn = (animations: Animation[], id: string) =>
    animations.find((a) => a.target === id)?.effect;
  const text = (id: string, content: string, style = "body", extra = {}) =>
    element("text", { content, style: `$text.${style}` }, { id, ...extra });
  const card = (id: string, figure: string) =>
    frame({
      id,
      width: "fill",
      style: { fill: "$color.surface" },
      layout: { mode: "stack", padding: 32 },
      children: [text(`${id}-n`, figure, "display"), text(`${id}-t`, "of homes", "body")],
    });

  it("1: an emphasis grows like an entrance: a pulse swells only as far as fits, else flashes", () => {
    // "Two columns": a title, then a row taking the rest of the column's height.
    const columns = createSlide({
      layout: { mode: "stack", padding: 96, gap: 24 },
      children: [
        text("title", "Two sides", "h1"),
        frame({
          id: "columns",
          height: "fill",
          layout: { mode: "stack", direction: "row", gap: 48 },
          children: [text("left", "One side of it."), text("right", "The other side.")],
        }),
      ],
    });
    for (const level of MOTION_LEVELS) {
      const deck = deckOf(columns, level);
      const { animations } = choreograph(deck, columns, {
        pacing: "focus",
        emphasize: ["columns"],
      });
      expect(misfits(deck, columns, animations), level).toEqual([]);
    }
    // The row's height is what the title leaves (1080 − 192 − title − gap), not the column's.
    const geometry = slideGeometry(columns, STAGE_OF(columns));
    expect(geometry.reach("columns")?.height).toBeLessThan(1080 - 192 - 24 - 50);
    // A band nearly as wide as the slide can't pulse at all: it flashes.
    const band = createSlide({
      layout: { mode: "stack", padding: 96 },
      children: [
        text("title", "A band", "h1"),
        element(
          "shape",
          { shape: "rect", fill: "$color.primary" },
          {
            id: "band",
            positioning: "free",
            position: { x: 10, y: 400 },
            width: 1900,
            height: 200,
          },
        ),
      ],
    });
    const deck = deckOf(band, "intense");
    const { animations, notes } = choreograph(deck, band, { pacing: "focus", emphasize: ["band"] });
    const punch = animations.filter((a) => a.target === "band").at(-1);
    expect(punch?.effect?.name).toBe("flash");
    expect(misfits(deck, band, animations)).toEqual([]);
    expect(notes.join(" ")).not.toMatch(/"band" \(/);
  });

  it("2: a row of fill cards in a column is as wide as the column, shared by its cards", () => {
    const row = createSlide({
      layout: { mode: "stack", padding: 96, gap: 32 },
      children: [
        text("title", "Heat pumps by the numbers", "h1"),
        frame({
          id: "row",
          layout: { mode: "stack", direction: "row", gap: 24 },
          children: [card("c0", "42%"), card("c1", "3.5×"), card("c2", "60%")],
        }),
      ],
    });
    const geometry = slideGeometry(row, STAGE_OF(row));
    const each = (1728 - 2 * 24) / 3;
    for (const id of ["c0", "c1", "c2"]) expect(geometry.reach(id)?.width).toBeCloseTo(each);
    // A zoom on an edge card is cut off at the slide's edge: lint says so…
    const zoom = (id: string): Animation => ({
      id: `z-${id}`,
      target: id,
      trigger: "withPrevious",
      effect: { name: "zoom-in", params: { scale: 2 } },
    });
    const deck = deckOf(row, "absurd");
    const sides = misfits(deck, row, [zoom("c0"), zoom("c2")]).map((i) => i.message);
    expect(sides[0]).toMatch(/"c0".* past the slide's left edge/);
    expect(sides[1]).toMatch(/"c2".* past the slide's right edge/);
    // …and choreography zooms them only as far as fits, at every level.
    for (const level of MOTION_LEVELS) {
      const d = deckOf(row, level);
      for (const pacing of CHOREOGRAPHY_PACINGS) {
        const { animations } = choreograph(d, row, { pacing });
        expect(misfits(d, row, animations), `${level} ${pacing}`).toEqual([]);
      }
    }
  });

  it("3: a wrapping row's places aren't guessed: no false crop, growth judged by size", () => {
    const cards = Array.from({ length: 8 }, (_, i) =>
      frame({
        id: `w${i}`,
        width: 400,
        height: 200,
        style: { fill: "$color.surface" },
        layout: { mode: "stack", padding: 24 },
        children: [text(`w${i}-t`, `Card ${i + 1}`, "h3")],
      }),
    );
    const wrapped = createSlide({
      layout: { mode: "stack", padding: 96, gap: 32 },
      children: [
        text("title", "Eight cards", "h1"),
        frame({
          id: "wrap",
          layout: { mode: "stack", direction: "row", gap: 24, wrap: true },
          children: cards,
        }),
      ],
    });
    const geometry = slideGeometry(wrapped, STAGE_OF(wrapped));
    // On one line, the eighth card would sit 1459 px past the right edge; it's on the second.
    expect(geometry.grownPast("w7", 1.4)).toBeUndefined();
    for (const level of MOTION_LEVELS) {
      const deck = deckOf(wrapped, level);
      const { animations, notes } = choreograph(deck, wrapped);
      expect(misfits(deck, wrapped, animations), level).toEqual([]);
      // Its cards aren't held back from growing by a guessed place.
      expect(notes.join(" "), level).not.toMatch(/"w\d"|"wrap"/);
    }
  });

  it("5, 9: what reads as a label, a name or a time span isn't a figure", () => {
    for (const t of [
      "01",
      "007",
      "02.",
      "5G",
      "3D",
      "2FA",
      "1st",
      "22nd",
      "10% to 20%",
      "1970s",
      "'90s",
    ]) {
      expect(isFigure(t), t).toBe(false);
      expect(isFigure(t, true), t).toBe(false);
    }
    expect(countUpMisfit("01")).toMatch(/a zero-padded label \("01"\)/);
    expect(countUpMisfit("1st")).toMatch(/an ordinal/);
    expect(countUpMisfit("5G")).toMatch(/a name/);
    expect(countUpMisfit("10% to 20%")).toMatch(/a range/);
    // Seconds, magnitudes and units of measure count; so do quantities of four digits.
    for (const t of ["10s", "60s", "90s", "4K", "10GB", "0.5", "1500 kg", "2000 users"]) {
      expect(isFigure(t), t).toBe(true);
    }
    expect(isFigure("1200 calories", true)).toBe(true);
    expect(isFigure("1500 customers", true)).toBe(true);
    expect(countUpMisfit("1500 customers", "display")).toBeUndefined();
    expect(countUpMisfit("2026 roadmap", "display")).toMatch(/a year/);
    // "01 / 02 / 03" step cards enter as cards: their numbers don't count up.
    const steps = createSlide({
      layout: { mode: "stack", padding: 96, gap: 32 },
      children: [
        text("title", "Three steps", "h1"),
        frame({
          id: "steps",
          layout: { mode: "stack", direction: "row", gap: 24 },
          children: ["01", "02", "03"].map((n, i) => card(`s${i}`, n)),
        }),
      ],
    });
    for (const level of ["lively", "intense", "absurd"] as const) {
      const { animations } = choreograph(deckOf(steps, level), steps);
      expect(
        animations.some((a) => a.effect?.name === "count-up"),
        level,
      ).toBe(false);
    }
    // A slide titled "5G" keeps it as its title (a name, not a figure).
    const titled = createSlide({
      layout: { mode: "stack", padding: 96 },
      children: [text("five", "5G", "h1"), text("body", "What changes for phones.")],
    });
    const units = choreographyUnits(titled, STAGE_OF(titled));
    expect(units.find((u) => u.node.id === "five")?.role).toBe("title");
  });

  it("11: a callout group fades in, like the line it's made of", () => {
    const deck = decks.find(([n]) => n === "heat-pump-first")?.[1] as Deck;
    const slide = { ...(deck.slides[0] as Slide), motionLevel: undefined };
    for (const level of ["subtle", "lively", "intense", "absurd"] as const) {
      const { animations } = choreograph({ ...deck, motionLevel: level }, slide);
      expect(effectOn(animations, "s3-g-heat-in")?.name, level).toBe("fade-in");
      expect(effectOn(animations, "s3-g-heat-out")?.name, level).toBe("fade-in");
    }
  });

  it("a pop springs past its size as far as the level's bounce takes it, and less when that's too far", () => {
    expect(springOvershoot(0)).toBe(0);
    const pop = (level: keyof typeof MOTION_LEVEL_SCALES) => growthOf({ effect: "pop-in" }, level);
    expect(pop("lively")).toBeCloseTo(1.11, 1);
    expect(pop("absurd")).toBeGreaterThan(1.3);
    expect(pop("absurd")).toBeLessThan(1.5);
    // On the solar slide's three cards, absurd pops spring less, and say so.
    const deck = decks.find(([n]) => n === "solar-panels")?.[1] as Deck;
    const slide = { ...(deck.slides.find((x) => x.id === "s2") as Slide), motionLevel: undefined };
    const { animations, notes } = choreograph({ ...deck, motionLevel: "absurd" }, slide, {
      pacing: "build",
    });
    const bounce = (effectOn(animations, "c1")?.params as { bounce?: number } | undefined)?.bounce;
    expect(bounce).toBeGreaterThanOrEqual(0.1);
    expect(bounce).toBeLessThan(1);
    expect(notes.join(" ")).toMatch(/"c1" \(1\.\d+×\).* pop in springing less than "absurd" does/);
  });

  it("a label midway between two parts waits for both", () => {
    const box = (id: string, x: number) =>
      element("shape", { shape: "rect" }, { id, position: { x, y: 100 }, width: 300, height: 200 });
    const drawing = createSlide({
      layout: { mode: "stack", padding: 96 },
      children: [
        text("title", "Old and new", "h1"),
        frame({
          id: "pair",
          width: 1000,
          height: 400,
          layout: { mode: "absolute" },
          children: [
            box("a", 0),
            element(
              "text",
              { content: "vs", style: "$text.h3", align: "center" },
              { id: "vs", position: { x: 300, y: 170 }, width: 100, height: 60 },
            ),
            box("b", 400),
            element(
              "shape",
              { shape: "ellipse" },
              { id: "dot", position: { x: 800, y: 150 }, width: 100, height: 100 },
            ),
          ],
        }),
      ],
    });
    const items =
      choreographyUnits(drawing, STAGE_OF(drawing))
        .find((u) => u.drawing)
        ?.items?.map((n) => n.id) ?? [];
    expect(items.indexOf("vs")).toBeGreaterThan(items.indexOf("a"));
    expect(items.indexOf("vs")).toBeGreaterThan(items.indexOf("b"));
  });
});

const STAGE_OF = (_slide: Slide) => createDeck({ title: "t" }).stage;

describe("retest 4 (the vaccines deck): labels between parts, rows, one-ended arrows", () => {
  const vaccines = decks.find(([n]) => n === "vaccines")?.[1] as Deck;
  const slideOf = (id: string) =>
    ({ ...vaccines.slides.find((s) => s.id === id), motionLevel: undefined }) as Slide;
  /** The slide with "vs" moved to `x` (the agent tried 812 and 840). */
  const withVs = (x: number) => {
    const slide = slideOf("s6");
    const move = (node: Node): Node =>
      node.id === "s6-vs"
        ? { ...node, position: { x, y: node.position?.y ?? 0 } }
        : node.kind === "frame"
          ? { ...node, children: node.children.map(move) }
          : node;
    return { ...slide, root: move(slide.root) as FrameNode };
  };

  it('1: "vs" between "Natural infection" and "Vaccine" waits for both, at every level and pacing', () => {
    for (const x of [812, 840]) {
      const slide = withVs(x);
      for (const motionLevel of MOTION_LEVELS) {
        for (const pacing of CHOREOGRAPHY_PACINGS) {
          const deck = { ...vaccines, motionLevel };
          const { shows } = playback(deck, slide, choreograph(deck, slide, { pacing }).animations);
          const where = `x ${x} ${motionLevel} ${pacing}`;
          for (const part of ["s6-v1", "s6-v2"]) {
            if (isStill(shows(part))) continue;
            expect(later(shows(part), shows("s6-vs")), `${where}: "vs" before ${part}`).toBe(false);
          }
        }
      }
    }
  });

  it("7: a two-row diagram reads row by row: the second row after the whole first", () => {
    const units = choreographyUnits(slideOf("s6"), vaccines.stage, vaccines.theme).map(
      (u) => u.node.id,
    );
    const firstRow = ["s6-b1", "s6-b2", "s6-b3", "s6-b4", "s6-b5"];
    const secondRow = ["s6-v1", "s6-vs", "s6-v2"];
    const lastOfFirst = Math.max(...firstRow.map((id) => units.indexOf(id)));
    for (const id of secondRow) expect(units.indexOf(id), id).toBeGreaterThan(lastOfFirst);
    // Notes under their boxes stay with their row, right after their box.
    expect(units.indexOf("s6-n2")).toBe(units.indexOf("s6-b2") + 1);
    expect(units.indexOf("s6-vn1")).toBe(units.indexOf("s6-v1") + 1);
  });

  it("2, 3: choreography never loops an arrow that touches a part at one end, or that part", () => {
    const slide = slideOf("s10");
    for (const motionLevel of MOTION_LEVELS) {
      for (const pacing of CHOREOGRAPHY_PACINGS) {
        const { animations } = choreograph({ ...vaccines, motionLevel }, slide, { pacing });
        const looped = animations
          .filter((a) => a.repeat === "forever")
          .map((a) => a.target)
          .filter((t) => t === "s10-arr" || t === "s10-dot");
        expect(looped, `${motionLevel} ${pacing}`).toEqual([]);
      }
    }
    expect(slideGeometry(slide, vaccines.stage, vaccines.theme).connectors.get("s10-arr")).toEqual([
      "s10-dot",
    ]);
  });
});

describe("retest 5 (the internet deck) and the retest-4 review: ties, symbols, timelines", () => {
  const internet = decks.find(([n]) => n === "internet")?.[1] as Deck;
  const slideOf = (id: string) =>
    ({ ...internet.slides.find((s) => s.id === id), motionLevel: undefined }) as Slide;
  const run = (
    slide: Slide,
    motionLevel: Deck["motionLevel"],
    pacing: "auto" | "build" | "focus",
    deck = internet,
  ) => choreograph({ ...deck, motionLevel }, slide, { pacing }).animations;
  /** Each click's layers, in order: [step][target]. */
  const clicks = (slide: Slide, animations: Animation[]) =>
    scheduleSlide({ ...slide, animations }).map((step) => [
      ...new Set(step.animations.map((a) => a.animation.target)),
    ]);
  const free = (x: number, y: number, width: number, height?: number) => ({
    positioning: "free" as const,
    position: { x, y },
    width,
    ...(height !== undefined && { height }),
  });
  const loops = (animations: Animation[]) =>
    animations.filter((a) => a.repeat === "forever").map((a) => a.target);

  it('5: a symbol is never the title: "+" in h1 between two boxes is a label after both', () => {
    const slide = slideOf("s3-first");
    const units = choreographyUnits(slide, internet.stage, internet.theme);
    expect(units.find((u) => u.role === "title")?.node.id).toBe("s3f-title");
    const ids = units.map((u) => u.node.id);
    expect(ids.indexOf("s3f-plus")).toBeGreaterThan(ids.indexOf("s3f-b8"));
    for (const motionLevel of MOTION_LEVELS) {
      const steps = clicks(slide, run(slide, motionLevel, "build"));
      expect(steps[0]?.[0], motionLevel).toBe("s3f-title");
      // "+" joins b7 and b8: it comes on b8's click, right after it.
      const b8 = steps.findIndex((s) => s.includes("s3f-b8"));
      expect(steps[b8]?.includes("s3f-plus"), motionLevel).toBe(true);
    }
  });

  it("8: a callout group laid out as a column (an arrow over its label) waits for its part", () => {
    const slide = slideOf("s3-first");
    const unit = choreographyUnits(slide, internet.stage, internet.theme).find(
      (u) => u.node.id === "s3f-callout",
    );
    expect(unit?.ends?.map((u) => u.node.id)).toContain("s3f-b8");
    const steps = clicks(slide, run(slide, "lively", "build"));
    const b8 = steps.findIndex((s) => s.includes("s3f-b8"));
    expect(steps[b8]).toContain("s3f-callout");
    expect(steps.flat()).not.toContain("s3f-call-arrow");
  });

  it("6: a timeline builds one event per click, each dot with its year and caption", () => {
    const slide = slideOf("s4");
    for (const motionLevel of ["subtle", "lively", "absurd"] as const) {
      const steps = clicks(slide, run(slide, motionLevel, "build"));
      expect(steps[0], motionLevel).toEqual(expect.arrayContaining(["s4-title", "s4-spine"]));
      for (const n of [1, 2, 3, 4, 5]) {
        // The last click also starts the timeline's loop at absurd.
        expect(steps[n]?.slice(0, 3), `${motionLevel} event ${n}`).toEqual([
          `s4-d${n}`,
          `s4-y${n}`,
          `s4-c${n}`,
        ]);
      }
    }
  });

  it('7: "→" between two cards in a stack row comes with the later card, never before it', () => {
    const slide = slideOf("s9");
    for (const motionLevel of MOTION_LEVELS) {
      const steps = clicks(slide, run(slide, motionLevel, "build"));
      const at = (id: string) => steps.findIndex((s) => s.includes(id));
      expect(at("s9-x1"), motionLevel).toBe(at("s9-c2"));
      expect(steps[at("s9-c2")]?.indexOf("s9-x1")).toBeGreaterThan(
        steps[at("s9-c2")]?.indexOf("s9-c2") ?? 99,
      );
      expect(at("s9-x2"), motionLevel).toBe(at("s9-c3"));
    }
  });

  it("9: a line's joins are what it touches: the dots its spine passes, the box its end is on", () => {
    const geometry = (id: string) =>
      slideGeometry(slideOf(id), internet.stage, internet.theme).connectors;
    // Moved off the drawing (a spine over a panel of dots and texts), the spine names its dots.
    const s4 = slideOf("s4");
    const spineOnly: Slide = {
      ...s4,
      root: {
        ...s4.root,
        children: s4.root.children.map((c) =>
          c.id === "s4-canvas" && c.kind === "frame"
            ? {
                ...c,
                children: c.children.filter(
                  (n) => !n.id.startsWith("s4-y") && !n.id.startsWith("s4-c"),
                ),
              }
            : c,
        ),
      },
    };
    expect(
      slideGeometry(spineOnly, internet.stage, internet.theme).connectors.get("s4-spine"),
    ).toEqual(["s4-d1", "s4-d2", "s4-d3", "s4-d4", "s4-d5"]);
    expect(geometry("s4").get("s4-spine")).toEqual(["s4-d1", "s4-d2", "s4-d3", "s4-d4", "s4-d5"]);
    // An arrow from a box to the next names the boxes, not the note 75 px off its tail.
    expect(geometry("s3").get("s3-arr1")).toEqual(["s3-b1", "s3-b2"]);
    // Never the panel under the diagram.
    for (const [line, ends] of geometry("s3")) expect(ends, line).not.toContain("s3-panel");
  });

  it("10: a column's heading (its lead) comes with the title, then a bullet a click (D130)", () => {
    const slide = slideOf("s8");
    for (const motionLevel of MOTION_LEVELS) {
      const animations = run(slide, motionLevel, "build");
      const left = animations.filter((a) => a.target === "s8-left");
      // The paragraph numbers keep their meaning: the heading is paragraph 1 (D130).
      expect(left.map((a) => a.effect?.params?.paragraph)).toEqual([1, 2, 3]);
      const steps = scheduleSlide({ ...slide, animations }).map((step) =>
        step.animations
          .filter((a) => a.animation.effect?.name === "paragraph-in")
          .map((a) => `${a.animation.target}#${a.animation.effect?.params?.paragraph}`),
      );
      expect(steps[0], motionLevel).toEqual(["s8-left#1", "s8-right#1"]);
      expect(steps.slice(1).every((s) => s.length === 1)).toBe(true);
    }
  });

  it("review 3: free lines on the root tie what they touch, as lint reads them", () => {
    const title = element("text", { content: "Title", style: "$text.h1" }, { id: "t" });
    const box = (id: string, x: number) =>
      element(
        "shape",
        { shape: "rect", fill: "$color.primary" },
        { id, ...free(x, 500, 300, 200) },
      );
    const arrow = (id: string, x: number, w: number) =>
      element("line", { end: "arrow" }, { id, ...free(x, 588, w, 24) });
    const slides = [
      // An arrow from nowhere to a box's right edge.
      createSlide({ id: "one", children: [title, box("a", 300), arrow("arr", 640, 200)] }),
      // Two boxes and the connector between them.
      createSlide({
        id: "two",
        children: [title, box("a", 300), arrow("arr", 600, 200), box("b", 800)],
      }),
    ];
    for (const slide of slides) {
      const deck = createDeck({ title: "t", slides: [slide] });
      for (const motionLevel of MOTION_LEVELS) {
        for (const pacing of CHOREOGRAPHY_PACINGS) {
          const looped = loops(run(slide, motionLevel, pacing, deck));
          expect(looped, `${slide.id} ${motionLevel} ${pacing}`).not.toContain("a");
          expect(looped).not.toContain("b");
          expect(looped).not.toContain("arr");
        }
      }
    }
  });

  it("review 4: display figures count up; what doesn't, says why", () => {
    for (const t of [
      "99.9% uptime",
      "1.5M users",
      "3× faster",
      "50K+",
      "1M+",
      "$9/mo",
      "4.8★",
      "120 m²",
    ]) {
      expect(isFigure(t, true), t).toBe(true);
      expect(countUpMisfit(t, "display"), t).toBeUndefined();
    }
    for (const t of ["50K+", "1M+", "$9/mo", "4.8★", "120 m²", "$9.99 / month"]) {
      expect(isFigure(t), t).toBe(true);
    }
    expect(countUpMisfit("#1", "display")).toMatch(/a rank \("#1"\), not a quantity/);
    expect(countUpMisfit("#1 in sales", "h1")).toMatch(/a rank/);
    expect(countUpMisfit("120 m2", "display")).toMatch(/a unit with a digit \("m2"\)/);
    expect(countUpMisfit("Up to 40%", "display")).toMatch(/words before the number \("Up to"\)/);
    expect(countUpMisfit("99.9% uptime", "h2")).toMatch(/a word after the figure \("uptime"\)/);
    expect(countUpMisfit("12-month", "display")).toMatch(/a number joined to its word/);
    expect(countUpMisfit("7", "display")).toMatch(/a lone digit/);
    expect(countUpMisfit("Lv. 5", "display")).toMatch(/a label \("Lv\. 5"\)/);
    // No message calls a figure-shaped text "a number among words" any more.
    for (const t of ["#1", "0", "Up to 40%", "12-month", "3× faster"]) {
      expect(countUpMisfit(t, "h1") ?? "", t).not.toMatch(/a number among words/);
    }
  });
});
