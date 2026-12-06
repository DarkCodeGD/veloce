/**
 * Modern CSS colors as sRGB: `oklch()`, `oklab()`, `lab()`, `lch()`, `color(display-p3 …)`,
 * `color(srgb-linear …)` and `color-mix(in srgb|oklab|oklch, …)`. Pure math, no DOM.
 *
 * Everything lands in sRGB 0–255 plus alpha 0–1. A color outside the sRGB gamut (a vivid
 * oklch, most of display-p3) is clipped: each channel is simply clamped to 0–1. That is
 * simpler than CSS gamut mapping and close enough for an imported icon.
 *
 * Colors come from untrusted SVG, so parsing is linear: no regex here can backtrack (no
 * nested or adjacent quantifiers over the same characters), arguments are cut out by index
 * and trimmed in code, and anything longer than `MAX_COLOR_LENGTH` is unreadable.
 */

/** The longest color text read; a real one is well under 100 characters. */
export const MAX_COLOR_LENGTH = 200;

/** Red, green, blue (0–255) and alpha (0–1). */
export type Rgba = readonly [number, number, number, number];

/** Reads any other color the importer knows (hex, rgb(), names…): used for `color-mix()` parts. */
export type BaseColorReader = (value: string) => Rgba | null;

type Vec3 = readonly [number, number, number];

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** sRGB transfer function: linear light → 0–1 gamma-encoded. */
const encode = (c: number) => {
  const a = Math.abs(c);
  return a > 0.0031308 ? Math.sign(c) * (1.055 * a ** (1 / 2.4) - 0.055) : 12.92 * c;
};
/** Inverse: gamma-encoded 0–1 → linear light. */
const decode = (c: number) => {
  const a = Math.abs(c);
  return a <= 0.04045 ? c / 12.92 : Math.sign(c) * ((a + 0.055) / 1.055) ** 2.4;
};

const mul = (m: readonly Vec3[], v: Vec3): Vec3 => [
  (m[0]?.[0] ?? 0) * v[0] + (m[0]?.[1] ?? 0) * v[1] + (m[0]?.[2] ?? 0) * v[2],
  (m[1]?.[0] ?? 0) * v[0] + (m[1]?.[1] ?? 0) * v[1] + (m[1]?.[2] ?? 0) * v[2],
  (m[2]?.[0] ?? 0) * v[0] + (m[2]?.[1] ?? 0) * v[1] + (m[2]?.[2] ?? 0) * v[2],
];

const XYZ_D65_TO_LINEAR_SRGB: readonly Vec3[] = [
  [3.2409699419045226, -1.537383177570094, -0.4986107602930034],
  [-0.9692436362808796, 1.8759675015077202, 0.04155505740717559],
  [0.05563007969699366, -0.20397695888897652, 1.0569715142428786],
];
/** Bradford chromatic adaptation, D50 → D65. */
const D50_TO_D65: readonly Vec3[] = [
  [0.9554734527042182, -0.023098536874261423, 0.0632593086610217],
  [-0.028369706963208136, 1.0099954580058226, 0.021041398966943008],
  [0.012314001688319899, -0.020507696433477912, 1.3303659366080753],
];
const LINEAR_P3_TO_LINEAR_SRGB: readonly Vec3[] = [
  [1.2249401762805598, -0.2249404, 0],
  [-0.0420569547, 1.0420571, 0],
  [-0.0196375546, -0.0786360456, 1.0982735],
];
const OKLAB_TO_LMS: readonly Vec3[] = [
  [1, 0.3963377773761749, 0.2158037573099136],
  [1, -0.1055613458156586, -0.0638541728258133],
  [1, -0.0894841775298119, -1.2914855480194092],
];
const LMS_TO_LINEAR_SRGB: readonly Vec3[] = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
];
const LINEAR_SRGB_TO_LMS: readonly Vec3[] = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];
const LMS_TO_OKLAB: readonly Vec3[] = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];

const D50_WHITE: Vec3 = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585];

function oklabToLinear(L: number, a: number, b: number): Vec3 {
  const lms = mul(OKLAB_TO_LMS, [L, a, b]);
  return mul(LMS_TO_LINEAR_SRGB, [lms[0] ** 3, lms[1] ** 3, lms[2] ** 3]);
}

function linearToOklab(rgb: Vec3): Vec3 {
  const lms = mul(LINEAR_SRGB_TO_LMS, rgb);
  return mul(LMS_TO_OKLAB, [Math.cbrt(lms[0]), Math.cbrt(lms[1]), Math.cbrt(lms[2])]);
}

function labToLinear(L: number, a: number, b: number): Vec3 {
  const eps = 216 / 24389;
  const kappa = 24389 / 27;
  const fy = (L + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;
  const f = (t: number) => (t ** 3 > eps ? t ** 3 : (116 * t - 16) / kappa);
  const xyz50: Vec3 = [
    f(fx) * D50_WHITE[0],
    (L > kappa * eps ? fy ** 3 : L / kappa) * D50_WHITE[1],
    f(fz) * D50_WHITE[2],
  ];
  return mul(XYZ_D65_TO_LINEAR_SRGB, mul(D50_TO_D65, xyz50));
}

/** Linear-light sRGB (may be out of gamut) → clipped 0–255 channels. */
function toRgba(linear: Vec3, alpha: number): Rgba {
  const ch = (v: number) => Math.round(clamp01(encode(v)) * 255);
  return [ch(linear[0]), ch(linear[1]), ch(linear[2]), clamp01(alpha)];
}

const polar = (c: number, hDeg: number): [number, number] => [
  c * Math.cos((hDeg * Math.PI) / 180),
  c * Math.sin((hDeg * Math.PI) / 180),
];

/** Splits `a, b(c, d), e` at top-level commas (`sep` " " splits at any whitespace). */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    const at =
      sep === " "
        ? ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f"
        : ch === sep;
    if (at && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((p) => p.trim());
}

/** A CSS number: each part matched one way only (`\d+(\.\d*)?`, not `\d+\.?\d*`). */
const NUMBER = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?`;
const NUMBER_PCT = new RegExp(`^(${NUMBER})(%?)$`);
const NUMBER_ANGLE = new RegExp(`^(${NUMBER})(deg|grad|rad|turn)?$`);
const PERCENT = new RegExp(`^(${NUMBER})%$`);

/** The text inside `fn( … )`, trimmed, when `value` is exactly that call; else null. */
function inside(value: string, fn: string): string | null {
  if (value.length > MAX_COLOR_LENGTH) return null;
  if (!value.toLowerCase().startsWith(`${fn}(`) || !value.endsWith(")")) return null;
  return value.slice(fn.length + 1, -1).trim();
}

/** A number, or a percentage mapped so `100%` is `full`; `none` is 0. Null if neither. */
function component(token: string | undefined, full: number): number | null {
  if (token === undefined) return null;
  const t = token.toLowerCase();
  if (t === "none") return 0;
  const m = NUMBER_PCT.exec(t);
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] ? (n / 100) * full : n;
}

/** A hue in degrees: plain number or deg/grad/rad/turn. */
function hue(token: string | undefined): number | null {
  if (token === undefined) return null;
  const t = token.toLowerCase();
  if (t === "none") return 0;
  const m = NUMBER_ANGLE.exec(t);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] ?? "deg";
  return unit === "grad"
    ? n * 0.9
    : unit === "rad"
      ? (n * 180) / Math.PI
      : unit === "turn"
        ? n * 360
        : n;
}

function alphaOf(token: string | undefined): number | null {
  if (token === undefined) return 1;
  const a = component(token, 1);
  return a === null ? null : clamp01(a);
}

/** `fn(args / alpha)` → the args as tokens and the alpha token, or null. */
function callArgs(
  value: string,
  fn: string,
): { parts: string[]; alpha: string | undefined } | null {
  const args = inside(value.trim(), fn);
  if (args === null || args.includes("(") || args.includes(")")) return null;
  const [main = "", alpha, ...extra] = args.split("/").map((s) => s.trim());
  if (extra.length > 0 || alpha === "") return null;
  return { parts: main.split(/\s+/).filter(Boolean), alpha };
}

type Space = "srgb" | "oklab" | "oklch";

/** sRGB 0–255 → coordinates in a mixing space (hue in degrees for oklch). */
function toSpace(rgba: Rgba, space: Space): Vec3 {
  const srgb: Vec3 = [rgba[0] / 255, rgba[1] / 255, rgba[2] / 255];
  if (space === "srgb") return srgb;
  const [L, a, b] = linearToOklab([decode(srgb[0]), decode(srgb[1]), decode(srgb[2])]);
  if (space === "oklab") return [L, a, b];
  const c = Math.hypot(a, b);
  // A gray has no hue; an achromatic color takes the other side's hue when mixed.
  return [L, c, c < 1e-4 ? Number.NaN : ((((Math.atan2(b, a) * 180) / Math.PI) % 360) + 360) % 360];
}

function fromSpace(v: Vec3, space: Space, alpha: number): Rgba {
  if (space === "srgb") {
    const ch = (x: number) => Math.round(clamp01(x) * 255);
    return [ch(v[0]), ch(v[1]), ch(v[2]), clamp01(alpha)];
  }
  const [a, b] = space === "oklab" ? [v[1], v[2]] : polar(v[1], v[2]);
  return toRgba(oklabToLinear(v[0], a, b), alpha);
}

/** `color-mix(in <space>, c1 [p1], c2 [p2])` with the CSS percentage rules. */
function colorMix(value: string, base: BaseColorReader): Rgba | null {
  const inner = inside(value.trim(), "color-mix");
  if (inner === null) return null;
  const args = splitTop(inner, ",");
  if (args.length !== 3) return null;
  // "in <space> [<method> hue]", word by word.
  const head = (args[0] ?? "").toLowerCase().split(/\s+/);
  const space = head[1] as Space;
  if (head[0] !== "in" || !["srgb", "oklab", "oklch"].includes(space)) return null;
  const methods = ["shorter", "longer", "increasing", "decreasing"];
  if (
    head.length !== 2 &&
    !(head.length === 4 && methods.includes(head[2] ?? "") && head[3] === "hue")
  ) {
    return null;
  }
  const hueMethod = head[2] ?? "shorter";
  // "<color> [<p>%]" or "<p>% <color>": the percentage is a word at either end.
  const parse = (item: string) => {
    const words = splitTop(item, " ").filter(Boolean);
    const last = PERCENT.exec(words.at(-1) ?? "");
    const first = last ? null : PERCENT.exec(words[0] ?? "");
    const text = (last ? words.slice(0, -1) : first ? words.slice(1) : words).join(" ");
    const p = last ? Number(last[1]) : first ? Number(first[1]) : undefined;
    const color = text === "" ? null : readColor(text, base);
    return color ? { color, p } : null;
  };
  const one = parse(args[1] ?? "");
  const two = parse(args[2] ?? "");
  if (!one || !two) return null;
  const p1 = one.p ?? (two.p === undefined ? 50 : 100 - two.p);
  const p2 = two.p ?? (one.p === undefined ? 50 : 100 - one.p);
  if (p1 < 0 || p2 < 0 || p1 + p2 <= 0) return null;
  const total = p1 + p2;
  const w1 = p1 / total;
  const w2 = p2 / total;
  // Percentages under 100 in total make the result translucent by that share.
  const scale = Math.min(1, total / 100);
  const alpha = (one.color[3] * w1 + two.color[3] * w2) * scale;
  const a = toSpace(one.color, space);
  const b = toSpace(two.color, space);
  const hueAt = space === "oklch" ? 2 : -1;
  const mixed = [0, 1, 2].map((i) => {
    let x = a[i as 0 | 1 | 2];
    let y = b[i as 0 | 1 | 2];
    if (i === hueAt) {
      // An achromatic side (NaN hue) takes the other's hue; both: 0.
      if (Number.isNaN(x) && Number.isNaN(y)) return 0;
      if (Number.isNaN(x)) x = y;
      if (Number.isNaN(y)) y = x;
      const d = y - x;
      if (hueMethod === "shorter") y += d > 180 ? -360 : d < -180 ? 360 : 0;
      else if (hueMethod === "longer") y += d > 0 && d < 180 ? -360 : d > -180 && d <= 0 ? 360 : 0;
      else if (hueMethod === "increasing") y += y < x ? 360 : 0;
      else y += y > x ? -360 : 0;
      return x * w1 + y * w2;
    }
    // Rectangular spaces and chroma/lightness: premultiplied by each side's alpha.
    const wa = one.color[3] * w1;
    const wb = two.color[3] * w2;
    return wa + wb === 0 ? x * w1 + y * w2 : (x * wa + y * wb) / (wa + wb);
  }) as unknown as Vec3;
  return fromSpace(mixed, space, alpha);
}

/**
 * Reads one modern CSS color, or null when it isn't one (or is malformed). `base` reads the
 * colors inside `color-mix()`; pass the importer's own reader so names, hex and nesting work.
 */
export function parseModernColor(value: string, base: BaseColorReader): Rgba | null {
  return readColor(value, base, true);
}

function readColor(value: string, base: BaseColorReader, modernOnly = false): Rgba | null {
  if (value.length > MAX_COLOR_LENGTH) return null;
  const v = value.trim();
  if (!v.includes("(")) return modernOnly ? null : base(v);
  const lower = v.toLowerCase();
  if (lower.startsWith("color-mix(")) return colorMix(v, base);
  for (const fn of ["oklch", "oklab", "lab", "lch"] as const) {
    if (!lower.startsWith(`${fn}(`)) continue;
    const call = callArgs(v, fn);
    if (call?.parts.length !== 3) return null;
    const alpha = alphaOf(call.alpha);
    if (alpha === null) return null;
    const [p0, p1, p2] = call.parts;
    if (fn === "oklab" || fn === "oklch") {
      const L = component(p0, 1);
      if (L === null) return null;
      let a: number | null;
      let b: number | null;
      if (fn === "oklab") {
        a = component(p1, 0.4);
        b = component(p2, 0.4);
      } else {
        const c = component(p1, 0.4);
        const h = hue(p2);
        if (c === null || h === null) return null;
        [a, b] = polar(Math.max(0, c), h);
      }
      if (a === null || b === null) return null;
      return toRgba(oklabToLinear(L, a, b), alpha);
    }
    const L = component(p0, 100);
    if (L === null) return null;
    let a: number | null;
    let b: number | null;
    if (fn === "lab") {
      a = component(p1, 125);
      b = component(p2, 125);
    } else {
      const c = component(p1, 150);
      const h = hue(p2);
      if (c === null || h === null) return null;
      [a, b] = polar(Math.max(0, c), h);
    }
    if (a === null || b === null) return null;
    return toRgba(labToLinear(Math.min(100, Math.max(0, L)), a, b), alpha);
  }
  if (lower.startsWith("color(")) {
    const call = callArgs(v, "color");
    const [space, ...rest] = call?.parts ?? [];
    if (!call || rest.length !== 3) return null;
    const s = space?.toLowerCase();
    if (s !== "display-p3" && s !== "srgb-linear") return modernOnly ? null : base(v);
    const alpha = alphaOf(call.alpha);
    const ch = rest.map((t) => component(t, 1));
    if (alpha === null || ch.some((c) => c === null)) return null;
    const rgb = ch as unknown as Vec3;
    if (s === "srgb-linear") return toRgba(rgb, alpha);
    // display-p3 shares sRGB's transfer curve: decode, change primaries, clip.
    return toRgba(
      mul(LINEAR_P3_TO_LINEAR_SRGB, [decode(rgb[0]), decode(rgb[1]), decode(rgb[2])]),
      alpha,
    );
  }
  return modernOnly ? null : base(v);
}
