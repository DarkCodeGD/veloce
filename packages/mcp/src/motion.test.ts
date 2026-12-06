import { createDeck, createSlide, element } from "@veloce/core";
import { describe, expect, it } from "vitest";
import { stepsOutline } from "./motion.js";

describe("steps outline", () => {
  it("says when an animation starts, since delays add up (D126 §13)", () => {
    const spin = (id: string, target: string, duration: number, delay?: number) => ({
      id,
      target,
      trigger: "withPrevious" as const,
      duration,
      ...(delay !== undefined && { delay }),
      repeat: "forever" as const,
      easing: "linear" as const,
      tracks: { rotate: [{ at: 1, value: 360 }] },
    });
    const slide = createSlide({
      id: "s",
      children: ["a", "b", "c"].map((id) =>
        element("shape", { shape: "ellipse" }, { id, width: 40, height: 40 }),
      ),
      animations: [
        spin("an1", "a", 3000, 1200),
        spin("an2", "b", 6000, 1200),
        spin("an3", "c", 12_000, 1200),
      ],
    });
    const deck = createDeck({ title: "t", slides: [slide] });
    const [line] = stepsOutline(deck, slide);
    expect(line).toBe(
      "As the slide appears (15.6s): an1 a keyframes(rotate) [delay 1200ms, for 3000ms, loops] (starts at 1.2s); an2 b keyframes(rotate) [delay 1200ms, for 6000ms, loops] (starts at 2.4s); an3 c keyframes(rotate) [delay 1200ms, for 12000ms, loops] (starts at 3.6s)",
    );
    // Without timing (summaries), no start times either.
    expect(stepsOutline(deck, slide, { timing: false })[0]).not.toMatch(/starts at/);
  });
});
