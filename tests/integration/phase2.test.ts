/**
 * Phase 2 acceptance: "an agent builds a deck over MCP, watches lint and previews, fixes its
 * own issues, and the user sees it live in the editor."
 *
 * Runs the real server (HTTP + WebSocket + MCP) on a random port with a temp workspace.
 * Visual checks use real headless Chromium and the built editor's render page; without them
 * those tests are skipped locally (CI provides both and sets VELOCE_REQUIRE_BROWSER=1).
 */
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createBuiltinRegistry } from "@veloce/builtins";
import { applyChange, type Deck, type LocalReplica, type ServerMessage } from "@veloce/core";
import { CachedRenderService, Workspace } from "@veloce/doc-server";
import { PlaywrightRenderService, startVeloceServer, type VeloceServer } from "@veloce/server";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pngOf } from "./png.js";

const EDITOR_DIST = fileURLToPath(new URL("../../apps/editor/dist", import.meta.url));

async function browserProblem(): Promise<string | null> {
  if (!existsSync(join(EDITOR_DIST, "render.html"))) return "editor not built (pnpm build:editor)";
  try {
    await (await chromium.launch()).close();
    return null;
  } catch {
    return "headless Chromium not installed";
  }
}
const problem = await browserProblem();
if (problem && process.env.VELOCE_REQUIRE_BROWSER)
  throw new Error(`Browser tests required but ${problem}`);
const visual = problem === null;

let dir: string;
let app: VeloceServer;
let workspace: Workspace;
let agent: Client;

async function start() {
  const registry = createBuiltinRegistry();
  workspace = await Workspace.open({ dir, context: registry.applyContext(), autosaveDelayMs: 10 });
  app = await startVeloceServer({
    workspace,
    registry,
    editorDir: EDITOR_DIST,
    port: 0,
    log: () => {},
    render: visual
      ? (baseUrl) => new CachedRenderService(new PlaywrightRenderService({ baseUrl }))
      : null,
  });
  agent = new Client({ name: "Claude Code", version: "test" });
  await agent.connect(new StreamableHTTPClientTransport(new URL(app.mcpUrl)));
}

async function stop() {
  await agent.close();
  await app.close();
  await workspace.close();
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await agent.callTool({ name, arguments: args });
  const content = result.content as Array<{
    type: string;
    text?: string;
    data?: string;
    mimeType?: string;
  }>;
  return {
    isError: result.isError === true,
    text: content.flatMap((c) => (c.type === "text" ? [c.text ?? ""] : [])).join("\n"),
    image: content.find((c) => c.type === "image"),
  };
}

/** An editor-like client: keeps a replica of the open deck from the sync protocol. */
function editorClient(url: string) {
  const ws = new WebSocket(`${url.replace("http", "ws")}/ws`);
  const state: { replica: LocalReplica | null; deckId: string | null; messages: ServerMessage[] } =
    {
      replica: null,
      deckId: null,
      messages: [],
    };
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as ServerMessage;
    state.messages.push(message);
    if (message.type === "welcome" && message.activeDeckId)
      ws.send(JSON.stringify({ type: "open", deckId: message.activeDeckId }));
    if (message.type === "decks" && message.activeDeckId && message.activeDeckId !== state.deckId) {
      ws.send(JSON.stringify({ type: "open", deckId: message.activeDeckId }));
    }
    if (message.type === "snapshot") {
      state.deckId = message.deckId;
      state.replica = { deck: message.deck, version: message.version };
    }
    if (message.type === "change" && state.replica && message.deckId === state.deckId) {
      state.replica = applyChange(state.replica, message);
    }
  });
  return { ws, state, opened: new Promise((resolve) => ws.addEventListener("open", resolve)) };
}

const until = async (check: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
};

/** Raw HTTP request with chosen Host/Origin headers (fetch won't let us forge Host). */
function rawStatus(url: string, headers: Record<string, string>, upgrade = false): Promise<number> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = request(
      {
        host: u.hostname,
        port: u.port,
        path: u.pathname,
        headers: upgrade
          ? {
              ...headers,
              connection: "Upgrade",
              upgrade: "websocket",
              "sec-websocket-version": "13",
              "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
            }
          : headers,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on("upgrade", (res, socket) => {
      socket.destroy();
      resolve(res.statusCode ?? 101);
    });
    req.on("error", (error) => {
      // The server answers refused upgrades with a raw status line, then closes.
      if (/socket hang up|ECONNRESET/.test(error.message)) resolve(-1);
      else reject(error);
    });
    req.end();
  });
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "veloce-phase2-"));
  await start();
}, 60_000);

afterAll(async () => {
  await stop().catch(() => {});
  await rm(dir, { recursive: true, force: true });
}, 60_000);

describe("Phase 2: an agent builds a deck the user watches live", { timeout: 60_000 }, () => {
  it("agent creates and builds a deck; the editor replica follows every change", async () => {
    const editor = editorClient(app.url);
    await editor.opened;

    const created = await call("create_deck", { title: "Solar Coffee Cart", theme: "midnight" });
    expect(created.isError).toBe(false);
    await until(() => editor.state.replica?.deck.meta.title === "Solar Coffee Cart");

    const slide = await call("upsert_slide", {
      slide: {
        id: "title",
        name: "Title",
        children: [
          {
            id: "headline",
            type: "text",
            props: { content: "Sunbrew", style: "$text.display", align: "center" },
          },
          {
            id: "tagline",
            type: "text",
            props: {
              content: "Coffee that runs on sunshine",
              style: "$text.h3",
              color: "$color.muted",
              align: "center",
            },
          },
        ],
      },
    });
    expect(slide.isError).toBe(false);
    expect(slide.text).toMatch(/- headline: text "Sunbrew" \$text\.display/);
    await until(() => editor.state.replica?.deck.slides.length === 1);

    const server = (await workspace.get(workspace.activeDeckId ?? "")).deck;
    expect(editor.state.replica?.deck).toEqual(server);
    expect(
      editor.state.messages.some((m) => m.type === "change" && m.origin === "agent:claude-code"),
    ).toBe(true);
  });

  it.skipIf(!visual)(
    "lint measures in a real browser: the agent sees overflow and fixes it",
    async () => {
      const long =
        "We roast, brew and serve specialty coffee from a cart powered entirely by rooftop solar panels, with batteries for cloudy days and evening events. ".repeat(
          3,
        );
      const bad = await call("upsert_slide", {
        slide: {
          id: "problem",
          layout: { mode: "stack", gap: "$space.md", padding: "$space.xl", justify: "start" },
          children: [
            { id: "p-title", type: "text", props: { content: "The problem", style: "$text.h1" } },
            {
              id: "p-body",
              type: "text",
              height: 120,
              props: { content: long, style: "$text.body" },
            },
            {
              id: "p-faint",
              type: "text",
              props: { content: "Barely visible", color: "$color.surface" },
            },
          ],
        },
      });
      expect(bad.text).toMatch(
        /\[error\] overflow · slide problem · p-body: text "p-body" content is \d+px too tall/,
      );
      expect(bad.text).toMatch(/low-contrast · slide problem · p-faint/);

      const fixed = await call("apply_ops", {
        label: "Fix problem slide",
        ops: [
          {
            op: "node.update",
            id: "p-body",
            set: {
              height: null,
              props: { content: "Coffee carts burn diesel and can't park where people are." },
            },
          },
          { op: "node.update", id: "p-faint", set: { props: { color: "$color.muted" } } },
        ],
      });
      // Both problems are fixed; the info hint was already shown, so it's summed up (D127 §14).
      expect(fixed.text).toMatch(/Lint: no new issues\./);
      expect(fixed.text).toMatch(/\+ 1 issue already reported on problem \(unchanged\)/);
      // Three short lines pinned to the top: worth a nudge, not an error. `lint` lists it.
      const all = await call("lint", { slideIds: ["problem"] });
      expect(all.text).toMatch(/Lint: 0 errors, 0 warnings, 1 info\./);
      expect(all.text).toMatch(/\[info\] empty-space · slide problem · .*The bottom \d+%/);

      // The measured layout is real: the title sits inside the slide padding (96px).
      const detail = await call("get_slide", { slideId: "problem" });
      expect(detail.text).toMatch(/p-title: 96,96 1728×\d+/);
    },
  );

  it.skipIf(!visual)(
    "a text's lineHeight spaces its styled paragraphs too, in the measured layout (retest 7)",
    async () => {
      const points = ["Fix drips", "Short showers", "Full loads", "Water at dawn", "Jug in fridge"];
      await call("upsert_slide", {
        slide: {
          id: "spaced",
          layout: { mode: "stack", gap: "$space.md", padding: "$space.xl", justify: "start" },
          children: [
            {
              id: "spaced-body",
              type: "text",
              props: {
                content: points.map((text) => ({
                  runs: [{ text }],
                  list: "number",
                  style: "$text.lead",
                })),
              },
            },
          ],
        },
      });
      const height = async () => {
        const detail = await call("get_slide", { slideId: "spaced" });
        return Number(/spaced-body: \d+,\d+ \d+×(\d+)/.exec(detail.text)?.[1]);
      };
      const before = await height();
      const op = await call("apply_ops", {
        label: "Space the points",
        ops: [{ op: "node.update", id: "spaced-body", set: { props: { lineHeight: 1.8 } } }],
      });
      expect(op.isError).toBe(false);
      const after = await height();
      expect(before).toBeGreaterThan(0);
      // Lead is 1.4 in the default theme: 1.8 makes the five lines about 1.8 / 1.4 as tall.
      expect(after / before).toBeGreaterThan(1.2);
    },
  );

  it.skipIf(!visual)("render_preview returns a real screenshot of the slide", async () => {
    const preview = await call("render_preview", { slideId: "title" });
    expect(preview.isError).toBe(false);
    expect(preview.image?.mimeType).toBe("image/jpeg");
    const bytes = Buffer.from(preview.image?.data ?? "", "base64");
    expect([...bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]); // JPEG
    expect(bytes.length).toBeGreaterThan(5_000);
  });

  // Regressions from the first real Claude Code transcript.
  it.skipIf(!visual)(
    "centers hug-sized frames and checks text contrast over gradients",
    async () => {
      const result = await call("upsert_slide", {
        slide: {
          id: "cta",
          layout: { mode: "stack", align: "center", justify: "center", gap: "$space.lg" },
          children: [
            {
              id: "fade",
              width: 800,
              height: 200,
              layout: { mode: "stack", padding: "$space.md" },
              style: {
                fill: {
                  type: "linear-gradient",
                  angle: 90,
                  stops: [
                    { offset: 0, color: "$color.primary" },
                    { offset: 1, color: "#1a1040" },
                  ],
                },
              },
              children: [
                {
                  id: "fade-text",
                  type: "text",
                  props: { content: "Dark text, darkening fill", color: "$color.on-primary" },
                },
              ],
            },
            {
              id: "button",
              width: "hug",
              height: "hug",
              layout: { mode: "stack", padding: "$space.sm" },
              style: { fill: "$color.primary", radius: "$radius.full" },
              children: [
                {
                  id: "button-label",
                  type: "text",
                  props: { content: "Get in touch", color: "$color.on-primary" },
                },
              ],
            },
          ],
        },
      });
      expect(result.text).toMatch(/low-contrast · slide cta · fade-text/);
      expect(result.text).not.toMatch(/low-contrast · slide cta · button-label/);

      const detail = await call("get_slide", { slideId: "cta" });
      const match = /^button: (\d+),\d+ (\d+)×/m.exec(detail.text);
      const [x, width] = [Number(match?.[1]), Number(match?.[2])];
      expect(width).toBeLessThan(600); // hugs its label
      expect(Math.abs(x + width / 2 - 960)).toBeLessThanOrEqual(1); // centered on the stage
    },
  );

  it.skipIf(!visual)(
    "measures a label's contrast against the shape under it, not the slide (D127 retest)",
    async () => {
      // A light label on a dark chevron over a light slide: readable, so no warning; the same
      // light label on a light chevron is caught.
      const step = (id: string, fill: string, label: string) => ({
        id,
        width: 320,
        height: 140,
        layout: { mode: "absolute" },
        children: [
          {
            id: `${id}-shape`,
            type: "shape",
            width: "fill",
            height: "fill",
            props: { shape: "chevron", fill },
          },
          {
            id: label,
            type: "text",
            positioning: "free",
            anchor: { x: "center", y: "center" },
            position: { x: 0, y: 0 },
            props: { content: "Launch", color: "#ffffff", align: "center" },
          },
        ],
      });
      const result = await call("upsert_slide", {
        slide: {
          id: "steps",
          background: "#f4f4f4",
          layout: { mode: "stack", direction: "row", gap: 8, align: "center", justify: "center" },
          children: [step("dark", "#202040", "on-dark"), step("light", "#fafafa", "on-light")],
        },
      });
      expect(result.text).not.toMatch(/low-contrast · slide steps · on-dark/);
      expect(result.text).toMatch(/low-contrast · slide steps · on-light/);

      // Round 2: the outline counts, not the box (a label running into a chevron's notch),
      // and a vector's path paints like a shape.
      const notch = step("notch", "#202040", "in-notch");
      const label = notch.children[1] as Record<string, unknown>;
      // Left-aligned, so "Launch" starts in the notch, over the slide.
      Object.assign(label, { props: { content: "Launch", color: "#ffffff" } });
      const plate = (id: string, fill: string, labelId: string) => ({
        ...step(id, fill, labelId),
        children: [
          {
            id: `${id}-v`,
            type: "vector",
            width: "fill",
            height: "fill",
            props: { d: "M0 0 H10 V10 H0 Z", fit: "stretch", fill },
          },
          step(id, fill, labelId).children[1],
        ],
      });
      const round2 = await call("upsert_slide", {
        slide: {
          id: "outlines",
          background: "#f4f4f4",
          layout: { mode: "stack", direction: "row", gap: 8, align: "center", justify: "center" },
          children: [
            notch,
            step("centred", "#202040", "in-middle"),
            plate("dark-v", "#202040", "on-dark-vector"),
            plate("light-v", "#fafafa", "on-light-vector"),
          ],
        },
      });
      expect(round2.text).toMatch(/low-contrast · slide outlines · in-notch/);
      expect(round2.text).not.toMatch(/low-contrast · slide outlines · in-middle/);
      expect(round2.text).not.toMatch(/low-contrast · slide outlines · on-dark-vector/);
      expect(round2.text).toMatch(/low-contrast · slide outlines · on-light-vector/);

      // Round 3: a solid drawing placed after text covers it (reported as such, not as
      // contrast); a faint glow over text is a look, not a cover.
      const blob = (id: string, fill: string, x: number) => ({
        id,
        type: "vector",
        width: 400,
        height: 400,
        positioning: "free",
        position: { x, y: 0 },
        props: { d: "M0 0 H10 V10 H0 Z", fill },
      });
      const covered = await call("upsert_slide", {
        slide: {
          id: "covered",
          layout: { mode: "absolute" },
          children: [
            {
              id: "hidden-text",
              type: "text",
              positioning: "free",
              position: { x: 100, y: 100 },
              width: "hug",
              props: { content: "This sentence is covered" },
            },
            {
              id: "glowing-text",
              type: "text",
              positioning: "free",
              position: { x: 1000, y: 100 },
              width: "hug",
              props: { content: "This one has a glow" },
            },
            blob("z-blob", "#202040", 150),
            blob("z-glow", "#ffd70020", 1050),
          ],
        },
      });
      expect(covered.text).toMatch(
        /overlap · slide covered · hidden-text, z-blob: "z-blob" is drawn over/,
      );
      expect(covered.text).not.toMatch(/slide covered · glowing-text|, glowing-text/);
      expect(covered.text).not.toMatch(/low-contrast · slide covered · hidden-text/);
    },
  );

  it.skipIf(!visual)(
    "flags drawings that blend into what's behind them, and labels that run off their shape (D127 retest 6)",
    async () => {
      const result = await call("upsert_slide", {
        slide: {
          id: "blend",
          layout: { mode: "absolute" },
          children: [
            // A line in the slide's own color, and one that shows.
            {
              id: "ghost-line",
              type: "line",
              width: 600,
              height: 24,
              position: { x: 100, y: 100 },
              props: { color: "$color.background", width: 4 },
            },
            {
              id: "real-line",
              type: "line",
              width: 600,
              height: 24,
              position: { x: 100, y: 200 },
              props: { width: 4 },
            },
            // A check mark stroked in its disc's color, and one that shows.
            ...[
              ["lost", "$color.primary", 100],
              ["seen", "$color.on-primary", 400],
            ].map(([id, stroke, x]) => ({
              id: `${id}-badge`,
              width: 200,
              height: 200,
              position: { x, y: 400 },
              layout: { mode: "absolute" },
              children: [
                {
                  id: `${id}-disc`,
                  type: "shape",
                  width: "fill",
                  height: "fill",
                  props: { shape: "ellipse", fill: "$color.primary" },
                },
                {
                  id: `${id}-check`,
                  type: "vector",
                  width: 120,
                  height: 120,
                  position: { x: 40, y: 40 },
                  props: {
                    d: "M4 12 L9 17 L20 6",
                    viewBox: { x: 0, y: 0, width: 24, height: 24 },
                    fill: "transparent",
                    stroke: { color: stroke, width: 2 },
                  },
                },
              ],
            })),
            // A ring: its fill is the slide's color, its outline shows it.
            {
              id: "ring",
              type: "shape",
              width: 200,
              height: 200,
              position: { x: 800, y: 400 },
              props: {
                shape: "ellipse",
                fill: "$color.background",
                stroke: { color: "$color.text", width: 4 },
              },
            },
            // A long label in a small star: it sticks out onto the slide.
            {
              id: "lamp",
              width: 160,
              height: 160,
              position: { x: 1200, y: 400 },
              layout: { mode: "absolute" },
              children: [
                {
                  id: "lamp-star",
                  type: "shape",
                  width: "fill",
                  height: "fill",
                  props: { shape: "star", fill: "$color.primary" },
                },
                {
                  id: "lamp-label",
                  type: "text",
                  positioning: "free",
                  anchor: { x: "center", y: "center" },
                  position: { x: 0, y: 0 },
                  width: "hug",
                  props: {
                    content: "Fresnel lens assembly",
                    color: "$color.on-primary",
                    align: "center",
                  },
                },
              ],
            },
          ],
        },
      });
      expect(result.text).toMatch(
        /invisible-graphic · slide blend · ghost-line: line "ghost-line" can't be seen/,
      );
      expect(result.text).toMatch(/invisible-graphic · slide blend · lost-check/);
      expect(result.text).not.toMatch(
        /invisible-graphic · slide blend · (real-line|seen-check|ring|lost-disc)/,
      );
      expect(result.text).toMatch(
        /low-contrast · slide blend · lamp-label, lamp-star: text "Fresnel lens assembly" runs off the star "lamp-star" it sits on/,
      );
    },
  );

  it.skipIf(!visual)(
    "flags a line through a label but not a callout ending at one, and judges nothing over a photo (D127 retest 7)",
    async () => {
      const photo = pngOf(160, 90, (x) => (x < 80 ? [220, 30, 30] : [30, 60, 220]));
      const added = await call("add_asset", {
        files: [{ data: photo.toString("base64"), name: "photo.png" }],
      });
      const asset = /"(asset:[0-9a-f]{64})"/.exec(added.text)?.[1];
      expect(asset).toBeDefined();
      const label = (id: string, x: number, y: number) => ({
        id,
        type: "text",
        width: 700,
        position: { x, y },
        props: { content: "Label crossed by a line" },
      });
      const result = await call("upsert_slide", {
        slide: {
          id: "crossing",
          layout: { mode: "absolute" },
          children: [
            label("crossed", 100, 100),
            // 6 px, straight through the middle of its letters.
            {
              id: "through",
              type: "line",
              width: 900,
              height: 24,
              position: { x: 50, y: 108 },
              props: { width: 6 },
            },
            label("called", 1000, 300),
            // A callout from the left that stops just before its label.
            {
              id: "callout",
              type: "line",
              width: 300,
              height: 24,
              position: { x: 694, y: 308 },
              props: { width: 3 },
            },
            // A photo with a scrim fading into the slide's color over its bottom.
            {
              id: "photo",
              type: "image",
              width: 800,
              height: 450,
              position: { x: 100, y: 500 },
              props: { asset, alt: "Red and blue halves" },
            },
            {
              id: "scrim",
              type: "shape",
              width: 800,
              height: 200,
              position: { x: 100, y: 750 },
              props: {
                shape: "rect",
                fill: {
                  type: "linear-gradient",
                  stops: [
                    { offset: 0, color: "$color.background/0" },
                    { offset: 1, color: "$color.background" },
                  ],
                },
              },
            },
          ],
        },
      });
      expect(result.text).toMatch(
        /line-crosses-text · slide crossing · through, crossed: line "through" is drawn through the letters of text "crossed"/,
      );
      expect(result.text).not.toMatch(/line-crosses-text · slide crossing · callout/);
      expect(result.text).not.toMatch(/invisible-graphic · slide crossing · scrim/);
    },
  );

  it.skipIf(!visual)(
    "measures a slide of 200 small drawings in reasonable time (review, round 6)",
    async () => {
      // Every graphic is probed for what's behind it: on a busy slide that must stay cheap.
      const kinds = ["rect", "ellipse", "star", "triangle"];
      const drawings = (slide: string, count: number) =>
        Array.from({ length: count }, (_, i) => {
          const at = { x: 40 + (i % 20) * 90, y: 40 + Math.floor(i / 20) * 100 };
          if (i % 5 === 4) {
            return {
              id: `${slide}-g${i}`,
              type: "line",
              width: 70,
              height: 24,
              position: at,
              props: { color: "$color.primary", width: 3 },
            };
          }
          return {
            id: `${slide}-g${i}`,
            type: "shape",
            width: 60,
            height: 60,
            position: at,
            props: {
              shape: kinds[i % kinds.length],
              fill: i % 2 ? "$color.primary" : "$color.accent",
            },
          };
        });
      const timed = async (id: string, count: number) => {
        const start = performance.now();
        const result = await call("upsert_slide", {
          slide: { id, layout: { mode: "absolute" }, children: drawings(id, count) },
        });
        expect(result.isError, result.text).toBe(false);
        return performance.now() - start;
      };
      await timed("busy-warmup", 10);
      const small = await timed("busy-small", 10);
      const busy = await timed("busy", 200);
      console.log(
        `measure: 10 drawings ${small.toFixed(0)} ms, 200 drawings ${busy.toFixed(0)} ms`,
      );
      // Without the per-measure caches it took ~860 ms here (~100 ms with them, ~80 ms
      // with no probes at all); the budget leaves CI room but catches that again.
      expect(busy).toBeLessThan(Math.max(500, small * 10));
    },
  );

  it.skipIf(!visual)("checks contrast for theme colors at an opacity", async () => {
    // "$color.x/NN" renders as color-mix(), which Chromium reports as color(srgb …): text,
    // fills and gradient stops must all still be measured.
    const veil = {
      type: "linear-gradient",
      stops: [0, 1].map((offset) => ({ offset, color: "$color.text/90" })),
    };
    const result = await call("upsert_slide", {
      slide: {
        id: "glass",
        layout: { mode: "stack", gap: "$space.md" },
        children: [
          { id: "whisper", type: "text", props: { content: "Whisper", color: "$color.text/15" } },
          { id: "speak", type: "text", props: { content: "Speak", color: "$color.text/90" } },
          {
            id: "tint",
            layout: { mode: "stack", padding: "$space.sm" },
            style: { fill: "$color.primary/15" },
            children: [{ id: "tint-label", type: "text", props: { content: "On a tint" } }],
          },
          {
            id: "veil",
            layout: { mode: "stack", padding: "$space.sm" },
            style: { fill: veil },
            children: [{ id: "veil-label", type: "text", props: { content: "Lost in the veil" } }],
          },
          {
            // Angular (conic) gradients are measured like the others (D66).
            id: "wheel",
            layout: { mode: "stack", padding: "$space.sm" },
            style: { fill: { ...veil, type: "conic-gradient", angle: 30 } },
            children: [
              { id: "wheel-label", type: "text", props: { content: "Lost in the wheel" } },
            ],
          },
        ],
      },
    });
    expect(result.text).toMatch(/low-contrast · slide glass · whisper/);
    expect(result.text).toMatch(/low-contrast · slide glass · veil-label/);
    expect(result.text).toMatch(/low-contrast · slide glass · wheel-label/);
    expect(result.text).not.toMatch(/low-contrast · slide glass · (speak|tint-label)/);
    expect(result.text).not.toMatch(/unknown-token/);
  });

  it.skipIf(!visual)("measures a gradient's contrast where the text sits on it", async () => {
    // Light text on a card fading from the light text color (top) to transparent, over the
    // dark Midnight background (agent report B4): at the top it's unreadable, at the bottom
    // it's fine. Lint used to judge both by the worst stop anywhere.
    const fade = {
      type: "linear-gradient",
      stops: [
        { offset: 0, color: "$color.text" },
        { offset: 1, color: "$color.text/0" },
      ],
    };
    const result = await call("upsert_slide", {
      slide: {
        id: "faded",
        children: [
          {
            id: "fade-card",
            width: 900,
            height: 600,
            layout: { mode: "stack", justify: "space-between", padding: "$space.md" },
            style: { fill: fade },
            children: [
              { id: "fade-top", type: "text", props: { content: "Lost on the light end" } },
              { id: "fade-bottom", type: "text", props: { content: "Clear on the faded end" } },
            ],
          },
        ],
      },
    });
    expect(result.text).toMatch(/low-contrast · slide faded · fade-top/);
    // The fix talks about the gradient, not tokens the text already uses.
    expect(result.text).toMatch(/fade-top: .*Fix: A gradient behind it is too close/);
    expect(result.text).not.toMatch(/low-contrast · slide faded · fade-bottom/);
    await call("apply_ops", { ops: [{ op: "slide.remove", id: "faded" }] });
  });

  it.skipIf(!visual)("draws a translucent slide background over the theme, not white", async () => {
    // A glow fading into the dark Midnight background: light text stays readable. It was
    // drawn over the white page under the slide (1.06:1, agent report B2).
    const result = await call("upsert_slide", {
      slide: {
        id: "halo",
        background: {
          type: "radial-gradient",
          center: { x: 0.28, y: 0.42 },
          stops: [
            { offset: 0, color: "$color.primary/55" },
            { offset: 0.45, color: "$color.primary/15" },
            { offset: 1, color: "$color.background" },
          ],
        },
        children: [
          {
            id: "halo-text",
            type: "text",
            props: { content: "Glowing, not white", style: "$text.h1" },
          },
        ],
      },
    });
    expect(result.isError).toBe(false);
    expect(result.text).not.toMatch(/low-contrast · slide halo/);
    await call("apply_ops", { ops: [{ op: "slide.remove", id: "halo" }] });
  });

  it.skipIf(!visual)("wrapped text in any alignment never reads as overflowing", async () => {
    // Regression: the space at each soft wrap hangs past the line end; it isn't content.
    const lines = [
      "Coffee carts burn diesel, make noise and can't park where the customers actually are.",
      "Silent, zero-emission and allowed in parks, campuses and indoor events across the city.",
      "We roast, brew and serve specialty coffee from a cart powered entirely by rooftop solar.",
    ];
    const children = (["left", "center", "right"] as const).flatMap((align, i) =>
      [380, 460, 540].map((width, j) => ({
        id: `wrap-${align}-${width}`,
        type: "text",
        width,
        props: { content: lines[(i + j) % 3], align, style: "$text.body" },
      })),
    );
    const result = await call("upsert_slide", {
      slide: {
        id: "wrapping",
        layout: { mode: "grid", columns: 3, gap: "$space.sm", padding: "$space.md" },
        children,
      },
    });
    expect(result.text).not.toMatch(/overflow ·/);
    // Real overflow is still caught: wrapped lines in a box too short for them.
    // (Long words never spill sideways: text uses overflow-wrap: break-word.)
    const tight = await call("apply_ops", {
      label: "Squeeze",
      ops: [{ op: "node.update", id: "wrap-left-380", set: { height: 40 } }],
    });
    expect(tight.text).toMatch(/overflow · slide wrapping · wrap-left-380: .*too tall/);
  });

  it.skipIf(!visual)("free layers hanging past their frame aren't overflow", async () => {
    // From an agent run: a rotated sticker 12px past a CTA's corner read as "children are
    // 23px too tall", with no way to say it was intended.
    const result = await call("upsert_slide", {
      slide: {
        id: "hanging",
        layout: { mode: "stack", align: "center", justify: "center" },
        children: [
          {
            id: "h-cta",
            width: 600,
            layout: { mode: "stack", padding: 16 },
            style: { fill: "$color.surface" },
            children: [
              { id: "h-cta-text", type: "text", props: { content: "Start free today" } },
              {
                id: "h-sticker",
                type: "text",
                width: "hug",
                rotation: -8,
                positioning: "free",
                position: { x: -12, y: -12 },
                props: { content: "Save 20%" },
              },
            ],
          },
        ],
      },
    });
    expect(result.text).not.toMatch(/overflow ·/);
    // The frame's own flow content is still checked: text starting 16px down sticks out of
    // a 40px box.
    const tight = await call("apply_ops", {
      label: "Squeeze",
      ops: [{ op: "node.update", id: "h-cta", set: { height: 40 } }],
    });
    // (Reported on the innermost box that spills: the squeezed text.)
    expect(tight.text).toMatch(/overflow · slide hanging · h-cta(-text)?: /);
    // And a free layer that leaves the slide is still flagged.
    const off = await call("apply_ops", {
      label: "Off",
      ops: [{ op: "node.update", id: "h-sticker", set: { position: { x: -800, y: -12 } } }],
    });
    expect(off.text).toMatch(/off-canvas · slide hanging · h-sticker/);
  });

  it("refuses requests from other sites (DNS rebinding, cross-site requests, WebSocket hijacking)", async () => {
    const host = new URL(app.url).host;
    expect(await rawStatus(`${app.url}/api/health`, { host })).toBe(200);
    expect(await rawStatus(`${app.url}/api/health`, { host: "evil.example:80" })).toBe(403);
    expect(await rawStatus(`${app.url}/mcp`, { host, origin: "https://evil.example" })).toBe(403);
    expect(
      await rawStatus(`${app.url}/ws`, { host, origin: "https://evil.example" }, true),
    ).not.toBe(101);
    expect(await rawStatus(`${app.url}/ws`, { host, origin: app.url }, true)).toBe(101);
    const traversal = await fetch(`${app.url}/..%2f..%2fpackage.json`);
    expect(traversal.status).toBe(400);
  });

  it("imports uploaded files over HTTP, refusing cross-site, junk and oversized uploads", async () => {
    const deckId = workspace.activeDeckId ?? "";
    const url = `${app.url}/api/decks/${deckId}/assets`;
    const gif = Uint8Array.from([...new TextEncoder().encode("GIF89a"), 4, 0, 2, 0, 0, 0]);
    const upload = (body: Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}) =>
      fetch(url, {
        method: "POST",
        body,
        headers: { "x-veloce-upload": "1", "x-veloce-filename": "dot%20%E2%9C%93.gif", ...headers },
      });

    const ok = await upload(gif);
    expect(ok.status).toBe(201);
    const { id, info } = (await ok.json()) as { id: string; info: Record<string, unknown> };
    expect(info).toEqual({ mime: "image/gif", bytes: 12, name: "dot ✓.gif", width: 4, height: 2 });
    expect(id).toMatch(/^[0-9a-f]{64}$/);

    // Cross-site pages are refused twice over: by Origin, and by the custom header they can't send.
    expect((await upload(gif, { origin: "https://evil.example" })).status).toBe(403);
    const noHeader = await fetch(url, { method: "POST", body: gif });
    expect(noHeader.status).toBe(403);
    expect(((await noHeader.json()) as { error: string }).error).toMatch(/x-veloce-upload/);
    // Junk is refused with what's accepted; nothing is stored.
    const junk = await upload(new TextEncoder().encode("<html>hi</html>"));
    expect(junk.status).toBe(415);
    expect(((await junk.json()) as { error: string }).error).toMatch(/PNG, JPEG/);
    expect(
      (
        await fetch(`${app.url}/api/decks/nope/assets`, {
          method: "POST",
          headers: { "x-veloce-upload": "1" },
          body: gif,
        })
      ).status,
    ).toBe(404);
    // Oversized: refused from the declared length, before reading the body.
    const status = await new Promise<number>((resolve, reject) => {
      const u = new URL(url);
      const req = request(
        {
          method: "POST",
          host: u.hostname,
          port: u.port,
          path: u.pathname,
          headers: { "x-veloce-upload": "1", "content-length": String(60 * 1024 ** 2) },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on("error", reject);
      req.flushHeaders();
    });
    expect(status).toBe(413);
  });

  it("undo only reverts the agent's own work, and everything survives a restart", async () => {
    const before = (await workspace.get(workspace.activeDeckId ?? "")).deck;
    await call("upsert_slide", {
      slide: { id: "oops", children: [{ type: "text", props: { content: "Mistake" } }] },
    });
    expect((await call("undo_agent_changes")).text).toMatch(/Undid 1 step/);
    const after = (await workspace.get(workspace.activeDeckId ?? "")).deck;
    expect(after.slides.map((s) => s.id)).toEqual(before.slides.map((s) => s.id));

    await stop();
    await start();
    const summary = await call("get_deck_summary");
    expect(summary.text).toMatch(/^Deck "Solar Coffee Cart" .* theme Midnight/);
    const reloaded: Deck = (await workspace.get(workspace.activeDeckId ?? "")).deck;
    expect(reloaded).toEqual(after);
  });
});
