import { describe, expect, it } from "vitest";
import { createDeck, createSlide, type ElementOptions, element, frame } from "../builders.js";
import { graphicProbes, type LintIssue, lintDeck } from "../lint.js";
import {
  contrastRatio,
  flattenLayers,
  type NodeMeasurement,
  parseCssColor,
  type SlideMeasurement,
  toRgbString,
} from "../measure.js";
import { ThemeSchema } from "../schema/theme.js";
import { appendHistory, applyChange, ClientMessageSchema, type HistoryEntry } from "../sync.js";
import { BUILTIN_THEMES, findBuiltinTheme } from "../themes.js";
import { resolveColor, resolveToken } from "../tokens.js";
import { applyTransaction } from "../transaction.js";

const text = (id: string, content: string, options: ElementOptions = {}) =>
  element("text", { content }, { id, ...options });

function measured(slideId: string, nodes: Record<string, NodeMeasurement>): SlideMeasurement {
  return { slideId, stage: { width: 1920, height: 1080 }, nodes };
}

const box = (x: number, y: number, width: number, height: number) => ({
  bounds: { x, y, width, height },
});

const rules = (issues: LintIssue[]) => issues.map((i) => `${i.rule}:${i.nodeIds.join("+")}`);

describe("color math", () => {
  it("parses the formats browsers report", () => {
    expect(parseCssColor("rgb(17, 19, 24)")).toEqual([17, 19, 24, 1]);
    expect(parseCssColor("rgba(0, 0, 0, 0.5)")).toEqual([0, 0, 0, 0.5]);
    expect(parseCssColor("rgb(255 0 0 / 50%)")).toEqual([255, 0, 0, 0.5]);
    expect(parseCssColor("#fff")).toEqual([255, 255, 255, 1]);
    expect(parseCssColor("#00000080")).toEqual([0, 0, 0, 128 / 255]);
    expect(parseCssColor("transparent")).toEqual([0, 0, 0, 0]);
    expect(parseCssColor("linear-gradient(red, blue)")).toBeNull();
    expect(parseCssColor("rgb(nope)")).toBeNull();
    // What Chromium reports for color-mix(), i.e. a theme color at an opacity.
    expect(parseCssColor("color(srgb 1 0.5 0 / 0.3)")).toEqual([255, 127.5, 0, 0.3]);
    expect(parseCssColor("color(srgb 0 0 0)")).toEqual([0, 0, 0, 1]);
    expect(parseCssColor("color(display-p3 1 0 0)")).toBeNull(); // another color space
  });

  it("computes WCAG contrast and composites translucent layers", () => {
    const white = parseCssColor("#ffffff");
    const black = parseCssColor("#000000");
    if (!white || !black) throw new Error("parse failed");
    expect(contrastRatio(black, white)).toBeCloseTo(21, 5);
    expect(contrastRatio(white, white)).toBe(1);
    // 50% black over white = mid grey
    expect(toRgbString(flattenLayers([[0, 0, 0, 0.5]]))).toBe("rgb(128, 128, 128)");
  });
});

describe("built-in themes", () => {
  it("are valid, share the documented token vocabulary, and keep their key pairs readable", () => {
    const vocabulary = Object.keys(BUILTIN_THEMES.light?.colors ?? {}).sort();
    for (const [id, theme] of Object.entries(BUILTIN_THEMES)) {
      expect(ThemeSchema.safeParse(theme).success, id).toBe(true);
      expect(Object.keys(theme.colors).sort(), id).toEqual(vocabulary);
      const color = (name: string) => parseCssColor(String(resolveToken(theme, `$color.${name}`)));
      const [primary, onPrimary, text, muted, background, surface] = [
        color("primary"),
        color("on-primary"),
        color("text"),
        color("muted"),
        color("background"),
        color("surface"),
      ];
      if (!primary || !onPrimary || !text || !muted || !background || !surface)
        throw new Error(`${id}: bad colors`);
      // Pairs agents reach for first: these must never trip the low-contrast rule.
      expect(contrastRatio(primary, onPrimary), `${id} on-primary`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(text, background), `${id} text`).toBeGreaterThanOrEqual(7);
      for (const [name, fg] of [
        ["primary", primary],
        ["muted", muted],
      ] as const) {
        expect(contrastRatio(fg, background), `${id} ${name} text`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(fg, surface), `${id} ${name} on surface`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(findBuiltinTheme("DARK")?.name).toBe("Veloce Dark");
    expect(findBuiltinTheme("Midnight")?.name).toBe("Midnight");
    expect(findBuiltinTheme("nope")).toBeUndefined();
  });
});

describe("lint: structural rules", () => {
  it("flags empty slides, walls of text and bad alt text", () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    const deck = createDeck({
      title: "t",
      slides: [
        createSlide({ id: "empty", children: [text("ghost", "boo", { hidden: true })] }),
        createSlide({
          id: "wordy",
          children: [
            text("t1", long),
            text("t2", long),
            element("image", { asset: "x", alt: "IMG_2041.jpg" }, { id: "img" }),
            element("image", { asset: "x", alt: "" }, { id: "deco" }),
          ],
        }),
      ],
    });
    expect(rules(lintDeck(deck))).toEqual([
      "empty-slide:",
      "too-much-text:t1",
      "too-much-text:t2",
      "alt-text:img",
      "too-much-text:t1+t2",
      "alt-text:deco",
    ]);
    expect(rules(lintDeck(deck, { slideIds: ["empty"] }))).toEqual(["empty-slide:"]);
  });

  it("treats a hidden frame as hiding its whole subtree", () => {
    const deck = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          children: [frame({ id: "f", hidden: true, children: [text("in", "hello")] })],
        }),
      ],
    });
    expect(rules(lintDeck(deck))).toEqual(["empty-slide:"]);
  });
});

describe("lint: ignored positions", () => {
  it("flags a position its stack or grid ignores, but not free layers or absolute children", () => {
    const at = { x: 40, y: 80 };
    const deck = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          children: [
            text("stale", "in the flow", { position: at }),
            text("free", "on top", { position: at, positioning: "free" }),
            frame({
              id: "grid",
              layout: { mode: "grid", columns: 2 },
              children: [text("cell", "x", { position: at })],
            }),
            frame({
              id: "abs",
              layout: { mode: "absolute" },
              children: [text("placed", "y", { position: at })],
            }),
          ],
        }),
      ],
    });
    const issues = lintDeck(deck).filter((i) => i.rule === "ignored-position");
    expect(issues.map((i) => i.nodeIds.join())).toEqual(["stale", "cell"]);
    expect(issues[0]?.message).toMatch(/frame is a stack/);
    expect(issues[0]?.fix).toMatch(/positioning: "free"/);
  });

  it("flags an anchor on a layer the flow places", () => {
    const deck = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          children: [
            text("flow", "in the flow", { anchor: { x: "end" } }),
            text("pinned", "badge", {
              positioning: "free",
              anchor: { x: "end" },
              position: { x: 16, y: 16 },
            }),
          ],
        }),
      ],
    });
    const issues = lintDeck(deck).filter((i) => i.rule === "ignored-position");
    expect(issues.map((i) => i.nodeIds.join())).toEqual(["flow"]);
    expect(issues[0]?.message).toMatch(/anchor is ignored/);
  });
});

describe("lint: ignored padding", () => {
  it("flags padding on a free frame, whose children are placed from its edges", () => {
    const deck = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          children: [
            frame({ id: "board", layout: { mode: "absolute", padding: 20 } }),
            frame({ id: "plain", layout: { mode: "absolute" } }),
            frame({ id: "card", layout: { mode: "stack", padding: 20 } }),
          ],
        }),
      ],
    });
    const issues = lintDeck(deck).filter((i) => i.rule === "ignored-padding");
    expect(issues.map((i) => i.nodeIds.join())).toEqual(["board"]);
    expect(issues[0]?.fix).toMatch(/Remove the padding/);
  });
});

describe("lint: theme tokens", () => {
  it("flags token references the theme doesn't define, with suggestions", () => {
    const deck = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          rootId: "root",
          background: "$color.backgrund",
          layout: { mode: "stack", gap: "$space.huge" },
          children: [
            element("text", { content: "x", color: "$color.primary/40" }, { id: "ok" }),
            element("text", { content: "y", color: "$color.primarry/40" }, { id: "typo" }),
          ],
        }),
      ],
    });
    const issues = lintDeck(deck);
    expect(rules(issues)).toEqual(["unknown-token:", "unknown-token:root", "unknown-token:typo"]);
    // A color at an opacity is checked as its token.
    expect(issues[2]?.fix).toBe('Did you mean "$color.primary"?');
    expect(issues[0]?.fix).toBe('Did you mean "$color.background"?');
    expect(issues[1]?.message).toMatch(/"\$space\.huge"/);
    expect(issues[1]?.fix).toMatch(/^Use one of: "\$space\.xs", /);
  });
});

describe("lint: visual rules (with measurements)", () => {
  const deck = createDeck({
    title: "t",
    slides: [
      createSlide({
        id: "s",
        rootId: "root",
        children: [
          frame({ id: "card", children: [text("body", "Hello")] }),
          text("a", "A"),
          text("b", "B"),
          text("far", "Far"),
          text("edge", "Edge"),
          element("shape", { shape: "rect" }, { id: "bg" }),
        ],
      }),
    ],
  });

  it("reports the innermost overflow, off-canvas, overlaps, contrast and tiny text", () => {
    const m = measured("s", {
      root: { ...box(0, 0, 1920, 1080), overflow: { x: 0, y: 140 } },
      card: { ...box(100, 100, 400, 200), overflow: { x: 0, y: 40 } },
      body: { ...box(100, 100, 400, 200), overflow: { x: 0, y: 40 } },
      a: {
        ...box(600, 100, 400, 100),
        text: [
          {
            color: "rgb(170, 170, 170)",
            background: "rgb(255, 255, 255)",
            fontSize: 32,
            fontWeight: 400,
          },
        ],
      },
      b: {
        ...box(700, 150, 400, 100),
        text: [{ color: "rgb(0, 0, 0)", background: null, fontSize: 14, fontWeight: 400 }],
      },
      far: box(2500, 100, 100, 100),
      edge: box(1850, 1000, 200, 100),
      bg: box(600, 100, 600, 300), // a shape: never counted as overlapping
    });
    const issues = lintDeck(deck, { measurements: new Map([["s", m]]) });
    expect(rules(issues)).toEqual([
      "overflow:body", // innermost only: not "card", and not the root (it has an overflowing descendant)
      "off-canvas:far",
      "off-canvas:edge",
      "overlap:a+b",
      "low-contrast:a",
      "small-text:b",
    ]);
    const contrast = issues.find((i) => i.rule === "low-contrast");
    expect(contrast?.message).toMatch(
      /^text "A" has a contrast of 2\.\d+:1 against what's behind it \(needs 4\.5:1\)\.$/,
    );
    expect(contrast?.nodeIds).toEqual(["a"]); // the ID is in the node list
    expect(contrast?.fix).toMatch(/\$color\.on-primary/); // a flat background: the token advice
    expect(issues.every((i) => i.fix.length > 10)).toBe(true);
  });

  it("reports slide-level overflow when only the root overflows", () => {
    const m = measured("s", { root: { ...box(0, 0, 1920, 1080), overflow: { x: 0, y: 90 } } });
    const [issue] = lintDeck(deck, { measurements: new Map([["s", m]]) });
    expect(issue?.message).toBe(
      "Slide \"s\" content doesn't fit: it's 90px too tall for the slide.",
    );
  });

  it("mentions a large empty band (info), measuring elements rather than fill frames", () => {
    const lint = (nodes: Record<string, NodeMeasurement>) =>
      lintDeck(deck, { measurements: new Map([["s", measured("s", nodes)]]) }).filter(
        (i) => i.rule === "empty-space",
      );
    // Content in the top 40% of the slide; the card frame spans the slide but doesn't count.
    const [bunched] = lint({
      card: box(0, 0, 1920, 1080),
      a: box(96, 96, 800, 120),
      b: box(96, 260, 800, 160),
    });
    expect(bunched).toMatchObject({ severity: "info", nodeIds: ["root"] });
    expect(bunched?.message).toBe('The bottom 61% of slide "s" is empty.');
    // Centered content (empty bands of ~30% above and below) is balanced.
    expect(lint({ a: box(96, 330, 800, 200), b: box(96, 560, 800, 190) })).toEqual([]);
  });

  it("warns when a section field shows nothing or titles the wrong slide (D97)", () => {
    const field = [{ runs: [{ text: "", field: "section" as const }] }];
    const label = (id: string, style?: string) =>
      element("text", { content: field, ...(style && { style }) }, { id });
    const slides = [
      createSlide({ id: "a", children: [label("lead")] }), // before any section
      createSlide({
        id: "b",
        section: "Results",
        children: [label("b-t", "$text.h1")],
      }),
      createSlide({ id: "c", children: [label("label", "$text.small")] }),
      // A section header whose section was ended: its title names the one before.
      createSlide({ id: "d", children: [label("d-t", "$text.h1")] }),
    ];
    const issues = lintDeck(createDeck({ title: "t", slides })).filter(
      (i) => i.rule === "section-field",
    );
    expect(issues.map((i) => [i.slideId, i.nodeIds[0]])).toEqual([
      ["a", "lead"],
      ["d", "d-t"],
    ]);
    expect(issues[0]?.message).toMatch(/in no section: it shows nothing/);
    expect(issues[1]?.message).toMatch(/"Results", which starts on slide 2, not here/);
    expect(issues[1]?.fix).toMatch(/"section": "<name>"/);
  });

  it("points an empty band at the frame that fills the slide, as a hint (D97)", () => {
    // A layout slide: a title, then a content slot that fills the rest (s3-content).
    const slotted = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          rootId: "root",
          children: [
            text("title", "Title"),
            frame({ id: "s-content", height: "fill", children: [text("body", "Body")] }),
          ],
        }),
      ],
    });
    const nodes = { title: box(96, 96, 1600, 86), body: box(96, 220, 1600, 60) };
    const [issue] = lintDeck(slotted, {
      measurements: new Map([["s", measured("s", nodes)]]),
    }).filter((i) => i.rule === "empty-space");
    expect(issue?.nodeIds).toEqual(["s-content"]);
    expect(issue?.fix).toMatch(/"s-content", which fills the slide/);
    expect(issue?.fix).not.toMatch(/justify: "center" on/);
    expect(issue?.fix).toMatch(/only a hint/);
  });

  it("leaves a centred short slide alone, and ignores free layers when measuring bands", () => {
    const titled = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          rootId: "root",
          children: [
            text("title", "Title"),
            text("tag", "v2", { positioning: "free", position: { x: 1800, y: 1040 } }),
          ],
        }),
      ],
    });
    const lint = (nodes: Record<string, NodeMeasurement>) =>
      lintDeck(titled, { measurements: new Map([["s", measured("s", nodes)]]) });
    // A short title, centred: 46% empty above and below. Balanced, so no issue.
    expect(lint({ title: box(96, 497, 1600, 86) }).map((i) => i.rule)).not.toContain("empty-space");
    // Content at the top with a tiny free label at the bottom: the label doesn't fill the gap.
    const issues = lint({ title: box(96, 96, 1600, 86), tag: box(1800, 1040, 60, 30) });
    expect(issues.find((i) => i.rule === "empty-space")?.message).toMatch(/bottom 83%/);
  });

  it("counts cards and big free layers as content for balance, not labels or backdrops", () => {
    // A painted card running to y=796 whose text ends at y=460 (agent report B5), a
    // slide-tall backdrop, and a small free page number at the bottom.
    const carded = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          rootId: "root",
          children: [
            frame({ id: "backdrop", style: { fill: "$color.surface" } }),
            frame({
              id: "card",
              style: { fill: "$color.surface" },
              children: [text("body", "Body")],
            }),
            frame({ id: "plain", children: [text("other", "Other")] }),
            text("page", "7", { positioning: "free", position: { x: 1800, y: 1040 } }),
          ],
        }),
      ],
    });
    const lint = (nodes: Record<string, NodeMeasurement>) =>
      lintDeck(carded, { measurements: new Map([["s", measured("s", nodes)]]) })
        .filter((i) => i.rule === "empty-space")
        .map((i) => i.message);
    const base = {
      backdrop: box(0, 0, 1920, 1080),
      body: box(128, 340, 600, 120),
      page: box(1800, 1040, 60, 30),
    };
    expect(lint({ ...base, card: box(96, 300, 1728, 496) })).toEqual([]);
    // Without the card's paint, the text alone leaves the bottom bare (the backdrop and the
    // page number don't hide it).
    expect(
      lint({ ...base, plain: box(96, 300, 1728, 496), other: box(128, 340, 600, 120) }),
    ).toEqual(['The bottom 57% of slide "s" is empty.']);
  });

  it("reports a box that leaves the slide once, not each text inside it", () => {
    const diagram = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          rootId: "root",
          children: [
            frame({
              id: "box",
              style: { fill: "$color.surface" },
              children: [text("label", "Label")],
            }),
            frame({ id: "bare", children: [text("loose", "Loose")] }),
          ],
        }),
      ],
    });
    const m = measured("s", {
      box: box(1736, 300, 360, 200),
      label: box(1760, 320, 300, 40),
      bare: box(1800, 600, 300, 100),
      loose: box(1800, 620, 300, 40),
    });
    const offCanvas = lintDeck(diagram, { measurements: new Map([["s", m]]) })
      .filter((i) => i.rule === "off-canvas")
      .map((i) => i.nodeIds.join("+"));
    expect(offCanvas).toEqual(["box", "loose"]);
  });

  it("gives free-layer overlaps advice that fits them", () => {
    const badged = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          rootId: "root",
          children: [
            text("name", "Pro"),
            text("badge", "New", { positioning: "free", position: { x: 300, y: 0 } }),
          ],
        }),
      ],
    });
    const m = measured("s", { name: box(96, 96, 1600, 60), badge: box(400, 96, 120, 40) });
    const overlap = lintDeck(badged, { measurements: new Map([["s", m]]) }).find(
      (i) => i.rule === "overlap",
    );
    expect(overlap?.fix).toMatch(/width: "hug"/);
  });

  it("doesn't call a line, an arrow or an icon over text an overlap (D127)", () => {
    const annotated = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          rootId: "root",
          children: [
            text("name", "Revenue"),
            element("line", { end: "triangle" }, { id: "arrow" }),
            element("vector", { d: "M0 0 L10 10" }, { id: "icon" }),
            element("image", { src: "asset:x" }, { id: "photo" }),
          ],
        }),
      ],
    });
    const m = measured("s", {
      name: box(96, 96, 600, 60),
      arrow: box(300, 80, 400, 80),
      icon: box(100, 100, 50, 50),
      photo: box(500, 96, 400, 300),
    });
    const overlaps = lintDeck(annotated, { measurements: new Map([["s", m]]) })
      .filter((i) => i.rule === "overlap")
      .map((i) => i.nodeIds.join("+"));
    expect(overlaps).toEqual(["name+photo"]); // the image still counts
  });

  it("says when a graphic draws nothing, and doesn't call a flat line off the slide (D127)", () => {
    const drawings = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          rootId: "root",
          children: [
            element("vector", { d: "M 5 5" }, { id: "dot" }),
            element("vector", { d: "M0 10 L100 10" }, { id: "rule" }),
            element("vector", { d: "M0 0 H9 V9 Z", fill: "transparent" }, { id: "ghost" }),
            element(
              "vector",
              { d: "M0 10 L100 10", stroke: { color: "#fff", width: 2 } },
              { id: "ok" },
            ),
            element("line", { from: { x: 0.5, y: 0.5 }, to: { x: 0.5, y: 0.5 } }, { id: "stub" }),
            element("line", {}, { id: "flat" }),
            element("line", {}, { id: "hugged" }),
            element("shape", { shape: "star", fill: "$color.primary/0" }, { id: "clear" }),
            element(
              "shape",
              { shape: "rect", fill: "transparent", stroke: { color: "#000", width: 2 } },
              { id: "frame-only" },
            ),
            element("vector", { d: "M0 0 H9 V9 Z" }, { id: "hidden", opacity: 0 }),
            element("vector", { d: "M0 0 H9 V9 Z" }, { id: "faded-in", opacity: 0 }),
            element("line", { color: "$color.text/0" }, { id: "clear-line" }),
            element("shape", { shape: "star", innerRadius: 0 }, { id: "no-star" }),
            element("vector", { d: "M3 3 L20 20", fill: "$color.primary" }, { id: "diagonal" }),
            element(
              "vector",
              { d: "M0 0 H9 V9 Z", fill: "transparent", stroke: { color: "#fff/0", width: 2 } },
              { id: "ghost-stroke" },
            ),
            element("vector", { d: "M0 0 C 10 0 10 10 0 10" }, { id: "curve" }),
            element("vector", { d: "M0 0 A5 5 0 0 1 10 0" }, { id: "arc" }),
            element("line", { from: { x: 2, y: -5 }, to: { x: 1, y: 0.5 } }, { id: "far-line" }),
          ],
          animations: [
            {
              id: "an1",
              target: "faded-in",
              trigger: "onClick",
              tracks: {
                opacity: [
                  { at: 0, value: 0 },
                  { at: 1, value: 1 },
                ],
              },
            },
          ],
        }),
      ],
    });
    const m = measured("s", {
      flat: box(96, 96, 1728, 0),
      hugged: box(96, 300, 0, 0),
      "far-line": box(96, 400, 400, 100),
    });
    const issues = lintDeck(drawings, { measurements: new Map([["s", m]]) });
    const nothing = issues.filter((i) => i.rule === "draws-nothing");
    expect(nothing.map((i) => i.nodeIds[0])).toEqual([
      "dot",
      "rule",
      "ghost",
      "stub",
      "clear",
      "hidden",
      "faded-in",
      "clear-line",
      "no-star",
      "diagonal",
      "ghost-stroke",
      "flat",
      "hugged",
    ]);
    expect(nothing.find((i) => i.nodeIds[0] === "ghost-stroke")?.message).toMatch(
      /its stroke is invisible/,
    );
    // A line whose end is drawn above the slide, though its box is on it.
    const far = issues.find((i) => i.rule === "off-canvas");
    expect(far).toMatchObject({ nodeIds: ["far-line"] });
    expect(far?.message).toMatch(/runs off the slide: an end is drawn at 896,-100/);
    expect(nothing.find((i) => i.nodeIds[0] === "flat")?.message).toMatch(/0 px tall/);
  });

  it("names both ends of a line that's off the slide at both", () => {
    const lines = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          rootId: "root",
          children: [
            element("line", { from: { x: -3, y: 0.5 }, to: { x: 5, y: 0.5 } }, { id: "both" }),
          ],
        }),
      ],
    });
    const m = measured("s", { both: box(500, 400, 400, 100) });
    const found = lintDeck(lines, { measurements: new Map([["s", m]]) }).find(
      (i) => i.rule === "off-canvas",
    );
    // It crosses the whole slide: only its ends are past the edges (retest 6).
    expect(found).toMatchObject({ severity: "warning" });
    expect(found?.message).toBe(
      'line "both" crosses the slide, but both its ends lie past the slide\'s edges, at -700,450 and 2500,450 (slide 1920×1080): only its middle part shows, and its ends (and any arrowheads) are cut off.',
    );
    expect(found?.fix).toMatch(/edge to edge/);
    // Both ends past the same edge: it's drawn entirely off the slide, though its box isn't.
    const above = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          rootId: "root",
          children: [
            element("line", { from: { x: 0, y: -5 }, to: { x: 1, y: -5 } }, { id: "above" }),
          ],
        }),
      ],
    });
    const off = lintDeck(above, {
      measurements: new Map([["s", measured("s", { above: box(500, 400, 400, 100) })]]),
    }).find((i) => i.rule === "off-canvas");
    expect(off).toMatchObject({ severity: "error" });
    expect(off?.message).toMatch(/is drawn entirely off the slide, from 500,-100 to 900,-100/);
  });

  it("quotes long text cut at 40 characters, and falls back to the ID for empty text", () => {
    const faint = {
      color: "rgb(250, 250, 250)",
      background: "rgb(255, 255, 255)",
      fontSize: 28,
      fontWeight: 400,
    };
    const messageFor = (content: string) => {
      const d = createDeck({
        title: "t",
        slides: [createSlide({ id: "s", rootId: "root", children: [text("q", content)] })],
      });
      const [found] = lintDeck(d, {
        measurements: new Map([
          ["s", measured("s", { q: { ...box(0, 0, 400, 40), text: [faint] } })],
        ]),
      }).filter((i) => i.rule === "low-contrast");
      return found;
    };
    const long = messageFor("Quarterly results for the whole of the northern region");
    expect(long?.message).toMatch(/^text "Quarterly results for the whole of the…" has a contrast/);
    expect(long?.nodeIds).toEqual(["q"]);
    expect(messageFor("Hi")?.message).toMatch(/^text "Hi" has a contrast/);
    expect(messageFor("")?.message).toMatch(/^text "q" has a contrast/);
  });

  it("says when a label runs off the shape it sits on, rather than blaming its color", () => {
    const badge = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          rootId: "root",
          children: [
            element("shape", { shape: "star", fill: "$color.primary" }, { id: "lamp-star" }),
            text("label", "Fresnel lens assembly"),
          ],
        }),
      ],
    });
    const sample = (background: string, on?: string) => ({
      color: "rgb(255, 255, 255)",
      background,
      ...(on && { on }),
      fontSize: 28,
      fontWeight: 400,
    });
    const lint = (samples: ReturnType<typeof sample>[]) =>
      lintDeck(badge, {
        measurements: new Map([
          ["s", measured("s", { label: { ...box(0, 0, 400, 40), text: samples } })],
        ]),
      }).filter((i) => i.rule === "low-contrast");
    // Fine on the star (white on a dark blue), 1:1 where it sticks out onto the white slide.
    const [off] = lint([sample("rgb(30, 60, 160)", "lamp-star"), sample("rgb(255, 255, 255)")]);
    expect(off).toMatchObject({ severity: "error", nodeIds: ["label", "lamp-star"] });
    expect(off?.message).toBe(
      'text "Fresnel lens assembly" runs off the star "lamp-star" it sits on: the part outside it has a contrast of 1.00:1 against what\'s behind it there (needs 4.5:1).',
    );
    expect(off?.fix).toMatch(/shorten it.*make "lamp-star" bigger/);
    // Hard to read on the star itself: that's the color, as before.
    const [onIt] = lint([sample("rgb(250, 250, 250)", "lamp-star"), sample("rgb(255, 255, 255)")]);
    expect(onIt?.message).toMatch(
      /^text "Fresnel lens assembly" has a contrast of 1\.\d+:1 against what's behind it/,
    );
    expect(onIt?.nodeIds).toEqual(["label"]);
  });

  it("probes a graphic where it paints, fewer points on a busy slide", () => {
    const disc = element("shape", { shape: "ellipse" }, { id: "d" });
    expect(graphicProbes(disc)).toHaveLength(13);
    expect(graphicProbes(disc, true)).toHaveLength(5);
    const line = element("line", { from: { x: 0, y: 0 }, to: { x: 1, y: 1 } }, { id: "l" });
    expect(graphicProbes(line, true)?.map((p) => p.x)).toEqual([0.1, 0.3, 0.5, 0.7, 0.9]);
    expect(graphicProbes(text("t", "hi"))).toBeNull();
  });

  it("flags a graphic painted in the color behind it (invisible-graphic)", () => {
    const theme = createDeck({ title: "t" }).theme;
    const rgb = (token: string) => {
      const c = parseCssColor(resolveColor(theme, token) ?? "");
      if (!c) throw new Error(token);
      return toRgbString(c);
    };
    const behind = (token: string) => Array.from({ length: 13 }, () => rgb(token));
    const drawings = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          rootId: "root",
          children: [
            // On the slide's background:
            element("line", { color: "$color.background" }, { id: "ghost-line" }),
            element("line", {}, { id: "line" }), // $color.text by default
            element("line", { color: "$color.background/50" }, { id: "faint-ghost" }),
            element(
              "shape",
              {
                shape: "ellipse",
                fill: "$color.background",
                stroke: { color: "$color.text", width: 2 },
              },
              { id: "ring" }, // the fill blends in, the outline shows it
            ),
            element("shape", { shape: "rect", fill: "$color.background" }, { id: "blank" }),
            element("shape", { shape: "rect", fill: "$color.surface" }, { id: "panel" }),
            // A quiet rule in the surface color (~1.1:1): a look, not a mistake (D127 §13).
            element("line", { color: "$color.surface" }, { id: "quiet-line" }),
            element("shape", { shape: "rect", fill: "#ff0000" }, { id: "red-on-grey" }),
            element(
              "shape",
              {
                shape: "rect",
                fill: {
                  type: "linear-gradient",
                  stops: [
                    { offset: 0, color: "$color.background" },
                    { offset: 1, color: "$color.background" },
                  ],
                },
              },
              { id: "gradient" },
            ),
            element(
              "shape",
              {
                shape: "rect",
                fill: {
                  type: "radial-gradient",
                  stops: [
                    { offset: 0, color: "$color.primary/40" },
                    { offset: 1, color: "$color.background" },
                  ],
                },
              },
              { id: "glow" }, // one stop shows: a glow fading into the slide
            ),
            element("line", { color: "transparent" }, { id: "clear" }),
            element("line", { color: "$color.background" }, { id: "unknown" }),
            element(
              "vector",
              {
                d: "M0 0 L9 9",
                fill: "transparent",
                stroke: { color: "$color.background", width: 2 },
              },
              { id: "half-known" },
            ),
            // A check mark on its disc, stroked in the disc's color:
            element("shape", { shape: "ellipse", fill: "$color.primary" }, { id: "disc" }),
            element(
              "vector",
              {
                d: "M4 12 L9 17 L20 6",
                viewBox: { x: 0, y: 0, width: 24, height: 24 },
                fill: "transparent",
                stroke: { color: "$color.primary", width: 2 },
              },
              { id: "check" },
            ),
          ],
        }),
      ],
    });
    const m = measured("s", {
      "ghost-line": { ...box(100, 100, 400, 24), behind: behind("$color.background") },
      line: { ...box(100, 200, 400, 24), behind: behind("$color.background") },
      "faint-ghost": { ...box(100, 300, 400, 24), behind: behind("$color.background") },
      ring: { ...box(600, 100, 200, 200), behind: behind("$color.background") },
      blank: { ...box(900, 100, 200, 200), behind: behind("$color.background") },
      panel: { ...box(1200, 100, 200, 200), behind: behind("$color.background") },
      "quiet-line": { ...box(1200, 400, 400, 24), behind: behind("$color.background") },
      "red-on-grey": { ...box(1500, 100, 200, 200), behind: Array(13).fill("rgb(127, 127, 127)") },
      gradient: { ...box(600, 400, 200, 200), behind: behind("$color.background") },
      glow: { ...box(600, 700, 200, 200), behind: behind("$color.background") },
      clear: { ...box(900, 400, 200, 24), behind: behind("$color.background") },
      unknown: { ...box(900, 500, 200, 24), behind: [null, null, null, null, null] },
      // One point on a white tower, the rest on a sky gradient: not judged.
      "half-known": {
        ...box(900, 600, 200, 200),
        behind: [...Array(12).fill(null), rgb("$color.background")],
      },
      disc: { ...box(1200, 600, 200, 200), behind: behind("$color.background") },
      check: { ...box(1240, 640, 120, 120), behind: behind("$color.primary") },
    });
    const issues = lintDeck(drawings, { measurements: new Map([["s", m]]) });
    const invisible = issues.filter((i) => i.rule === "invisible-graphic");
    expect(invisible.map((i) => i.nodeIds[0])).toEqual([
      "ghost-line",
      "faint-ghost",
      "blank",
      "gradient", // every stop is the slide's color (D127 §14)
      "check",
    ]);
    expect(invisible.find((i) => i.nodeIds[0] === "gradient")?.message).toBe(
      'rect "gradient" can\'t be seen: its fill gradient ("$color.background") is the same as what\'s behind it ($color.background), a contrast of 1.00:1.',
    );
    expect(invisible.every((i) => i.severity === "warning")).toBe(true);
    const [line] = invisible;
    expect(line?.message).toBe(
      'line "ghost-line" can\'t be seen: its color ("$color.background") is the same as what\'s behind it ($color.background), a contrast of 1.00:1.',
    );
    expect(line?.fix).toBe(
      'Give it a color that stands out from $color.background behind it ("color"), e.g. "$color.text" or "$color.primary".',
    );
    const check = invisible.find((i) => i.nodeIds[0] === "check");
    expect(check?.message).toMatch(
      /its stroke \("\$color\.primary"\) is the same as what's behind it \(\$color\.primary\)/,
    );
    expect(check?.fix).toMatch(/"stroke\.color"/);
    expect(check?.fix).not.toMatch(/"\$color\.primary"/); // it suggests colors that stand out
  });

  it("calls a graphic drawn under 5% strength too faint to see (draws-nothing, D127 §14)", () => {
    const deck = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          children: [
            element("line", { color: "$color.text/2" }, { id: "hairline" }),
            element("shape", { shape: "rect", fill: "#ffffff05" }, { id: "ghost-hex" }),
            element("shape", { shape: "ellipse" }, { id: "dim", opacity: 0.03 }),
            // 20% of a 20% paint: 4%, as faint as the others.
            element(
              "vector",
              { d: "M0 0 H9 V9 Z", fill: "$color.text/20" },
              { id: "both", opacity: 0.2 },
            ),
            frame({
              id: "veil",
              opacity: 0.04,
              children: [element("shape", { shape: "rect" }, { id: "in-faint-frame" })],
            }),
            element(
              "shape",
              {
                shape: "rect",
                fill: {
                  type: "linear-gradient",
                  stops: [
                    { offset: 0, color: "#ffffff03" },
                    { offset: 1, color: "#ffffff00" },
                  ],
                },
              },
              { id: "faint-gradient" },
            ),
            // Not flagged: a quiet look, a visible stroke, nothing at all (other checks),
            // a paint an animation brings up.
            element("shape", { shape: "rect", fill: "$color.text/8" }, { id: "watermark" }),
            element(
              "shape",
              { shape: "rect", fill: "$color.text/2", stroke: { color: "$color.text", width: 2 } },
              { id: "outlined" },
            ),
            element("line", { color: "$color.text/0" }, { id: "clear" }),
            element("shape", { shape: "rect", fill: "$color.primary/3" }, { id: "lit" }),
            element("shape", { shape: "rect", fill: "$color.primary/3" }, { id: "lit-faint" }),
          ],
          animations: [
            {
              id: "a1",
              target: "lit",
              trigger: "withPrevious",
              tracks: { "props.fill": [{ at: 1, value: "$color.primary" }] },
            },
            {
              id: "a2",
              target: "lit-faint",
              trigger: "withPrevious",
              tracks: { "props.fill": [{ at: 1, value: "$color.primary/4" }] },
            },
          ],
        }),
      ],
    });
    const faint = lintDeck(deck).filter(
      (i) => i.rule === "draws-nothing" && /too faint/.test(i.message),
    );
    expect(faint.map((i) => i.nodeIds[0])).toEqual([
      "hairline",
      "ghost-hex",
      "dim",
      "both",
      "in-faint-frame",
      "faint-gradient",
      "lit-faint",
    ]);
    expect(faint.every((i) => i.severity === "warning")).toBe(true);
    expect(faint[0]?.message).toBe(
      'line "hairline" is too faint to see: its color ("$color.text/2") at 2% alpha draw it at 2% strength (under 5%).',
    );
    expect(faint[0]?.fix).toMatch(/"color": "\$color\.text\/20"/);
    expect(faint.find((i) => i.nodeIds[0] === "dim")?.message).toMatch(
      /opacity 0\.03 draw it at 3% strength/,
    );
    expect(faint.find((i) => i.nodeIds[0] === "in-faint-frame")?.message).toMatch(
      /opacity 0\.04 \(with its frames'\)/,
    );
    // "clear" (/0) is the plain draws-nothing check's, said once.
    expect(lintDeck(deck).filter((i) => i.nodeIds[0] === "clear")).toHaveLength(1);
  });

  it("flags a line drawn through a text's letters, not one ending at it (line-crosses-text)", () => {
    const label = (id: string) => text(id, "Label crossed by a line");
    const line = (id: string, props: Record<string, unknown> = {}) =>
      element("line", { width: 6, ...props }, { id });
    const deck = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          children: [
            label("crossed"),
            line("through"),
            label("callout-label"),
            line("callout"), // ends 8 px before its label
            line("ends-inside"), // ends 100 px into its label: runs through its first letters
            label("short"),
            line("past-short"), // runs through the empty part of the text's box
            line("grazing"), // under the glyphs, in the descender band
            line("diagonal", { from: { x: 0, y: 0 }, to: { x: 1, y: 1 } }),
          ],
        }),
      ],
    });
    // Glyph boxes: "crossed" 200–620 on y 100–150; its box is wider, 200–900.
    const m = measured("s", {
      crossed: {
        ...box(200, 100, 700, 50),
        textLines: [{ x: 200, y: 100, width: 420, height: 50 }],
      },
      through: box(100, 113, 600, 24), // y 125, across it
      "callout-label": {
        ...box(1000, 300, 500, 50),
        textLines: [{ x: 1000, y: 300, width: 400, height: 50 }],
      },
      callout: box(700, 313, 292, 24), // ends at x 992
      "ends-inside": box(900, 313, 200, 24), // ends at x 1100, in the label
      short: { ...box(200, 500, 900, 50), textLines: [{ x: 200, y: 500, width: 200, height: 50 }] },
      "past-short": box(500, 513, 700, 24), // starts right of the glyphs, inside the box
      grazing: box(100, 135, 600, 24), // y 147: the bottom 20% of the line box
      diagonal: box(150, 50, 600, 150), // corner to corner through "crossed"
    });
    const issues = lintDeck(deck, { measurements: new Map([["s", m]]) }).filter(
      (i) => i.rule === "line-crosses-text",
    );
    expect(rules(issues)).toEqual([
      "line-crosses-text:through+crossed",
      "line-crosses-text:ends-inside+callout-label",
      "line-crosses-text:diagonal+crossed",
    ]);
    expect(issues[0]?.severity).toBe("warning");
    expect(issues[0]?.message).toBe(
      'line "through" is drawn through the letters of text "crossed" ("Label crossed by a line").',
    );
  });

  it("skips lines nowhere near a text before doing the glyph geometry (line-crosses-text)", () => {
    const ids = Array.from({ length: 150 }, (_, k) => k);
    const deck = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          children: [
            ...ids.map((k) => text(`t${k}`, "Some words")),
            ...ids.map((k) => element("line", { width: 6 }, { id: `l${k}` })),
          ],
        }),
      ],
    });
    const nodes: Parameters<typeof measured>[1] = {};
    for (const k of ids) {
      nodes[`t${k}`] = {
        ...box(100 + k * 10, 100, 200, 400),
        textLines: Array.from({ length: 20 }, (_, r) => ({
          x: 100 + k * 10,
          y: 100 + r * 20,
          width: 200,
          height: 20,
        })),
      };
      nodes[`l${k}`] = box(5000, 700 + k, 300, 0); // far below and right of every text
    }
    const m = measured("s", nodes);
    const start = performance.now();
    const issues = lintDeck(deck, { measurements: new Map([["s", m]]) });
    expect(issues.filter((i) => i.rule === "line-crosses-text")).toEqual([]);
    expect(performance.now() - start).toBeLessThan(200);
  });

  it("flags a strike that starts at the text's edge, and a callout poking well into it", () => {
    const deck = createDeck({
      title: "t",
      slides: [
        createSlide({
          id: "s",
          children: [
            text("label", "Cancelled order"),
            element("line", { width: 4 }, { id: "strike" }), // starts at the label's left edge
            element("line", { width: 4 }, { id: "touch" }), // pokes 10 px in
            element("line", { width: 4 }, { id: "deep" }), // ends 60 px inside ("Ca")
            element("line", { width: 4 }, { id: "stops" }), // stops at the edge
          ],
        }),
      ],
    });
    const m = measured("s", {
      label: { ...box(500, 100, 400, 50), textLines: [{ x: 500, y: 100, width: 300, height: 50 }] },
      strike: box(500, 113, 300, 24), // 500 → 800 through every letter
      touch: box(200, 113, 310, 24), // ends at x 510
      deep: box(200, 113, 360, 24), // ends at x 560
      stops: box(200, 113, 296, 24), // ends at x 496
    });
    const flagged = lintDeck(deck, { measurements: new Map([["s", m]]) })
      .filter((i) => i.rule === "line-crosses-text")
      .map((i) => i.nodeIds[0]);
    expect(flagged).toEqual(["strike", "deep"]);
  });

  it("skips rotated lines and rotated text (and ones in a rotated frame)", () => {
    const build = (rotateLine: number | undefined, rotateText: number | undefined) =>
      createDeck({
        title: "t",
        slides: [
          createSlide({
            id: "s",
            children: [
              element(
                "text",
                { content: "Label crossed by a line" },
                { id: "crossed", ...(rotateText && { rotation: rotateText }) },
              ),
              element(
                "line",
                { width: 6 },
                { id: "through", ...(rotateLine && { rotation: rotateLine }) },
              ),
            ],
          }),
        ],
      });
    const m = measured("s", {
      crossed: {
        ...box(200, 100, 700, 50),
        textLines: [{ x: 200, y: 100, width: 420, height: 50 }],
      },
      through: box(100, 113, 600, 24),
    });
    const count = (deck: ReturnType<typeof build>) =>
      lintDeck(deck, { measurements: new Map([["s", m]]) }).filter(
        (i) => i.rule === "line-crosses-text",
      ).length;
    expect(count(build(undefined, undefined))).toBe(1);
    expect(count(build(15, undefined))).toBe(0);
    expect(count(build(undefined, -8))).toBe(0);
  });

  it("uses the large-text threshold (3:1) for big text", () => {
    const sample = { color: "rgb(130, 130, 130)", background: "#ffffff", fontWeight: 400 };
    const lint = (fontSize: number) =>
      lintDeck(deck, {
        measurements: new Map([
          ["s", measured("s", { a: { ...box(0, 0, 10, 10), text: [{ ...sample, fontSize }] } })],
        ]),
      }).map((i) => i.rule);
    expect(lint(32)).toContain("low-contrast"); // 3.9:1 < 4.5
    expect(lint(80)).not.toContain("low-contrast"); // 3.9:1 ≥ 3 for large text
  });
});

describe("sync", () => {
  it("validates client messages", () => {
    expect(ClientMessageSchema.safeParse({ type: "open", deckId: "dk_1" }).success).toBe(true);
    expect(
      ClientMessageSchema.safeParse({
        type: "transaction",
        requestId: "r",
        deckId: "d",
        label: "x",
        ops: [],
        origin: "agent:x",
      }).success,
    ).toBe(false); // empty ops, and clients can't send an origin
    const revert = { type: "revert", requestId: "r", deckId: "d", versions: [3, 1] };
    expect(ClientMessageSchema.safeParse(revert).success).toBe(true);
    expect(ClientMessageSchema.safeParse({ ...revert, versions: [] }).success).toBe(false);
    expect(ClientMessageSchema.safeParse({ ...revert, versions: [0.5] }).success).toBe(false);
  });

  it("appends history, marking what a revert takes back and its undo brings back", () => {
    const at = (version: number, extra: Partial<HistoryEntry> = {}): HistoryEntry => ({
      version,
      origin: "agent:test",
      label: `v${version}`,
      slideIds: [],
      at: 0,
      ...extra,
    });
    const reverted = appendHistory([at(1), at(2)], at(3, { origin: "user", reverts: [1] }), 10);
    expect(reverted.map((e) => [e.version, e.reverted])).toEqual([
      [1, true],
      [2, undefined],
      [3, undefined],
    ]);
    const restored = appendHistory(reverted, at(4, { origin: "user", restores: [1] }), 10);
    expect(restored[0]?.reverted).toBe(false);
    expect(reverted[0]?.reverted).toBe(true); // pure: the input isn't touched
    expect(appendHistory(restored, at(5), 3).map((e) => e.version)).toEqual([3, 4, 5]);
  });

  it("replays server changes on a replica, and asks for a snapshot on gaps", () => {
    const deck = createDeck({ title: "t", slides: [createSlide({ id: "s", rootId: "root" })] });
    const ops = [{ op: "node.insert" as const, parentId: "root", node: text("hi", "Hi") }];
    const server = applyTransaction(deck, { origin: "agent:test", label: "add", ops });
    if (!server.ok) throw new Error(server.error.message);
    const change = {
      type: "change" as const,
      deckId: deck.id,
      version: 1,
      origin: "agent:test" as const,
      label: "add",
      ops,
      at: 0,
    };
    const replica = applyChange({ deck, version: 0 }, change);
    expect(replica?.deck).toEqual(server.deck);
    expect(replica?.version).toBe(1);
    expect(applyChange({ deck, version: 1 }, change)).toBeNull(); // out of order
    expect(
      applyChange({ deck, version: 0 }, { ...change, ops: [{ op: "node.remove", id: "nope" }] }),
    ).toBeNull();
  });
});
