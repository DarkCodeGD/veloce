import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createBuiltinRegistry } from "@veloce/builtins";
import {
  type Deck,
  type SlideMeasurement,
  TextContentSchema,
  toPlainText,
  walkNodes,
} from "@veloce/core";
import { type ImageOptimizer, type RenderService, Workspace } from "@veloce/doc-server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { INSTRUCTIONS } from "./docs.js";
import { agentOrigin, VeloceMcp } from "./server.js";
import { TOOLS, toolInputSchema } from "./tools.js";

/** Pretends to lay slides out: text longer than 80 chars "overflows" its box. */
const fakeRender: RenderService = {
  async measure(deck: Deck, { slideIds }) {
    return deck.slides
      .filter((s) => !slideIds || slideIds.includes(s.id))
      .map((slide): SlideMeasurement => {
        const nodes: SlideMeasurement["nodes"] = {};
        for (const { node } of walkNodes(slide.root)) {
          const content =
            node.kind === "element" ? TextContentSchema.safeParse(node.props.content) : null;
          const long = content?.success && toPlainText(content.data).length > 80;
          const y = 100 + Object.keys(nodes).length * 110; // stacked: no overlaps
          nodes[node.id] = {
            bounds: { x: 100, y, width: 800, height: 100 },
            ...(long && { overflow: { x: 0, y: 64 } }),
          };
        }
        return { slideId: slide.id, stage: deck.stage, nodes };
      });
  },
  async screenshot() {
    return { data: new Uint8Array([0xff, 0xd8, 0xff]), mimeType: "image/jpeg" };
  },
  async close() {},
};

let dir: string;
let workspace: Workspace;
let client: Client;

/** A 1×1 lossless WebP: what the stand-in optimizer "makes" (the real one has its own tests). */
const TINY_WEBP = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");

/** Stands in for the image optimizer (D67): every photo becomes TINY_WEBP. */
const fakeOptimizer: ImageOptimizer = async (_bytes, size) => ({
  optimized: {
    bytes: new Uint8Array(TINY_WEBP),
    mime: "image/webp",
    width: 1,
    height: 1,
    method: "webp",
    quality: 82,
    ...(size.width && size.width > 3840 && { resizedFrom: { width: size.width, height: 1 } }),
  },
});

async function connect(render: RenderService | null = fakeRender) {
  workspace = await Workspace.open({
    dir,
    context: createBuiltinRegistry().applyContext(),
    autosaveDelayMs: 5,
    optimizer: fakeOptimizer,
  });
  const mcp = new VeloceMcp({
    workspace,
    registry: createBuiltinRegistry(),
    render,
    renderUnavailable: "Chromium isn't installed",
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.createServer().connect(serverSide);
  client = new Client({ name: "Claude Code", version: "1.0.0" });
  await client.connect(clientSide);
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as Array<{ type: string; text?: string; mimeType?: string }>;
  return {
    isError: result.isError === true,
    text: content
      .filter((c) => c.type === "text")
      .map((c) => c.text)
      .join("\n"),
    content,
  };
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "veloce-mcp-"));
});
afterEach(async () => {
  await client?.close();
  await workspace?.close();
  await rm(dir, { recursive: true, force: true });
});

describe("tool listing", () => {
  it("lists the tools with JSON Schemas small enough to keep in an agent's context", async () => {
    await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name));
    for (const tool of tools) expect(tool.inputSchema.type).toBe("object");
    const size = (name: string) => {
      const tool = TOOLS.find((t) => t.name === name);
      if (!tool) throw new Error(`no tool ${name}`);
      return JSON.stringify(toolInputSchema(tool)).length;
    };
    expect(size("apply_ops")).toBeLessThan(1000);
    // 16 000 until constraints (D132 §9): a field on every node costs ~550 bytes here.
    expect(size("upsert_slide")).toBeLessThan(16_600);
    expect(size("save_component")).toBeLessThan(1500);
    expect(size("set_animations")).toBeLessThan(7000);
    expect(size("animate_deck")).toBeLessThan(1500);
    const instructions = client.getInstructions();
    expect(instructions).toMatch(/upsert_slide/);
  });

  it("derives the agent origin from the client name", () => {
    expect(agentOrigin("Claude Code")).toBe("agent:claude-code");
    expect(agentOrigin(undefined)).toBe("agent:unknown");
  });
});

describe("building a deck", () => {
  it("creates a deck, builds slides, reports lint, edits by ID and undoes only its own work", async () => {
    await connect();
    expect((await call("get_deck_summary")).text).toMatch(/No deck is open[\s\S]*create_deck/);

    const created = await call("create_deck", { title: "Acme Pitch", theme: "midnight" });
    expect(created.text).toMatch(/Created deck "Acme Pitch"/);
    expect(created.text).toMatch(/theme Midnight/);

    const upsert = await call("upsert_slide", {
      slide: {
        id: "intro",
        name: "Title",
        children: [
          { id: "headline", type: "text", props: { content: "Acme", style: "$text.display" } },
          { id: "tagline", type: "text", props: { content: "x".repeat(120), style: "$text.h3" } },
          {
            layout: { mode: "stack", direction: "row", gap: "$space.md" },
            children: [{ type: "shape", props: { shape: "ellipse" } }],
          },
        ],
      },
    });
    expect(upsert.isError).toBe(false);
    expect(upsert.text).toMatch(/Add slide "Title": done/);
    expect(upsert.text).toMatch(/- headline: text "Acme" \$text\.display/);
    expect(upsert.text).toMatch(/\[error\] overflow · slide intro · tagline/);

    // Fix it via apply_ops by ID; the lint for the changed slide comes back clean.
    const fixed = await call("apply_ops", {
      label: "Shorten tagline",
      ops: [
        { op: "node.update", id: "tagline", set: { props: { content: "Rockets for everyone" } } },
        {
          op: "node.insert",
          parentId: (await workspace.get(workspace.activeDeckId ?? "")).deck.slides[0]?.root.id,
          node: { id: "foot", type: "text", props: { content: "2026" } },
        },
      ],
    });
    expect(fixed.text).toMatch(/Applied "Shorten tagline" \(2 ops\)\. New node IDs: foot\./);
    expect(fixed.text).toMatch(/Lint: no issues/);

    // The user edits too; the agent's undo leaves the user's change alone.
    const deck = await workspace.get(workspace.activeDeckId ?? "");
    deck.apply({
      origin: "user",
      label: "User edit",
      ops: [{ op: "node.update", id: "headline", set: { props: { content: "ACME" } } }],
    });
    const undo = await call("undo_agent_changes");
    // The user's edit is reported first (D71); the undo itself left it alone.
    expect(undo.text).toMatch(
      /^Since your last call[\s\S]*"User edit"[\s\S]*\n\nUndid 1 step: "Shorten tagline"\. Changed: intro\.\n\nLint:/,
    );
    const summary = (await call("get_deck_summary")).text;
    expect(summary).toMatch(/headline: text "ACME"/);
    expect(summary).toContain("Footer: none.");
    expect(summary).not.toContain("no footer");

    // Morph match keys (D109): shown in the summary, and one per slide (lint says so).
    const keyed = await call("upsert_slide", {
      slide: {
        id: "keys",
        children: [
          { id: "k1", type: "text", matchKey: "logo", props: { content: "A" } },
          { id: "k2", type: "text", matchKey: "logo", props: { content: "B" } },
        ],
      },
    });
    expect(keyed.text).toMatch(/- k1: text "A".* \[key "logo"\]/);
    expect(keyed.text).toMatch(/\[warning\] duplicate-match-key · slide keys · k1, k2/);
    const bad = await call("apply_ops", {
      label: "Key",
      ops: [{ op: "node.update", id: "k2", set: { matchKey: " logo" } }],
    });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/one line of text with no spaces at either end/);
    const unkeyed = await call("apply_ops", {
      label: "Unkey",
      ops: [{ op: "node.update", id: "k2", set: { matchKey: null } }],
    });
    expect(unkeyed.text).not.toMatch(/duplicate-match-key/);
    await call("apply_ops", { label: "Remove", ops: [{ op: "slide.remove", id: "keys" }] });

    // Transitions (D123): set on the slide, shown in summaries, errors that say how to fix.
    const arrives = await call("upsert_slide", {
      slide: { id: "moves", transition: { type: "push", direction: "up" }, children: [] },
    });
    expect(arrives.text).toContain("arrives: push");
    const wrong = await call("apply_ops", {
      label: "Fade",
      ops: [{ op: "slide.update", id: "moves", set: { transition: { type: "fade" } } }],
    });
    expect(wrong.isError).toBe(true);
    expect(wrong.text).toContain('in a patch: "direction": null');
    const right = await call("apply_ops", {
      label: "Fade",
      ops: [
        {
          op: "slide.update",
          id: "moves",
          set: { transition: { type: "fade", direction: null } },
        },
      ],
    });
    expect(right.isError).toBeFalsy();
    expect((await call("get_docs", { topic: "morph" })).text).toContain("# Transitions");
    // Drawing docs (retest): what scales, what the IDs are, where an insert goes, opacity.
    const compDocs = (await call("get_docs", { topic: "components" })).text;
    expect(compDocs).toMatch(/shape's\*\* `stroke.width` is in\s+pixels/);
    expect(compDocs).toMatch(/\*\*text\*\* keeps its font size/);
    expect(compDocs).toContain("b2-art");
    const animDocs = (await call("get_docs", { topic: "animation" })).text;
    expect(animDocs).toMatch(/animation\.insert` with no `index` goes last/);
    expect(animDocs).toMatch(/multiplies the layer's own paint alpha/);
    expect((await call("get_docs", { topic: "element/vector" })).text).toContain("oklch()");
    expect((await call("get_docs", { topic: "element/shape" })).text).toMatch(
      /in pixels and doesn't scale/,
    );
    await call("apply_ops", { label: "Remove", ops: [{ op: "slide.remove", id: "moves" }] });

    // Rebuilding a slide keeps the animations of layers still on it (D110).
    await call("upsert_slide", {
      slide: {
        id: "anim",
        children: [
          { id: "stay", type: "text", props: { content: "Stays" } },
          { id: "goes", type: "text", props: { content: "Goes" } },
        ],
      },
    });
    (await workspace.get(workspace.activeDeckId ?? "")).apply({
      origin: "user",
      label: "Animate",
      ops: ["stay", "goes"].map((target) => ({
        op: "animation.insert" as const,
        slideId: "anim",
        animation: { id: `an-${target}`, target, effect: { name: "fade-in" } },
      })),
    });
    const rebuilt = await call("upsert_slide", {
      overwrite: true,
      slide: { id: "anim", children: [{ id: "stay", type: "text", props: { content: "New" } }] },
    });
    expect(rebuilt.text).toMatch(
      /done\. \(kept 1 animation of layers still on it; removed 1 animation whose layers are gone\)/,
    );
    const anim = (await workspace.get(workspace.activeDeckId ?? "")).deck.slides.find(
      (s) => s.id === "anim",
    );
    expect(anim?.animations?.map((a) => a.id)).toEqual(["an-stay"]);
    await call("apply_ops", { label: "Remove", ops: [{ op: "slide.remove", id: "anim" }] });

    // Replacing a slide keeps its position.
    await call("upsert_slide", {
      slide: { id: "second", children: [{ type: "text", props: { content: "Two" } }] },
    });
    const replaced = await call("upsert_slide", {
      slide: { id: "intro", children: [{ type: "text", props: { content: "New intro" } }] },
    });
    expect(replaced.text).toMatch(/Replace slide intro: done[\s\S]*1\. slide intro/);
  });

  it("shows where everything sits on a Free slide (one made by hand, D83)", async () => {
    await connect();
    await call("create_deck", { title: "Canvas" });
    const upsert = await call("upsert_slide", {
      slide: {
        id: "hand",
        layout: { mode: "absolute" },
        children: [
          { id: "title", type: "text", props: { content: "Hi" }, position: { x: 120, y: 80 } },
          {
            id: "list",
            layout: { mode: "stack" },
            position: { x: 120, y: 300 },
            children: [{ id: "item", type: "text", props: { content: "One" } }],
          },
        ],
      },
    });
    expect(upsert.isError).toBe(false);
    expect(upsert.text).toMatch(/slide hand · root frame \S+ \(absolute\)/);
    expect(upsert.text).toMatch(/- title: text "Hi" \[at 120,80\]/);
    expect(upsert.text).toMatch(/- list: frame \(stack column\) \[at 120,300\]/);
    // In the list's flow: no position to show.
    expect(upsert.text).toMatch(/- item: text "One"$/m);
    const layoutDocs = (await call("get_docs", { topic: "layout" })).text;
    expect(layoutDocs).toMatch(/## Slides people made[\s\S]*Don't switch the root/);
  });

  it("places free layers on top of a stack, and flags positions a stack ignores", async () => {
    await connect();
    await call("create_deck", { title: "Badges" });
    const upsert = await call("upsert_slide", {
      slide: {
        id: "card",
        children: [
          { id: "title", type: "text", props: { content: "Pricing" } },
          {
            id: "badge",
            type: "text",
            props: { content: "New" },
            positioning: "free",
            position: { x: 1500, y: 40 },
          },
          {
            id: "pin",
            type: "text",
            props: { content: "Hot" },
            width: "hug",
            positioning: "free",
            anchor: { x: "end" },
            position: { x: 16, y: 16 },
            rotation: -4,
          },
          { id: "stray", type: "text", props: { content: "Oops" }, position: { x: 10, y: 10 } },
        ],
      },
    });
    expect(upsert.isError).toBe(false);
    expect(upsert.text).toMatch(/- badge: text "New" \[free at 1500,40\]/);
    expect(upsert.text).toMatch(
      /- pin: text "Hot" \[free at 16,16 from top-right\] \[rotated -4°\]/,
    );
    expect(upsert.text).toMatch(/ignored-position · slide card · stray/);
    expect(upsert.text).toMatch(/add positioning: "free"/);
    expect(upsert.text).not.toMatch(/ignored-position · slide card · badge/);
    const layoutDocs = (await call("get_docs", { topic: "layout" })).text;
    expect(layoutDocs).toMatch(/## Free layers/);
    // Gaps an agent hit (feedback round 2): rotation, inside strokes, the root's centring.
    expect(layoutDocs).toMatch(/## Rotation[\s\S]*upright box/);
    expect(layoutDocs).toMatch(/Strokes are drawn inside the frame's edge/);
    expect(layoutDocs).toMatch(/centered top-to-bottom.*"align": "center"/);
  });

  it("never silently overwrites a slide the user edited, and keeps the slide's root ID", async () => {
    await connect();
    await call("create_deck", { title: "Shared" });
    await call("upsert_slide", {
      slide: { id: "s1", children: [{ id: "t", type: "text", props: { content: "v1" } }] },
    });
    const open = await workspace.get(workspace.activeDeckId ?? "");
    const rootId = open.deck.slides[0]?.root.id;

    // The agent may replace its own slide; the root frame keeps its ID.
    await call("upsert_slide", {
      slide: { id: "s1", children: [{ id: "t", type: "text", props: { content: "v2" } }] },
    });
    expect(open.deck.slides[0]?.root.id).toBe(rootId);

    // Once the user edits it, a replace is refused with a way forward.
    open.apply({
      origin: "user",
      label: "User tweak",
      ops: [{ op: "node.update", id: "t", set: { props: { content: "mine" } } }],
    });
    const refused = await call("upsert_slide", {
      slide: { id: "s1", children: [{ type: "text", props: { content: "v3" } }] },
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/last edited by the user[\s\S]*How to fix: .*apply_ops/);
    expect(open.deck.slides[0]?.root.children[0]).toMatchObject({ props: { content: "mine" } });

    // A new session (e.g. after a server restart) can't rebuild the earlier session's slides.
    await client.close();
    await workspace.close();
    await connect();
    const later = await call("upsert_slide", {
      slide: { id: "s1", children: [{ type: "text", props: { content: "v3" } }] },
    });
    expect(later.text).toMatch(/existed before this session/);
    // It can still add new slides, and rebuild those.
    await call("upsert_slide", {
      slide: { id: "s2", children: [{ type: "text", props: { content: "a" } }] },
    });
    const own = await call("upsert_slide", {
      slide: { id: "s2", children: [{ type: "text", props: { content: "b" } }] },
    });
    expect(own.isError).toBe(false);

    // Explicit overwrite (the user asked for a redo) still works.
    const forced = await call("upsert_slide", {
      overwrite: true,
      slide: { id: "s1", children: [{ type: "text", props: { content: "v3" } }] },
    });
    expect(forced.isError).toBe(false);
  });

  it("returns actionable errors", async () => {
    await connect();
    await call("create_deck", { title: "Errors" });
    await call("upsert_slide", {
      slide: { id: "s1", children: [{ id: "title", type: "text", props: { content: "Hi" } }] },
    });

    const typo = await call("apply_ops", {
      label: "x",
      ops: [{ op: "node.update", id: "titel", set: { hidden: true } }],
    });
    expect(typo.isError).toBe(true);
    expect(typo.text).toMatch(/How to fix: Did you mean "title"\?/);

    const badProps = await call("upsert_slide", {
      slide: { children: [{ type: "text", props: { content: "Hi", style: "text.h1" } }] },
    });
    expect(badProps.isError).toBe(true);
    expect(badProps.text).toMatch(/props\.style/);
    // In the terms the agent sent: no generated ID, no internal op, a path into its slide.
    expect(badProps.text).toMatch(/^Error: The text element: props\.style/);
    expect(badProps.text).toMatch(/At: slide\.children\[0\]\.props$/m);
    expect(badProps.text).not.toMatch(/nd_|slide\.insert|ops\[/);

    // A shorthand node.insert (no kind, no id) reports its real mistake, not core's "kind/id
    // missing" from the strict node schema (D70).
    const rootOf = async (slideId: string) =>
      (await workspace.get(workspace.activeDeckId ?? "")).deck.slides.find((x) => x.id === slideId)
        ?.root.id;
    const anchor = { type: "text", positioning: "free", anchor: { x: "right" } };
    for (const node of [anchor, { ...anchor, kind: "element" }]) {
      const insert = await call("apply_ops", {
        label: "x",
        ops: [{ op: "node.insert", parentId: (await rootOf("s1")) ?? "", node }],
      });
      expect(insert.text).toMatch(/node\.anchor\.x: .*\(for "right", use "end"\)/);
      expect(insert.text).not.toMatch(/node\.(kind|id)/);
    }
    const nested = await call("apply_ops", {
      label: "x",
      ops: [
        {
          op: "node.insert",
          parentId: (await rootOf("s1")) ?? "",
          node: { children: [{ type: "text", props: { content: 1 } }] },
        },
      ],
    });
    expect(nested.text).toMatch(
      /^Error: ops\[0\] \(node\.insert\): The text element: props\.content/,
    );
    expect(nested.text).toMatch(/At: ops\[0\]\.node\.children\[0\]\.props$/m);

    // A well-formed but undefined token is accepted, and lint flags it with a suggestion.
    const unknownToken = await call("upsert_slide", {
      slide: {
        children: [{ id: "big", type: "text", props: { content: "Hi", style: "$text.h11" } }],
      },
    });
    expect(unknownToken.text).toMatch(
      /\[error\] unknown-token · slide \S+ · big: .*"\$text\.h11".* Fix: Did you mean "\$text\.h1"\?/,
    );

    const unknownType = await call("upsert_slide", {
      slide: { children: [{ type: "txt", props: {} }] },
    });
    expect(unknownType.text).toMatch(/Did you mean "text"\?/);

    const badShape = await call("upsert_slide", { slide: { children: [{ props: {} }] } });
    expect(badShape.isError).toBe(true);
    expect(badShape.text).toMatch(/How to fix: Nodes are/);

    expect((await call("get_slide", { slideId: "s2" })).text).toMatch(/Did you mean "s1"\?/);
    expect((await call("set_theme", { theme: "neon" })).text).toMatch(
      /Built-in themes: light, dark, midnight, ember/,
    );
    expect((await call("get_docs", { topic: "layuot" })).text).toMatch(/Did you mean "layout"\?/);
    expect((await call("no_such_tool")).text).toMatch(/Unknown tool/);
  });
});

describe("themes, docs, previews and decks", () => {
  it("adds images and fonts from files or base64, as one undoable transaction", async () => {
    await connect();
    await call("create_deck", { title: "Assets" });
    const gif = Uint8Array.from([...new TextEncoder().encode("GIF89a"), 8, 0, 4, 0, 0, 0]);
    const path = join(dir, "dot.gif");
    await writeFile(path, gif);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"/>';
    const added = await call("add_asset", {
      files: [
        { path },
        { data: Buffer.from(svg).toString("base64"), name: "logo.svg" },
        { path }, // the same file twice is one asset
      ],
    });
    expect(added.isError).toBe(false);
    expect(added.text).toMatch(/dot\.gif: "asset:[0-9a-f]{64}" \(image\/gif, 8×4\)/);
    expect(added.text).toMatch(/logo\.svg: "asset:[0-9a-f]{64}" \(image\/svg\+xml, 20×10\)/);
    const deck = (await workspace.get(workspace.activeDeckId ?? "")).deck;
    expect(Object.values(deck.assets).map((a) => a.name)).toEqual(
      expect.arrayContaining(["dot.gif", "logo.svg"]),
    );
    expect(Object.keys(deck.assets)).toHaveLength(2);
    // One transaction: one undo takes both back.
    await call("undo_agent_changes", { steps: 1 });
    expect((await workspace.get(workspace.activeDeckId ?? "")).deck.assets).toEqual({});

    // A font: its family goes into the theme docs, with a ready-to-use font stack.
    const emptyTtf = Buffer.from([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]).toString("base64");
    const font = await call("add_asset", {
      files: [{ data: emptyTtf, name: "Brand Sans-Bold.ttf" }],
    });
    expect(font.text).toMatch(/font family "Brand Sans"/);
    const docs = await call("get_docs", { topic: "theme" });
    expect(docs.text).toContain(
      'This deck\'s own fonts (added with add_asset): Brand Sans (`"Brand Sans", system-ui, sans-serif`)',
    );

    // Errors say how to fix the call.
    const relative = await call("add_asset", { files: [{ path: "dot.gif" }] });
    expect(relative.isError).toBe(true);
    expect(relative.text).toMatch(/isn't an absolute path[\s\S]*How to fix: Give the full path/);
    const notes = join(dir, "notes.txt");
    await writeFile(notes, "secret notes");
    const junk = await call("add_asset", { files: [{ path: notes }] });
    expect(junk.text).toMatch(/notes\.txt: Unsupported file type[\s\S]*At: files\[0\]/);
  });

  it("reports how much smaller a big photo was made, and keeps exact files when asked", async () => {
    await connect();
    await call("create_deck", { title: "Photos" });
    // A PNG header (5000×2000) padded to 200 KB: big in bytes and in pixels.
    const png = new Uint8Array(200 * 1024);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(png.buffer).setUint32(16, 5000);
    new DataView(png.buffer).setUint32(20, 2000);
    const data = Buffer.from(png).toString("base64");
    const added = await call("add_asset", { files: [{ data, name: "hero.png" }] });
    expect(added.text).toMatch(
      /hero\.webp: "asset:[0-9a-f]{64}" \(image\/webp, 1×1; optimized from 205 KB PNG 5000×2000 to 34 bytes, looking the same\)/,
    );
    const exact = await call("add_asset", { files: [{ data, name: "hero.png", optimize: false }] });
    expect(exact.text).toMatch(/hero\.png: "asset:[0-9a-f]{64}" \(image\/png, 5000×2000\)/);
    const deck = (await workspace.get(workspace.activeDeckId ?? "")).deck;
    expect(
      Object.values(deck.assets)
        .map((a) => a.mime)
        .sort(),
    ).toEqual(["image/png", "image/webp"]);
  });

  it("applies built-in themes and brand overrides", async () => {
    await connect();
    await call("create_deck", { title: "Brand" });
    const result = await call("set_theme", {
      theme: { base: "dark", colors: { primary: "#e11d48" } },
    });
    expect(result.text).toMatch(/Theme is now "Veloce Dark"/);
    const deck = await workspace.get(workspace.activeDeckId ?? "");
    expect(deck.deck.theme.colors.primary).toBe("#e11d48");
    expect(deck.deck.theme.colors.background).toBe("#0b0d12");
    const invalid = await call("set_theme", { theme: { colors: { primary: "red" } } });
    expect(invalid.text).toMatch(/How to fix: Colors are hex/);
  });

  it("serves docs generated from the registry and theme", async () => {
    await connect();
    const textDocs = (await call("get_docs", { topic: "element/text" })).text;
    expect(textDocs).toMatch(/^# text/);
    // Retest 8: the default sizes on the stage, without a second call.
    expect(textDocs).toMatch(
      /Sizes in the default theme, on the 1920×1080 stage: display 120px, h1 80px/,
    );
    expect((await call("get_docs", { topic: "sections" })).text).toMatch(
      /apply_ops \{ "label": "Add footer", "ops": \[\{ "op": "deck.setFooter"/,
    );
    // Transcript regression: with no deck, theme docs must not pretend Light is current.
    const noDeck = (await call("get_docs", { topic: "theme" })).text;
    expect(noDeck).toMatch(/No deck is open/);
    expect(noDeck).toMatch(/`midnight`: Palette \(Midnight\).*\$color\.on-primary #0a1024/);
    const created = (await call("create_deck", { title: "Docs", theme: "midnight" })).text;
    expect(created).toMatch(/Palette \(Midnight\): background #0a1024/);
    const themed = (await call("get_docs", { topic: "theme" })).text;
    expect(themed).toMatch(/`\$color\.primary`: #8b6dff/);
    // Says whose theme it is (agents read it before create_deck and got the old deck's).
    expect(themed).toMatch(/theme of the open deck, "Docs"/);
    const types = (await call("list_element_types")).text;
    expect(types).toMatch(/## image: /);
    expect(types).not.toMatch(/\$schema/);
  });

  it("returns slide previews as images, or explains why it can't", async () => {
    await connect();
    await call("create_deck", { title: "Preview" });
    await call("upsert_slide", {
      slide: { id: "s1", children: [{ type: "text", props: { content: "Hi" } }] },
    });
    const preview = await call("render_preview", { slideId: "s1" });
    expect(preview.content[0]).toMatchObject({ type: "image", mimeType: "image/jpeg" });
    await client.close();
    await workspace.close();

    await connect(null);
    await call("open_deck", { deckId: workspace.list()[0]?.id });
    const unavailable = await call("render_preview", { slideId: "s1" });
    expect(unavailable.isError).toBe(true);
    expect(unavailable.text).toMatch(/Chromium isn't installed/);
    expect((await call("lint")).text).toMatch(/Visual checks skipped: Chromium isn't installed/);
  });

  it("lists and switches decks, and exposes resources", async () => {
    await connect();
    await call("create_deck", { title: "One" });
    await call("create_deck", { title: "Two" });
    const list = (await call("list_decks")).text;
    expect(list).toMatch(/"Two" · 0 slides · two\.veloce · CURRENT · in the user's editor/);
    const one = workspace.list().find((d) => d.title === "One");
    await call("open_deck", { deckId: one?.id });
    expect(workspace.activeDeckId).toBe(one?.id);
    const resource = await client.readResource({ uri: "deck://current/summary" });
    expect(resource.contents[0]).toMatchObject({ text: expect.stringMatching(/^Deck "One"/) });
  });

  it("keeps each session on its own deck when the user or another agent switches (D68)", async () => {
    await connect();
    await call("create_deck", { title: "Mine" });
    const mine = workspace.activeDeckId ?? "";
    // The user opens another deck in the editor (the sync hub sets the active deck).
    const theirs = await workspace.create({ title: "Theirs" });
    expect(workspace.activeDeckId).toBe(theirs.id);
    const added = await call("upsert_slide", {
      slide: { id: "s1", children: [{ type: "text", props: { content: "Still mine" } }] },
    });
    expect(added.isError).toBe(false);
    expect((await workspace.get(mine)).deck.slides.map((s) => s.id)).toEqual(["s1"]);
    expect(theirs.deck.slides).toEqual([]);
    expect(workspace.activeDeckId).toBe(theirs.id); // agent writes don't yank the editor back
    const summary = (await call("get_deck_summary")).text;
    expect(summary).toMatch(/^Deck "Mine"/);
    expect(summary).toContain(`The user's editor is showing another deck right now.`);
    expect((await call("list_decks")).text).toMatch(
      /"Theirs" · 0 slides · theirs\.veloce · in the user's editor[\s\S]*"Mine" · 1 slides · mine\.veloce · CURRENT|"Mine" · 1 slides · mine\.veloce · CURRENT[\s\S]*"Theirs" · 0 slides · theirs\.veloce · in the user's editor/,
    );
    const resource = await client.readResource({ uri: "deck://current/summary" });
    expect(resource.contents[0]).toMatchObject({ text: expect.stringMatching(/^Deck "Mine"/) });

    // A second agent starts on the deck the editor shows, and pins its own.
    const second = new VeloceMcp({ workspace, registry: createBuiltinRegistry(), render: null });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await second.createServer().connect(serverSide);
    const other = new Client({ name: "Other agent", version: "1.0.0" });
    await other.connect(clientSide);
    const otherSummary = await other.callTool({ name: "get_deck_summary", arguments: {} });
    expect((otherSummary.content as Array<{ text: string }>)[0]?.text).toMatch(/^Deck "Theirs"/);
    await other.callTool({ name: "open_deck", arguments: { deckId: mine } });
    expect(workspace.activeDeckId).toBe(mine);
    await other.callTool({ name: "create_deck", arguments: { title: "Third" } });
    // …which doesn't move the first agent either.
    expect((await call("get_deck_summary")).text).toMatch(/^Deck "Mine"/);
    await other.close();
  });
});

describe("working alongside the user (D71)", () => {
  const text = (content: string) => ({ type: "text", props: { content } });

  it("shows agents the deck info the user set (D76): what it's about, who, which language", async () => {
    await connect();
    await call("create_deck", { title: "Pitch" });
    expect((await call("get_deck_summary")).text).not.toMatch(/About:|language/);
    const open = await workspace.get(workspace.activeDeckId ?? "");
    open.apply({
      origin: "user",
      label: "Edit deck info",
      ops: [
        {
          op: "deck.updateMeta",
          set: {
            description: "Seed round for investors",
            authors: ["Ada", "Alan"],
            language: "pt-BR",
          },
        },
      ],
    });
    const summary = (await call("get_deck_summary")).text;
    expect(summary).toMatch(
      /Deck "Pitch" [^\n]*\nAbout: Seed round for investors\nBy Ada, Alan · language pt-BR\n/,
    );
  });

  it("tells the agent what the user changed and reverted, once, and won't resurrect their removals", async () => {
    await connect();
    await call("create_deck", { title: "Shared" });
    await call("upsert_slide", { slide: { id: "s1", children: [{ id: "t", ...text("One") }] } });
    const added = await call("upsert_slide", { slide: { id: "s2", children: [text("Two")] } });
    // The agent's own changes are never reported back to it.
    expect(added.text).not.toMatch(/Since your last call/);
    const open = await workspace.get(workspace.activeDeckId ?? "");
    const addS2 = open.history.find((e) => e.label === "Add slide s2")?.version ?? 0;

    // The user tweaks s1 and reverts the agent's second slide from the History panel.
    open.apply({
      origin: "user",
      label: "Edit text",
      ops: [{ op: "node.update", id: "t", set: { props: { content: "Uno" } } }],
    });
    expect(open.revert([addS2], "user").ok).toBe(true);

    const next = await call("get_deck_summary");
    expect(next.content[0]?.text).toMatch(/^Since your last call, others changed this deck:/);
    expect(next.text).toContain('- The user: "Edit text"; changed slide s1.');
    expect(next.text).toContain(
      '- The user reverted your change "Add slide s2"; removed slide s2.',
    );
    expect(next.text).toMatch(/A revert is the user's decision: don't redo that work/);
    expect(next.text).toMatch(/get_slide before editing them/);
    // Said once: the next call has nothing new to report.
    expect((await call("get_deck_summary")).text).not.toMatch(/Since your last call/);

    // Rebuilding the reverted slide is refused, unless the user asked for it back.
    const again = await call("upsert_slide", { slide: { id: "s2", children: [text("Two")] } });
    expect(again.isError).toBe(true);
    expect(again.text).toMatch(/Slide s2 was removed by the user[\s\S]*How to fix: Leave it out/);
    const asked = await call("upsert_slide", {
      overwrite: true,
      slide: { id: "s2", children: [text("Two")] },
    });
    expect(asked.isError).toBe(false);
  });

  it("reports changes on errors too, and an undone revert", async () => {
    await connect();
    await call("create_deck", { title: "Shared" });
    await call("upsert_slide", { slide: { id: "s1", children: [{ id: "t", ...text("One") }] } });
    const open = await workspace.get(workspace.activeDeckId ?? "");
    const version = open.version;
    expect(open.revert([version], "user").ok).toBe(true);
    expect(open.undo("user")?.ok).toBe(true);
    open.apply({ origin: "user", label: "Delete title", ops: [{ op: "node.remove", id: "t" }] });

    // The agent edits a node the user just deleted: the error comes with the why.
    const failed = await call("apply_ops", {
      label: "Fix title",
      ops: [{ op: "node.update", id: "t", set: { props: { content: "1" } } }],
    });
    expect(failed.isError).toBe(true);
    expect(failed.content[0]?.text).toMatch(/^Since your last call/);
    // A revert undone right away is one line: nothing to act on (and no "decision" rule).
    expect(failed.text).toContain(
      '- The user reverted your change "Add slide s1", then undid that (no net change).',
    );
    expect(failed.text).not.toMatch(/decision/);
    expect(failed.text).toContain(
      '- The user: "Delete title"; changed slide s1; removed node t ("One").',
    );
    // The error says the user deleted it, with no "did you mean" pointing at other content;
    // a blank line separates it from the digest.
    expect(failed.text).toMatch(
      /get_slide before editing them\.\n\nError: Node "t" \("One"\) was deleted by the user \(it was on slide s1\)\.\nAt: ops\[0\]\nHow to fix: Don't recreate it/,
    );
    expect(failed.text).not.toMatch(/Did you mean/);

    // A slide the user removed, and nodes that went with it, say so too.
    await call("upsert_slide", { slide: { id: "s2", children: [{ id: "u", ...text("Two") }] } });
    open.apply({ origin: "user", label: "Delete slide", ops: [{ op: "slide.remove", id: "s2" }] });
    const onSlide = await call("apply_ops", {
      label: "Edit",
      ops: [{ op: "node.update", id: "u", set: { opacity: 0.5 } }],
    });
    expect(onSlide.text).toContain(
      'Error: Node "u" ("Two") was on slide s2, which the user removed.',
    );
    const slideOp = await call("apply_ops", {
      label: "Rename",
      ops: [{ op: "slide.update", id: "s2", set: { name: "x" } }],
    });
    expect(slideOp.text).toContain("Error: Slide s2 was removed by the user.");

    // undo_agent_changes says what it changed, with lint like the other edits.
    await call("upsert_slide", { slide: { id: "s3", children: [text("Three")] } });
    await call("apply_ops", {
      label: "Fade",
      ops: [{ op: "slide.update", id: "s3", set: { name: "Three" } }],
    });
    const undone = await call("undo_agent_changes");
    expect(undone.text).toMatch(/^Undid 1 step: "Fade"\. Changed: s3\.\n\n.*(lint|issue)/is);
  });
});

describe("components (D94)", () => {
  const CARD = {
    name: "Feature card",
    description: "Title and one line",
    node: {
      id: "card",
      layout: { mode: "stack", gap: "$space.sm" },
      style: { fill: "$color.surface" },
      children: [
        { id: "card-title", type: "text", props: { content: "Title", style: "$text.h3" } },
        { id: "card-body", type: "text", props: { content: "Body" } },
      ],
    },
    params: {
      title: "card-title.props.content",
      body: ["card-body.props.content"],
      accent: { description: "Card fill", targets: "card.style.fill" },
    },
  };

  it("saves a card once and inserts copies with use/with, as plain nodes", async () => {
    await connect();
    await call("create_deck", { title: "Reuse" });
    expect((await call("list_components")).text).toMatch(/No components yet/);

    const saved = await call("save_component", CARD);
    expect(saved.isError).toBe(false);
    expect(saved.text).toContain('Save component "Feature card": done');
    expect(saved.text).toContain("accent (Card fill) → card.style.fill");

    const slide = await call("upsert_slide", {
      slide: {
        id: "s1",
        layout: { mode: "grid", columns: 2 },
        children: [
          { use: "Feature card", id: "c1", with: { title: "Faster", accent: "$color.primary" } },
          { use: "Feature card", id: "c2", width: 300, with: { body: "Cheaper" } },
        ],
      },
    });
    expect(slide.isError).toBe(false);
    expect(slide.text).toContain('c1-title: text "Faster"');
    expect(slide.text).toContain('c2-body: text "Cheaper"');

    const open = await workspace.get(workspace.activeDeckId as string);
    const c1 = open.deck.slides[0]?.root.children[0];
    expect(c1).toMatchObject({ id: "c1", style: { fill: "$color.primary" } });
    expect(open.deck.slides[0]?.root.children[1]).toMatchObject({ id: "c2", width: 300 });
    // Copies are plain: nothing in the slide points at the component.
    expect(JSON.stringify(open.deck.slides)).not.toContain("use");

    // node.insert takes one too, and edits work by the derived IDs.
    const ops = await call("apply_ops", {
      label: "Third card",
      ops: [
        {
          op: "node.insert",
          parentId: open.deck.slides[0]?.root.id,
          node: { use: "Feature card", id: "c3" },
        },
        { op: "node.update", id: "c1-body", set: { props: { content: "2× the speed" } } },
      ],
    });
    expect(ops.isError).toBe(false);
    expect(ops.text).toContain("c3, c3-title, c3-body");

    const summary = await call("get_deck_summary");
    expect(summary.text).toContain('Components: "Feature card" (title, body, accent)');
    expect((await call("get_docs", { topic: "components" })).text).toContain("# Components");
  });

  it("tells the agent what to fix: names, params, values and existing components", async () => {
    await connect();
    await call("create_deck", { title: "Reuse" });
    await call("save_component", CARD);

    const unknown = await call("upsert_slide", {
      slide: { children: [{ type: "text", props: { content: "x" } }, { use: "Feature crad" }] },
    });
    expect(unknown.text).toMatch(
      /No component "Feature crad"[\s\S]*At: slide\.children\[1\]\.use[\s\S]*Did you mean "Feature card"/,
    );

    const param = await call("upsert_slide", {
      slide: { children: [{ use: "Feature card", with: { titel: "x" } }] },
    });
    expect(param.text).toMatch(
      /no param "titel"[\s\S]*slide\.children\[0\]\.with\.titel[\s\S]*"title"/,
    );

    const value = await call("upsert_slide", {
      slide: { children: [{ use: "Feature card", with: { accent: 42 } }] },
    });
    expect(value.text).toMatch(/"accent" doesn't fit card\.style\.fill/);
    expect(value.text).toContain("slide.children[0].with.accent");

    const again = await call("save_component", CARD);
    expect(again.text).toMatch(/already exists[\s\S]*overwrite: true/);
    expect((await call("save_component", { ...CARD, overwrite: true })).isError).toBe(false);

    const badTarget = await call("save_component", {
      ...CARD,
      name: "Broken",
      params: { title: "card-titel.props.content" },
    });
    expect(badTarget.text).toMatch(
      /targets node "card-titel"[\s\S]*At: params\.title\.targets\[0\][\s\S]*"card-title"/,
    );
  });

  it("save_component rejects a param whose field the node doesn't have", async () => {
    await connect();
    await call("create_deck", { title: "Reuse" });
    const ring = {
      name: "Ring",
      node: {
        id: "logo",
        layout: { mode: "absolute" },
        width: 100,
        height: 100,
        children: [
          { id: "logo-ring", type: "shape", props: { shape: "ellipse", fill: "$color.primary" } },
        ],
      },
    };
    const badProp = await call("save_component", {
      ...ring,
      params: { d: "logo-ring.props.nothing" },
    });
    expect(badProp.isError).toBe(true);
    expect(badProp.text).toMatch(/"logo-ring\.props\.nothing"[\s\S]*no field "props\.nothing"/);
    expect(badProp.text).toMatch(/Valid fields of "logo-ring": [\s\S]*"props\.fill"/);
    const typo = await call("save_component", { ...ring, params: { c: "logo-ring.props.fil" } });
    expect(typo.text).toMatch(/Did you mean "logo-ring\.props\.fill"\?/);
    const badStyle = await call("save_component", { ...ring, params: { c: "logo.style.fil" } });
    expect(badStyle.text).toMatch(/Did you mean "logo\.style\.fill"\?/);
    const badNode = await call("save_component", { ...ring, params: { c: "logo-ring.opacty" } });
    expect(badNode.text).toMatch(/Did you mean "logo-ring\.opacity"\?/);
    // The pointed hint survives: a text element's look is in props.
    const onText = await call("save_component", {
      name: "T",
      node: { id: "t", type: "text", props: { content: "x" } },
      params: { color: "t.style.color" },
    });
    expect(onText.text).toMatch(/its look is in props[\s\S]*Only frames have style/);
    // Targets ending in a dot never get through.
    const dot = await call("save_component", { ...ring, params: { a: "logo-ring.props." } });
    expect(dot.isError).toBe(true);
    expect(dot.text).toMatch(/Expected a target like/);
    // Real fields save: props, a node field, a frame's style.
    const ok = await call("save_component", {
      ...ring,
      params: {
        color: "logo-ring.props.fill",
        size: ["logo.width", "logo.height"],
        fade: "logo.opacity",
      },
    });
    expect(ok.isError).toBe(false);
    expect((await call("list_components")).text).toContain('"Ring"');
  });

  it("save_component names a missing stroke, and every bad target in one go", async () => {
    await connect();
    await call("create_deck", { title: "Reuse" });
    const noStroke = {
      name: "Bar",
      node: {
        id: "bc",
        layout: { mode: "absolute" },
        width: 100,
        height: 100,
        children: [
          { id: "bc-v", type: "vector", props: { d: "M0 0 H10 V10 Z", fill: "$color.primary" } },
        ],
      },
    };
    const weight = await call("save_component", {
      ...noStroke,
      params: { weight: "bc-v.props.stroke.width" },
    });
    expect(weight.isError).toBe(true);
    expect(weight.text).toContain('"bc-v" has no stroke: give it one ({ "color": …');
    expect(weight.text).toContain("before making stroke.width a param");
    // The template's own stroke makes it fine.
    const withStroke = {
      ...noStroke,
      node: {
        ...noStroke.node,
        children: [
          {
            id: "bc-v",
            type: "vector",
            props: {
              d: "M0 0 H10 V10 Z",
              fill: "$color.primary",
              stroke: { color: "$color.text", width: 2 },
            },
          },
        ],
      },
    };
    const saved = await call("save_component", {
      ...withStroke,
      params: { weight: "bc-v.props.stroke.width" },
    });
    expect(saved.text).not.toMatch(/^Error/);
    expect(saved.isError).toBe(false);
    // Every bad target is reported at once, numbered.
    const many = await call("save_component", {
      ...noStroke,
      name: "Bar2",
      params: { a: "bc-v.props.fil", b: "bc-v.props.nothing", c: "bc.opacty" },
    });
    expect(many.isError).toBe(true);
    expect(many.text).toMatch(/3 param targets are wrong:\n1\. [\s\S]*\n2\. [\s\S]*\n3\. /);
    expect(many.text).toMatch(/Did you mean "bc-v\.props\.fill"\?/);
    expect(many.text).toMatch(/Did you mean "bc\.opacity"\?/);
  });

  it("component.remove deletes a component through apply_ops, and undo brings it back", async () => {
    await connect();
    await call("create_deck", { title: "Reuse" });
    await call("save_component", CARD);
    const removed = await call("apply_ops", {
      label: "Rename: remove the old name",
      ops: [{ op: "component.remove", name: "Feature card" }],
    });
    expect(removed.isError).toBe(false);
    expect((await call("list_components")).text).toMatch(/No components yet/);
    const again = await call("apply_ops", {
      label: "Remove a missing component",
      ops: [{ op: "component.remove", name: "Feature crad" }],
    });
    expect(again.isError).toBe(true);
    expect(again.text).toMatch(/No component "Feature crad"/);
    await call("undo_agent_changes", {});
    expect((await call("list_components")).text).toContain('"Feature card"');
    expect((await call("get_docs", { topic: "ops" })).text).toContain("component.remove");
    const docs = (await call("get_docs", { topic: "components" })).text;
    expect(docs).toMatch(/component\.remove/);
    expect(docs).toMatch(/no rename/i);
  });

  it("saves a node already on a slide, and undo takes the component back", async () => {
    await connect();
    await call("create_deck", { title: "Reuse" });
    await call("upsert_slide", {
      slide: {
        id: "s1",
        children: [
          {
            id: "badge",
            layout: { mode: "stack" },
            children: [{ id: "badge-label", type: "text", props: { content: "New" } }],
          },
        ],
      },
    });
    const saved = await call("save_component", {
      name: "Badge",
      from: "badge",
      params: { label: "badge-label.props.content" },
    });
    expect(saved.isError).toBe(false);
    expect((await call("list_components")).text).toContain('"Badge"');
    expect((await call("save_component", { name: "X", from: "nope" })).text).toMatch(
      /No node or slide "nope"/,
    );

    await call("undo_agent_changes", {});
    const open = await workspace.get(workspace.activeDeckId as string);
    expect(open.deck.components).toBeUndefined();
  });
});

describe("constraints: what the resize note says (D132 §10)", () => {
  it("names an axis whose old size was fill, so its layers didn't follow on it", async () => {
    await connect();
    await call("create_deck", { title: "Fill" });
    await call("upsert_slide", {
      slide: {
        id: "s1",
        children: [
          {
            id: "band",
            layout: { mode: "absolute" },
            height: 200,
            children: [
              {
                id: "dot",
                type: "shape",
                position: { x: 10, y: 10 },
                width: 50,
                height: 50,
                constraints: { x: "scale", y: "scale" },
                props: { shape: "ellipse" },
              },
            ],
          },
        ],
      },
    });
    const both = await call("apply_ops", {
      label: "Size",
      ops: [{ op: "node.update", id: "band", set: { width: 800, height: 400 } }],
    });
    expect(both.text).toMatch(/followed on its height by their constraints \(scale\)/);
    expect(both.text).toMatch(
      /its width was "hug", so there was no old pixel width to scale from .* set a pixel width first/,
    );
    const widthOnly = await call("apply_ops", {
      label: "Fill",
      ops: [
        { op: "node.update", id: "band", set: { width: "fill" } },
        { op: "node.update", id: "band", set: { width: 600 } },
      ],
    });
    expect(widthOnly.text).not.toMatch(/followed/);
    expect(widthOnly.text).toMatch(/ops\[1\]: resized "band", but its width was "fill"/);
  });
});

describe("constraints in component copies (D132)", () => {
  it("a size param, or a size beside use, scales a drawing's layers", async () => {
    await connect();
    await call("create_deck", { title: "Logos" });
    const scale = { x: "scale", y: "scale" };
    const saved = await call("save_component", {
      name: "Logo",
      node: {
        id: "logo",
        layout: { mode: "absolute" },
        width: 100,
        height: 100,
        children: [
          {
            id: "logo-ring",
            type: "shape",
            position: { x: 10, y: 10 },
            width: 80,
            height: 80,
            constraints: scale,
            props: { shape: "ellipse", fill: "$color.primary" },
          },
        ],
      },
      params: { size: ["logo.width", "logo.height"] },
    });
    expect(saved.isError).toBe(false);
    const built = await call("upsert_slide", {
      slide: {
        id: "s1",
        layout: { mode: "absolute" },
        children: [
          { use: "Logo", id: "a", with: { size: 200 } },
          { use: "Logo", id: "b", width: 300, height: 300, position: { x: 400, y: 0 } },
          { use: "Logo", id: "c", width: 50, position: { x: 800, y: 0 } },
        ],
      },
    });
    expect(built.isError).toBe(false);
    const root = (await workspace.get(workspace.activeDeckId as string)).deck.slides[0]?.root;
    const ring = (id: string) => {
      const copy = root?.children.find((c) => c.id === id);
      return copy?.kind === "frame" ? copy.children[0] : undefined;
    };
    expect(ring("a")).toMatchObject({ position: { x: 20, y: 20 }, width: 160, height: 160 });
    expect(ring("b")).toMatchObject({ position: { x: 30, y: 30 }, width: 240, height: 240 });
    // Only a width: it scales one way, and the result says how to keep its proportions.
    expect(ring("c")).toMatchObject({ position: { x: 5, y: 10 }, width: 40, height: 80 });
    expect(built.text).toMatch(/height stayed 100, so its layers scaled one way only/);

    // A slot's children are placed at the size given, not scaled again (review, D132 §10).
    await call("save_component", {
      name: "Panel",
      node: { id: "panel", layout: { mode: "absolute" }, width: 100, height: 100, children: [] },
      slot: "panel",
    });
    await call("upsert_slide", {
      slide: {
        id: "s2",
        layout: { mode: "absolute" },
        children: [
          {
            use: "Panel",
            id: "p",
            width: 200,
            height: 200,
            children: [
              {
                id: "dot",
                type: "shape",
                position: { x: 50, y: 50 },
                width: 20,
                height: 20,
                constraints: scale,
                props: { shape: "ellipse" },
              },
            ],
          },
        ],
      },
    });
    const panel = (await workspace.get(workspace.activeDeckId as string)).deck.slides[1]?.root
      .children[0];
    expect(panel?.kind === "frame" && panel.children[0]).toMatchObject({
      position: { x: 50, y: 50 },
      width: 20,
    });
  });
});

describe("slide layouts (D95)", () => {
  it("starts slides from a built-in layout, children in its slot, IDs from the slide's", async () => {
    await connect();
    await call("create_deck", { title: "Layouts" });
    const listed = await call("list_components");
    expect(listed.text).toContain('"Title and content" (built in, slot content)');
    expect((await call("get_deck_summary")).text).toContain(
      "Slide layouts: Title, Title and content",
    );

    const made = await call("upsert_slide", {
      slide: {
        id: "s1",
        use: "Title and content",
        with: { title: "Three reasons" },
        notes: "Say why",
        children: [{ id: "point", type: "text", props: { content: "Faster" } }],
      },
    });
    expect(made.text).toContain('s1-title: text "Three reasons"');
    const open = await workspace.get(workspace.activeDeckId as string);
    const slide = open.deck.slides[0];
    expect(slide?.notes).toBe("Say why");
    expect(slide?.root.children[1]).toMatchObject({
      id: "s1-content",
      children: [{ id: "point" }],
    });

    // Rebuilt: the same readable IDs again, not generated ones.
    const again = await call("upsert_slide", {
      slide: { id: "s1", use: "Section header", with: { title: "Part two" } },
    });
    expect(again.text).toContain('s1-title: text "Part two"');
    expect((await workspace.get(open.id)).deck.slides[0]?.background).toBe("$color.primary");
  });

  it("saves a slide as the deck's own layout, which replaces a built-in of that name", async () => {
    await connect();
    await call("create_deck", { title: "Layouts" });
    await call("upsert_slide", {
      slide: {
        id: "s1",
        background: "$color.surface",
        children: [
          { id: "big", type: "text", props: { content: "Hello", style: "$text.display" } },
        ],
      },
    });
    const saved = await call("save_component", {
      name: "Title",
      from: "s1",
      params: { title: "big.props.content" },
    });
    expect(saved.text).toContain('Save slide layout "Title": done');
    const made = await call("upsert_slide", {
      slide: { id: "s2", use: "Title", with: { title: "Hi" } },
    });
    expect(made.isError).toBe(false);
    const deck = (await workspace.get(workspace.activeDeckId as string)).deck;
    expect(deck.slides[1]).toMatchObject({ background: "$color.surface" });
    expect(deck.slides[1]?.root.children[0]).toMatchObject({
      id: "s2-big",
      props: { content: "Hi" },
    });
    expect((await call("list_components")).text).not.toContain('"Title" (built in');
  });

  it("says when a layout and a component are mixed up", async () => {
    await connect();
    await call("create_deck", { title: "Layouts" });
    const asNode = await call("upsert_slide", { slide: { children: [{ use: "Quote" }] } });
    expect(asNode.text).toMatch(/"Quote" is a slide layout[\s\S]*"use": "Quote"/);
    const styled = await call("upsert_slide", {
      slide: { use: "Quote", layout: { mode: "stack" } },
    });
    expect(styled.text).toMatch(/takes the layout's layout and style[\s\S]*At: slide\.layout/);
    const noSlot = await call("upsert_slide", {
      slide: { use: "Quote", children: [{ type: "text", props: { content: "x" } }] },
    });
    expect(noSlot.text).toMatch(/takes no children/);
    const typo = await call("upsert_slide", { slide: { use: "Titel" } });
    expect(typo.text).toMatch(/Did you mean "Title"/);
  });
});

describe("sections, footer and fields (D97)", () => {
  it("adds to a slide made in the same batch through its slide ID, and lists what it made", async () => {
    await connect();
    await call("create_deck", { title: "Review" });
    const result = await call("apply_ops", {
      label: "Big number with a label",
      ops: [
        { op: "slide.insert", slide: { id: "big", use: "Big number", with: { number: "3×" } } },
        {
          op: "node.insert",
          parentId: "big", // the slide: its root frame's ID is generated
          node: { id: "label", type: "text", props: { content: "Onboarding" } },
        },
      ],
    });
    expect(result.isError).toBe(false);
    expect(result.text).toMatch(/New node IDs: label\./);
    expect(result.text).toMatch(/New slides: big \(root frame nd_\w+; big-number, big-caption\)/);
    const open = await workspace.get(workspace.activeDeckId as string);
    expect(open.deck.slides[0]?.root.children.at(-1)?.id).toBe("label");
    // An existing slide's ID works too, for node.move as well.
    const moved = await call("apply_ops", {
      label: "Move it back",
      ops: [{ op: "node.move", id: "label", parentId: "big", index: 0 }],
    });
    expect(moved.isError).toBe(false);
  });

  it("takes field runs without text, and shows fields by name in outlines", async () => {
    await connect();
    await call("create_deck", { title: "Review" });
    const made = await call("upsert_slide", {
      slide: {
        id: "s1",
        section: "Intro",
        children: [
          {
            id: "where",
            type: "text",
            props: {
              content: [
                { runs: [{ text: "Slide " }, { field: "slideNumber" }, { field: "section" }] },
              ],
            },
          },
        ],
      },
    });
    expect(made.isError).toBe(false);
    const summary = (await call("get_deck_summary")).text;
    expect(summary).toContain('[section "Intro"] 1. slide s1');
    expect(summary).not.toContain("[no section]");
    expect(summary).toContain('where: text "Slide {slideNumber}{section}"');
    const open = await workspace.get(workspace.activeDeckId as string);
    expect(open.deck.slides[0]?.root.children[0]).toMatchObject({
      props: { content: [{ runs: [{ text: "Slide " }, { text: "", field: "slideNumber" }, {}] }] },
    });

    // node.update: the same shorthand, and a run with neither says what a run needs.
    const update = (runs: unknown[]) =>
      call("apply_ops", {
        label: "Number",
        ops: [{ op: "node.update", id: "where", set: { props: { content: [{ runs }] } } }],
      });
    expect((await update([{ field: "slideCount" }])).isError).toBe(false);
    expect((await update([{ bold: true }])).text).toMatch(
      /A run needs "text" \(or a "field" for a live value/,
    );

    const empty = await call("apply_ops", {
      label: "Bad section",
      ops: [{ op: "slide.update", id: "s1", set: { section: "" } }],
    });
    expect(empty.text).toMatch(/A section needs a name\. To end a section at this slide/);
    // Not a node problem: no hint about nodes.
    const twoLines = await call("upsert_slide", { slide: { id: "s2", section: "A\nB" } });
    expect(twoLines.text).toMatch(/one line of text/);
    expect(twoLines.text).not.toMatch(/Nodes are/);

    // A slide before the first section is marked once.
    await call("upsert_slide", { slide: { id: "s0" }, index: 0 });
    expect((await call("get_deck_summary")).text).toContain("[no section: slide 1] 1. slide s0");
  });

  it("lints a slide a move knocked out of its section, though the move didn't name it", async () => {
    await connect();
    await call("create_deck", { title: "Review" });
    const label = { type: "text", props: { content: [{ runs: [{ field: "section" }] }] } };
    await call("upsert_slide", { slide: { id: "a" } });
    await call("upsert_slide", { slide: { id: "b", section: "Results" } });
    await call("upsert_slide", { slide: { id: "c", children: [{ id: "lbl", ...label }] } });
    // Moving b (where Results starts) last leaves c before the first section.
    const moved = await call("apply_ops", {
      label: "Move b last",
      ops: [{ op: "slide.move", id: "b", index: 2 }],
    });
    expect(moved.text).toMatch(/section-field.*"lbl".*in no section/s);
    // Where slides went is said outright, for slides without a field too.
    expect(moved.text).toContain("Sections: c is now in no section."); // b still starts Results
    // A rename keeps every slide in its section: nothing to report.
    const renamed = await call("apply_ops", {
      label: "Rename",
      ops: [{ op: "slide.update", id: "b", set: { section: "Q3 Results" } }],
    });
    expect(renamed.text).not.toContain("Sections:");
    // Paragraphs stay apart in outlines.
    await call("upsert_slide", {
      slide: {
        id: "d",
        children: [{ id: "agenda", type: "text", props: { content: "One\nTwo" } }],
      },
    });
    expect((await call("get_deck_summary")).text).toContain('agenda: text "One / Two"');
  });

  it("puts a layout slide's free layers on the slide, even with no slot", async () => {
    await connect();
    await call("create_deck", { title: "Review" });
    const corner = {
      id: "tag",
      type: "text",
      width: "hug",
      positioning: "free",
      anchor: { x: "end" },
      position: { x: 96, y: 40 },
      props: { content: [{ runs: [{ field: "section" }] }] },
    };
    const big = await call("upsert_slide", {
      slide: {
        id: "n",
        section: "Results",
        use: "Big number",
        with: { number: "3×" },
        children: [corner],
      },
    });
    expect(big.isError).toBe(false);
    const listed = await call("upsert_slide", {
      slide: {
        id: "t",
        use: "Title and content",
        with: { title: "Why" },
        children: [
          { id: "body", type: "text", props: { content: "Faster" } },
          { ...corner, id: "tag2" },
        ],
      },
    });
    expect(listed.isError).toBe(false);
    const open = await workspace.get(workspace.activeDeckId as string);
    const [n, t] = open.deck.slides;
    expect(n?.root.children.at(-1)?.id).toBe("tag");
    expect(t?.root.children.map((c) => c.id)).toEqual(["t-title", "t-content", "tag2"]);
    expect(t?.root.children[1]).toMatchObject({ children: [{ id: "body" }] });
  });

  it("saves a corner label once and puts it on any layout slide with one line (docs flow)", async () => {
    await connect();
    await call("create_deck", { title: "Review" });
    const saved = await call("save_component", {
      name: "Section label",
      node: {
        type: "text",
        width: "hug",
        positioning: "free",
        anchor: { x: "end" },
        position: { x: 96, y: 40 },
        props: { content: [{ runs: [{ field: "section" }] }], style: "$text.small" },
      },
    });
    expect(saved.isError).toBe(false);
    const label = { use: "Section label" };
    for (const slide of [
      { id: "a", section: "Results", use: "Big number", with: { number: "3×" }, children: [label] },
      {
        id: "b",
        use: "Title and content",
        with: { title: "Why" },
        children: [
          { id: "pt", type: "text", props: { content: "Faster", style: "$text.lead" } },
          label,
        ],
      },
    ]) {
      expect((await call("upsert_slide", { slide })).isError).toBe(false);
    }
    const open = await workspace.get(workspace.activeDeckId as string);
    const [a, b] = open.deck.slides;
    expect(a?.root.children.at(-1)).toMatchObject({ positioning: "free", type: "text" });
    expect(b?.root.children.map((c) => c.kind)).toEqual(["element", "frame", "element"]);
    expect(b?.root.children[1]).toMatchObject({ id: "b-content", children: [{ id: "pt" }] });
    // The layouts' own text is lead, which every theme has (v2).
    expect(b?.root.children[0]).toMatchObject({ props: { style: "$text.h1" } });
    expect(open.deck.theme.text.lead).toBeDefined();
  });

  it("tells a frame written as an element how to write it, and names copies after their component", async () => {
    await connect();
    await call("create_deck", { title: "Review" });
    const frame = await call("apply_ops", {
      label: "Cards",
      ops: [
        {
          op: "slide.insert",
          slide: {
            id: "s",
            children: [{ type: "frame", layout: { mode: "stack" }, children: [] }],
          },
        },
      ],
    });
    expect(frame.text).toMatch(/How to fix: A frame has no "type"/);

    await call("save_component", {
      name: "Section label",
      node: { type: "text", props: { content: "x" } },
    });
    const made = await call("upsert_slide", {
      slide: { id: "s", children: [{ use: "Section label" }, { use: "Section label" }] },
    });
    expect(made.text).toContain("section-label: text");
    expect(made.text).toContain("section-label-2: text");
  });

  it("names the footer's keys, and says 'no footer' only when there's one", async () => {
    await connect();
    await call("create_deck", { title: "Review" });
    await call("upsert_slide", { slide: { id: "a", hideFooter: true } });
    expect((await call("get_deck_summary")).text).not.toContain("no footer");
    const typo = await call("apply_ops", {
      label: "Footer",
      ops: [{ op: "deck.setFooter", footer: { slideNum: true } }],
    });
    expect(typo.text).toMatch(/"slideNumber"\?: true/);
    await call("apply_ops", {
      label: "Footer",
      ops: [{ op: "deck.setFooter", footer: { slideNumber: true } }],
    });
    expect((await call("get_deck_summary")).text).toContain("no footer");
  });

  it("finds its docs under every name an agent tries, and the instructions point there", async () => {
    await connect();
    for (const topic of ["sections", "footer", "fields", "slide numbers"]) {
      expect((await call("get_docs", { topic })).text).toMatch(/^# Sections, footer and fields/);
    }
    expect(INSTRUCTIONS).toContain('get_docs("sections")');
  });
});

describe("decks the user deletes (D99)", () => {
  it("tells an agent its deck went to the trash, and not to recreate it", async () => {
    await connect();
    await call("create_deck", { title: "Doomed" });
    await workspace.delete(workspace.activeDeckId as string);
    const after = await call("get_deck_summary");
    expect(after.isError).toBe(true);
    expect(after.text).toMatch(
      /The user moved your current deck \(\w+\) to the trash: that's their decision/,
    );
    expect(after.text).toMatch(/How to fix: list_decks, then open_deck/);
  });
});

describe("animation (D126)", () => {
  const deckNow = async () => (await workspace.get(workspace.activeDeckId ?? "")).deck;
  const slideNow = async (id: string) => (await deckNow()).slides.find((s) => s.id === id);

  /** A title, a subtitle, a three-item list and a big number. */
  async function buildSlide(id = "s1") {
    await call("upsert_slide", {
      slide: {
        id,
        children: [
          { id: `${id}-title`, type: "text", props: { content: "Q3", style: "$text.h1" } },
          { id: `${id}-sub`, type: "text", props: { content: "Revenue", style: "$text.h3" } },
          {
            id: `${id}-list`,
            children: ["A", "B", "C"].map((t, i) => ({
              id: `${id}-item${i}`,
              type: "text",
              props: { content: t },
            })),
          },
          { id: `${id}-kpi`, type: "text", props: { content: "42%", style: "$text.display" } },
        ],
      },
    });
  }

  it("sets a slide's animations as steps, with readable IDs, triggers and timing", async () => {
    await connect();
    await call("create_deck", { title: "Motion" });
    await buildSlide();
    const result = await call("set_animations", {
      slideId: "s1",
      steps: [
        [
          { target: "s1-title", effect: "fade-in" },
          {
            target: "s1-sub",
            effect: { name: "slide-in", params: { direction: "left" } },
            start: "after",
          },
        ],
        [{ target: "s1-list", effect: "slide-in", stagger: { from: "start" } }],
        [{ target: "s1-kpi", effect: "count-up", duration: 900 }],
      ],
    });
    expect(result.isError).toBe(false);
    expect(result.text).toMatch(/Animate slide s1: done/);
    expect(result.text).toMatch(/Steps of s1 \(level subtle; 2 clicks\)/);
    expect(result.text).toMatch(
      /As the slide appears \(\d+ms\): s1-a1 s1-title fade-in; s1-a2 s1-sub slide-in\(direction left\) \[after\]/,
    );
    expect(result.text).toMatch(
      /Click 1 \(\d+ms\): s1-a3 s1-list slide-in \[one by one from start\]/,
    );
    expect(result.text).toMatch(/Click 2 \(900ms\): s1-a4 s1-kpi count-up \[for 900ms\]/);
    expect((await slideNow("s1"))?.animations).toMatchObject([
      { id: "s1-a1", trigger: "withPrevious", effect: { name: "fade-in" } },
      { id: "s1-a2", trigger: "afterPrevious" },
      { id: "s1-a3", target: "s1-list" },
      { id: "s1-a4", duration: 900 },
    ]);
    // A click step's first animation is stored without a trigger: on click, as the editor does.
    expect((await slideNow("s1"))?.animations?.[2]).not.toHaveProperty("trigger");

    // Replacing reuses the IDs it frees; [] removes them all; both are one undo step each.
    await call("set_animations", {
      slideId: "s1",
      steps: [[{ target: "s1-kpi", effect: "pop-in" }]],
    });
    expect((await slideNow("s1"))?.animations?.map((a) => a.id)).toEqual(["s1-a1"]);
    const cleared = await call("set_animations", { slideId: "s1", steps: [] });
    expect(cleared.text).toMatch(/No animations on s1/);
    await call("undo_agent_changes");
    expect((await slideNow("s1"))?.animations).toHaveLength(1);

    // The outline lists them by step; get_slide adds the timing.
    expect((await call("get_deck_summary")).text).toMatch(
      /Motion level: subtle \(the default\)[\s\S]*animations: 1 \(no clicks\) on s1-kpi; get_slide lists their steps/,
    );
    expect((await call("get_slide", { slideId: "s1" })).text).toMatch(
      /Steps of s1[\s\S]*As the slide appears \(\d+ms\)/,
    );
  });

  it("says what's wrong in the steps the agent wrote, and how to fix it", async () => {
    await connect();
    await call("create_deck", { title: "Motion" });
    await buildSlide();
    const unknown = await call("set_animations", {
      slideId: "s1",
      steps: [[], [{ target: "s1-title", effect: "fade-inn" }]],
    });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toMatch(/Unknown effect "fade-inn"/);
    expect(unknown.text).toMatch(/At: steps\[1\]\[0\]/);
    expect(unknown.text).toMatch(/fade-in/);

    const typewriter = await call("set_animations", {
      slideId: "s1",
      steps: [[{ target: "s1-list", effect: "typewriter" }]],
    });
    expect(typewriter.text).toMatch(/plays on text elements/);
    expect(typewriter.text).toMatch(/At: steps\[0\]\[0\]/);

    const empty = await call("set_animations", {
      slideId: "s1",
      steps: [[{ target: "s1-title", effect: "fade-in" }], []],
    });
    expect(empty.text).toMatch(/steps\[1\] is empty[\s\S]*How to fix: Remove the empty step/);

    const neither = await call("set_animations", {
      slideId: "s1",
      steps: [[{ target: "s1-title" }]],
    });
    expect(neither.text).toMatch(/steps\[0\]\[0\]: An animation needs an "effect"/);

    const both = await call("set_animations", {
      slideId: "s1",
      steps: [],
      choreograph: { pacing: "build" },
    });
    expect(both.text).toMatch(/Give `steps` or `choreograph`, not both/);

    const missing = await call("set_animations", {
      slideId: "s1",
      steps: [[{ target: "nope", effect: "fade-in" }]],
    });
    expect(missing.isError).toBe(true);
    expect(missing.text).toMatch(/nope/);
    expect(missing.text).toMatch(/At: steps\[0\]\[0\]/);
    expect((await slideNow("s1"))?.animations).toBeUndefined();
  });

  it("choreographs a slide from an intent, at the slide's own level", async () => {
    await connect();
    await call("create_deck", { title: "Motion" });
    await buildSlide();
    // A layer to punch that isn't there is a typo: an error with a guess (D126).
    const ghost = await call("set_animations", {
      slideId: "s1",
      choreograph: { pacing: "focus", emphasize: ["s1-kpii"] },
    });
    expect(ghost.isError).toBe(true);
    expect(ghost.text).toMatch(/"s1-kpii" isn't a layer on slide s1[\s\S]*Did you mean "s1-kpi"/);
    const result = await call("set_animations", {
      slideId: "s1",
      level: "lively",
      choreograph: { pacing: "build", emphasize: ["s1-kpi"] },
    });
    expect(result.isError).toBe(false);
    expect(result.text).toMatch(/\d+ layers? move/);
    expect(result.text).toMatch(/level lively \(this slide's own\)/);
    expect(result.text).toMatch(/Click 1/);
    const slide = await slideNow("s1");
    expect(slide?.motionLevel).toBe("lively");
    expect(slide?.animations?.every((a) => a.id.startsWith("s1-a"))).toBe(true);
    // Level and animations went in as one step.
    await call("undo_agent_changes");
    expect(await slideNow("s1")).not.toHaveProperty("motionLevel");
    expect((await slideNow("s1"))?.animations).toBeUndefined();

    // Level alone; the slide header says it.
    const level = await call("set_animations", { slideId: "s1", level: "calm" });
    expect(level.text).toMatch(/Set motion level of slide s1: done/);
    expect((await call("get_deck_summary")).text).toMatch(/1\. slide s1 .*level calm/);
  });

  it("animates the whole deck in one step, keeping slides that already move", async () => {
    await connect();
    await call("create_deck", { title: "Motion" });
    await buildSlide("s1");
    await buildSlide("s2");
    await buildSlide("s3");
    await call("set_animations", {
      slideId: "s2",
      steps: [[{ target: "s2-kpi", effect: "flash" }]],
    });
    const result = await call("animate_deck", { level: "intense", pacing: "focus" });
    expect(result.isError).toBe(false);
    expect(result.text).toMatch(/Animate deck: done\. 2 slides animated, pacing "focus"/);
    expect(result.text).toMatch(/kept as they were: s2/);
    expect(result.text).toMatch(/Motion level: intense\./);
    expect(result.text).toMatch(/s1 \(\d+ clicks?\): As the slide appears: s1-a1 /);
    // Retest 8: each slide's click count up front.
    expect(result.text).toMatch(/Clicks: s1 \d+, s3 \d+\./);
    expect(result.text).not.toMatch(/\(\d+ms\)/); // the deck at a glance: no timing
    const deck = await deckNow();
    expect(deck.motionLevel).toBe("intense");
    expect(deck.slides[1]?.animations).toEqual([
      expect.objectContaining({ effect: { name: "flash" } }),
    ]);
    expect(deck.slides[2]?.animations?.[0]?.id).toMatch(/^s3-a\d+$/);

    await call("undo_agent_changes");
    expect((await deckNow()).motionLevel).toBeUndefined();
    expect((await slideNow("s1"))?.animations).toBeUndefined();

    const first = await call("animate_deck", {});
    expect(first.text).not.toMatch(/Replaced the animations/);
    const redo = await call("animate_deck", { keepAnimated: false });
    expect(redo.text).toMatch(/3 slides animated, pacing "auto"/);
    // Throwing work away is named, slide by slide, with the way back.
    expect(redo.text).toMatch(
      /Replaced the animations already on s1 \(\d+\)[\s\S]*undo_agent_changes/,
    );
    expect((await call("animate_deck", {})).text).toMatch(/Nothing changed: every slide already/);
    // Retest 7: a new level alone, every slide kept, says only the level changed.
    const level = await call("animate_deck", { level: "calm" });
    expect(level.text).toMatch(
      /^Only the deck's motion level changed: every slide already has animations \(kept: s1, s2, s3\)\. Pass keepAnimated: false to re-pick what moves at this level \(it replaces them\)\./,
    );
    expect((await deckNow()).motionLevel).toBe("calm");
  });

  it("names the slides with many clicks in animate_deck's result (retest 8)", async () => {
    await connect();
    await call("create_deck", { title: "Long" });
    await call("upsert_slide", {
      slide: {
        id: "s1",
        children: [
          { id: "t", type: "text", props: { content: "Twelve points", style: "$text.h1" } },
          {
            id: "body",
            type: "text",
            props: {
              content: Array.from({ length: 12 }, (_, i) => ({
                runs: [{ text: `Point number ${i + 1}` }],
                list: "bullet",
              })),
            },
          },
        ],
      },
    });
    const result = await call("animate_deck", { pacing: "build" });
    expect(result.text).toMatch(/Clicks: s1 12\./);
    expect(result.text).toMatch(
      /s1: 12 clicks: more than 8 is a lot to click through\. Consider set_animations \{ "slideId", "choreograph": \{ "pacing": "auto" \} \} on it/,
    );
  });

  it("won't replace animations the user made unless asked", async () => {
    await connect();
    await call("create_deck", { title: "Motion" });
    await buildSlide();
    const open = await workspace.get(workspace.activeDeckId ?? "");
    open.apply({
      origin: "user",
      label: "Add effect",
      ops: [
        {
          op: "animation.insert",
          slideId: "s1",
          animation: { id: "mine", target: "s1-title", effect: { name: "pop-in" } },
        },
      ],
    });
    const refused = await call("set_animations", { slideId: "s1", choreograph: {} });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/last edited by the user[\s\S]*overwrite: true/);
    // animate_deck has no overwrite, so keepAnimated: false says whose work it replaced.
    const whole = await call("animate_deck", { keepAnimated: false });
    expect(whole.text).toMatch(
      /Replaced the animations already on s1 \(1; it was last edited by the user\)/,
    );
    await call("undo_agent_changes");
    expect((await slideNow("s1"))?.animations?.some((a) => a.id === "mine")).toBe(true);
    // A level alone never touches them.
    expect((await call("set_animations", { slideId: "s1", level: "lively" })).isError).toBe(false);
    const asked = await call("set_animations", { slideId: "s1", choreograph: {}, overwrite: true });
    expect(asked.isError).toBe(false);
    expect((await slideNow("s1"))?.animations?.some((a) => a.id === "mine")).toBe(false);
  });

  it("takes animation ops, the level and presets in apply_ops, with shorthand", async () => {
    await connect();
    await call("create_deck", { title: "Motion" });
    await buildSlide();
    const added = await call("apply_ops", {
      label: "Animate",
      ops: [
        {
          op: "animation.insert",
          slideId: "s1",
          animation: { target: "s1-title", effect: "fade-in" },
        },
        { op: "deck.setMotionLevel", level: "absurd" },
        {
          op: "preset.save",
          name: "big-pop",
          preset: { effect: { name: "pop-in" }, duration: "$motion.slow" },
        },
        {
          op: "animation.insert",
          slideId: "s1",
          animation: { target: "s1-kpi", effect: "big-pop" },
        },
      ],
    });
    expect(added.isError).toBe(false);
    expect(added.text).toMatch(/New animation IDs: s1-a1, s1-a2\./);
    expect(added.text).toMatch(/Motion level: absurd\./);
    expect(added.text).toMatch(/Click 1 \(\d+ms\): s1-a1 s1-title fade-in/);
    expect((await call("get_deck_summary")).text).toMatch(
      /Motion level: absurd\. Saved presets \(use as effects\): "big-pop" \(pop-in\)/,
    );
    const tuned = await call("apply_ops", {
      label: "Slower",
      ops: [{ op: "animation.update", id: "s1-a1", set: { duration: 1200 } }],
    });
    expect(tuned.text).toMatch(/s1-a1 s1-title fade-in \[for 1200ms\]/);
    const bad = await call("apply_ops", {
      label: "Bad",
      ops: [{ op: "animation.insert", slideId: "s1", animation: { target: "s1-title" } }],
    });
    expect(bad.text).toMatch(/ops\[0\]\.animation: An animation needs an "effect"/);
  });

  it("builds and animates a slide in one upsert_slide, with depth and perspective", async () => {
    await connect();
    await call("create_deck", { title: "Motion" });
    const result = await call("upsert_slide", {
      slide: {
        id: "s1",
        perspective: 1200,
        children: [
          { id: "t", type: "text", depth: 200, props: { content: "Deep" } },
          {
            id: "card",
            perspective: 900,
            children: [{ id: "c", type: "text", props: { content: "x" } }],
          },
        ],
        steps: [[{ target: "t", effect: "flip-in" }], [{ target: "card", effect: "zoom-in" }]],
      },
    });
    expect(result.isError).toBe(false);
    expect(result.text).toMatch(/root frame \S+ \(stack column\) \[perspective 1200\]/);
    expect(result.text).toMatch(/- t: text "Deep" \[depth 200\]/);
    expect(result.text).toMatch(/- card: frame \(stack column\) \[perspective 900\]/);
    expect(result.text).toMatch(/As the slide appears \(\d+ms\): s1-a1 t flip-in/);
    expect((await slideNow("s1"))?.root.perspective).toBe(1200);

    // Rebuilding without steps keeps the animations of layers still there.
    const rebuilt = await call("upsert_slide", {
      slide: { id: "s1", children: [{ id: "t", type: "text", props: { content: "Deep" } }] },
    });
    expect(rebuilt.text).toMatch(/kept 1 animation[\s\S]*removed 1 animation/);

    const bad = await call("upsert_slide", {
      slide: {
        id: "s1",
        children: [{ id: "t", type: "text", props: { content: "Deep" } }],
        steps: [[{ target: "t", effect: "fade-in" }], [{ target: "t", effect: "nope-in" }]],
      },
    });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/At: slide\.steps\[1\]\[0\]/);
  });

  it("previews a moment of a slide's animations", async () => {
    const shots: unknown[] = [];
    await connect({
      ...fakeRender,
      async screenshot(_deck, options) {
        shots.push(options.at);
        return { data: new Uint8Array([0xff, 0xd8, 0xff]), mimeType: "image/jpeg" };
      },
    });
    await call("create_deck", { title: "Motion" });
    await buildSlide();
    const rest = await call("render_preview", { slideId: "s1" });
    expect(rest.text).toMatch(/at rest/);
    await call("set_animations", {
      slideId: "s1",
      steps: [
        [{ target: "s1-title", effect: "fade-in", duration: 400 }],
        [{ target: "s1-kpi", effect: "pop-in", duration: 600 }],
      ],
    });
    expect((await call("render_preview", { slideId: "s1" })).text).toMatch(
      /animates in 2 steps: pass step/,
    );
    const mid = await call("render_preview", { slideId: "s1", step: 1, time: 250 });
    expect(mid.text).toMatch(/step 1 \(click 1\) at 250ms of 600ms/);
    const end = await call("render_preview", { slideId: "s1", step: 0 });
    expect(end.text).toMatch(/step 0 \(as the slide appears\) at 400ms of 400ms/);
    expect(shots).toEqual([undefined, undefined, { step: 1, time: 250 }, { step: 0, time: 400 }]);
    const none = await call("render_preview", { slideId: "s1", step: 5 });
    expect(none.text).toMatch(/no step 5[\s\S]*0 \(as the slide appears\) to 1 \(one per click\)/);
  });

  it("fixes what the real-agent retest found (D126)", async () => {
    const shots: unknown[] = [];
    await connect({
      ...fakeRender,
      async screenshot(_deck, options) {
        shots.push(options.at);
        return { data: new Uint8Array([0xff, 0xd8, 0xff]), mimeType: "image/jpeg" };
      },
    });
    await call("create_deck", { title: "Motion" });
    await buildSlide();
    await call("apply_ops", {
      label: "Preset",
      ops: [{ op: "preset.save", name: "big-bounce", preset: { effect: { name: "pop-in" } } }],
    });
    // A preset's typo gets a "did you mean" (the registry only knows installed effects).
    const typo = await call("apply_ops", {
      label: "Typo",
      ops: [
        {
          op: "animation.insert",
          slideId: "s1",
          animation: { target: "s1-kpi", effect: "big-bouncee" },
        },
      ],
    });
    expect(typo.text).toMatch(/Did you mean the saved preset "big-bounce"\?/);
    // A preset shows as the preset, not as what it expands to.
    const used = await call("set_animations", {
      slideId: "s1",
      steps: [[{ target: "s1-kpi", effect: "big-bounce", duration: 300 }]],
    });
    expect(used.text).toMatch(/s1-a1 s1-kpi big-bounce \(saved preset\) \[for 300ms\]/);
    // A time past the step's end shows its end, and says so.
    const late = await call("render_preview", { slideId: "s1", step: 0, time: 9000 });
    expect(late.text).toMatch(
      /at 300ms of 300ms \(9000ms is past the step's end, so this is its end\)/,
    );
    expect(shots.at(-1)).toEqual({ step: 0, time: 300 });
    // Errors about a step's animation don't name an ID the agent never saw.
    const ghost = await call("set_animations", {
      slideId: "s1",
      steps: [[{ target: "ghost", effect: "fade-in" }]],
    });
    expect(ghost.text).toMatch(/Error: This animation targets "ghost"/);
    expect(ghost.text).not.toMatch(/s1-a1/);
    // A keyframe's `at` out of range says what `at` is.
    const at = await call("set_animations", {
      slideId: "s1",
      steps: [[{ target: "s1-kpi", tracks: { opacity: [{ at: 1.5, value: 0 }] } }]],
    });
    expect(at.text).toMatch(/steps\[0\]\[0\]\.tracks\.opacity\[0\]\.at: /);
    expect(at.text).toMatch(/0 is its start, 1 its end/);
    // A text-only effect on a frame says to animate the text inside it; params list them all.
    const frame = await call("set_animations", {
      slideId: "s1",
      steps: [[{ target: "s1-list", effect: "count-up" }]],
    });
    expect(frame.text).toMatch(/Animate the text layers inside "s1-list" instead/);
    const params = await call("set_animations", {
      slideId: "s1",
      steps: [[{ target: "s1-kpi", effect: { name: "slide-in", params: { distance: "far" } } }]],
    });
    expect(params.text).toMatch(/Its params, all optional: direction, distance, fade\./);
  });

  it("fixes what the second retest found (D126)", async () => {
    await connect();
    await call("create_deck", { title: "Motion" });
    await buildSlide();
    await call("set_animations", {
      slideId: "s1",
      level: "lively",
      steps: [[{ target: "s1-kpi", effect: { name: "slide-in", params: { direction: "left" } } }]],
    });
    // An effect by name in animation.update, dropping the old effect's settings.
    const swapped = await call("apply_ops", {
      label: "Swap",
      ops: [{ op: "animation.update", id: "s1-a1", set: { effect: "pop-in" } }],
    });
    expect(swapped.isError).toBe(false);
    expect((await slideNow("s1"))?.animations?.[0]?.effect).toEqual({ name: "pop-in" });
    // apply_ops errors don't name an ID made up for the agent's animation.
    const ghost = await call("apply_ops", {
      label: "Ghost",
      ops: [
        { op: "animation.insert", slideId: "s1", animation: { target: "nope", effect: "fade-in" } },
      ],
    });
    expect(ghost.text).toMatch(/This animation targets "nope"/);
    expect(ghost.text).not.toMatch(/s1-a2/);
    // A rebuild keeps the slide's own level, as it keeps its layers' animations.
    await buildSlide();
    expect((await slideNow("s1"))?.motionLevel).toBe("lively");
    // Step errors in upsert_slide point into the slide.
    const empty = await call("upsert_slide", {
      slide: { id: "s1", children: [], steps: [[], []] },
    });
    expect(empty.text).toMatch(/slide\.steps\[1\] is empty[\s\S]*At: slide\.steps\[1\]/);
    // The two ways of saying when an animation starts, mixed up, get pointed at the other.
    const start = await call("apply_ops", {
      label: "Start",
      ops: [
        {
          op: "animation.insert",
          slideId: "s1",
          animation: { target: "s1-kpi", effect: "fade-in", start: "after" },
        },
      ],
    });
    expect(start.text).toMatch(/In apply_ops an animation says when it starts with "trigger"/);
    const trigger = await call("set_animations", {
      slideId: "s1",
      steps: [[{ target: "s1-kpi", effect: "fade-in", trigger: "afterPrevious" }]],
    });
    expect(trigger.text).toMatch(/"start": "with" \(default\) or "after"/);
    const preset = await call("apply_ops", {
      label: "Preset",
      ops: [{ op: "preset.save", name: "my-pop", preset: { effect: "pop-in" } }],
    });
    expect(preset.text).toMatch(/its effect is an installed effect, written as an object/);
  });

  it("fixes what the star-deck test found (D126)", async () => {
    await connect();
    await call("create_deck", { title: "Motion" });
    await buildSlide();
    // A slide's perspective through slide.update lands on its root frame.
    const deep = await call("apply_ops", {
      label: "Depth",
      ops: [{ op: "slide.update", id: "s1", set: { perspective: 1200, name: "Deep" } }],
    });
    expect(deep.isError).toBe(false);
    expect(deep.text).toMatch(/Applied "Depth" \(1 op\)/);
    const slide = await slideNow("s1");
    expect(slide?.root.perspective).toBe(1200);
    expect(slide?.name).toBe("Deep");
    // Errors still name the agent's own op, though it became two.
    const bad = await call("apply_ops", {
      label: "Bad",
      ops: [
        { op: "slide.update", id: "s1", set: { perspective: 1200 } },
        { op: "node.update", id: "nope", set: { name: "x" } },
      ],
    });
    expect(bad.text).toMatch(/ops\[1\]/);
    expect(bad.text).not.toMatch(/ops\[2\]/);
    // A move past the end says which index is the end (a move has no "omit to append").
    await call("set_animations", {
      slideId: "s1",
      steps: [
        [
          { target: "s1-title", effect: "fade-in" },
          { target: "s1-kpi", effect: "count-up" },
        ],
      ],
    });
    const far = await call("apply_ops", {
      label: "Far",
      ops: [{ op: "animation.move", id: "s1-a1", index: 99 }],
    });
    expect(far.text).toMatch(/Use 1 to move it to the end/);
    // Params beside the effect: shown where they go.
    const params = await call("set_animations", {
      slideId: "s1",
      steps: [[{ target: "s1-title", effect: "slide-in", params: { direction: "left" } }]],
    });
    expect(params.text).toMatch(/params go inside it: "effect": \{ "name": "slide-in"/);
    // A saved preset says what plays it.
    await call("apply_ops", {
      label: "Use",
      ops: [{ op: "preset.save", name: "flare", preset: { effect: { name: "pulse" } } }],
    });
    await call("apply_ops", {
      label: "Play",
      ops: [{ op: "animation.update", id: "s1-a1", set: { effect: "flare" } }],
    });
    const saved = await call("apply_ops", {
      label: "Tune",
      ops: [
        { op: "preset.save", name: "flare", preset: { effect: { name: "pulse" }, duration: 900 } },
      ],
    });
    expect(saved.text).toMatch(/Preset "flare": played by s1-a1 \(s1\); they follow it\./);
    // count-up on words: lint says so.
    const words = await call("set_animations", {
      slideId: "s1",
      steps: [[{ target: "s1-sub", effect: "count-up" }]],
    });
    expect(words.text).toMatch(/effect-misfit[\s\S]*count-up has no number to count in "s1-sub"/);
    // The docs say which deck they describe.
    expect((await call("get_docs", { topic: "animation" })).text).toMatch(
      /written for your current deck, "Motion"/,
    );
  });

  it("teaches animation from the installed effects, the level and the theme", async () => {
    await connect();
    await call("create_deck", { title: "Motion", theme: "ember" });
    const docs = await call("get_docs", { topic: "animation" });
    expect(docs.text).toMatch(/# Animation/);
    expect(docs.text).toMatch(/- `pop-in`: /);
    expect(docs.text).toMatch(/- `count-up` \(text only\): /);
    expect(docs.text).toMatch(/- `slide-in`: .*Params: direction, distance, fade\./);
    expect(docs.text).toMatch(/`subtle` \(this deck\)/);
    expect(docs.text).toMatch(/At Ember, level subtle: `\$motion\.fast` \d+ms/);
    for (const alias of ["motion", "effects", "2.5d", "presets"]) {
      expect((await call("get_docs", { topic: alias })).text).toBe(docs.text);
    }
    expect(client.getInstructions()).toMatch(/animate_deck/);
    expect((await call("get_docs", { topic: "ops" })).text).toMatch(/animation\.insert/);
  });
});

describe("did-you-mean from the right ID set", () => {
  it("names the nearest layers on the slide, and where an ID really is", async () => {
    await connect();
    await call("create_deck", { title: "Targets" });
    await call("upsert_slide", {
      slide: {
        id: "s1",
        children: [{ id: "lne-hopper-a", type: "text", props: { content: "A" } }],
      },
    });
    await call("upsert_slide", {
      slide: {
        id: "s2",
        children: [{ id: "line-hopper", type: "text", props: { content: "B" } }],
      },
    });
    const typo = await call("set_animations", {
      slideId: "s2",
      steps: [[{ target: "lne-hopper", effect: "fade-in" }]],
    });
    expect(typo.isError).toBe(true);
    expect(typo.text).toMatch(/targets "lne-hopper", which isn't on slide "s2"/);
    expect(typo.text).toMatch(/Nearest layers on "s2": "line-hopper"/);
    const other = await call("set_animations", {
      slideId: "s2",
      steps: [[{ target: "lne-hopper-a", effect: "fade-in" }]],
    });
    expect(other.text).toMatch(/"lne-hopper-a" is on slide "s1"/);
  });

  it("suggests slides and frames for a bad parentId, and says what the slide IDs are", async () => {
    await connect();
    await call("create_deck", { title: "Parents" });
    for (const id of ["s1", "s2", "s3", "s4"]) {
      await call("upsert_slide", { slide: { id, children: [] } });
    }
    const bad = await call("apply_ops", {
      label: "Add",
      ops: [{ op: "node.insert", parentId: "s9", node: { type: "text", props: { content: "x" } } }],
    });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/Node "s9" not found/);
    expect(bad.text).toMatch(/"s9" looks like a slide ID, but the slide IDs are s1…s4/);
    expect(bad.text).toMatch(/"s[1-4]"/);
  });

  it("says what an unrecognized key was probably meant to be", async () => {
    await connect();
    await call("create_deck", { title: "Keys" });
    await call("upsert_slide", {
      slide: { id: "s1", children: [{ id: "t", type: "text", props: { content: "x" } }] },
    });
    const prop = await call("apply_ops", {
      label: "Recolor",
      ops: [{ op: "node.update", id: "t", set: { props: { colour: "$color.accent" } } }],
    });
    expect(prop.isError).toBe(true);
    expect(prop.text).toMatch(/Unrecognized key: "colour" \(did you mean "colour" → "color"\?\)/);
    const node = await call("apply_ops", {
      label: "Fade",
      ops: [{ op: "node.update", id: "t", set: { opacty: 0.5 } }],
    });
    expect(node.text).toMatch(/did you mean "opacty" → "opacity"\?/);
    const input = await call("upsert_slide", {
      slide: { id: "s2", children: [{ type: "text", props: { content: "x" }, widht: 100 }] },
    });
    expect(input.text).toMatch(/"widht" → "width"/);
  });
});

describe("op and argument mix-ups say what to do (D127 §17)", () => {
  it("never suggests another op's key, and says animation.update takes no slide", async () => {
    await connect();
    await call("create_deck", { title: "Ops" });
    await call("upsert_slide", {
      slide: { id: "s1", children: [{ id: "t", type: "text", props: { content: "x" } }] },
    });
    for (const key of ["slide", "slideId"]) {
      const r = await call("apply_ops", {
        label: "Tweak",
        ops: [{ op: "animation.update", id: "a1", [key]: "s1", set: { duration: 1 } }],
      });
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/animation\.update takes only the animation's ID/);
      expect(r.text).not.toMatch(/did you mean/);
    }
    const typo = await call("apply_ops", {
      label: "Tweak",
      ops: [{ op: "animation.update", id: "a1", sett: { duration: 1 } }],
    });
    expect(typo.text).toMatch(/"sett" → "set"/);
    expect(typo.text).not.toMatch(/"slideId"|"slide"/);
  });

  it("says an animation.insert names its slide (retest 7)", async () => {
    await connect();
    await call("create_deck", { title: "Ops" });
    await call("upsert_slide", { slide: { id: "s1", children: [] } });
    const missing = await call("apply_ops", {
      label: "Insert",
      ops: [{ op: "animation.insert", animation: { target: "s1", effect: "fade-in" } }],
    });
    expect(missing.isError).toBe(true);
    expect(missing.text).toMatch(
      /animation\.insert names its slide: \{ "op": "animation\.insert", "slideId": "<slide id>", "animation": \{ … \} \}/,
    );
  });

  it("explains index inside slide, and layout in slide.update", async () => {
    await connect();
    await call("create_deck", { title: "Ops" });
    const inside = await call("upsert_slide", { slide: { id: "s1", index: 0, children: [] } });
    expect(inside.isError).toBe(true);
    expect(inside.text).toMatch(/"index" goes next to "slide", not inside it/);
    await call("upsert_slide", { slide: { id: "s2", children: [] } });
    // Retest 5: an agent put "index" inside the animation of an animation.insert.
    const animation = await call("apply_ops", {
      label: "Insert",
      ops: [
        {
          op: "animation.insert",
          slideId: "s2",
          animation: { target: "s2", effect: "fade-in", index: 0 },
        },
      ],
    });
    expect(animation.isError).toBe(true);
    expect(animation.text).toMatch(
      /"index" goes on the op, next to "animation", not inside it: \{ "op": "animation.insert", "slideId", "index", "animation" \}/,
    );
    const layout = await call("apply_ops", {
      label: "Relayout",
      ops: [{ op: "slide.update", id: "s2", set: { layout: "Title and content" } }],
    });
    expect(layout.isError).toBe(true);
    expect(layout.text).toMatch(/root frame/);
    expect(layout.text).toMatch(/can only start a new slide: upsert_slide/);
  });

  it("documents the animation op shapes and exact steps", async () => {
    await connect();
    const ops = await call("get_docs", { topic: "ops" });
    expect(ops.text).toMatch(/animation\.insert\*\* takes the slide/);
    const anim = await call("get_docs", { topic: "animation" });
    expect(anim.text).toMatch(/Exact `steps` are played as written/);
  });
});

describe("quieter lint in tool results", () => {
  const long = (id: string) => ({
    id,
    type: "text",
    props: { content: "x".repeat(120), style: "$text.h3" },
  });
  const insert = (id: string) => ({ op: "node.insert", parentId: "s1", node: long(id) });

  it("lists new issues in full and sums up the ones it already showed", async () => {
    await connect();
    await call("create_deck", { title: "Quiet" });
    const first = await call("upsert_slide", {
      slide: { id: "s1", children: [long("a"), long("b")] },
    });
    expect(first.text).toMatch(/\[error\] overflow · slide s1 · a:/);
    expect(first.text).toMatch(/\[error\] overflow · slide s1 · b:/);
    expect(first.text).not.toMatch(/already reported/);

    // A small change: only the new issue is in full; the two known ones become one line.
    const more = await call("apply_ops", { label: "Add c", ops: [insert("c")] });
    expect(more.text).toMatch(/Lint: 1 error, 0 warnings, 0 info \(new issues\)/);
    expect(more.text).toMatch(/overflow · slide s1 · c:/);
    expect(more.text).not.toMatch(/overflow · slide s1 · [ab]:/);
    expect(more.text).toMatch(
      /\+ \d+ issues already reported on s1 \(\d+ errors?, \d+ warnings?\), unchanged: run lint to see them all/,
    );

    // Nothing new: it says so.
    const same = await call("apply_ops", {
      label: "Touch",
      ops: [{ op: "node.update", id: "a", set: { name: "A" } }],
    });
    expect(same.text).toMatch(/Lint: no new issues\./);
    expect(same.text).toMatch(/\+ \d+ issues already reported on s1/);

    // The lint tool still lists everything.
    const all = await call("lint");
    for (const id of ["a", "b", "c"]) expect(all.text).toContain(`overflow · slide s1 · ${id}:`);
    expect(all.text).not.toMatch(/already reported/);

    // Fix one and break it again: it's new once more. Others stay quiet.
    await call("apply_ops", {
      label: "Fix b",
      ops: [{ op: "node.update", id: "b", set: { props: { content: "short" } } }],
    });
    const back = await call("apply_ops", {
      label: "Break b",
      ops: [{ op: "node.update", id: "b", set: { props: { content: "y".repeat(120) } } }],
    });
    expect(back.text).toMatch(/overflow · slide s1 · b:/);
    expect(back.text).toMatch(/\+ \d+ issues already reported on s1/);
  });

  it("tracks each slide and each session on its own", async () => {
    await connect();
    await call("create_deck", { title: "Quiet" });
    await call("upsert_slide", { slide: { id: "s1", children: [long("a")] } });
    // A different slide's issue is new there even with the same rule.
    const other = await call("upsert_slide", { slide: { id: "s2", children: [long("z")] } });
    expect(other.text).toMatch(/overflow · slide s2 · z:/);
    expect(other.text).not.toMatch(/already reported/);
    // A fresh connection (a new session) has been shown nothing yet.
    await client.close();
    await workspace.close();
    await connect();
    const fresh = await call("lint");
    expect(fresh.text).toMatch(/slide s1 · a:/);
    expect(fresh.text).toMatch(/slide s2 · z:/);
  });

  it("names the nearest IDs, not hundreds, when an ID isn't found", async () => {
    await connect();
    await call("create_deck", { title: "Many" });
    const children = Array.from({ length: 40 }, (_, k) => ({
      id: `row-${k}`,
      type: "text",
      props: { content: "x" },
    }));
    await call("upsert_slide", { slide: { id: "s1", children } });
    const r = await call("apply_ops", {
      label: "Ghost",
      ops: [{ op: "node.update", id: "row-ghost", set: { name: "x" } }],
    });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Nearest of \d+ node IDs: "row-\d+"/);
    expect(r.text).toMatch(/get_deck_summary lists every ID/);
    expect(r.text).not.toMatch(/\+\d+ more/);
    expect(r.text.length).toBeLessThan(500);
  });
});

describe("SVG import (D127 §4)", () => {
  const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50">
    <script>alert(1)</script>
    <rect width="40" height="50" fill="#ff0000"/>
    <circle cx="75" cy="25" r="25" fill="currentColor"/>
    <text x="0" y="10">ACME</text></svg>`;
  const deck = async () => (await workspace.get(workspace.activeDeckId ?? "")).deck;

  it("imports an agent's SVG as vector layers, sized as asked, and says what it left out", async () => {
    await connect();
    await call("create_deck", { title: "Logos" });
    const r = await call("upsert_slide", {
      slide: { id: "s1", children: [{ id: "logo", svg: LOGO, width: 400 }] },
    });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/SVG at slide\.children\[0\]: left out <script>: scripts never run/);
    expect(r.text).toMatch(/<text>: add text as text layers/);
    const logo = (await deck()).slides[0]?.root.children[0];
    expect(logo).toMatchObject({ id: "logo", kind: "frame", width: 400, height: 200 });
    const parts = logo?.kind === "frame" ? logo.children : [];
    expect(parts.map((p) => (p.kind === "element" ? p.props.fill : null))).toEqual([
      "#ff0000",
      "$color.text",
    ]);
    expect(JSON.stringify(logo)).not.toMatch(/alert|script|ACME/);
    // Its layers get IDs the agent can node.update right away (retest).
    expect(parts.map((p) => p.id)).toEqual(["logo-1", "logo-2"]);

    // In apply_ops too, wherever a node goes; one shape is one vector.
    const root = (await deck()).slides[0]?.root.id;
    const icon = await call("apply_ops", {
      label: "Add an icon",
      ops: [
        {
          op: "node.insert",
          parentId: root,
          node: {
            id: "check",
            svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6 9 17l-5-5"/></svg>',
            width: 48,
          },
        },
      ],
    });
    expect(icon.isError).toBe(false);
    const check = (await deck()).slides[0]?.root.children[1];
    expect(check).toMatchObject({ id: "check", type: "vector", width: 48, height: 48 });
  });

  it("notes shapes that are black on a dark theme's background, only there", async () => {
    await connect();
    await call("create_deck", { title: "Dark", theme: "midnight" });
    const two =
      '<svg viewBox="0 0 20 10"><rect width="10" height="10" fill="black"/><rect x="10" width="10" height="10" fill="#fff"/></svg>';
    const r = await call("upsert_slide", {
      slide: { id: "s1", children: [{ id: "logo", svg: two, width: 200 }] },
    });
    expect(r.text).toMatch(
      /1 shape is black on this dark theme's background \(#[0-9a-f]{6}\): set fill="currentColor" \(follows the theme\) or another color/,
    );
    // A dark star on a lime disc of the same import shows on the disc: no note (retest).
    const badge =
      '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="50" fill="#a3e635"/><path d="M50 10 61 40 92 40 67 58 76 90 50 71 24 90 33 58 8 40 39 40Z" fill="#111111"/></svg>';
    const onDisc = await call("upsert_slide", {
      slide: { id: "s2", children: [{ id: "badge", svg: badge, width: 200 }] },
    });
    expect(onDisc.isError).toBe(false);
    expect(onDisc.text).not.toMatch(/black on this dark theme/);
    await call("create_deck", { title: "Light", theme: "paper" });
    const light = await call("upsert_slide", {
      slide: { id: "s1", children: [{ id: "logo", svg: two, width: 200 }] },
    });
    expect(light.text).not.toMatch(/black on this dark theme/);
  });

  it("colors currentColor as asked, notes a tiny import, and hints the svg node's fields (retest)", async () => {
    await connect();
    await call("create_deck", { title: "Icons" });
    const icon = '<svg viewBox="0 0 24 24"><path d="M2 2 H22 V22 Z" fill="currentColor"/></svg>';
    const r = await call("upsert_slide", {
      slide: { id: "s1", children: [{ id: "tri", svg: icon, color: "$color.accent" }] },
    });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/imported at its own size, 24×24 px: small on a slide/);
    const tri = (await deck()).slides[0]?.root.children[0];
    expect(tri).toMatchObject({ type: "vector", props: { fill: "$color.accent" } });

    const wrong = await call("upsert_slide", {
      slide: { id: "s2", children: [{ svg: icon, props: { fill: "#fff" } }] },
    });
    expect(wrong.isError).toBe(true);
    expect(wrong.text).toMatch(/takes width or height, color/);
    expect(wrong.text).not.toMatch(/Nodes are/);

    // Round 2: a "type" on an svg node, a line sized 0, and resizing an imported drawing.
    const typed = await call("upsert_slide", {
      slide: { id: "s3", children: [{ type: "vector", svg: icon }] },
    });
    expect(typed.text).toMatch(/has no "type"/);
    const flat = await call("upsert_slide", {
      slide: { id: "s4", children: [{ type: "line", width: 400, height: 0, props: {} }] },
    });
    expect(flat.text).toMatch(/a horizontal one still needs a little height/);
    const two =
      '<svg viewBox="0 0 20 10"><rect width="10" height="10" fill="#f00"/><rect x="10" width="10" height="10" fill="#00f"/></svg>';
    await call("upsert_slide", {
      slide: { id: "s5", children: [{ id: "flag", svg: two, width: 200 }] },
    });
    const resized = await call("apply_ops", {
      label: "Bigger",
      ops: [{ op: "node.update", id: "flag", set: { width: 400, height: 200 } }],
    });
    // Its layers scale with it (D132), and the result says so.
    expect(resized.text).toMatch(
      /resized "flag": its layers followed by their constraints \(scale\)/,
    );
    const scaled = (await deck()).slides.find((x) => x.id === "s5")?.root.children[0];
    expect(scaled?.kind === "frame" && scaled.children[1]).toMatchObject({
      constraints: { x: "scale", y: "scale" },
      position: { x: 200, y: 0 },
      width: 200,
      height: 200,
    });
    expect(await call("get_deck_summary", {}).then((r) => r.text)).toMatch(
      /flag-2: .*\[at 200,0, scale\]/,
    );
    // A drawing imported before constraints (layers with none) says how to give them scale.
    await call("apply_ops", {
      label: "Old import",
      ops: ["flag-1", "flag-2"].map((id) => ({
        op: "node.update",
        id,
        set: { constraints: null },
      })),
    });
    const legacy = await call("apply_ops", {
      label: "Smaller",
      ops: [{ op: "node.update", id: "flag", set: { width: 200, height: 100 } }],
    });
    expect(legacy.text).toMatch(/resized "flag" as asked, but .* have no constraints/);
    expect(legacy.text).toMatch(
      /\{ "op": "node\.update", "id": "flag-1", "set": \{ "constraints": \{ "x": "scale", "y": "scale" \} \} \}/,
    );
    // A pin written as a constraint is pointed at anchor.
    const pin = await call("apply_ops", {
      label: "Pin",
      ops: [{ op: "node.update", id: "flag-1", set: { constraints: { x: "end" } } }],
    });
    expect(pin.isError).toBe(true);
    expect(pin.text).toMatch(/"end" is a pin, not a constraint/);

    // Re-imported in its place in one batch, it gets its readable layer IDs back.
    const root = (await deck()).slides.find((x) => x.id === "s5")?.root.id;
    const again = await call("apply_ops", {
      label: "Re-import",
      ops: [
        { op: "node.remove", id: "flag" },
        { op: "node.insert", parentId: root, node: { id: "flag", svg: two, width: 400 } },
      ],
    });
    expect(again.isError).toBe(false);
    const flag = (await deck()).slides.find((x) => x.id === "s5")?.root.children[0];
    expect(flag?.kind === "frame" && flag.children.map((c) => c.id)).toEqual(["flag-1", "flag-2"]);

    // A frame has no props: the error points at its layers.
    const props = await call("apply_ops", {
      label: "Recolor",
      ops: [{ op: "node.update", id: "flag", set: { props: { fill: "#000" } } }],
    });
    expect(props.isError).toBe(true);
    expect(props.text).toMatch(/"flag" is a frame: frames have no props/);
    expect(props.text).toMatch(/node\.update its layers, like "flag-1"/);

    // Round 4: an svg node is sized in pixels; a slide's layout is its root frame's.
    const hug = await call("upsert_slide", {
      slide: { id: "s6", children: [{ svg: icon, width: "hug" }] },
    });
    expect(hug.isError).toBe(true);
    const centred = await call("apply_ops", {
      label: "Center",
      ops: [{ op: "node.update", id: "s5", set: { layout: { mode: "stack", justify: "center" } } }],
    });
    expect(centred.isError).toBe(false);
    expect((await deck()).slides.find((x) => x.id === "s5")?.root.layout).toMatchObject({
      justify: "center",
    });
    const wrongPlace = await call("apply_ops", {
      label: "Center",
      ops: [{ op: "slide.update", id: "s5", set: { layout: { mode: "stack" } } }],
    });
    expect(wrongPlace.text).toMatch(
      /A slide's layout belongs to its root frame: \{ "op": "node\.update", "id": "nd_/,
    );
  });

  it("refuses a hostile or unreadable SVG with a fix, pointing at it", async () => {
    await connect();
    await call("create_deck", { title: "Bad" });
    const r = await call("upsert_slide", {
      slide: {
        children: [
          { type: "text", props: { content: "Hi" } },
          { svg: '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg>&x;</svg>' },
        ],
      },
    });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/DOCTYPE/);
    expect(r.text).toMatch(/slide\.children\[1\]\.svg/);
    expect(r.text).toMatch(/How to fix:.*element\/vector/);
  });
});

describe("review round 7: errors that say how to fix", () => {
  it("reports animations a removed layer took with it", async () => {
    await connect();
    await call("create_deck", { title: "Motion" });
    const built = await call("upsert_slide", {
      slide: {
        id: "s1",
        children: [
          { id: "a", type: "text", props: { content: "One" } },
          { id: "b", type: "text", props: { content: "Two" } },
        ],
        steps: [[{ target: "a", effect: "fade-in" }], [{ target: "b", effect: "fade-in" }]],
      },
    });
    expect(built.isError).toBe(false);
    const removed = await call("apply_ops", {
      label: "Drop a",
      ops: [{ op: "node.remove", id: "a" }],
    });
    expect(removed.isError).toBe(false);
    expect(removed.text).toMatch(/Removed 1 animation with the layers they played on/);
    // An animation the same batch removed by ID isn't counted again.
    const anims = (await workspace.get(workspace.activeDeckId ?? "")).deck.slides[0]?.animations;
    const bId = anims?.find((x) => x.target === "b")?.id ?? "";
    const both = await call("apply_ops", {
      label: "Drop b",
      ops: [
        { op: "animation.remove", id: bId },
        { op: "node.remove", id: "b" },
      ],
    });
    expect(both.text).not.toMatch(/Removed \d+ animation/);
  });

  it("tells a bad line prop how to fix it", async () => {
    await connect();
    await call("create_deck", { title: "Lines" });
    const bad = await call("upsert_slide", {
      slide: {
        id: "s1",
        children: [{ type: "line", width: 300, height: 24, props: { to: "right", end: "pointy" } }],
      },
    });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/How to fix:.*get_docs\("element\/line"\)/);
  });

  it("says an SVG's size is out of range and how to fix it, and refuses a nested style", async () => {
    await connect();
    await call("create_deck", { title: "Svg" });
    const huge = await call("upsert_slide", {
      slide: {
        id: "s1",
        children: [
          {
            svg: '<svg viewBox="0 0 999999 999999"><rect width="5" height="5"/></svg>',
            width: 200,
          },
        ],
      },
    });
    // With a width given the import fits it; without one, the size is out of range.
    expect(huge.isError).toBe(false);
    const wide = await call("upsert_slide", {
      slide: {
        id: "s2",
        children: [{ svg: '<svg viewBox="0 0 99999999 5"><rect width="5" height="5"/></svg>' }],
      },
    });
    expect(wide.isError).toBe(true);
    expect(wide.text).toMatch(/out of range[\s\S]*set "width"/);
    const nested = await call("upsert_slide", {
      slide: {
        id: "s3",
        children: [
          {
            svg: "<svg viewBox='0 0 5 5'><style><style>.a{fill:red}</style></style><rect width='5' height='5'/></svg>",
            width: 50,
          },
        ],
      },
    });
    expect(nested.isError).toBe(true);
    expect(nested.text).toMatch(/can't be nested inside another <style>/);
  });

  it("explains overwrite and keepAnimated in the animation docs", async () => {
    await connect();
    const docs = await call("get_docs", { topic: "animation" });
    expect(docs.text).toMatch(/Replacing existing animations, exactly/);
    expect(docs.text).toMatch(/keepAnimated: false/);
    const vector = await call("get_docs", { topic: "element/vector" });
    expect(vector.text).toMatch(/url\(#nowhere\)/);
    expect(vector.text).toMatch(/100 000 px/);
  });
});

describe("constraints retest: errors that say how to fix (D132 §10)", () => {
  it("a size of 0 or less names the layer and the fix; a z on a point points at depth", async () => {
    await connect();
    await call("create_deck", { title: "Sizes" });
    const zero = await call("upsert_slide", {
      slide: {
        id: "s1",
        children: [{ id: "a", type: "shape", width: -20, props: { shape: "rect" } }],
      },
    });
    expect(zero.isError).toBe(true);
    expect(zero.text).toMatch(/shape "a" has width -20: sizes are pixels above 0/);
    expect(zero.text).not.toMatch(/A line runs/);
    const flatLine = await call("upsert_slide", {
      slide: { id: "s1", children: [{ id: "l", type: "line", width: 300, height: 0, props: {} }] },
    });
    expect(flatLine.text).toMatch(
      /line "l" has height 0.*a horizontal one still needs a little height/,
    );
    const z = await call("upsert_slide", {
      slide: {
        id: "s1",
        children: [
          { id: "d", type: "shape", position: { x: 1, y: 2, z: 3 }, props: { shape: "rect" } },
        ],
      },
    });
    expect(z.text).toMatch(/Unrecognized key: "z" \(positions are 2D.*"depth"/);
    expect(z.text).not.toMatch(/did you mean "z"/);
    await call("upsert_slide", {
      slide: {
        id: "s2",
        children: [{ id: "e", type: "shape", width: 50, props: { shape: "rect" } }],
      },
    });
    const update = await call("apply_ops", {
      label: "Zero",
      ops: [{ op: "node.update", id: "e", set: { width: 0 } }],
    });
    expect(update.text).toMatch(/shape "e" can't have width 0: .* Give it a width like 200/);
  });
});
