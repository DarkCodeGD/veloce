import type { LintIssue } from "@veloce/core";
import { describe, expect, it } from "vitest";
import { formatLint } from "./summary.js";
import { AgentSession, lintKey } from "./tools.js";

const issue = (over: Partial<LintIssue> = {}): LintIssue => ({
  rule: "low-contrast",
  severity: "warning",
  slideId: "s1",
  nodeIds: ["a"],
  message: "text has a contrast of 3.79:1",
  fix: "x",
  ...over,
});

describe("lintKey", () => {
  it("tells a warning from an error on the same node", () => {
    expect(lintKey(issue())).not.toBe(lintKey(issue({ severity: "error" })));
  });

  it("treats a contrast ratio that gets worse as new, a tiny change as the same", () => {
    expect(lintKey(issue({ ratio: 3.79 }))).toBe(lintKey(issue({ ratio: 3.8 })));
    expect(lintKey(issue({ ratio: 3.79 }))).not.toBe(lintKey(issue({ ratio: 2.1 })));
  });

  it("reads the measured ratio, not a ratio quoted in the user's text", () => {
    const quoted = (ratio: number) =>
      issue({ ratio, message: 'text "Win rate 4:1" has a contrast of 3.79:1 against it' });
    expect(lintKey(quoted(3.79))).toBe(lintKey(quoted(3.8)));
    expect(lintKey(quoted(3.79))).not.toBe(lintKey(quoted(2.1)));
  });

  it("keeps slide-level issues apart by their message", () => {
    const a = issue({ rule: "overflow", nodeIds: [], message: "Slide is too busy" });
    const b = issue({ rule: "overflow", nodeIds: [], message: "Slide has no title" });
    expect(lintKey(a)).not.toBe(lintKey(b));
  });
});

describe("AgentSession lint memory", () => {
  it("reports an issue that turned into an error as new", () => {
    const session = new AgentSession();
    session.diffLint("d", ["s1"], [issue()], ["s1"]);
    const again = session.diffLint("d", ["s1"], [issue({ severity: "error" })], ["s1"]);
    expect(again.fresh).toHaveLength(1);
  });

  it("remembers visual issues across a run that couldn't measure", () => {
    const session = new AgentSession();
    const visual = issue({ rule: "overflow", ratio: undefined });
    const structural = issue({ rule: "empty-slide", nodeIds: [] });
    session.diffLint("d", ["s1"], [visual, structural], ["s1"]);
    // Visual checks skipped: only the structural issue shows up, and it is still not new.
    const skipped = session.diffLint("d", ["s1"], [structural], ["s1"], false);
    expect(skipped.fresh).toHaveLength(0);
    // The renderer is back: the visual issue was shown before, so it isn't new again.
    const back = session.diffLint("d", ["s1"], [visual, structural], ["s1"], true);
    expect(back.fresh).toHaveLength(0);
    expect(back.unchanged.get("s1")?.total).toBe(2);
    // A structural issue fixed during a skipped run is forgotten, as before.
    session.diffLint("d", ["s1"], [], ["s1"], false);
    expect(session.diffLint("d", ["s1"], [structural], ["s1"], true).fresh).toHaveLength(1);
  });

  it("forgets slides the deck no longer has", () => {
    const session = new AgentSession();
    session.diffLint("d", ["s1", "s2"], [issue(), issue({ slideId: "s2" })], ["s1", "s2"]);
    expect(session.lintMemorySize).toBe(2);
    session.diffLint("d", ["s1"], [issue()], ["s1"]);
    expect(session.lintMemorySize).toBe(1);
  });

  it("stays bounded across many decks", () => {
    const session = new AgentSession();
    for (let i = 0; i < 1000; i++) session.diffLint(`d${i}`, ["s1"], [issue()], ["s1"]);
    expect(session.lintMemorySize).toBeLessThanOrEqual(400);
  });
});

describe("formatLint unchanged summary", () => {
  it("counts the errors apart", () => {
    const text = formatLint([], true, new Map([["s4", { total: 9, errors: 2 }]]));
    expect(text).toContain("+ 9 issues already reported on s4 (2 errors, 7 warnings), unchanged");
  });
});
