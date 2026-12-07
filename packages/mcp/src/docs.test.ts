/**
 * Docs agents tripped on (retest 4): the ops' ID shapes and what animate_deck's
 * keepAnimated: false does to a slide's own pacing.
 */
import { createBuiltinRegistry } from "@veloce/builtins";
import { describe, expect, it } from "vitest";
import { getDocs } from "./docs.js";

const registry = createBuiltinRegistry();

describe("get_docs", () => {
  it('"ops" shows slide.remove by its id and animation.insert by its slideId', () => {
    const ops = getDocs("ops", registry, null) ?? "";
    expect(ops).toContain('{ "op": "slide.remove", "id": "s4" }');
    expect(ops).toMatch(/\{ "op": "animation\.insert", "slideId": "s4", "animation": \{ "target"/);
  });

  it('"animation" says keepAnimated: false redoes every slide with one pacing', () => {
    const animation = getDocs("animation", registry, null) ?? "";
    expect(animation).toMatch(
      /keepAnimated: false`? redoes them, every one with this call's single pacing/,
    );
    expect(animation).toMatch(/set_animations those slides again/);
  });
});
