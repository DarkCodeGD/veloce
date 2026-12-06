/**
 * SVG import (D127 §4): hostile files are refused or defused, real ones (an icon set's icon,
 * a design tool's export) become vector layers with only validated data in them.
 */
import { describe, expect, it } from "vitest";
import type { ElementNode, FrameNode } from "../schema/node.js";
import { PaintSchema, StrokeSchema } from "../schema/paint.js";
import { parsePathData } from "../vector/path-data.js";
import { PathDataSchema } from "../vector/schema.js";
import { importSvg, looksLikeSvg, type SvgImportOptions } from "../vector/svg.js";
import { MAX_SVG_DEPTH, MAX_SVG_LENGTH, parseXml } from "../vector/xml.js";

const svg = (body: string, attrs = 'viewBox="0 0 100 100"') =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;

function imported(text: string, options?: SvgImportOptions) {
  const r = importSvg(text, options);
  if (!r.ok) throw new Error(r.message);
  return r;
}
const vector = (text: string, options?: SvgImportOptions) => {
  const r = imported(text, options);
  expect(r.node.kind).toBe("element");
  return { ...r, node: r.node as ElementNode };
};
const frameOf = (text: string, options?: SvgImportOptions) => {
  const r = imported(text, options);
  expect(r.node.kind).toBe("frame");
  return { ...r, node: r.node as FrameNode };
};

/** Every vector in the result carries only data our schemas accept. */
function expectValid(node: ElementNode | FrameNode) {
  const vectors = node.kind === "frame" ? (node.children as ElementNode[]) : [node];
  for (const v of vectors) {
    expect(v.type).toBe("vector");
    expect(PathDataSchema.safeParse(v.props.d).success).toBe(true);
    expect(PaintSchema.safeParse(v.props.fill).success).toBe(true);
    if (v.props.stroke) expect(StrokeSchema.safeParse(v.props.stroke).success).toBe(true);
  }
}

describe("hostile SVGs (D127 §4)", () => {
  it("refuses a DOCTYPE: no entity can be declared, so none can expand or fetch", () => {
    const laughs = `<?xml version="1.0"?>
<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;">]>
<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0 L1 1" stroke="&lol2;"/></svg>`;
    const r = importSvg(laughs);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toMatch(/DOCTYPE/);
    const xxe = `<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg>&xxe;</svg>`;
    expect(importSvg(xxe).ok).toBe(false);
  });

  it("refuses an entity it doesn't know, and decodes the built-in ones", () => {
    const r = importSvg(svg('<path d="M0 0 L10 10" fill="&secret;"/>'));
    expect(!r.ok && r.message).toMatch(/&secret;/);
    const ok = parseXml('<svg a="&lt;&amp;&#65;&#x42;"/>');
    expect(ok.ok && ok.root.attrs.get("a")).toBe("<&AB");
  });

  it("caps size and depth", () => {
    expect(parseXml(" ".repeat(MAX_SVG_LENGTH + 1)).ok).toBe(false);
    const deep = `${"<g>".repeat(MAX_SVG_DEPTH + 1)}${"</g>".repeat(MAX_SVG_DEPTH + 1)}`;
    const r = parseXml(`<svg>${deep}</svg>`);
    expect(!r.ok && r.message).toMatch(/levels deep/);
  });

  it("leaves out scripts, handlers, links and foreign content, keeps the drawing, says what", () => {
    const r = vector(
      svg(`<script>if (a<b) { fetch("https://evil.example") }</script>
      <style>@import url(https://evil.example/x.css); path { fill: red }</style>
      <a href="javascript:alert(1)"><path d="M0 0 H100 V100 H0 Z" onclick="alert(1)" fill="#336699"/></a>
      <foreignObject><div xmlns="http://www.w3.org/1999/xhtml">hi</div></foreignObject>
      <image href="https://evil.example/x.png"/><use href="#p"/><text>Hello</text>`),
    );
    expect(r.node.props.d).toBe("M0 0L100 0L100 100L0 100Z");
    expect(r.leftOut.join(" | ")).toMatch(/<script>.*scripts never run/);
    for (const what of [
      "@import",
      "event handlers",
      "<a>",
      "<foreignObject>",
      "<image>",
      "<use>",
      "<text>",
    ]) {
      expect(r.leftOut.join(" | ")).toContain(what);
    }
    // Nothing from the file but the path and the color reaches the document.
    const json = JSON.stringify(r.node);
    for (const bad of ["javascript", "alert", "evil", "onclick", "<", "@import"]) {
      expect(json).not.toContain(bad);
    }
  });

  it("merges thousands of same-colored shapes fast, into paths within the limits", () => {
    const body = Array.from(
      { length: 6000 },
      (_, k) =>
        `<path d="M${k % 100}.123456 ${Math.floor(k / 100)}.123456 h0.5 v0.5 z" fill="#123"/>`,
    ).join("");
    const started = performance.now();
    const r = frameOf(svg(body));
    expect(performance.now() - started).toBeLessThan(2000);
    expect(r.node.children.length).toBeGreaterThan(1); // split where a path would get too long
    for (const child of r.node.children as ElementNode[]) {
      expect(String(child.props.d).length).toBeLessThanOrEqual(20_000);
    }
    expectValid(r.node);
  });

  it("explains a file that isn't XML, or that draws nothing", () => {
    expect(importSvg("<svg><path></svg>").ok).toBe(false);
    expect(importSvg("hello").ok).toBe(false);
    const empty = importSvg(svg("<text>Only words</text>"));
    expect(!empty.ok && empty.message).toMatch(/Nothing in this SVG/);
    expect(!empty.ok && empty.leftOut).toEqual(["<text>: add text as text layers"]);
  });
});

describe("importing real SVGs (D127 §4)", () => {
  // Lucide's "rocket"-style shape: stroked, no fill, currentColor, set on the root.
  const icon = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
    class="lucide lucide-check"><path d="M20 6 9 17l-5-5"/><circle cx="12" cy="12" r="10"/></svg>`;

  it("an outline icon is one vector that follows the theme, at the size asked for", () => {
    const r = vector(icon, { width: 96 });
    expect(r.leftOut).toEqual([]);
    expect(r.node).toMatchObject({ width: 96, height: 96, name: "SVG" });
    expect(r.node.props).toMatchObject({
      viewBox: { x: 0, y: 0, width: 24, height: 24 },
      fill: "transparent",
      stroke: { color: "$color.text", width: 2 }, // in the icon's units: 8 px at 4×, any size
      cap: "round",
      join: "round",
    });
    expectValid(r.node);
    // Its own size when none is asked for; currentColor can be any color.
    expect(vector(icon, { currentColor: "$color.primary" }).node).toMatchObject({
      width: 24,
      props: { stroke: { color: "$color.primary", width: 2 } },
    });
  });

  it("a multi-color logo is a Free frame of vectors, each where it was", () => {
    const r = frameOf(
      svg(
        `<rect x="10" y="10" width="30" height="20" fill="#ff0000"/>
         <circle cx="70" cy="70" r="10" fill="#0000ff" stroke="#000" stroke-width="4"/>`,
      ),
      { width: 200 },
    );
    expect(r.node).toMatchObject({ layout: { mode: "absolute" }, width: 200, height: 200 });
    const [rect, dot] = r.node.children as ElementNode[];
    expect(rect).toMatchObject({ position: { x: 20, y: 20 }, width: 60, height: 40 });
    expect(rect?.props).toMatchObject({ fill: "#ff0000", fit: "stretch" });
    // The stroke's half width is inside the box: 70 − 10 − 2 = 58 → 116 px.
    expect(dot).toMatchObject({ position: { x: 116, y: 116 }, width: 48, height: 48 });
    expect(dot?.props).toMatchObject({ stroke: { color: "#000000", width: 4 } }); // SVG units
    expect(dot?.props.viewBox).toEqual({ x: 58, y: 58, width: 24, height: 24 });
    expectValid(r.node);
  });

  it("merges neighbours that look the same, keeps apart the ones that don't", () => {
    const r = frameOf(
      svg(
        `<path d="M0 0 H10 V10 Z" fill="#111"/><path d="M20 0 H30 V10 Z" fill="#111"/>
         <path d="M40 0 H50 V10 Z" fill="#222"/>`,
      ),
    );
    expect(r.node.children).toHaveLength(2);
    expect((r.node.children[0] as ElementNode).props.d).toBe("M0 0L10 0L10 10ZM20 0L30 0L30 10Z");
  });

  it("draws every basic shape as a path", () => {
    const d = (body: string) => String(vector(svg(body)).node.props.d);
    expect(d('<rect x="0" y="0" width="10" height="10" rx="2"/>')).toMatch(
      /^M2 0L8 0A2 2 0 0 1 10 2/,
    );
    expect(d('<ellipse cx="50" cy="50" rx="40" ry="20"/>')).toBe(
      "M10 50A40 20 0 0 1 90 50A40 20 0 0 1 10 50Z",
    );
    expect(d('<polygon points="0,0 10,0 5,8"/>')).toBe("M0 0L10 0L5 8Z");
    expect(d('<polyline points="0 0 10 0 5 8" fill="none" stroke="#000"/>')).toBe("M0 0L10 0L5 8");
    const line = vector(svg('<line x1="0" y1="0" x2="10" y2="10" stroke="#000"/>')).node;
    expect(line.props).toMatchObject({ d: "M0 0L10 10", fill: "transparent" }); // lines don't fill
  });

  it("applies group transforms, nested ones in order", () => {
    const r = vector(
      svg('<g transform="translate(10 20)"><g transform="scale(2)"><path d="M0 0 L5 5"/></g></g>'),
    );
    expect(r.node.props.d).toBe("M10 20L20 30");
    const turned = vector(
      svg('<path transform="rotate(90 50 50)" d="M50 0 A50 50 0 0 1 100 50"/>'),
    );
    const segments = parsePathData(String(turned.node.props.d));
    expect(segments.ok && segments.segments.slice(1).every((s) => s.type === "C")).toBe(true);
  });

  it("turns opacity into alpha, and keeps a theme color a token at an opacity", () => {
    const r = vector(
      svg('<g opacity="0.5"><path d="M0 0 H10 V10 Z" fill="#ff0000" fill-opacity="0.5"/></g>'),
    );
    expect(r.node.props.fill).toBe("#ff000040"); // 25%
    const current = vector(svg('<path d="M0 0 H10 V10 Z" fill="currentColor" opacity=".3"/>'));
    expect(current.node.props.fill).toBe("$color.text/30");
    const styled = vector(
      svg(
        '<path d="M0 0 H10 V10 Z" fill="#000" style="fill: rgb(0, 128, 255); fill-rule: evenodd"/>',
      ),
    );
    expect(styled.node.props).toMatchObject({ fill: "#0080ff", fillRule: "evenodd" });
  });

  it("turns gradients into our paint, in the shape's own box (Figma's user-space ones too)", () => {
    const bbox = vector(
      svg(`<defs><linearGradient id="g"><stop offset="0" stop-color="#f00"/><stop offset="100%" stop-color="#00f" stop-opacity="0.5"/></linearGradient></defs>
      <rect width="100" height="50" fill="url(#g)"/>`),
    );
    expect(bbox.node.props.fill).toEqual({
      type: "linear-gradient",
      angle: 90,
      stops: [
        { offset: 0, color: "#ff0000" },
        { offset: 1, color: "#0000ff80" },
      ],
    });
    // Figma: userSpaceOnUse, top to bottom across a shape at (10, 10) 80 × 40.
    const figma = vector(
      svg(`<rect x="10" y="10" width="80" height="40" fill="url(#f)"/>
      <defs><linearGradient id="f" x1="50" y1="10" x2="50" y2="50" gradientUnits="userSpaceOnUse">
      <stop stop-color="#111"/><stop offset="1" stop-color="#eee"/></linearGradient></defs>`),
    );
    expect(figma.node.props.fill).toMatchObject({ type: "linear-gradient", angle: 180 });
    expect(figma.node.props.fill).not.toHaveProperty("start");
    const radial = vector(
      svg(`<radialGradient id="r" cx="0.3" cy="0.3" r="0.5"><stop stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient>
      <circle cx="50" cy="50" r="50" fill="url(#r)"/>`),
    );
    expect(radial.node.props.fill).toMatchObject({
      type: "radial-gradient",
      center: { x: 0.3, y: 0.3 },
      radius: { x: 0.5, y: 0.5 },
    });
    expectValid(radial.node);
  });

  it("skips what isn't shown and an editor's own data, quietly", () => {
    const r = vector(
      svg(`<title>Logo</title><desc>x</desc><metadata/>
      <sodipodi:namedview xmlns:sodipodi="x" pagecolor="#fff"/>
      <path d="M0 0 H10 V10 Z" display="none"/>
      <g visibility="hidden"><path d="M0 0 H20 V20 Z"/><path d="M0 0 H30 V30 Z" visibility="visible" fill="#123456"/></g>`),
    );
    expect(r.leftOut).toEqual([]);
    expect(r.node.props).toMatchObject({ d: "M0 0L30 0L30 30Z", fill: "#123456" });
  });

  it("reads theme colors and hsl() written into the SVG (retest, D127)", () => {
    const r = frameOf(
      svg(
        '<path d="M0 0 H10 V10 Z" fill="$color.accent" opacity="0.5"/><path d="M20 0 H30 V10 Z" fill="hsl(120, 100%, 25%)"/>',
      ),
    );
    const fills = (r.node.children as ElementNode[]).map((c) => c.props.fill);
    expect(fills).toEqual(["$color.accent/50", "#008000"]);
    expect(r.leftOut).toEqual([]);
    expect(vector(icon, { currentColor: "$color.accent" }).node.props.stroke).toMatchObject({
      color: "$color.accent",
    });
  });

  it("ignores an invalid paint as SVG does: no stroke, inherited fill (retest 3)", () => {
    const r = vector(
      '<svg viewBox="0 0 10 10"><path d="M0 0 H10 V10 Z" fill="url(javascript:alert(1))" stroke="blahblah"/></svg>',
    );
    expect(r.node.props.stroke).toBeUndefined();
    expect(r.node.props.fill).toBe("$color.text"); // the inherited default: unset is currentColor
    expect(r.leftOut.join("; ")).toMatch(/paint linking outside the SVG/);
    expect(r.leftOut.join("; ")).toMatch(/the color "blahblah" \(not a color, so ignored/);
  });

  it("reads every CSS named color, and says which valid CSS it doesn't read (retest 4)", () => {
    const r = frameOf(
      svg(
        '<path d="M0 0 H10 V10 Z" fill="Tomato"/><path d="M20 0 H30 V10 Z" fill="rebeccapurple"/><path d="M40 0 H50 V10 Z" fill="var(--c)"/>',
      ),
    );
    const fills = (r.node.children as ElementNode[]).map((c) => c.props.fill);
    expect(fills.slice(0, 2)).toEqual(["#ff6347", "#663399"]);
    expect(r.leftOut.join("; ")).toMatch(
      /var\(\) isn't read: use hex, rgb\(\), hsl\(\) or a name; drawn in currentColor, the theme's text color unless you set "color"/,
    );
  });

  it("draws a color it can't read in currentColor, so it follows the theme", () => {
    const body = '<path d="M0 0 H10 V10 Z" fill="hwb(200 10% 10%)" stroke="var(--c)"/>';
    const r = vector(svg(body));
    expect(r.node.props.fill).toBe("$color.text");
    expect(r.node.props.stroke).toMatchObject({ color: "$color.text" });
    const own = vector(svg(body), { currentColor: "$color.accent" });
    expect(own.node.props.fill).toBe("$color.accent");
    // Not a color at all: SVG's own fallback (inherited fill, no stroke); unset means currentColor.
    const junk = vector(svg('<path d="M0 0 H10 V10 Z" fill="blahblah"/>'));
    expect(junk.node.props.fill).toBe("$color.text");
    const inherited = vector(
      svg('<g fill="#112233"><path d="M0 0 H10 V10 Z" fill="blahblah"/></g>'),
    );
    expect(inherited.node.props.fill).toBe("#112233");
  });

  it("says when there's no viewBox and the size is in percent", () => {
    const body = '<path d="M0 0 H10 V10 Z"/>';
    const r = vector(svg(body, 'width="100%" height="100%"'));
    expect(r.leftOut.join("; ")).toMatch(
      /no viewBox and a size in % \(width "100%", height "100%"\): fitted to what it draws; add a viewBox to keep its framing/,
    );
    const empty = vector(svg(body, 'viewBox="0 0 0 0" width="100%"'));
    expect(empty.leftOut.join("; ")).toMatch(/^an empty viewBox \("0 0 0 0"\) and a size in %/);
    expect(vector(svg(body, 'width="24" height="24"')).leftOut).toEqual([]);
    expect(vector(svg(body, 'viewBox="0 0 10 10" width="100%"')).leftOut).toEqual([]);
  });

  it("always notes a viewBox that is present but unusable", () => {
    const body = '<path d="M0 0 H10 V10 Z"/>';
    const px = vector(svg(body, 'viewBox="0 0 0 0" width="24" height="24"'));
    expect(px.leftOut.join("; ")).toMatch(/an empty viewBox \("0 0 0 0"\)/);
    const none = vector(svg(body, 'viewBox="0 0 -5 10"'));
    expect(none.leftOut.join("; ")).toMatch(
      /an empty viewBox \("0 0 -5 10"\): fitted to what it draws/,
    );
    expect(vector(svg(body, "")).leftOut).toEqual([]);
  });

  it("converts modern CSS colors instead of dropping them", () => {
    const r = vector(
      svg(
        '<path d="M0 0 H10 V10 Z" fill="oklch(0.628 0.2577 29.23)" stroke="color-mix(in srgb, red 50%, blue)"/>',
      ),
    );
    const v = r.node;
    expect(v.props.fill).toBe("#ff0000");
    expect(JSON.stringify(v.props.stroke)).toContain("#800080");
    expect(r.leftOut).toEqual([]);
  });

  it("tells pasted SVG text from other text", () => {
    expect(looksLikeSvg(icon)).toBe(true);
    expect(
      looksLikeSvg('<?xml version="1.0"?>\n<!-- made in X -->\n<svg viewBox="0 0 1 1"/>'),
    ).toBe(true);
    expect(looksLikeSvg("<div><svg/></div>")).toBe(false);
    expect(looksLikeSvg("Use an <svg> for icons")).toBe(false);
    expect(looksLikeSvg("<!-- a --><!-- b -->\n<svg>")).toBe(true);
    expect(looksLikeSvg("<!-- never closed <svg>")).toBe(false);
  });

  it("reads hostile text in linear time (review, round 6)", () => {
    const timed = (f: () => unknown) => {
      const start = performance.now();
      f();
      return performance.now() - start;
    };
    // A run of comments that isn't an SVG: the old one-regex check took 100 s for 40.
    expect(timed(() => looksLikeSvg(`${"<!---->".repeat(280)}x`))).toBeLessThan(50);
    const blank = " ".repeat(10_000);
    for (const paint of [`hsl(${blank}x`, `rgb(${blank}x`, `oklch(${blank}x`]) {
      const svg = `<svg viewBox="0 0 10 10"><path d="M0 0H9V9Z" fill="${paint}"/></svg>`;
      expect(
        timed(() => importSvg(svg)),
        paint.slice(0, 6),
      ).toBeLessThan(50);
    }
    const wide = `<svg viewBox="0 0 10 10" width="${"1".repeat(10_000)}x"><path d="M0 0H9V9Z"/></svg>`;
    expect(timed(() => importSvg(wide))).toBeLessThan(50);
  });
});

describe("fills nobody set (D127 §14)", () => {
  it("draws in currentColor, not SVG's black, and says so once", () => {
    const r = vector(svg('<path d="M0 0 H10 V10 Z"/>'));
    expect(r.node.props.fill).toBe("$color.text");
    expect(r.notes).toHaveLength(1);
    expect(r.notes[0]).toMatch(/1 shape had no fill: drawn in currentColor/);
    expect(r.notes[0]).toMatch(/fill="black"/);
    const two = imported(svg('<rect width="10" height="10"/><circle cx="50" cy="50" r="5"/>'), {
      currentColor: "$color.accent",
    });
    expect(two.notes).toHaveLength(1);
    expect(two.notes[0]).toMatch(/2 shapes had no fill.*"\$color\.accent"/);
  });

  it("keeps an explicit black, and says nothing when every fill is set", () => {
    for (const black of ["black", "#000", "#000000", "rgb(0,0,0)"]) {
      const r = vector(svg(`<path d="M0 0 H10 V10 Z" fill="${black}"/>`));
      expect(r.node.props.fill).toBe("#000000");
      expect(r.notes).toEqual([]);
    }
    expect(vector(svg('<g fill="#112233"><path d="M0 0 H10 V10 Z"/></g>')).notes).toEqual([]);
    // fill="none" is set, and a line has no fill to be unset.
    expect(vector(svg('<path d="M0 0 H10 V10" fill="none" stroke="red"/>')).notes).toEqual([]);
    expect(vector(svg('<line x1="0" y1="0" x2="9" y2="9" stroke="red"/>')).notes).toEqual([]);
  });

  it("leaves the stroke's default at none", () => {
    expect(vector(svg('<path d="M0 0 H10 V10 Z"/>')).node.props.stroke).toBeUndefined();
  });
});

describe("a tiny style sheet (D127 §14)", () => {
  const sheet = (css: string, body: string) => svg(`<style>${css}</style>${body}`);
  const rect = (attrs = "") => `<rect width="10" height="10" ${attrs}/>`;

  it("reads class and tag rules, comma lists included", () => {
    const r = vector(sheet(".a{fill:hotpink}", rect('class="a"')));
    expect(r.node.props.fill).toBe("#ff69b4");
    expect(r.leftOut).toEqual([]);
    expect(r.notes).toEqual([]);
    expect(vector(sheet("rect{fill:#336699}", rect())).node.props.fill).toBe("#336699");
    expect(vector(sheet("circle, .b {fill:red}", rect('class="b"'))).node.props.fill).toBe(
      "#ff0000",
    );
    const full = vector(
      sheet(
        ".a{fill:none;stroke:#00f;stroke-width:3;stroke-linecap:round;stroke-opacity:.5;stroke-miterlimit:10}",
        rect('class="a"'),
      ),
    );
    expect(full.node.props.fill).toBe("transparent");
    expect(full.node.props.stroke).toMatchObject({ color: "#0000ff80", width: 3 });
    expect(full.node.props.cap).toBe("round");
    expect(full.leftOut).toEqual([]);
  });

  it("follows the precedence: attribute < tag < class (later wins) < inline style", () => {
    const css = "rect{fill:red} .a{fill:lime} .b{fill:blue}";
    const fill = (attrs: string, rules = css) => vector(sheet(rules, rect(attrs))).node.props.fill;
    expect(fill('fill="#111111"', "")).toBe("#111111");
    expect(fill('fill="#111111"')).toBe("#ff0000"); // sheet beats the attribute
    expect(fill('class="a"')).toBe("#00ff00"); // class beats tag
    expect(fill('class="a b"')).toBe("#0000ff"); // later rule wins between classes
    expect(fill('class="b a"')).toBe("#0000ff"); // the order in the attribute doesn't matter
    expect(fill('class="a" style="fill:#222222"')).toBe("#222222"); // inline beats all
  });

  it("colors gradient stops and inherits down groups", () => {
    const r = vector(
      svg(
        `<defs><linearGradient id="g"><stop offset="0" class="s"/><stop offset="1" stop-color="#fff"/></linearGradient></defs>
        <style>.s{stop-color:#f00} .g{fill:url(#g)}</style><g class="g"><rect width="10" height="10"/></g>`,
      ),
    );
    expect(r.node.props.fill).toMatchObject({
      type: "linear-gradient",
      stops: [{ color: "#ff0000" }, { color: "#ffffff" }],
    });
  });

  it("draws a gradient stop in currentColor too when it says so or can't be read", () => {
    const grad = (a: string, b: string) =>
      svg(
        `<defs><linearGradient id="g"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="10" height="10" fill="url(#g)"/>`,
      );
    const r = vector(grad("currentColor", "hwb(200 10% 10%)"));
    expect(r.node.props.fill).toMatchObject({
      stops: [{ color: "$color.text" }, { color: "$color.text" }],
    });
    expect(r.leftOut.join("; ")).toMatch(/hwb\(\) isn't read.*drawn in currentColor/);
    expect(r.leftOut.join("; ")).not.toMatch(/drawn in black/);
    const own = vector(grad("currentColor", "#fff"), { currentColor: "$color.accent" });
    expect(own.node.props.fill).toMatchObject({
      stops: [{ color: "$color.accent" }, { color: "#ffffff" }],
    });
    // The stop's own opacity still applies to the theme color.
    const half = vector(
      svg(
        `<defs><linearGradient id="g"><stop offset="0" stop-color="currentColor" stop-opacity="0.5"/><stop offset="1" stop-color="#fff"/></linearGradient></defs><rect width="10" height="10" fill="url(#g)"/>`,
      ),
    );
    expect(half.node.props.fill).toMatchObject({ stops: [{ color: "$color.text/50" }, {}] });
  });

  it("says a style sheet that isn't CSS is left out", () => {
    const r = vector(
      svg(
        `<style type="text/less">.a { fill: red }</style><rect class="a" width="10" height="10"/>`,
      ),
    );
    expect(r.leftOut.join("; ")).toMatch(/<style type="text\/less"> sheet \(only CSS is read\)/);
    expect(
      vector(svg(`<style>.a{fill:red}</style><rect class="a" width="9" height="9"/>`)).leftOut,
    ).toEqual([]);
  });

  it("lists everything it doesn't read, in one note, and never draws it", () => {
    const css = `@import url(https://evil.example/a.css); @media (min-width:1px){ .a{fill:red} }
      .a .b{fill:red} #x{fill:red} rect:hover{fill:red} * {fill:red}
      .c{fill:url(https://evil.example/x.svg#a); filter:blur(3px); fill:blue}`;
    const r = vector(sheet(css, rect('class="a c"')));
    expect(r.node.props.fill).toBe("#0000ff");
    expect(r.leftOut).toHaveLength(1);
    const note = r.leftOut[0] as string;
    for (const part of [
      "@import",
      "@media",
      '".a .b"',
      '"#x"',
      '"rect:hover"',
      '"*"',
      '"filter"',
    ]) {
      expect(note).toContain(part);
    }
    expect(JSON.stringify(r.node)).not.toContain("evil");
  });

  it("ignores !important, comments and CDATA, and invalid values like attributes do", () => {
    const css = "/* a */ .a{fill:red !IMPORTANT} /* b { */ .b{fill:#0f0}";
    expect(vector(sheet(css, rect('class="a"'))).node.props.fill).toBe("#ff0000");
    expect(vector(sheet(css, rect('class="b"'))).node.props.fill).toBe("#00ff00");
    const cdata = svg(`<style><![CDATA[.a{fill:#123456}]]></style>${rect('class="a"')}`);
    expect(vector(cdata).node.props.fill).toBe("#123456");
    // An unclosed comment or rule doesn't fail the import.
    expect(importSvg(sheet(".a{fill:red} /* never closed", rect('class="a"'))).ok).toBe(true);
    expect(importSvg(sheet(".a{fill:red", rect('class="a"'))).ok).toBe(true);
    const bad = vector(sheet(".a{fill:notacolor}", rect('class="a"')));
    expect(bad.node.props.fill).toBe("$color.text");
  });

  it("skips a style of another type, and reads several sheets together", () => {
    const other = svg(`<style type="text/less">.a{fill:red}</style>${rect('class="a"')}`);
    expect(vector(other).node.props.fill).toBe("$color.text");
    const two = svg(
      `<style>.a{fill:red}</style><style>.b{stroke:#00f}</style>${rect('class="a b"')}`,
    );
    const r = vector(two);
    expect(r.node.props.fill).toBe("#ff0000");
    expect(r.node.props.stroke).toMatchObject({ color: "#0000ff" });
  });

  it("caps the sheet at 20 000 characters and 500 rules", () => {
    const long = `${".a{fill:red}".repeat(1700)}`; // 20 400 chars
    const r = vector(sheet(long, rect('class="a"')));
    expect(r.node.props.fill).toBe("$color.text");
    expect(r.leftOut.join(" ")).toMatch(/over 20000 characters/);
    const many = Array.from({ length: 600 }, (_, k) => `.c${k}{fill:red}`).join("");
    expect(many.length).toBeLessThan(20_000);
    const m = vector(sheet(`${many}`, rect('class="c10 c599"')));
    expect(m.node.props.fill).toBe("#ff0000"); // c10 is within the first 500
    expect(m.leftOut.join(" ")).toMatch(/past the first 500/);
  });

  it("reads hostile sheets in linear time", () => {
    const timed = (f: () => unknown) => {
      const start = performance.now();
      f();
      return performance.now() - start;
    };
    const attempts: Record<string, string> = {
      spaces: `.a{fill:${" ".repeat(19_000)}x}`,
      importantSpaces: `.a{fill:red${" ".repeat(19_000)}x!important}`,
      braces: "{".repeat(19_000),
      closers: "}".repeat(19_000),
      atNest: `@media{${".a{fill:red}".repeat(1500)}`,
      comments: "/*".repeat(9_000),
      commas: `${",".repeat(19_000)}{fill:red}`,
      selectors: `${".a,".repeat(6_000)}{fill:red}`,
      semicolons: `.a{${";".repeat(19_000)}}`,
      colors: `.a{fill:oklch(${" ".repeat(9_000)}x}`,
    };
    for (const [name, css] of Object.entries(attempts)) {
      const text = sheet(css.slice(0, 19_900), rect('class="a"'));
      expect(
        timed(() => importSvg(text)),
        name,
      ).toBeLessThan(50);
    }
    // Many elements, many classes on each, many rules on one class.
    const classes = Array.from({ length: 500 }, (_, k) => `c${k}`).join(" ");
    const shapes = Array.from({ length: 5_000 }, () => rect(`class="${classes}"`)).join("");
    const rules = ".c1{fill:red}".repeat(500);
    expect(timed(() => importSvg(sheet(rules, shapes)))).toBeLessThan(500);
    const bigClass = `<rect width="1" height="1" class="${"a ".repeat(100_000)}"/>`;
    expect(timed(() => importSvg(sheet(".a{fill:red}", bigClass)))).toBeLessThan(50);
  });
});

describe("review round 7: stops, paints, limits", () => {
  const timed = (f: () => unknown) => {
    const start = performance.now();
    f();
    return performance.now() - start;
  };
  const stops = (n: number) =>
    Array.from({ length: n }, (_, k) => `<stop offset="${k / n}" stop-color="red"/>`).join("");

  it("reads a gradient's stops once, not once per shape", () => {
    const shapes = '<rect width="1" height="1" fill="url(#g)"/>'.repeat(3000);
    const grad = `<linearGradient id="g">${stops(3000)}</linearGradient>`;
    expect(timed(() => importSvg(svg(`${grad}${shapes}`)))).toBeLessThan(1000);
    const styled = `<style>stop{stop-opacity:.5}</style>${grad}${shapes}`;
    expect(timed(() => importSvg(svg(styled)))).toBeLessThan(1000); // was 12 s and 28 s;
  });

  it("refuses a hostile paint list without recursing", () => {
    const hostile = svg(`<rect width="5" height="5" fill="${"url(#a) ".repeat(200_000)}"/>`);
    let r: ReturnType<typeof importSvg> | undefined;
    expect(timed(() => (r = importSvg(hostile)))).toBeLessThan(50);
    expect(r?.leftOut.join(" ")).toMatch(/paint value over 500/);
  });

  it("draws a gradient stop with no color in currentColor", () => {
    const r = importSvg(
      svg(
        '<linearGradient id="g"><stop offset="0"/><stop offset="1"/></linearGradient><rect width="9" height="9" fill="url(#g)"/>',
      ),
      { currentColor: "#123456" },
    );
    if (!r.ok) throw new Error(r.message);
    const fill = JSON.stringify(r.node);
    expect(fill).toContain("#123456");
    expect(fill).not.toContain("#000000");
  });

  it("hides shapes a style sheet says display:none or visibility:hidden", () => {
    const sheet = (css: string, body: string) => svg(`<style>${css}</style>${body}`);
    const two = '<rect class="h" width="5" height="5"/><rect x="5" width="5" height="5"/>';
    const hidden = vector(sheet(".h{display:none}", two));
    expect(String(hidden.node.props.d)).toMatch(/^M5/);
    expect(hidden.leftOut.join(" ")).not.toMatch(/display/);
    const vis = vector(sheet(".h{visibility:hidden}", two));
    expect(String(vis.node.props.d)).toMatch(/^M5/);
  });

  it("says when a fill points at a gradient that isn't there", () => {
    const r = vector(svg('<rect width="5" height="5" fill="url(#nowhere)"/>'));
    expect(r.leftOut.join(" ")).toMatch(
      /fill url\(#nowhere\): no such gradient, drawn in currentColor/,
    );
    expect(r.node.props.fill).toBe("$color.text");
  });

  it("explains an out-of-range size and a nested <style>", () => {
    const huge = importSvg(svg('<rect width="5" height="5"/>', 'viewBox="0 0 999999 999999"'));
    expect(huge.ok).toBe(false);
    expect(huge.ok ? "" : huge.message).toMatch(/out of range.*100000.*set "width"/s);
    const wide = importSvg(
      svg('<rect width="5" height="5"/>', 'viewBox="0 0 10 10" width="90000000"'),
    );
    expect(wide.ok).toBe(false);
    const nested = importSvg(svg("<style>.a{fill:red}<style>.b{fill:red}</style></style>"));
    expect(nested.ok ? "" : nested.message).toMatch(/can't be nested inside another <style>/);
  });
});

describe("hidden shapes are reported (D127 §17)", () => {
  it("notes shapes dropped by display:none and visibility:hidden", () => {
    const r = vector(
      svg(
        `<style>.h{display:none}</style><rect class="h" width="5" height="5"/><g display="none"><path d="M0 0 H9 V9 Z"/><circle r="3"/></g><rect width="5" height="5" visibility="hidden"/><rect width="9" height="9" fill="red"/>`,
      ),
    );
    expect(r.notes.join(" ")).toMatch(
      /4 shapes hidden \(display:none \/ visibility:hidden\) were left out/,
    );
  });
  it("says nothing when nothing was hidden", () => {
    expect(vector(svg('<rect width="9" height="9" fill="red"/>')).notes.join(" ")).not.toMatch(
      /hidden/,
    );
  });
});
