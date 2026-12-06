/** Modern CSS colors → sRGB (SVG import, D127), against known reference values. */
import { describe, expect, it } from "vitest";
import { parseCssColor } from "../measure.js";
import { parseModernColor, type Rgba } from "../vector/modern-colors.js";

const NAMES: Record<string, Rgba> = {
  red: [255, 0, 0, 1],
  blue: [0, 0, 255, 1],
  white: [255, 255, 255, 1],
  black: [0, 0, 0, 1],
};
const base = (v: string): Rgba | null => NAMES[v] ?? parseCssColor(v) ?? parseModernColor(v, base);
const read = (v: string) => parseModernColor(v, base);

function near(actual: Rgba | null, expected: [number, number, number], tol = 1) {
  expect(actual).not.toBeNull();
  for (const i of [0, 1, 2] as const) {
    expect(Math.abs((actual?.[i] ?? 999) - expected[i])).toBeLessThanOrEqual(tol);
  }
}

describe("oklab / oklch", () => {
  it("matches reference values", () => {
    near(read("oklch(0.628 0.2577 29.23)"), [255, 0, 0]);
    expect(read("oklab(1 0 0)")).toEqual([255, 255, 255, 1]);
    expect(read("oklab(0 0 0)")).toEqual([0, 0, 0, 1]);
    near(read("oklch(62.8% 0.2577 29.23deg)"), [255, 0, 0]);
    near(read("oklch(0.4521 0.3132 264.05)"), [0, 0, 255]);
    near(read("oklab(0.5 none none)"), [99, 99, 99], 2); // none = 0: a gray
  });
  it("reads alpha as number or percent", () => {
    expect(read("oklab(1 0 0 / 0.5)")?.[3]).toBe(0.5);
    expect(read("oklab(1 0 0 / 25%)")?.[3]).toBe(0.25);
  });
  it("rejects malformed input", () => {
    expect(read("oklch(0.5 0.1)")).toBeNull();
    expect(read("oklch(a b c)")).toBeNull();
    expect(read("rgb(1 2 3)")).toBeNull();
  });
});

describe("lab / lch (D50)", () => {
  it("matches sRGB red and white", () => {
    near(read("lab(54.29 80.8 69.89)"), [255, 0, 0]);
    near(read("lch(54.29 106.84 40.85)"), [255, 0, 0]);
    near(read("lab(100 0 0)"), [255, 255, 255]);
    near(read("lab(0 0 0)"), [0, 0, 0]);
  });
});

describe("color()", () => {
  it("reads display-p3 (clipped to sRGB) and srgb-linear", () => {
    near(read("color(display-p3 1 0 0)"), [255, 0, 0]);
    near(read("color(display-p3 1 1 1)"), [255, 255, 255]);
    near(read("color(display-p3 0.5 0.5 0.5 / 0.5)"), [128, 128, 128]);
    near(read("color(srgb-linear 0.5 0.5 0.5)"), [188, 188, 188]);
  });
  it("leaves spaces it doesn't know to the caller", () => {
    expect(read("color(xyz 1 1 1)")).toBeNull();
  });
});

describe("color-mix()", () => {
  it("mixes in srgb with the percentage rules", () => {
    expect(read("color-mix(in srgb, red 50%, blue)")).toEqual([128, 0, 128, 1]);
    expect(read("color-mix(in srgb, red, blue)")).toEqual([128, 0, 128, 1]);
    expect(read("color-mix(in srgb, red 75%, blue)")).toEqual([191, 0, 64, 1]);
    expect(read("color-mix(in srgb, red 60%, blue 60%)")).toEqual([128, 0, 128, 1]); // over 100: normalized
    expect(read("color-mix(in srgb, red 20%, blue 20%)")?.[3]).toBeCloseTo(0.4);
  });
  it("mixes in oklab and oklch, and nests", () => {
    near(read("color-mix(in oklab, white, black)"), [99, 99, 99], 2);
    near(read("color-mix(in oklch, red, red)"), [255, 0, 0]);
    near(read("color-mix(in srgb, color-mix(in srgb, red, red), oklab(1 0 0) 0%)"), [255, 0, 0]);
  });
  it("rejects unknown spaces and unreadable parts", () => {
    expect(read("color-mix(in hsl, red, blue)")).toBeNull();
    expect(read("color-mix(in srgb, red, var(--x))")).toBeNull();
    expect(read("color-mix(in srgb, red)")).toBeNull();
  });
});

describe("untrusted input (review, round 6)", () => {
  const timed = (f: () => unknown) => {
    const start = performance.now();
    const result = f();
    return { result, ms: performance.now() - start };
  };
  const blank = " ".repeat(10_000);

  it("reads a run of whitespace in linear time, for every function", () => {
    for (const fn of ["oklch", "oklab", "lab", "lch", "color", "color-mix"]) {
      for (const input of [`${fn}(${blank}x`, `${fn}(${blank}x)`, `${fn}(1${blank}`]) {
        const { result, ms } = timed(() => read(input));
        expect(result, input.slice(0, 12)).toBeNull();
        expect(ms, `${fn}: ${ms.toFixed(1)} ms`).toBeLessThan(50);
      }
    }
    // Long digit runs (each digit splittable two ways in the old number pattern).
    const digits = timed(() => read(`oklch(${"1".repeat(10_000)}x 1 1)`));
    expect(digits.ms).toBeLessThan(50);
    // The plain CSS colors the importer reads first.
    for (const input of [`rgb(${blank}x`, `color(srgb ${blank}x`]) {
      const { ms } = timed(() => parseCssColor(input));
      expect(ms, input.slice(0, 12)).toBeLessThan(50);
    }
  });

  it("caps a color's length, and still reads padded and mixed colors", () => {
    expect(read(`oklch(0.6 0.1 120${" ".repeat(200)})`)).toBeNull(); // over 200 characters
    near(read("oklch(  0.628 0.258 29.23  )"), [255, 0, 0], 2);
    expect(read("color-mix(in srgb,\tred\t50%,\nblue)")).toEqual([128, 0, 128, 1]);
    expect(read("color-mix(in srgb, 25% red, blue)")).toEqual([64, 0, 191, 1]);
    expect(read("color-mix(in oklch longer hue, red, blue)")).not.toBeNull();
    expect(read("color-mix(in oklch sideways hue, red, blue)")).toBeNull();
    expect(read("color-mix(in srgb, 50%, blue)")).toBeNull();
  });
});
