/**
 * Which element types draw graphics (D127): shapes, lines and arrows, and paths. Lint,
 * choreography and morph treat them alike: decoration, diagrams and icons rather than
 * content to read. One list, so a new graphic type can't be missed in one of them.
 */
import type { Node } from "../schema/node.js";
import { type PathSegment, parsePathData, pathBounds } from "./path-data.js";

export const GRAPHIC_TYPES: ReadonlySet<string> = new Set(["shape", "line", "vector"]);

/** A shape, a line or a vector. */
export const isGraphic = (node: Node): boolean =>
  node.kind === "element" && GRAPHIC_TYPES.has(node.type);

/**
 * Why a graphic draws nothing, from its props alone (lint `draws-nothing`, D127): a line
 * whose ends are the same point, a shape or vector with no stroke whose fill is transparent
 * (or at /0), or a vector whose path encloses no area. Null when it draws something (or
 * isn't a graphic). Opacity and size are lint's to judge: they depend on animations and
 * layout.
 */
export function emptyGraphic(node: Node): { why: string; fix: string } | null {
  if (node.kind !== "element") return null;
  const props = node.props;
  if (node.type === "line") {
    const from = pointOf(props.from) ?? { x: 0, y: 0.5 };
    const to = pointOf(props.to) ?? { x: 1, y: 0.5 };
    if (invisible(props.color)) {
      return {
        why: `its color is ${JSON.stringify(props.color)} (nothing shows)`,
        fix: 'Give it a visible "color", like "$color.border" or "$color.text".',
      };
    }
    if (from.x !== to.x || from.y !== to.y) return null;
    return {
      why: "its two ends are the same point",
      fix: 'Set "from" and "to" to different points (fractions of its box), e.g. { "x": 0, "y": 0.5 } and { "x": 1, "y": 0.5 }.',
    };
  }
  if (node.type !== "vector" && node.type !== "shape") return null;
  // A star with no inner radius is lines through its middle: its stroke sits inside the
  // outline, so nothing at all shows.
  if (node.type === "shape" && props.shape === "star" && Number(props.innerRadius ?? 0.5) <= 0) {
    return {
      why: 'it\'s a star with "innerRadius": 0, which has no area',
      fix: 'Give "innerRadius" a value above 0: 0.4–0.5 is a classic star, 0.2 a spiky one.',
    };
  }
  const stroke = props.stroke as { color?: unknown; width?: unknown } | undefined;
  if (stroke && !invisible(stroke.color) && Number(stroke.width) > 0) return null;
  const noStroke = stroke ? "its stroke is invisible" : "it has no stroke";
  const fix =
    node.type === "shape"
      ? 'Give it a "fill" color, or a "stroke" like { "color": "$color.text", "width": 2 }.'
      : 'Give it a "fill" color or a "stroke", like { "color": "$color.text", "width": 2 }, and a closed path with area.';
  if (invisible(props.fill)) {
    return {
      why: `its fill is ${JSON.stringify(props.fill)} (nothing shows) and ${noStroke}`,
      fix,
    };
  }
  if (node.type !== "vector" || typeof props.d !== "string") return null;
  const parsed = parsePathData(props.d);
  if (!parsed.ok) return null; // validation reports it
  if (enclosesArea(parsed.segments)) return null;
  return {
    why: `its path encloses no area (a point or a straight line) and ${noStroke}`,
    fix,
  };
}

/**
 * Whether a path fills anything: some subpath's outline (its points, curve handles
 * included) has area, or it has a real arc. A straight line, even a diagonal one, has none.
 */
function enclosesArea(segments: readonly PathSegment[]): boolean {
  const b = pathBounds(segments);
  if (!b || b.width <= 0 || b.height <= 0) return false;
  const tolerance = b.width * b.height * 1e-6;
  let area = 0;
  let start = { x: 0, y: 0 };
  let last = { x: 0, y: 0 };
  const edge = (p: { x: number; y: number }) => {
    area += last.x * p.y - p.x * last.y;
    last = p;
  };
  const close = () => {
    edge(start);
    if (Math.abs(area) / 2 > tolerance) return true;
    area = 0;
    return false;
  };
  for (const seg of segments) {
    switch (seg.type) {
      case "M":
        if (close()) return true;
        start = last = { x: seg.x, y: seg.y };
        break;
      case "A":
        if (seg.rx > 0 && seg.ry > 0) return true;
        edge(seg);
        break;
      case "C":
        edge({ x: seg.x1, y: seg.y1 });
        edge({ x: seg.x2, y: seg.y2 });
        edge(seg);
        break;
      case "Q":
        edge({ x: seg.x1, y: seg.y1 });
        edge(seg);
        break;
      case "L":
        edge(seg);
        break;
      case "Z":
        if (close()) return true;
        last = start;
        break;
    }
  }
  return close();
}

/** A color that paints nothing: "transparent", or any color at /0. */
const invisible = (color: unknown): boolean =>
  typeof color === "string" && (color === "transparent" || /\/0+$/.test(color));

function pointOf(v: unknown): { x: number; y: number } | null {
  if (!v || typeof v !== "object") return null;
  const { x, y } = v as Record<string, unknown>;
  return typeof x === "number" && typeof y === "number" ? { x, y } : null;
}
