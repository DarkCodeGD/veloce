// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { createTextEditor, paragraphStyleCss } from "./text-editor.js";

/**
 * Edit mode must look like the slide (D61): a styled paragraph gets the CSS the text plugin
 * gives it, and the layer's own lineHeight wins over the style's there too (D130 retest 7),
 * so a list spaced at 1.8 doesn't close up when you start typing in it.
 */
describe("the text editor's styled paragraphs", () => {
  const editors: { destroy(): void }[] = [];
  afterEach(() => {
    for (const e of editors.splice(0)) e.destroy();
  });
  const open = (lineHeight?: number) => {
    const element = document.createElement("div");
    document.body.append(element);
    const editor = createTextEditor({
      element,
      content: ["Fix drips", "Short showers"].map((text) => ({
        runs: [{ text }],
        list: "number" as const,
        style: "$text.lead" as const,
      })),
      fields: null,
      lineHeight,
      onChange: () => {},
      onExit: () => {},
      onSelectionChange: () => {},
    });
    editors.push(editor);
    return [...element.querySelectorAll<HTMLElement>("[data-v-style]")];
  };

  it("keeps the layer's lineHeight, inherited from the host, over the style's", () => {
    const spaced = open(1.8);
    expect(spaced).toHaveLength(2);
    for (const p of spaced) {
      expect(p.style.lineHeight).toBe("");
      expect(p.style.fontSize).toBe("var(--v-text-lead-size)");
    }
  });

  it("uses the style's line height when the layer has none", () => {
    for (const p of open()) {
      expect(p.style.lineHeight).toBe("var(--v-text-lead-line-height)");
    }
    expect(paragraphStyleCss("$text.lead", {})).toMatch(/line-height/);
    expect(paragraphStyleCss("$text.lead", { lineHeight: 1.8 })).not.toMatch(/line-height/);
  });
});
