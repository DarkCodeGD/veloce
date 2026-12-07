// @vitest-environment happy-dom
import {
  type Animation,
  choreograph,
  compileSlide,
  createDeck,
  createSlide,
  element,
  frame,
  lintDeck,
  motionTokens,
  withProperties,
} from "@veloce/core";
import {
  checkEffectConformance,
  checkElementConformance,
  PluginRegistry,
} from "@veloce/plugin-api";
import { describe, expect, it } from "vitest";
import {
  countedText,
  countUpEffect,
  paragraphInEffect,
  renderParagraphs,
  type TextProps,
  TextPropsSchema,
  textElement,
  textPlugin,
  typewriterEffect,
} from "./index.js";

function mount(props: TextProps): HTMLElement {
  const container = document.createElement("div");
  textElement.mount(container, props, { assetUrl: () => "" });
  return container;
}

describe("text element", () => {
  it("passes the plugin conformance kit", async () => {
    const report = await checkElementConformance(textElement, {
      updates: [
        {
          content: [
            {
              runs: [
                { text: "Bold", bold: true },
                { text: " link", link: "https://veloce.dev" },
              ],
            },
          ],
        },
        {
          content: "a\nb",
          build: { p1: { opacity: 0.5, y: 12 }, p2: { opacity: 0 } },
        },
        {
          content: "a\nb",
          style: "$text.h1",
          align: "center",
          verticalAlign: "middle",
          color: "$color.muted",
        },
      ],
    });
    expect(report.failures).toEqual([]);
  });

  it("styles text through theme token variables", () => {
    const box = mount({ content: "Hello", style: "$text.h1" }).firstElementChild as HTMLElement;
    expect(box.style.fontSize).toBe("var(--v-text-h1-size)");
    expect(box.style.color).toBe("var(--v-color-text)");
    expect(box.textContent).toBe("Hello");
  });

  it("gives a paragraph with its own style the whole style, letter-spacing and case included", () => {
    const container = mount({
      content: [{ runs: [{ text: "Big" }], style: "$text.display" }, { runs: [{ text: "Body" }] }],
    });
    const [styled, plain] = [...container.querySelectorAll("p")];
    expect(styled?.style.fontSize).toBe("var(--v-text-display-size)");
    expect(styled?.style.letterSpacing).toBe("var(--v-text-display-letter-spacing)");
    expect(styled?.style.textTransform).toBe("var(--v-text-display-transform)");
    expect(plain?.getAttribute("style")).toBe("margin: 0px;"); // inherits the layer's style
  });

  it("spaces styled paragraphs by the layer's lineHeight, which wins over their style's (retest 7)", () => {
    const content = [1, 2].map((n) => ({
      runs: [{ text: `Point ${n}` }],
      list: "number" as const,
      style: "$text.lead" as const,
    }));
    const spaced = mount({ content, lineHeight: 1.8 });
    for (const li of spaced.querySelectorAll("li")) {
      expect(li.style.lineHeight).toBe("");
      expect(li.style.fontSize).toBe("var(--v-text-lead-size)");
    }
    expect((spaced.firstElementChild as HTMLElement).style.lineHeight).toBe("1.8");
    // Without one, the paragraph's style spaces it, as before.
    const styled = mount({ content });
    expect(styled.querySelector("li")?.style.lineHeight).toBe("var(--v-text-lead-line-height)");
  });

  it("never interprets content as HTML (XSS)", () => {
    const container = mount({ content: '<img src=x onerror="alert(1)"><script>alert(2)</script>' });
    expect(container.querySelector("img, script")).toBeNull();
    expect(container.textContent).toContain("<script>");
  });

  it("only renders http(s)/mailto links, even if unvalidated props slip through", () => {
    const container = mount({
      content: [
        {
          runs: [
            { text: "ok", link: "https://veloce.dev" },
            { text: "evil", link: "javascript:alert(1)" },
          ],
        },
      ],
    });
    const links = container.querySelectorAll("a");
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute("href")).toBe("https://veloce.dev");
    expect(links[0]?.rel).toBe("noopener noreferrer");
    // The text's own color, underlined: never the browser's blue (it ignores the theme).
    expect(links[0]?.style.color).toBe("inherit");
    expect(links[0]?.style.textDecorationLine).toBe("underline");
    expect(
      TextPropsSchema.safeParse({ content: [{ runs: [{ text: "x", link: "javascript:x" }] }] })
        .success,
    ).toBe(false);
  });

  it("groups list paragraphs into nested semantic lists", () => {
    const wrapper = document.createElement("div");
    wrapper.append(
      ...renderParagraphs([
        { runs: [{ text: "Intro" }] },
        { runs: [{ text: "One" }], list: "bullet" },
        { runs: [{ text: "One.a" }], list: "bullet", level: 1 },
        { runs: [{ text: "Two" }], list: "bullet" },
        { runs: [{ text: "Step" }], list: "number" },
      ]),
    );
    expect(wrapper.innerHTML.replace(/ style="[^"]*"/g, "")).toBe(
      "<p><span>Intro</span></p>" +
        "<ul><li><span>One</span><ul><li><span>One.a</span></li></ul></li><li><span>Two</span></li></ul>" +
        "<ol><li><span>Step</span></li></ol>",
    );
  });

  it("keeps empty lines one line tall", () => {
    const container = mount({ content: "a\n\nb" });
    expect(container.querySelectorAll("p")[1]?.innerHTML).toBe("<br>");
  });
});

describe("text effects (D117)", () => {
  const registry = new PluginRegistry().register(textPlugin);
  const title = element("text", { content: "Hello there" }, { id: "t" });

  it.each([typewriterEffect, countUpEffect])(
    "$name passes the effect conformance kit",
    (effect) => {
      const report = checkEffectConformance(effect, {
        target: title,
        context: registry.applyContext(),
      });
      expect(report.failures).toEqual([]);
    },
  );

  it("plays only on text layers", () => {
    const shape = element("shape", { shape: "rect" }, { id: "s" });
    expect(registry.validateEffect({ name: "typewriter" }, shape)).toMatchObject({
      ok: false,
      reason: "wrong-target",
    });
  });

  it("types for as long as the text is, at the level's pace", () => {
    const duration = (content: string, level: "calm" | "subtle") =>
      registry.resolveEffect(
        { name: "typewriter" },
        {
          animation: {} as never,
          target: element("text", { content }, { id: "t" }),
          tokens: motionTokens(undefined, level),
        },
      )?.duration;
    expect(duration("Hello there", "subtle")).toBe(440); // 11 characters × 40 ms
    expect(duration("Hi", "subtle")).toBe(400); // never quicker than $motion.normal
    expect(duration("Hello there", "calm")).toBe(550); // calm types slower
    expect(duration("x".repeat(1000), "subtle")).toBe(8000);
  });

  it("types out text without moving it: what's not typed yet keeps its place", () => {
    const [p] = renderParagraphs(
      [{ runs: [{ text: "Hello " }, { text: "world", bold: true }] }, { runs: [{ text: "Next" }] }],
      null,
      { reveal: 0.5 },
    ) as HTMLElement[];
    // 15 characters, 7 shown: "Hello " and the "w" of "world".
    expect(p?.textContent).toBe("Hello world");
    const hidden = [...(p?.querySelectorAll<HTMLElement>("span span") ?? [])];
    expect(hidden.map((h) => [h.textContent, h.style.visibility])).toEqual([["orld", "hidden"]]);
    const rest = renderParagraphs([{ runs: [{ text: "a" }] }, { runs: [{ text: "b" }] }], null, {
      reveal: 0.5,
    }) as HTMLElement[];
    expect(rest[1]?.style.visibility).toBe("hidden"); // a paragraph not reached, bullet and all
    const done = renderParagraphs("Hello", null, { reveal: 1 }) as HTMLElement[];
    expect(done[0]?.querySelector("span span")).toBeNull();
  });

  it("counts numbers up keeping how they're written", () => {
    expect(countedText("$4.2M raised", 0.5)).toBe("$2.1M raised");
    expect(countedText("12,500 users", 0.5)).toBe("6,250 users");
    expect(countedText("1,234,567", 0.1)).toBe("123,457");
    expect(countedText("99% of 40", 0)).toBe("0% of 0");
    expect(countedText("v2.0 from 12", 1)).toBe("v2.0 from 12"); // untouched when done
  });

  it("draws the counted text when mounted with countUp", () => {
    const box = mount({ content: "1,000 users", countUp: 0.25 });
    expect(box.textContent).toBe("250 users");
  });
});

describe("building a text paragraph by paragraph (D130)", () => {
  const registry = new PluginRegistry().register(textPlugin);
  const bullets = [
    { runs: [{ text: "Alpha" }], list: "bullet" as const },
    { runs: [{ text: "Alpha.a" }], list: "bullet" as const, level: 1 },
    { runs: [{ text: "Beta" }], list: "bullet" as const },
    { runs: [{ text: "Gamma" }], list: "bullet" as const },
  ];
  const body = element("text", { content: bullets }, { id: "body" });

  /** What paragraph-in (with `params`) turns into on `body` at the subtle level. */
  const resolve = (params: Record<string, unknown> = {}) => {
    const effect = { name: "paragraph-in", params };
    const animation = { id: "a", target: "body", effect } as Animation;
    return registry.resolveEffect(effect, {
      animation,
      target: body,
      tokens: motionTokens(undefined, "subtle"),
    });
  };

  it("passes the effect conformance kit, one paragraph and all of them", () => {
    const report = checkEffectConformance(paragraphInEffect, {
      target: body,
      context: registry.applyContext(),
      params: [{ paragraph: 2 }, { direction: "left", distance: 0 }, { paragraph: 1 }],
    });
    expect(report.failures).toEqual([]);
  });

  it("brings one paragraph in: it fades in rising from below, the level's distance", () => {
    expect(resolve({ paragraph: 2 })).toEqual({
      duration: "$motion.normal",
      easing: "$motion.enter",
      tracks: {
        "props.build.p2.opacity": [
          { at: 0, value: 0 },
          { at: 1, value: 1 },
        ],
        "props.build.p2.y": [
          { at: 0, value: 24 },
          { at: 1, value: 0 },
        ],
      },
    });
    expect(Object.keys(resolve({ paragraph: 1, distance: 0 })?.tracks ?? {})).toEqual([
      "props.build.p1.opacity",
    ]);
    expect(resolve({ paragraph: 1, direction: "left" })?.tracks["props.build.p1.x"]).toEqual([
      { at: 0, value: 24 },
      { at: 1, value: 0 },
    ]);
  });

  it("brings every paragraph in turn without a paragraph, a sub-bullet with its parent", () => {
    const all = resolve();
    // Three groups (Alpha with Alpha.a, Beta, Gamma): 400 ms each, 80 ms apart.
    expect(all?.duration).toBe(560);
    expect(Object.keys(all?.tracks ?? {}).filter((k) => k.endsWith("opacity"))).toEqual([
      "props.build.p1.opacity",
      "props.build.p2.opacity",
      "props.build.p3.opacity",
    ]);
    expect(all?.tracks["props.build.p3.opacity"]).toEqual([
      { at: 0.286, value: 0 },
      { at: 1, value: 1 },
    ]);
  });

  it("draws a group not in yet hidden in its place, and a sub-bullet riding with its parent", () => {
    const nodes = renderParagraphs(bullets, null, {
      build: { p1: { opacity: 0.5, y: 12 }, p2: { opacity: 0 } },
    });
    const items = [...(nodes[0] as HTMLElement).querySelectorAll("li")];
    const [alpha, sub, beta, gamma] = items;
    expect([alpha?.style.opacity, alpha?.style.transform]).toEqual(["0.5", "translate(0px, 12px)"]);
    expect(sub?.getAttribute("style")).toBe("margin: 0px;"); // inside Alpha's <li>: not twice
    expect([beta?.style.opacity, beta?.style.visibility]).toEqual(["0", "hidden"]);
    expect(gamma?.getAttribute("style")).toBe("margin: 0px;"); // not built: simply there
    // Still in the flow: every paragraph is drawn, so nothing below moves as they arrive.
    expect(items.map((li) => li.firstElementChild?.textContent)).toEqual([
      "Alpha",
      "Alpha.a",
      "Beta",
      "Gamma",
    ]);
  });

  it("builds one paragraph per click through the evaluator, the same frame at any seek", () => {
    const steps = [1, 2, 3].map(
      (paragraph): Animation => ({
        id: `a${paragraph}`,
        target: "body",
        effect: { name: "paragraph-in", params: { paragraph } },
      }),
    );
    const slide = createSlide({ id: "s", children: [body], animations: steps });
    const deck = createDeck({ title: "t", slides: [slide] });
    const compiled = compileSlide(deck, slide, { effects: registry.resolveEffect });
    expect(compiled.steps.length).toBe(4); // nothing as the slide appears, then three clicks
    const shown = (time: number, clicks: number[]) => {
      const frame = compiled.at({ time, clicks });
      const node = withProperties(slide, frame).root.children[0];
      const build = (node?.kind === "element" ? node.props.build : undefined) as
        | Record<string, { opacity?: number }>
        | undefined;
      return ["p1", "p2", "p3"].map((k) => build?.[k]?.opacity ?? 1);
    };
    expect(shown(0, [])).toEqual([0, 0, 0]); // all waiting for their click
    expect(shown(5000, [1000])).toEqual([1, 0, 0]);
    expect(shown(5000, [1000, 2000])).toEqual([1, 1, 0]);
    expect(shown(5000, [1000, 2000, 3000])).toEqual([1, 1, 1]);
    expect(shown(2200, [1000, 2000])).toEqual(shown(2200, [1000, 2000])); // pure
    expect(shown(2200, [1000, 2000])[1]).toBeGreaterThan(0);
    expect(shown(2200, [1000, 2000])[1]).toBeLessThan(1);
  });

  it("choreographs bullets a paragraph per click, and lint finds nothing to say", () => {
    const slide = createSlide({
      id: "s",
      children: [
        element("text", { content: "Why", style: "$text.h1" }, { id: "title" }),
        frame({ id: "content", layout: { mode: "stack", direction: "column" }, children: [body] }),
      ],
    });
    const deck = createDeck({ title: "t", slides: [slide] });
    let n = 0;
    const { animations } = choreograph(
      deck,
      slide,
      { pacing: "build" },
      {
        hasEffect: (name) => registry.effectNames().includes(name),
        newId: () => `a${++n}`,
      },
    );
    expect(
      animations.filter((a) => a.target === "body").map((a) => a.effect?.params?.paragraph),
    ).toEqual([1, 2, 3]);
    const animated = createDeck({ title: "t", slides: [{ ...slide, animations }] });
    const motion = registry.motionLint;
    expect(lintDeck(animated, { motion }).filter((i) => i.nodeIds.includes("body"))).toEqual([]);
    const past = createDeck({
      title: "t",
      slides: [
        {
          ...slide,
          animations: [
            { id: "x", target: "body", effect: { name: "paragraph-in", params: { paragraph: 9 } } },
          ],
        },
      ],
    });
    expect(lintDeck(past, { motion }).map((i) => i.message)).toContainEqual(
      expect.stringMatching(/paragraph 9 of "body", which has 3/),
    );
  });

  it("warns when a text gained a paragraph its build leaves out (edited after animating)", () => {
    const lintWith = (content: unknown, built: (number | undefined)[]) => {
      const text = element("text", { content }, { id: "body" });
      const slide = createSlide({
        id: "s",
        children: [text],
        animations: built.map(
          (paragraph, i): Animation => ({
            id: `a${i}`,
            target: "body",
            effect: { name: "paragraph-in", ...(paragraph && { params: { paragraph } }) },
          }),
        ),
      });
      const deck = createDeck({ title: "t", slides: [slide] });
      return lintDeck(deck, { motion: registry.motionLint }).filter((i) =>
        ["paragraph-build", "effect-misfit"].includes(i.rule),
      );
    };
    const five = [...bullets, { runs: [{ text: "Delta" }], list: "bullet" as const }];
    const [added] = lintWith(five, [1, 2, 3]);
    expect(added?.rule).toBe("paragraph-build");
    expect(added?.message).toMatch(/builds paragraphs 1, 2, 3 .* but paragraph 4 of its 4 has no/);
    expect(added?.fix).toMatch(/"params": \{ "paragraph": 4 \}/);
    expect(lintWith(bullets, [1, 2, 3])).toEqual([]); // every paragraph built
    expect(lintWith(five, [undefined])).toEqual([]); // one cascade brings them all
    // A paragraph removed: its click shows nothing (the effect's own check).
    expect(lintWith(bullets, [1, 2, 3, 4]).map((i) => i.rule)).toEqual(["effect-misfit"]);
  });

  it("warns when the paragraph isn't there", () => {
    expect(registry.effectWarning({ name: "paragraph-in", params: { paragraph: 3 } }, body)).toBe(
      undefined,
    );
    expect(
      registry.effectWarning({ name: "paragraph-in", params: { paragraph: 4 } }, body)?.message,
    ).toMatch(/paragraph 4 of "body", which has 3/);
  });
});
