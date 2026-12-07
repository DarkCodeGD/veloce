/**
 * Constraints (D132): what a free layer does when an op resizes its frame, Figma's way.
 *
 * Pinning to an edge or the middle is the layer's `anchor` (anchor.ts), applied at layout
 * time, so it holds whatever changes the frame's size. `constraints` adds the two behaviours
 * an anchor can't express, applied when an op changes a frame's size in pixels:
 * - `"stretch"`: both margins stay, so the layer's size grows by the frame's growth and its
 *   position (from any edge, or the middle) doesn't change.
 * - `"scale"`: every distance in the frame scales, so the position (from whichever edge the
 *   anchor names) and the pixel size are multiplied by the frame's factor.
 * Neither needs the anchor, which is why the two fields combine freely.
 *
 * Only the box changes (position, width, height); what's measured in fractions of it (a
 * line's ends, a stretched vector's path, a crop) follows by itself. A `hug` or `fill` size
 * keeps its sizing: only the position follows. A frame whose size is `hug` or `fill`, before
 * or after, has no pixel size here, so nothing moves (layout stays plain pixels).
 *
 * Pure: `node.update` uses it to re-place layers in the same op (with an exact inverse), and
 * component copies use it when they come out at another size than their template.
 */
import type { Constraints, Node } from "./schema/node.js";
import { isFreeLayer } from "./schema/node.js";
import type { Point, Sizing } from "./schema/primitives.js";
import { walkNodes } from "./tree.js";

/** Re-placed values are kept to this many pixels (0.01 px, as SVG import places layers). */
export const CONSTRAINT_STEP = 0.01;
/** The largest size the schema allows; a scaled or stretched size stays within it. */
const MAX_SIZE = 100_000;

/** One axis of a frame's size change, in pixels. */
export interface AxisResize {
  from: number;
  to: number;
}

/** A frame's size change: an axis is present when it went from one pixel size to another. */
export interface FrameResize {
  x?: AxisResize;
  y?: AxisResize;
}

/** The fields a constraint changes: a layer's box. */
export interface LayerBox {
  position?: Point | undefined;
  width?: Sizing | undefined;
  height?: Sizing | undefined;
}

/** The fields `LayerBox` covers, in a stable order (patches and tests read them). */
export const LAYER_BOX_FIELDS = ["position", "width", "height"] as const;

/** A frame's sizes, as stored (`width` / `height`). */
export interface FrameSizes {
  width?: Sizing | undefined;
  height?: Sizing | undefined;
}

/** A layer whose box a resize changed: its fields before and after (only the changed ones). */
export interface LayerPlacement {
  id: string;
  before: LayerBox;
  after: LayerBox;
}

const STEPS_PER_PX = Math.round(1 / CONSTRAINT_STEP);
/** Rounded to the step (an integer divided by 100 is the nearest double: no 0.30000000000000004). */
const tidy = (v: number): number => Math.round(v * STEPS_PER_PX) / STEPS_PER_PX + 0;
/** A size, rounded, at least one step and at most the schema's largest. */
const size = (v: number): number => Math.min(MAX_SIZE, Math.max(CONSTRAINT_STEP, tidy(v)));

/**
 * How a frame's size changed, per axis: only a change from one pixel size to another counts
 * (`hug` and `fill` have no size here). Null when neither axis did.
 */
export function frameResize(before: FrameSizes, after: FrameSizes): FrameResize | null {
  const axis = (a: Sizing | undefined, b: Sizing | undefined): AxisResize | undefined =>
    typeof a === "number" && typeof b === "number" && a > 0 && b > 0 && a !== b
      ? { from: a, to: b }
      : undefined;
  const x = axis(before.width, after.width);
  const y = axis(before.height, after.height);
  if (!x && !y) return null;
  return { ...(x && { x }), ...(y && { y }) };
}

/**
 * A layer's box after its frame resized, by its constraints. Axes without a constraint (or
 * whose frame didn't change size) keep their values; an unchanged box comes back as is.
 */
export function constrainBox(
  box: LayerBox,
  constraints: Constraints | undefined,
  resize: FrameResize,
): LayerBox {
  if (!constraints) return box;
  let position = box.position;
  let width = box.width;
  let height = box.height;
  for (const axis of ["x", "y"] as const) {
    const mode = constraints[axis];
    const change = resize[axis];
    if (!mode || !change) continue;
    const current = axis === "x" ? width : height;
    let next = current;
    if (mode === "scale") {
      const k = change.to / change.from;
      if (position && position[axis] !== 0) {
        position = { ...position, [axis]: tidy(position[axis] * k) };
      }
      if (typeof current === "number") next = size(current * k);
    } else if (typeof current === "number") {
      // Stretch: both margins stay, so the layer grows by what the frame grew.
      next = size(current + change.to - change.from);
    }
    if (axis === "x") width = next;
    else height = next;
  }
  if (position === box.position && width === box.width && height === box.height) return box;
  return {
    ...(position !== undefined && { position }),
    ...(width !== undefined && { width }),
    ...(height !== undefined && { height }),
  };
}

/** The box fields of `after` that differ from `before`, with `before`'s values. */
function changedFields(before: LayerBox, after: LayerBox): { before: LayerBox; after: LayerBox } {
  const b: LayerBox = {};
  const a: LayerBox = {};
  for (const key of LAYER_BOX_FIELDS) {
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
    (b as Record<string, unknown>)[key] = before[key];
    (a as Record<string, unknown>)[key] = after[key];
  }
  return { before: b, after: a };
}

const boxOf = (node: Node): LayerBox => ({
  position: node.position,
  width: node.width,
  height: node.height,
});

/**
 * Re-place the free layers of every frame in `node` whose size differs from the size its
 * layers were laid out for (`laidOutFor`, by ID; frames it doesn't know are left alone), by
 * their constraints, top-down: a child frame that a constraint resized passes that on to its
 * own layers. Each layer it moves is recorded in `placed`. Returns `node` itself when nothing
 * moved.
 */
export function constrainTree<T extends Node>(
  node: T,
  laidOutFor: (id: string) => FrameSizes | undefined,
  placed: LayerPlacement[] = [],
): T {
  const visit = (current: Node): Node => {
    if (current.kind !== "frame") return current;
    const old = laidOutFor(current.id);
    const resize = old ? frameResize(old, current) : null;
    let changed = false;
    const children = current.children.map((child) => {
      let next = child;
      if (resize && child.constraints && isFreeLayer(child, current.layout)) {
        const before = boxOf(child);
        const after = constrainBox(before, child.constraints, resize);
        if (after !== before) {
          const diff = changedFields(before, after);
          if (Object.keys(diff.after).length > 0) {
            next = withBox(child, after);
            placed.push({ id: child.id, ...diff });
          }
        }
      }
      const visited = visit(next);
      if (visited !== child) changed = true;
      return visited;
    });
    return changed ? { ...current, children } : current;
  };
  return visit(node) as T;
}

/**
 * `after` (the same subtree as `before`, some of its frames resized) with the layers of every
 * resized frame re-placed by their constraints: what a resize by an op does.
 */
export function constrainResized<T extends Node>(
  before: Node,
  after: T,
  placed: LayerPlacement[] = [],
): T {
  const sizes = new Map<string, FrameSizes>();
  for (const { node } of walkNodes(before)) {
    if (node.kind === "frame") sizes.set(node.id, { width: node.width, height: node.height });
  }
  return constrainTree(after, (id) => sizes.get(id), placed);
}

/** The node with its box fields set from `box` (absent fields removed). */
function withBox<T extends Node>(node: T, box: LayerBox): T {
  const next: Record<string, unknown> = { ...node };
  for (const key of LAYER_BOX_FIELDS) {
    const value = box[key];
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  return next as unknown as T;
}
