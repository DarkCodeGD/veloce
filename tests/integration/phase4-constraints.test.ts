/**
 * Phase 4 acceptance (constraints, D132): an agent imports an SVG drawing; a person resizes
 * its frame with the mouse and the drawing's layers scale with it, live while dragging and
 * in the one transaction the drag sends; Ctrl+Z puts every layer back exactly. The
 * inspector shows the layers' "Scale" in Pin X / Pin Y, and picking a pin there turns it off.
 * Real Chromium against the real server.
 */
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Node } from "@veloce/core";
import type { Page } from "playwright-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { browserProblem, type EditorHarness, startEditor } from "./editor-harness.js";

const problem = await browserProblem();
let h: EditorHarness;
let page: Page;

/** Two squares side by side: a 400×200 drawing of two 200×200 layers. */
const FLAG =
  '<svg viewBox="0 0 20 10"><rect width="10" height="10" fill="#e5484d"/><rect x="10" width="10" height="10" fill="#3e63dd"/></svg>';

async function build(agent: Client) {
  await agent.callTool({ name: "create_deck", arguments: { title: "Constraints" } });
  await agent.callTool({
    name: "upsert_slide",
    arguments: {
      slide: {
        id: "s1",
        layout: { mode: "absolute" },
        children: [
          { id: "flag", name: "Flag", svg: FLAG, width: 400, position: { x: 200, y: 200 } },
        ],
      },
    },
  });
}

interface Point {
  x: number;
  y: number;
}

const layer = (id: string) => page.locator(`.editor-canvas [data-node-id="${id}"]`);
async function box(id: string) {
  const b = await layer(id).boundingBox();
  if (!b) throw new Error(`${id} not on the canvas`);
  return b;
}
/** Screen pixels per slide pixel. */
const scale = () =>
  page.locator(".slide-surface").evaluate((el) => el.getBoundingClientRect().width / 1920);
async function handleAt(name: string): Promise<Point> {
  const b = await page.locator(`[data-handle="${name}"]`).boundingBox();
  if (!b) throw new Error(`no ${name} handle`);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

async function select(name: string) {
  await page.getByRole("tab", { name: "Layers" }).click();
  await page.getByRole("button", { name, exact: true }).click();
  await expect.poll(() => page.locator(".inspector-head strong").textContent()).toBe(name);
}

async function oneStep(action: () => Promise<void>) {
  const before = h.userTransactions();
  await action();
  await expect.poll(() => h.userTransactions()).toBe(before + 1);
  await h.synced();
}

/** The stored box of a node: what undo must restore. */
const boxOf = (node: Node) => ({
  position: node.position,
  width: node.width,
  height: node.height,
  constraints: node.constraints,
});

beforeAll(async () => {
  if (problem) return;
  h = await startEditor({ build, ready: ".editor-canvas [data-node-id='flag-2']" });
  page = h.page;
}, 60_000);

afterAll(async () => {
  if (!problem) await h?.close();
});

describe.skipIf(problem !== null)(
  "constraints: a drawing scales with its frame (D132)",
  {
    timeout: 60_000,
  },
  () => {
    beforeEach(async () => {
      await page.mouse.up();
      for (const key of ["Shift", "Alt", "Control"]) await page.keyboard.up(key);
      await h.synced();
    });

    it("the import gave its layers scale constraints", () => {
      expect(h.stored("flag-1").constraints).toEqual({ x: "scale", y: "scale" });
      expect(h.stored("flag-2")).toMatchObject({ position: { x: 200, y: 0 }, width: 200 });
    });

    it("resizing the frame with the mouse scales its layers, live, in one undo step", async () => {
      const before = {
        flag: boxOf(h.stored("flag")),
        one: boxOf(h.stored("flag-1")),
        two: boxOf(h.stored("flag-2")),
      };
      await select("Flag");
      const k = await scale();
      const from = await handleAt("se");
      const start = await box("flag-2");
      // Shift keeps the ratio: 400×200 → 600×300 (200 slide px wider).
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.keyboard.down("Shift");
      await page.mouse.move(from.x + 200 * k, from.y + 100 * k, { steps: 8 });
      await page.waitForTimeout(80); // one animation frame for the preview
      // Live: the right square already grew with the frame, before anything is sent.
      const live = await box("flag-2");
      expect(live.width).toBeGreaterThan(start.width * 1.3);
      const sent = h.userTransactions();
      await page.mouse.up();
      await page.keyboard.up("Shift");
      await expect.poll(() => h.userTransactions()).toBe(sent + 1);
      await h.synced();

      const frame = h.stored("flag");
      expect(frame.width).toBeGreaterThan(560);
      const k2 = (frame.width as number) / 400;
      const two = h.stored("flag-2");
      expect(two.width as number).toBeCloseTo(200 * k2, 1);
      expect(two.position?.x as number).toBeCloseTo(200 * k2, 1);
      expect(h.stored("flag-1").height as number).toBeCloseTo(200 * k2, 0);
      // On the canvas the right square ends where the frame does.
      const [f, r] = [await box("flag"), await box("flag-2")];
      expect(Math.abs(f.x + f.width - (r.x + r.width))).toBeLessThan(1.5);

      // One Ctrl+Z puts the frame and every layer back exactly.
      await oneStep(() => page.keyboard.press("Control+z"));
      expect(boxOf(h.stored("flag"))).toEqual(before.flag);
      expect(boxOf(h.stored("flag-1"))).toEqual(before.one);
      expect(boxOf(h.stored("flag-2"))).toEqual(before.two);
    });

    it("Pin X shows Scale; choosing Left turns scaling off on that axis only", async () => {
      await select("Path 2");
      const pinX = page.getByRole("combobox", { name: "Pin X" });
      await expect.poll(() => pinX.textContent()).toMatch(/Scale/);
      await oneStep(async () => {
        await pinX.click();
        await page.getByRole("option", { name: "Left", exact: true }).click();
      });
      expect(h.stored("flag-2").constraints).toEqual({ y: "scale" });
      await oneStep(async () => {
        await page.getByRole("combobox", { name: "Pin X" }).click();
        await page.getByRole("option", { name: "Scale", exact: true }).click();
      });
      expect(h.stored("flag-2").constraints).toEqual({ x: "scale", y: "scale" });
    });

    it("raised no page errors", () => {
      expect(h.pageErrors).toEqual([]);
    });
  },
);
