/**
 * Measure a rendered slide: bounds, overflow and the colors text is drawn in, in stage pixels.
 *
 * Overflow is measured geometrically (content rects vs the box), not with `scrollHeight`:
 * centered content (a slide root with `justify: center`, a text box with
 * `verticalAlign: middle`) spills out of both ends, and `scrollHeight` only sees the bottom.
 */
import {
  type BoxPoint,
  compositeOver,
  contrastRatio,
  flattenLayers,
  MAX_TEXT_LINES,
  type NodeMeasurement,
  parseCssColor,
  type Rect,
  type Rgba,
  type SlideMeasurement,
  type TextSample,
  toRgbString,
} from "@veloce/core";
import { type Area, parseGradient, rangesUnder, samplesIn } from "./gradient-sample.js";

const MAX_TEXT_SAMPLES = 12;

/**
 * `probes`: points (fractions of the layer's box) where a graphic paints, from core's
 * `graphicProbes`; what's painted behind each is reported as `behind`, for lint's
 * `invisible-graphic` (D127 §13).
 */
export function measureSlide(
  stage: HTMLElement,
  slideId: string,
  elements: ReadonlyMap<string, HTMLElement>,
  probes?: ReadonlyMap<string, readonly BoxPoint[]>,
): SlideMeasurement {
  const width = stage.offsetWidth;
  const height = stage.offsetHeight;
  const stageRect = stage.getBoundingClientRect();
  // The stage may be CSS-scaled to fit the window; report everything in unscaled stage pixels.
  const scale = width > 0 && stageRect.width > 0 ? stageRect.width / width : 1;
  const toStage = (r: DOMRect | Rect): Rect => ({
    x: round((("left" in r ? r.left : r.x) - stageRect.left) / scale),
    y: round((("top" in r ? r.top : r.y) - stageRect.top) / scale),
    width: round(r.width / scale),
    height: round(r.height / scale),
  });
  const styles = new Map<Element, CSSStyleDeclaration>();
  const style = (el: Element) => {
    let s = styles.get(el);
    if (!s) {
      s = el.ownerDocument.defaultView?.getComputedStyle(el) ?? (el as HTMLElement).style;
      styles.set(el, s);
    }
    return s;
  };

  const nodes: Record<string, NodeMeasurement> = {};
  cache = { rects: new Map(), painted: new Map() };
  try {
    for (const [id, el] of elements) {
      if (el.getClientRects().length === 0) continue; // display: none (hidden, or in a hidden frame)
      const box = el.getBoundingClientRect();
      const m: NodeMeasurement = { bounds: toStage(box) };
      const isFrame = el.classList.contains("v-frame");
      const clipped = style(el).overflow === "hidden";
      const content = isFrame ? childRects(el, style, scale) : contentRects(el, style);
      const overflow = clipped ? null : overflowOf(box, content, scale);
      if (overflow) m.overflow = overflow;
      if (!isFrame) {
        const text = textSamples(el, stage, style);
        if (text.length) m.text = text;
        const lines = textLines(el).map(toStage);
        if (lines.length) m.textLines = lines;
      }
      const points = probes?.get(id);
      if (points?.length) m.behind = behindPoints(el, stage, style, scale, points);
      nodes[id] = m;
    }
  } finally {
    cache = null;
  }
  return { slideId, stage: { width, height }, nodes };
}

const round = (v: number) => Math.round(v * 10) / 10;

/**
 * Rects of a frame's flow children (their own overflow is reported on them). Free layers
 * (absolutely positioned) don't count: they're placed on purpose, and a sticker hanging past
 * its card's corner is a design, not a frame too small for its content. Leaving the slide
 * is still caught, by lint's off-canvas rule.
 */
function childRects(
  el: HTMLElement,
  style: (el: Element) => CSSStyleDeclaration,
  scale: number,
): Extent[] {
  const frame = el.getBoundingClientRect();
  return [...el.children].flatMap((c): Extent[] => {
    if (!c.getClientRects().length || style(c).position === "absolute") return [];
    // A layer with depth (2.5D, D112) is drawn nearer, so bigger, but takes only its own
    // box in the layout: a frame isn't too small for it (D126). Its layout box, unprojected.
    if (
      c instanceof HTMLElement &&
      c.offsetParent === el &&
      style(c).transform.startsWith("matrix3d")
    ) {
      const left = frame.left + (c.offsetLeft + el.clientLeft) * scale;
      const top = frame.top + (c.offsetTop + el.clientTop) * scale;
      return [
        { left, top, right: left + c.offsetWidth * scale, bottom: top + c.offsetHeight * scale },
      ];
    }
    return [c.getBoundingClientRect()];
  });
}

/**
 * The box of each line of an element's text, in viewport pixels: the fragments a range over
 * each text node reports (one per line it wraps onto), merged where they share a line. Where
 * the glyphs are, so a line drawn across the element's empty part isn't through its text.
 */
function textLines(el: HTMLElement): DOMRect[] {
  const doc = el.ownerDocument;
  const walker = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
  const range = doc.createRange();
  const lines: { left: number; top: number; right: number; bottom: number }[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.nodeValue?.trim()) continue;
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      if (r.width <= 0 || r.height <= 0) continue;
      // The same line: overlapping by more than half the shorter height.
      const line = lines.find(
        (l) =>
          Math.min(l.bottom, r.bottom) - Math.max(l.top, r.top) >
          Math.min(l.bottom - l.top, r.height) / 2,
      );
      if (line) {
        line.left = Math.min(line.left, r.left);
        line.right = Math.max(line.right, r.right);
        line.top = Math.min(line.top, r.top);
        line.bottom = Math.max(line.bottom, r.bottom);
      } else if (lines.length < MAX_TEXT_LINES) {
        lines.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
      }
    }
    if (lines.length >= MAX_TEXT_LINES) break;
  }
  return lines.map((l) => new DOMRect(l.left, l.top, l.right - l.left, l.bottom - l.top));
}

/** Words measured per element; beyond this, text is far past any lint word limit anyway. */
const MAX_WORDS = 2000;

/** Edges of something drawn, in viewport pixels. */
interface Extent {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Extents of everything an element draws. Vertical extents come from block-level boxes only:
 * text ranges and inline boxes cover the font's full ascent+descent, which is taller than the
 * line box whenever line-height < ~1.2 (normal for headings), and would read as overflow.
 * Words still count horizontally (e.g. a long unbreakable word), but whitespace never does:
 * the space at a soft wrap "hangs" past the line end and would read as a few px too wide.
 */
function contentRects(el: HTMLElement, style: (el: Element) => CSSStyleDeclaration): Extent[] {
  const box = el.getBoundingClientRect();
  const horizontalOnly = (r: DOMRect): Extent => ({
    left: r.left,
    right: r.right,
    top: box.top,
    bottom: box.top,
  });
  const rects: Extent[] = [];
  for (const child of el.querySelectorAll("*")) {
    // Inline boxes include hanging spaces; their text is measured word by word below.
    if (style(child).display === "inline") continue;
    const r = child.getBoundingClientRect();
    if (r.width > 0 || r.height > 0) rects.push(r);
  }
  const doc = el.ownerDocument;
  const walker = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
  const range = doc.createRange();
  let words = 0;
  for (let n = walker.nextNode(); n && words < MAX_WORDS; n = walker.nextNode()) {
    for (const word of n.nodeValue?.matchAll(/\S+/g) ?? []) {
      if (++words > MAX_WORDS) break;
      range.setStart(n, word.index);
      range.setEnd(n, word.index + word[0].length);
      const r = range.getBoundingClientRect();
      if (r.width > 0 || r.height > 0) rects.push(horizontalOnly(r));
    }
  }
  return rects;
}

function overflowOf(box: DOMRect, rects: Extent[], scale: number): { x: number; y: number } | null {
  if (rects.length === 0) return null;
  let [left, top, right, bottom] = [box.left, box.top, box.right, box.bottom];
  for (const r of rects) {
    left = Math.min(left, r.left);
    top = Math.min(top, r.top);
    right = Math.max(right, r.right);
    bottom = Math.max(bottom, r.bottom);
  }
  const x = (box.left - left + (right - box.right)) / scale;
  const y = (box.top - top + (bottom - box.bottom)) / scale;
  return x > 0.5 || y > 0.5 ? { x: round(x), y: round(y) } : null;
}

/** Distinct (color, background, size, weight) combinations of the text inside `el`. */
function textSamples(
  el: HTMLElement,
  stage: HTMLElement,
  style: (el: Element) => CSSStyleDeclaration,
): TextSample[] {
  const samples = new Map<string, TextSample>();
  const walker = el.ownerDocument.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
  const range = el.ownerDocument.createRange();
  for (let n = walker.nextNode(); n && samples.size < MAX_TEXT_SAMPLES; n = walker.nextNode()) {
    const parent = n.parentElement;
    if (!parent || !n.nodeValue?.trim()) continue;
    const s = style(parent);
    // Where this text is actually drawn: gradients are sampled under it, not everywhere.
    range.selectNodeContents(n);
    const drawn = range.getBoundingClientRect();
    const behind = behindText(parent, stage, style, drawn, [...range.getClientRects()]);
    // One sample per layer the text sits on (and one for none), so lint can tell a label
    // that runs off its shape from one that's hard to read on it.
    const groups = behind ? [...behind.groups] : [["", null] as const];
    for (const [on, colors] of groups) {
      const sample: TextSample = {
        color: s.color,
        background: worstBackground(s.color, colors),
        ...(behind?.gradient && { gradient: true }),
        ...(behind?.coveredBy && { coveredBy: behind.coveredBy }),
        ...(on && { on }),
        fontSize: Number.parseFloat(s.fontSize) || 0,
        fontWeight: fontWeight(s.fontWeight),
      };
      const key = `${sample.color}|${sample.background}|${sample.gradient}|${sample.coveredBy}|${on}|${sample.fontSize}|${sample.fontWeight}`;
      if (!samples.has(key)) samples.set(key, sample);
    }
  }
  return [...samples.values()];
}

/**
 * What's painted behind a graphic at each probe point (fractions of its box, turned with
 * it): one opaque color, or null where it can't be told (an image or gradient behind, or
 * a solid layer drawn over the point, which hides the graphic there anyway). The graphic's
 * own paint is inside its layer, so it's never counted.
 */
function behindPoints(
  el: HTMLElement,
  stage: HTMLElement,
  style: (el: Element) => CSSStyleDeclaration,
  scale: number,
  probes: readonly BoxPoint[],
): (string | null)[] {
  const box = rectOf(el);
  const [a, b, c, d] = linearPart(style(el).transform);
  const cx = box.left + box.width / 2;
  const cy = box.top + box.height / 2;
  return probes.map((p) => {
    // From the box's centre, through the layer's own transform (about its centre).
    const lx = (p.x - 0.5) * el.offsetWidth;
    const ly = (p.y - 0.5) * el.offsetHeight;
    const point = { x: cx + (a * lx + c * ly) * scale, y: cy + (b * lx + d * ly) * scale };
    if (coverAt(el, stage, style, point)) return null;
    const area = new DOMRect(point.x - 1, point.y - 1, 2, 2);
    const behind = backgroundsBehind(el, stage, style, area, point);
    // One color, or none: a real gradient behind can't be judged simply. (The slide's own
    // background is drawn as a flat "linear-gradient(c, c)": one color.)
    const colors = new Set(behind?.colors.map(toRgbString));
    return colors.size === 1 ? ([...colors][0] ?? null) : null;
  });
}

/** A CSS transform's 2D linear part (a, b, c, d); a 3D one counts as none. */
function linearPart(transform: string): [number, number, number, number] {
  const m = /^matrix\(([^)]*)\)$/.exec(transform || "");
  if (!m) return [1, 0, 0, 1];
  const [a = 1, b = 0, c = 0, d = 1] = (m[1] ?? "").split(",").map(Number);
  return [a, b, c, d];
}

/** Lines of a text run, and points along each, sampled for what's under them. */
const MAX_SAMPLED_LINES = 4;
const LINE_SAMPLES = [0.04, 0.27, 0.5, 0.73, 0.96];

/**
 * Every background under a text run: what's behind points spread along each of its lines
 * (its first few), so a label whose end runs past a chevron's notch or off a star's point
 * is measured where it's hard to read, not only in its middle.
 */
function behindText(
  from: Element,
  stage: HTMLElement,
  style: (el: Element) => CSSStyleDeclaration,
  drawn: DOMRect,
  lines: readonly DOMRect[],
): { groups: Map<string, Rgba[]>; gradient: boolean; coveredBy?: string } | null {
  const points = (lines.length > 0 ? lines : [drawn])
    .slice(0, MAX_SAMPLED_LINES)
    .flatMap((r) =>
      LINE_SAMPLES.map((f) => ({ x: r.left + r.width * f, y: r.top + r.height / 2 })),
    );
  // Backgrounds by the layer they're on ("" for none: the frames' and the slide's own).
  const colors = new Map<string, Map<string, Rgba>>();
  let count = 0;
  let gradient = false;
  let coveredBy: string | undefined;
  for (const point of points) {
    coveredBy ??= coverAt(from, stage, style, point);
    const behind = backgroundsBehind(from, stage, style, drawn, point);
    if (!behind) return null;
    gradient ||= behind.gradient;
    const on = behind.on ?? "";
    const group = colors.get(on) ?? new Map<string, Rgba>();
    colors.set(on, group);
    for (const c of behind.colors) {
      if (!group.has(c.join(","))) count++;
      group.set(c.join(","), c);
    }
    if (count >= MAX_BACKGROUNDS) break;
  }
  const groups = new Map([...colors].map(([on, group]) => [on, [...group.values()]]));
  return { groups, gradient, ...(coveredBy && { coveredBy }) };
}

/**
 * The layer painted over `point` above the text, if any: later siblings of the text's
 * layer and of its frames paint after it, so on top. Only solid paint counts (half opacity
 * or more): a faint glow over text is a look, not a cover. Its node ID.
 */
function coverAt(
  from: Element,
  stage: HTMLElement,
  style: (el: Element) => CSSStyleDeclaration,
  point: { x: number; y: number },
): string | undefined {
  for (let el: Element | null = from; el && el !== stage; el = el.parentElement) {
    for (let sib = el.nextElementSibling; sib; sib = sib.nextElementSibling) {
      // An image over text is the overlap rule's (text and images are content).
      const paint = paintAt(sib, point, style, false);
      if (!paint) continue;
      const s = style(paint);
      const color = parseCssColor(s.backgroundColor || "transparent");
      const solid =
        (color && color[3] >= 0.5) || (s.backgroundImage && s.backgroundImage !== "none");
      const layer = paint.closest("[data-node-id]")?.getAttribute("data-node-id");
      if (solid && layer && Number.parseFloat(s.opacity || "1") >= 0.5) return layer;
    }
  }
  return undefined;
}

/** Most background combinations to consider per text run (gradients multiply them). */
const MAX_BACKGROUNDS = 48;

/**
 * Every opaque color that can sit behind text drawn at `drawn`: each background down to the
 * stage, composited, and the layers painted below the text on the way (a shape under a free
 * label, a card under a badge: earlier siblings paint first). Gradients contribute the
 * stretch under the text (`gradient-sample.ts`). `gradient` says whether one took part.
 * `null` when an image is involved: contrast can't be computed. `on`: the nearest of those
 * earlier layers painted under the point (the shape a label sits on), by node ID.
 */
function backgroundsBehind(
  from: Element,
  stage: HTMLElement,
  style: (el: Element) => CSSStyleDeclaration,
  drawn: DOMRect,
  point: { x: number; y: number },
): { colors: Rgba[]; gradient: boolean; on?: string } | null {
  const opaque = (stack: readonly Rgba[]) => stack.some((c) => c[3] >= 1);
  let stacks: Rgba[][] = [[]]; // each stack lists layers top-first
  let gradient = false;
  let on: string | undefined;
  /** Adds one painted element under what's collected so far; false if it can't be measured. */
  const under = (el: Element): boolean => {
    if (isPicture(el)) return false; // a photo's pixels aren't one color
    const s = style(el);
    const base = parseCssColor(s.backgroundColor || "transparent");
    if (!base) return false;
    const options = layerOptions(s.backgroundImage, base, el, s, drawn);
    if (!options) return false;
    if (s.backgroundImage && s.backgroundImage !== "none") gradient = true;
    stacks = stacks
      .flatMap((stack) => (opaque(stack) ? [stack] : options.map((o) => [...stack, ...o])))
      .slice(0, MAX_BACKGROUNDS);
    return true;
  };
  let child: Element | null = null;
  for (let el: Element | null = from; el; el = el === stage ? null : el.parentElement) {
    // Siblings before the chain's child paint between this element and the text, nearest first.
    for (let sib = child?.previousElementSibling ?? null; sib; sib = sib.previousElementSibling) {
      const paint = paintAt(sib, point, style);
      if (paint && !under(paint)) return null;
      if (paint) on ??= paint.closest("[data-node-id]")?.getAttribute("data-node-id") ?? undefined;
      if (stacks.every(opaque)) break;
    }
    if (stacks.every(opaque)) break;
    if (!under(el)) return null;
    if (stacks.every(opaque)) break;
    child = el;
  }
  return {
    colors: stacks.map((stack) => flattenLayers(stack.filter((c) => c[3] > 0))),
    gradient,
    ...(on && { on }),
  };
}

/** How many elements of one earlier sibling to search for paint under the text. */
const MAX_PAINT_SEARCH = 200;

/**
 * The topmost painted element in `root` (it or a descendant) covering `point`: the paint a
 * later sibling's text sits on. Its clip counts (a chevron's notch, a star between its
 * points, a vector's path, an ellipse's corners aren't painted). `pictures`: images and
 * videos count.
 */
function paintAt(
  root: Element,
  point: { x: number; y: number },
  style: (el: Element) => CSSStyleDeclaration,
  pictures = true,
): Element | null {
  const { painted, box } = paintedIn(root, style);
  if (!box || !inside(box, point)) return null; // nothing painted near the point
  for (let i = painted.length - 1; i >= 0; i--) {
    const el = painted[i] as Element;
    if (!pictures && isPicture(el)) continue;
    if (inside(rectOf(el), point) && clipCovers(el, style(el), point)) return el;
  }
  return null;
}

const inside = (r: Extent, p: { x: number; y: number }) =>
  p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;

/**
 * Caches for one `measureSlide` call: the DOM doesn't change while a slide is measured (it's
 * synchronous), and every text run and graphic probe asks about the same layers again (a
 * probe walks every sibling before and after it, at every level up). Without them a slide
 * of 200 small drawings took ~800 ms; null outside a measure.
 */
let cache: {
  rects: Map<Element, DOMRect>;
  painted: Map<Element, { painted: Element[]; box: Extent | null }>;
} | null = null;

/** An element's bounding rect, from the cache during a measure. */
function rectOf(el: Element): DOMRect {
  if (!cache) return el.getBoundingClientRect();
  let r = cache.rects.get(el);
  if (!r) {
    r = el.getBoundingClientRect();
    cache.rects.set(el, r);
  }
  return r;
}

/**
 * The painted elements in `root` (it and its first descendants), in paint order, and the
 * box around them all: a point outside it has nothing of `root` under it.
 */
function paintedIn(
  root: Element,
  style: (el: Element) => CSSStyleDeclaration,
): { painted: Element[]; box: Extent | null } {
  const known = cache?.painted.get(root);
  if (known) return known;
  const painted = [root, ...root.querySelectorAll("*")].slice(0, MAX_PAINT_SEARCH).filter((el) => {
    const s = style(el);
    if (s.visibility === "hidden" || s.display === "none") return false;
    if (isPicture(el)) return true;
    const color = parseCssColor(s.backgroundColor || "transparent");
    return (color && color[3] > 0) || (s.backgroundImage && s.backgroundImage !== "none");
  });
  let box: Extent | null = null;
  for (const el of painted) {
    const r = rectOf(el);
    box = box
      ? {
          left: Math.min(box.left, r.left),
          top: Math.min(box.top, r.top),
          right: Math.max(box.right, r.right),
          bottom: Math.max(box.bottom, r.bottom),
        }
      : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  }
  const result = { painted, box };
  cache?.painted.set(root, result);
  return result;
}

/**
 * An image or a video: it paints, but not as a CSS background, so it has to be named (the
 * image element draws an `<img>`). What's behind a point on one can't be told as a color:
 * text and graphics over a photo were measured against the slide under it, and a scrim
 * fading into the slide's color over a photo read as invisible (D127 §14).
 */
const isPicture = (el: Element): boolean => el.tagName === "IMG" || el.tagName === "VIDEO";

let hitCanvas: CanvasRenderingContext2D | null | undefined;

/**
 * Whether `point` (client pixels) is inside the element's clip: `clip-path: polygon()` (in
 * px or %), `path()`, or a 50% border radius (an ellipse). A turned box, or a clip it can't
 * read, counts as covering it whole.
 */
function clipCovers(el: Element, s: CSSStyleDeclaration, point: { x: number; y: number }): boolean {
  const clip = s.clipPath;
  const round = /^50%/.test(s.borderTopLeftRadius);
  if ((!clip || clip === "none") && !round) return true;
  if (!(el instanceof HTMLElement) || el.offsetWidth <= 0 || !isUpright(s.transform)) return true;
  const box = rectOf(el);
  const scale = box.width / el.offsetWidth;
  const x = (point.x - box.left) / scale;
  const y = (point.y - box.top) / scale;
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  if (round && (!clip || clip === "none")) {
    const dx = (x - w / 2) / (w / 2);
    const dy = (y - h / 2) / (h / 2);
    return dx * dx + dy * dy <= 1;
  }
  hitCanvas ??= el.ownerDocument.createElement("canvas").getContext("2d");
  if (!hitCanvas) return true;
  const polygon = /^polygon\((?:(nonzero|evenodd),)?\s*(.*)\)$/.exec(clip);
  if (polygon) {
    const length = (v: string, full: number) =>
      v.endsWith("%") ? (Number.parseFloat(v) / 100) * full : Number.parseFloat(v);
    const path = new Path2D();
    (polygon[2] ?? "").split(",").forEach((pair, i) => {
      const [px = "0", py = "0"] = pair.trim().split(/\s+/);
      const [cx, cy] = [length(px, w), length(py, h)];
      if (i === 0) path.moveTo(cx, cy);
      else path.lineTo(cx, cy);
    });
    path.closePath();
    return hitCanvas.isPointInPath(path, x, y, (polygon[1] as CanvasFillRule) ?? "nonzero");
  }
  const outline = /^path\((?:(nonzero|evenodd),\s*)?"(.*)"\)$/.exec(clip);
  if (outline) {
    try {
      const rule = (outline[1] as CanvasFillRule | undefined) ?? "nonzero";
      return hitCanvas.isPointInPath(new Path2D(outline[2]), x, y, rule);
    } catch {
      return true;
    }
  }
  return true;
}

/**
 * One element's possible paint (top-first layers): the gradient colors under the text over
 * its background color. A turned (rotated) box is sampled whole: its gradient runs in its
 * own frame, which the upright rects here don't describe.
 */
function layerOptions(
  image: string,
  base: Rgba,
  el: Element,
  s: CSSStyleDeclaration,
  drawn: DOMRect,
): Rgba[][] | null {
  // Several background layers: the slide's own is "linear-gradient(c, c), none".
  const layers = topLevelSplit(image).filter((l) => l !== "none");
  if (layers.length === 0) return [[base]];
  if (layers.length > 1 || /url\(/i.test(image)) return null;
  const gradient = parseGradient(layers[0] ?? "");
  if (!gradient) return null;
  const box = rectOf(el);
  const upright = isUpright(s.transform);
  const scale = el instanceof HTMLElement && el.offsetWidth > 0 ? box.width / el.offsetWidth : 1;
  const area: Area = {
    left: (drawn.left - box.left) / scale,
    top: (drawn.top - box.top) / scale,
    right: (drawn.right - box.left) / scale,
    bottom: (drawn.bottom - box.top) / scale,
  };
  const width = box.width / scale;
  const height = box.height / scale;
  const usable = upright && drawn.width > 0 && width > 0 && height > 0;
  const ranges = usable ? rangesUnder(gradient, width, height, area) : [[0, 1] as [number, number]];
  return samplesIn(gradient, ranges).map((sample) => [sample, base]);
}

/** A CSS list split at its top-level commas, each part trimmed. */
function topLevelSplit(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      parts.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(list.slice(start).trim());
  return parts.filter(Boolean);
}

/** The candidate background with the lowest contrast against this text color. */
function worstBackground(color: string, backgrounds: Rgba[] | null): string | null {
  const fg = parseCssColor(color);
  if (!fg || !backgrounds?.length) return null;
  let worst: { ratio: number; bg: Rgba } | null = null;
  for (const bg of backgrounds) {
    const ratio = contrastRatio(compositeOver(fg, bg), bg);
    if (!worst || ratio < worst.ratio) worst = { ratio, bg };
  }
  return worst ? toRgbString(worst.bg) : null;
}

/** No transform, or only moved/scaled (the stage fitted to the window): not rotated. */
function isUpright(transform: string): boolean {
  if (!transform || transform === "none") return true;
  const m = /^matrix\(([^)]*)\)$/.exec(transform);
  if (!m) return false;
  const [, b, c] = (m[1] ?? "").split(",").map(Number);
  return b === 0 && c === 0;
}

function fontWeight(value: string): number {
  if (value === "bold") return 700;
  if (value === "normal" || value === "") return 400;
  return Number.parseInt(value, 10) || 400;
}
