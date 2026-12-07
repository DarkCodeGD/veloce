/**
 * Built-in `shape` element: rectangles (optionally rounded), ellipses, and the outline shapes
 * of D127: triangle, polygon, star, block arrow and chevron. Every kind fills with any paint
 * and strokes inside its outline, and stretches with its box.
 */
import {
  PaintSchema,
  type PathSegment,
  RadiusSchema,
  SHAPE_DEFAULTS,
  SHAPE_KINDS,
  StrokeSchema,
  shapeOutline,
} from "@veloce/core";
import {
  type AssetUrlResolver,
  applySvgStroke,
  cssBorder,
  cssLength,
  cssPaint,
  defineElement,
  definePlugin,
  svgElement,
  z,
} from "@veloce/plugin-api";

/** A setting that only some kinds read: the inspector shows it for those (D127 §5). */
const only = (...kinds: string[]) => ({ when: { shape: kinds } });

/** What a shape someone asks for by another name is called here. */
const OTHER_NAMES: Record<string, string> = {
  rectangle: '"rect"',
  square: '"rect" with equal width and height',
  circle: '"ellipse" with equal width and height',
  oval: '"ellipse"',
  pentagon: '"polygon" with "sides": 5',
  hexagon: '"polygon" with "sides": 6',
  octagon: '"polygon" with "sides": 8',
  diamond: '"polygon" with "sides": 4',
  rhombus: '"polygon" with "sides": 4',
  line: 'a "line" element (type "line"), not a shape',
  connector: 'a "line" element (type "line"), not a shape',
};

/** An unknown kind: what it's called here, or that any other outline is a vector. */
function shapeKindError(input: unknown): string {
  const kinds =
    'Shapes are "rect", "ellipse", "triangle", "polygon" (with sides), "star" (with points), "arrow" (a block arrow) and "chevron"';
  const name = typeof input === "string" ? input.toLowerCase().replace(/[\s_]+/g, "-") : "";
  const known = OTHER_NAMES[name];
  if (known) return `There's no "${input}" shape: use ${known}. ${kinds}.`;
  return `${kinds}; any other outline (a heart, a cloud, a logo) is a "vector" with path data.`;
}

export const ShapePropsSchema = z.strictObject({
  shape: z.enum(SHAPE_KINDS, { error: (issue) => shapeKindError(issue.input) }),
  /** Color, gradient or image. Default: `"$color.primary"`. */
  fill: PaintSchema.optional(),
  stroke: StrokeSchema.optional(),
  /** Corner radius (rect only). Default: 0. */
  radius: RadiusSchema.optional().meta(only("rect")),
  sides: z
    .number()
    .int()
    .min(3)
    .max(60)
    .optional()
    .describe(`Polygon: how many sides (default ${SHAPE_DEFAULTS.sides})`)
    .meta(only("polygon")),
  points: z
    .number()
    .int()
    .min(3)
    .max(60)
    .optional()
    .describe(`Star: how many points (default ${SHAPE_DEFAULTS.points})`)
    .meta(only("star")),
  innerRadius: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe(
      `Star: how far in the inner corners are, 0–1 of the outer (default ${SHAPE_DEFAULTS.innerRadius}; lower is spikier)`,
    )
    .meta(only("star")),
  headLength: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe(`Arrow: the head's length, 0–1 of the width (default ${SHAPE_DEFAULTS.headLength})`)
    .meta(only("arrow")),
  shaftWidth: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe(
      `Arrow: the shaft's thickness, 0–1 of the height (default ${SHAPE_DEFAULTS.shaftWidth})`,
    )
    .meta(only("arrow")),
  depth: z
    .number()
    .min(0)
    .max(0.5)
    .optional()
    .describe(
      `Chevron: how deep its notch and point are, 0–0.5 of the width (default ${SHAPE_DEFAULTS.depth})`,
    )
    .meta(only("chevron")),
});
export type ShapeProps = z.infer<typeof ShapePropsSchema>;

const AI_DOCS = `# shape

Filled shapes for backgrounds, cards, dividers, badges, diagrams and decorative accents. Every kind stretches to its box.

**Props**
- \`shape\`: \`"rect"\`, \`"ellipse"\`, \`"triangle"\`, \`"polygon"\` (\`sides\`: 3–60), \`"star"\` (\`points\`: 3–60, \`innerRadius\`: 0–1, lower is spikier), \`"arrow"\` (a block arrow pointing right: \`headLength\` 0–1 of the width, \`shaftWidth\` 0–1 of the height; point it elsewhere with the layer's \`rotation\`), \`"chevron"\` (a process step pointing right: \`depth\` 0–0.5 of the width is how deep its notch and point are, so on a wide chevron a small depth is already sharp: 0.1–0.2 for a 400×120 step; its label has the middle \`1 − 2 × depth\` of the width)
- \`fill\`: a color (\`"$color.primary"\`, or at an opacity: \`"$color.primary/30"\`), \`"transparent"\`, a gradient \`{ "type": "linear-gradient", "angle": 135, "stops": [{ "offset": 0, "color": "$color.primary" }, { "offset": 1, "color": "$color.secondary" }] }\` (also \`"radial-gradient"\` with \`center\`, and \`"conic-gradient"\`, an angular sweep, with \`angle\` and \`center\`; see get_docs("layout")), or an image \`{ "type": "image", "asset": "asset:<sha256>" }\`
- \`stroke\`: \`{ "color": "$color.border", "width": 2, "style"?: "solid" | "dashed" | "dotted" }\`. \`width\` is in pixels and doesn't scale when the shape's box, a frame or a component copy is resized (a vector's stroke is in path units and does): in a scalable drawing component, draw outlines with a vector, or make the stroke width a param
- \`radius\`: rounded corners for rect (\`"$radius.md"\` or pixels)

**Example:** a thin accent bar
\`{ "type": "shape", "width": 120, "height": 8, "props": { "shape": "rect", "fill": "$color.accent", "radius": "$radius.full" } }\`

**Example:** a 5-point star
\`{ "type": "shape", "width": 160, "height": 160, "props": { "shape": "star", "points": 5, "innerRadius": 0.45, "fill": "$color.accent" } }\`

**Text on a shape** (a label on a chevron, a number in a star): put the shape and the text in a frame with \`"layout": { "mode": "absolute" }\`, the shape filling it, and the text \`"positioning": "free"\` with \`"anchor": { "x": "center", "y": "center" }\`, \`"position": { "x": 0, "y": 0 }\` and \`"align": "center"\` in its props (a free text is as wide as the frame, so left-aligned text starts at the frame's edge). Keep labels inside the outline: a chevron's left end is notched (by \`depth\`), a star's middle is small, a triangle narrows to its tip. Lint measures the text's contrast against the shape's outline under every part of it, and render_preview shows it. For a plain rectangle card, a frame with \`style.fill\` is simpler.

**Rotated layers:** in an absolute (free) frame, a rotated layer's \`position\` is its upright box's top-left, and \`rotation\` turns it around its centre afterwards. So a chevron pointing down, drawn 120×60 and centred at (200, 150), sits at \`{ "type": "shape", "positioning": "free", "position": { "x": 140, "y": 120 }, "width": 120, "height": 60, "rotation": 90, "props": { "shape": "chevron", "fill": "$color.primary" } }\`: place the box as if upright (centre minus half its size), then turn it. It then covers 60×120 on screen, around the same centre.

**Example:** a row of process steps: chevrons in a stack row with \`"gap": 8\`, each one a frame as above with its label on top.

**Lines and arrows** with two ends are the \`line\` element; free-form drawings and icons from path data are \`vector\`.

**Tip:** To put content on a card, use a frame with \`style.fill\` instead of stacking a shape behind text. Frames lay out their children.

**Drawings:** a frame's free layers follow a resize of the frame (or a component copy given another size) by their \`constraints\`: give a drawing's shapes \`"constraints": { "x": "scale", "y": "scale" }\` and they scale with it (box only: strokes and radius stay, see get_docs("layout")). Rotating a frame turns everything in it, text included: to spin a gear with a label, animate the shape, not the frame. Scale effects (\`scale-in\`, \`pop-in\`, \`zoom-in\`) scale strokes with the layer, so a thin outline looks like a hairline mid-animation.`;

export const shapeElement = defineElement<ShapeProps>({
  type: "shape",
  title: "Shape",
  description:
    "Rectangles, ellipses, triangles, polygons, stars, block arrows and chevrons, with any fill.",
  propsSchema: ShapePropsSchema,
  defaultProps: { shape: "rect", fill: "$color.primary" },
  defaultSize: { width: 200, height: 200 },
  deterministic: true,
  aiDocs: AI_DOCS,
  mount(container, props, ctx) {
    const el = document.createElement("div");
    el.className = "v-shape";
    container.append(el);
    // The stroke of an outline shape: an SVG polygon over the fill (rect and ellipse use a
    // CSS border instead). Made on first need, kept while the shape is an outline kind.
    let outline: { svg: SVGSVGElement; polygon: SVGPolygonElement } | null = null;
    const render = (p: ShapeProps) => {
      const corners = outlinePoints(p);
      applyShapeStyle(el, p, ctx.assetUrl, corners);
      if (corners && p.stroke) {
        outline ??= makeOutline(container);
        drawOutline(outline, corners, p);
      } else if (outline) {
        outline.svg.remove();
        outline = null;
      }
    };
    render(props);
    return {
      update: render,
      seek: () => {},
      dispose: () => {
        el.remove();
        outline?.svg.remove();
        outline = null;
      },
    };
  },
});

export const shapePlugin = definePlugin({
  manifest: {
    id: "veloce.shape",
    name: "Shape",
    version: "0.1.0",
    description: "Built-in shape element.",
    license: "Apache-2.0",
  },
  elements: [shapeElement],
});

type Corners = ReadonlyArray<{ x: number; y: number }>;

/** An outline kind's corners in the unit box (all of them have straight edges), or null. */
function outlinePoints(p: ShapeProps): Corners | null {
  const outline = shapeOutline(p.shape, p);
  if (!outline) return null;
  return outline.flatMap((s: PathSegment) =>
    s.type === "M" || s.type === "L" ? [{ x: s.x, y: s.y }] : [],
  );
}

/** The CSS clip of an outline: percentages, so it stretches with the box. */
const clipPolygon = (corners: Corners) =>
  `polygon(${corners.map((c) => `${pct(c.x)} ${pct(c.y)}`).join(", ")})`;
const pct = (v: number) => `${Math.round(v * 100_000) / 1000}%`;

function applyShapeStyle(
  el: HTMLElement,
  p: ShapeProps,
  assetUrl: AssetUrlResolver,
  corners: Corners | null,
): void {
  const s = el.style;
  s.cssText = "";
  s.boxSizing = "border-box";
  s.width = "100%";
  s.height = "100%";
  s.background = cssPaint(p.fill ?? "$color.primary", assetUrl);
  if (corners) {
    s.clipPath = clipPolygon(corners);
    return;
  }
  if (p.stroke) s.border = cssBorder(p.stroke);
  s.borderRadius = p.shape === "ellipse" ? "50%" : cssLength(p.radius ?? 0);
}

function makeOutline(container: HTMLElement) {
  const svg = svgElement("svg");
  svg.setAttribute("viewBox", "0 0 1 1");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  Object.assign(svg.style, {
    position: "absolute",
    inset: "0",
    width: "100%",
    height: "100%",
    overflow: "visible",
    pointerEvents: "none",
  });
  const polygon = svgElement("polygon");
  polygon.setAttribute("fill", "none");
  svg.append(polygon);
  container.append(svg);
  return { svg, polygon };
}

/**
 * The stroke sits inside the outline, as a rect's border does: drawn twice as wide and
 * clipped to the shape, so exactly its inner half shows.
 */
function drawOutline(
  outline: { svg: SVGSVGElement; polygon: SVGPolygonElement },
  corners: Corners,
  p: ShapeProps,
): void {
  outline.polygon.setAttribute("points", corners.map((c) => `${c.x},${c.y}`).join(" "));
  outline.polygon.setAttribute("stroke-linejoin", "round");
  applySvgStroke(outline.polygon, p.stroke, 2);
  outline.svg.style.clipPath = clipPolygon(corners);
}
