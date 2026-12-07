# Veloce Decision Log

Why things are the way they are. Add new decisions at the bottom; if one is reversed, mark it
**Superseded** and link the new entry. Don't re-argue a decision here without new information.

---

### D1 — The server owns the document (2026-11-18)

Browser tabs and AI agents are both clients of a doc-server. **Why:** a browser-owned store means the
AI can't work without an open tab, two tabs conflict, and screenshots depend on the user's window.
Server ownership enables headless AI generation, persistence, and live human + AI co-editing.

### D2 — Pure TypeScript `core` shared everywhere (2026-11-18)

Schema, ops, undo and lint rules live in a package with no DOM/React dependency. **Why:** the same
logic runs in the editor, doc-server, MCP and tests, so behavior never drifts.

### D3 — Auto-layout frames, not absolute X/Y everywhere (2026-11-18)

Layout (flexbox-like frames) is stored in the document; absolute positioning is one frame mode.
**Why:** LLMs describe structure well but do pixel math badly; a one-off "layout tool" that computes
X/Y breaks as soon as content changes. Stored layout reflows automatically for humans and the AI.

### D4 — Invertible ops + transactions with origin (2026-11-18)

**Why:** human and AI edit concurrently, which is a multiplayer problem. Undo must be per origin
(Ctrl+Z never undoes the agent), and "undo what the AI just did" must be one step. A server op log
is simpler than CRDTs for a local-first app; Yjs stays an option if cloud collaboration arrives.

### D5 — Plugins by capability, one shared clock (2026-11-18)

Plugins add element types, effects, transitions, themes and importers/exporters, not alternative
tween engines. **Why:** GSAP/anime.js/Framer Motion overlap ~90%; several engines confuse the AI,
fight over the timeline and break seeking/export. Animations are stored as intent (`fadeUp 400ms`),
and GSAP is just the default driver behind an `AnimationDriver` interface. (The driver is
Motion since D100; since D105 the timeline is our own, in core, and libraries only draw.)
Kept: Lottie and Rive (they play designer-made assets, a different job), Three.js, charts, code, math.
Dropped: anime.js. Optional: Matter.js only with deterministic stepping or pre-baking.

### D6 — One Zod schema generates UI, MCP input, validation and docs (2026-11-18)

**Why:** plugins written once work for humans and AI automatically; docs can't drift from code.

### D7 — Built-in elements use the public plugin API (2026-11-18)

**Why:** guarantees the plugin API is good enough for third parties.

### D8 — Electron for desktop (2026-11-18)

**Why over Tauri:** Tauri uses each OS's own webview (WebKitGTK on Linux), which gives inconsistent WebGL and text
rendering, a problem for a Three.js-heavy app that needs exact text measurement. Electron ships the
same Chromium everywhere, and `printToPDF`/`capturePage` give export and AI screenshots that match
on-screen rendering. Trade-off: bigger install (~120MB). Build web-first; Electron is a thin shell.

### D9 — MCP runs in-process with the doc-server over Streamable HTTP (2026-11-18)

**Why:** no extra hop or state copy; works from the Electron main process or a standalone Node
server. A stdio shim is added later for clients that only support stdio.

### D10 — Own file format: `.veloce` (zip container) (2026-11-18, extension confirmed)

`manifest.json`, `document.json`, `theme.json`, `plugins.lock.json`, content-hashed `assets/`,
`fallbacks/`, `preview.png`. MIME: `application/vnd.veloce+zip`. **Why:** independent of PowerPoint
(PPTX is just an import/export plugin); a single shareable file; versioned with migrations so
old decks always open. Avoid `.vce` (exam simulator) and `.vlc` (looks like VLC).

### D11 — Security posture for a public product (2026-11-18)

Built-in plugins run in the main page; community plugins and AI-written custom code run in sandboxed
iframes with a message-passing API. Electron: `contextIsolation`, `sandbox`, no `nodeIntegration`.
**Why:** shared decks/plugins running arbitrary code would mean XSS, and with Electron, file system access.

### D12 — Agent quality: lint first, screenshot second (2026-11-18)

**Why:** structured lint (overflow, overlap, contrast) is cheap and precise; screenshots are
token-heavy and LLMs misread them. Screenshots are the final visual check.

### D13 — AI knowledge in layers (2026-11-18)

Tool descriptions (always loaded) → MCP `instructions` + `get_docs(topic)` (the fallback that works with any
agent) → Claude skill (workflow + design taste) → docs site/`llms.txt`. Reference docs are generated from schemas.

### D14 — Veloce is FOSS; GSAP default, Motion as fallback driver (2026-11-18)

**Superseded by D100** (Motion is the only bundled driver; GSAP isn't shipped).

Veloce is free and open-source. GSAP stays the default `AnimationDriver` (most battle-tested timelines);
**Motion** (motion.dev, MIT, formerly Framer Motion, vanilla JS API, Web Animations API based, seekable)
is the fallback driver. **Why:** GSAP is free but its license is not OSI-approved, which may conflict with
a GPL project license or distro packaging. Decks store animation _intent_, so switching drivers never
touches files. Final default depends on the project license (open question in ROADMAP).

### D15 — Apache-2.0 license (2026-11-18)

**Why:** permissive (friendly to plugin authors and companies building on Veloce) with an explicit
patent grant that MIT lacks. Compatible with GSAP's no-charge license being a non-OSI dependency
(moot since D100: GSAP isn't shipped).

### D16 — Tooling: TypeScript 7, Vitest, Biome, source export condition (2026-11-18)

- **TypeScript 7** (native compiler) with `tsc -b` project references. Each package declares its runtime
  via `lib`/`types`: `core` and `format` get neither DOM nor Node, so purity is compiler-enforced.
- **Biome** instead of ESLint + Prettier: one fast tool for lint + format + import sorting.
  ⚠️ `biome migrate` once rewrote `recommended: true` to `preset: "none"` (all rules off). Keep
  `"preset": "recommended"`.
- **`@veloce/source` export condition:** packages export `./src/index.ts` under it; Vitest and
  `tsconfig.tests.json` use it so tests run without building. `default`/`types` point at `dist/`.
- **Test files** are excluded from package builds and type-checked by `tsconfig.tests.json`
  (`pnpm typecheck` runs both).
- **Architecture guard:** `scripts/architecture.test.ts` holds the allowed dependency graph.
- **Supply-chain:** pnpm's minimum-release-age policy stays on. Don't add `minimumReleaseAgeExclude`
  entries. If a just-published version is blocked, pin the previous release instead.

### D17: Caller-chosen IDs in one namespace per deck (2026-11-18)

IDs are any 1–64 char `[A-Za-z0-9_-]` string, unique across all slides **and** nodes of a deck.
Builders generate prefixed IDs (`sl_…`, `nd_…`); agents may pick readable ones (`"title"`).
**Why:** an agent can insert a node and reference it later in the same batch without a round
trip, and an ID always means exactly one thing (errors can say "that's a slide, not a node").

### D18: "Absent means default" + JSON Merge Patch for updates (2026-11-18)

Optional fields are omitted rather than stored with default values, and documents never contain
`null`. Updates use RFC 7386 merge patch (`null` deletes). Extension: if a patch changes a tagged
object's variant (layout `mode`, paint `type` with core-known values), the object is replaced, not
merged. Keys `__proto__`/`constructor`/`prototype` are dropped. **Why:** compact JSON is cheaper
for agents to read, merge patch is a standard agents already know, and the discriminator rule
lets `{ layout: { mode: "grid", columns: 3 } }` work in one call. Extended by D52 (the shape
rule for untagged unions like `padding`).

### D19: Undo applies inverse ops as a new change (2026-11-18)

Each origin has its own undo/redo stacks of inverse ops. Undo applies them on top of the current
deck. If another participant's later edit makes that impossible, the undo fails with a readable
reason and the entry is dropped (no history rewriting, no OT/CRDT). Inverse updates only revert the
fields that changed. **Why:** simplest model that's correct for human + agent co-editing on a
server-owned document; per-field inverses keep others' edits to the same node intact.

### D20: Content-addressed assets, referenced as `"asset:<sha256>"` (2026-11-18)

Asset ID = SHA-256 of the bytes. Anything referencing an asset uses the `asset:` prefix, so core
finds references inside plugin props without knowing plugin schemas (used for "can't remove an asset
in use" and file validation). No remote URLs in documents. **Why:** dedupe, integrity checks, and
self-contained decks that work offline and never contact third-party servers when opened.

### D21: Treat every .veloce file as hostile (2026-11-18)

The reader blocks unsafe paths, caps entry count / per-entry / total size (checked against both the
zip's declared sizes and the actual bytes), ignores unknown entries, re-hashes every asset, migrates,
then fully validates. The writer refuses anything it couldn't read back. **Why:** a FOSS app opens
files from strangers; zip bombs, path traversal and corrupted assets must fail safely and clearly.

### D22: Plugin contract details (2026-11-18)

- The renderer owns the container element; plugins only add children (checked by the kit).
- `seek(time)` takes **seconds** on the slide timeline. `dispose()` must be idempotent.
- `renderStatic()` is optional: DOM/canvas capture covers most elements.
- Third-party element types are namespaced (`acme.sparkles`); bare names are for `veloce.*` plugins.
- Plugins import `z` from `@veloce/plugin-api` so the app shares one zod instance.
- Schemas must convert to JSON Schema (kit checks it): use regex strings, not `z.custom`.

**Why:** clear ownership prevents renderer/plugin fights; namespacing prevents collisions; the
conformance kit turns "don't leak" from advice into an automatic check.

### D23: Zero-dependency crypto via Web Crypto (2026-11-18)

IDs (`getRandomValues`, unbiased) and SHA-256 (`crypto.subtle`) use `globalThis.crypto`, typed
locally so `core` stays free of DOM/Node typings. **Why:** fewer dependencies = smaller
supply-chain surface; Web Crypto is available in Node 22 and every browser.

### D24: Tests always run against source (2026-11-18)

Vitest resolves the `@veloce/source` export condition in both browser-like (`resolve.conditions`)
and Node (`ssr.resolve.conditions`) environments. **Why:** found in Phase 1. With only the first
set, cross-package tests in Node silently used stale `dist/` builds. `pnpm test` must pass with
no `dist/` folders at all.

### D25: Sync protocol lives in `core` (2026-11-18)

Messages (`open`, `transaction`, `undo`, `redo` / `welcome`, `decks`, `snapshot`, `change`,
`result`, `error`) are Zod schemas in `core/sync.ts`. Clients replay a `change` with the same pure
`applyChange` the server used and ask for a fresh snapshot on any version gap. The server always
stamps the origin (a client-sent `origin` key is rejected). Transactions apply against the latest
version, never rejected as "stale": ops address nodes by ID, so they compose, and an invalid op
fails with a reason. **Why:** one definition shared by the editor, the server, tests and later
Electron; replaying ops keeps unchanged slides identical by reference, so the renderer skips them;
server-stamped origins make per-origin undo trustworthy.

### D26: `@veloce/builtins` package (2026-11-18)

`createBuiltinRegistry()` registers text, shape and image for every app (editor, render page,
server, desktop). **Why:** one list of built-ins instead of four copies drifting apart.

### D27: Rendering is a contract in `doc-server` (2026-11-18)

`RenderService { measure, screenshot, close }` is defined in `doc-server`; Playwright lives only in
`apps/server` (Electron will use a hidden window). `CachedRenderService` caches measurements in
WeakMaps keyed by slide, theme and stage objects. **Why:** keeps `doc-server` and `mcp` testable
without a browser (fakes in tests). Structural sharing makes identity a free cache key: an
unchanged slide is never re-measured, and entries disappear with the old document.

### D28: One shared active deck (2026-11-18)

The workspace (a folder of `.veloce` files) has one active deck that the editor and all agents
share. Agents switch it with `open_deck`/`create_deck`, and editor tabs follow. **Why:** the
product is "watch the AI build it". If agents and users could point at different decks, users
would miss the work. Per-session decks can come later if needed.
**Partly superseded by D68:** each agent session now keeps its own target deck; the editor
still follows agents when they create or open one.

### D29: MCP via the SDK's low-level `Server` (2026-11-18)

We use the low-level `Server` with our own ListTools/CallTool handlers instead of `McpServer`.
Tool input schemas come from `z.toJSONSchema(…, { io: "input", reused: "ref" })`. `apply_ops`
advertises a compact schema but validates strictly. There is one `Server` per HTTP session, capped
at 64 sessions (least recently used is evicted). **Why:** `McpServer` wants its own zod schema
shapes; we already have exact schemas and need control over their size. `reused: "ref"` shrank
`upsert_slide` from 19.8 KB to 7.5 KB, and a test keeps the budget.

### D30: Write tools return lint results (2026-11-18)

`upsert_slide` and `apply_ops` lint the slides they changed (with real measurements when a
renderer is available) and append the issues to the result. **Why:** agents rarely call `lint`
on their own; the feedback arrives at the moment they can fix it, at no extra round trip.

### D31: Lint additions (2026-11-18)

- `unknown-token` (error): a well-formed but undefined token such as `$text.h11`. The schema checks
  only the format; the theme can change later. Suggestions match on the token name.
- `small-text` (< 20px on a 1920-wide stage).
- Overflow is measured geometrically: content rects against the element box. Vertical extents come
  from block boxes only, because text ranges include the font's full ascent and descent and read
  as overflow at line-height < 1.2.
- `overflow: clip` frames skip the check.

**Why:** found while testing with real Chromium. `scrollHeight` misses content overflowing at the
top, and text-range heights caused false positives on every heading.

### D32: Pinned Playwright, bundled fonts (2026-11-18)

- `playwright-core` is pinned to 1.64.1 (Apache-2.0) to match the cached
  `chromium-headless-shell` build. Upgrade both together.
- Inter and JetBrains Mono (OFL-1.1, `@fontsource-variable`) are registered with `FontFace` under
  the exact family names the themes use.
- The render page waits for fonts before measuring.

**Why:** measurements and screenshots must be identical on every machine. A system fallback font
changes line breaks and therefore lint results.

### D33: 13 MCP tools (2026-11-18)

The ~10 planned tools plus `create_deck`, `list_decks` and `open_deck`. There is no
`list_themes`: the `set_theme` error and `get_docs("theme")` list the themes. **Why:** an agent
must be able to start from an empty workspace without the user's help.

### D34: Local server security (2026-11-18)

- The server binds to loopback by default.
- The `Host` header must name this server (DNS rebinding).
- Requests carrying an `Origin` must come from the server's own pages (cross-site requests and
  WebSocket hijacking). Extra origins are allowed with `--allow-origin`.
- Pages are served with a strict CSP.
- Assets are served with `sandbox` CSP and `nosniff`.
- The render page may only load from this server.

All of this is covered by `tests/integration/phase2.test.ts`.

**Why:** any website the user visits can reach `localhost`. The server can write files and has no
login, so these checks are its only protection.

### D35: Renderer lifecycle and sizing (2026-11-18)

- On a slide switch, removed nodes are disposed **before** new ones mount. Plugin errors are
  isolated behind a placeholder.
- An absent size resolves as `node.width ?? plugin.defaultSize ?? "auto"`. `"auto"` fits content
  on the main axis and follows the parent's `align` on the cross axis.

**Why:** browsers cap WebGL contexts (~16), so a disposed-after-mount swap can fail on heavy
slides. `"auto"` gives agents the layout they expect when they omit sizes.

### D36: Built-in themes keep agent-facing pairs readable (2026-11-18)

A test checks every built-in theme:

- `primary` and `muted` reach ≥ 4.5:1 on both `background` and `surface`.
- `on-primary` reaches ≥ 4.5:1 on `primary`.
- `text` reaches ≥ 7:1 on `background`.

Midnight's primary changed to `#8b6dff`, with dark `on-primary`.

**Why:** the first scripted agent run hit `low-contrast` with nothing but theme tokens. If the
obvious tokens fail lint, agents waste turns fixing problems the theme created.

### D37: Fixes from the first real-agent transcript (2026-11-18)

Claude Code built a 5-slide deck and reported five hiccups. Each one now has a regression test.

1. **The agent reads the real palette.** Before any deck exists, `get_docs("theme")` used to
   describe Light as if it were current. It now lists every built-in theme's palette, and
   `create_deck`/`set_theme` results include the active palette. **Why:** the agent assumed
   `on-primary` was white, which it isn't in Midnight.
2. **Contrast is checked over gradients.** The check samples the stops and three points between
   each pair, and the worst background wins. Images are still skipped. **Why:** a gradient that
   darkens under dark text passed lint, and only a preview caught it.
3. **`"hug"` follows the parent's `align`.** Only `stretch` falls back to `start`.
   **Why:** a hug-sized button stayed left-aligned in a centered column; this was a renderer bug.
4. **`upsert_slide` protects other people's work.** It refuses to replace a slide that another
   origin (usually the user) edited last, unless the agent passes `overwrite: true`. Replacing a
   slide keeps the root frame's ID, and the tool description points to `apply_ops` for fixes.
   **Why:** golden rule 1. A whole-slide rebuild would silently discard the human's edits.
   Last-editor tracking is per session: `OpenDeck.lastEditor`, derived from slide identity.
5. **New `empty-space` rule (info).** It fires when more than 40% of the slide height is empty
   above or below all elements. **Why:** agents that skip previews can't see unbalanced slides.
   The rule only measures elements, because fill frames span the slide anyway.

### D38: Hardening from the second agent transcript (2026-11-18)

1. **Agents may only rebuild slides their own MCP session created.** `upsert_slide` refuses to
   replace any other slide (the user's, an earlier session's, another agent's, or anything that
   existed before a server restart) unless the agent passes `overwrite: true`. This tightens
   D37 #4. The ownership set lives in `AgentSession`, one per MCP connection, so it starts empty
   after a restart. The instructions also tell agents to `create_deck` for a new presentation
   instead of reworking the user's deck. **Why:** D37's last-editor check is in memory, and
   every Claude Code session shares the origin `agent:claude-code`. After a restart, a new
   session could silently replace the user's slides, and the undo history would be gone.
2. **Text is measured word by word horizontally.** Whitespace never counts as content.
   **Why:** at a soft wrap the line's trailing space hangs past the box, which produced false
   3–9px "too wide" errors on wrapped text in every alignment. Agents were rewriting good copy to
   silence them. This extends D31.
3. **Radial gradients are `ellipse farthest-side`.** Offset 1 reaches the box sides, so a centered
   gradient ends exactly on an ellipse shape's outline. **Why:** with CSS's default
   (farthest-corner), glows were cut off with a hard edge. `closest-side` was rejected because it
   collapses to nothing when the center is on a corner. This changes how existing radial fills
   render, which is acceptable before the file format is frozen.
4. **No icon glyphs until the `icon` plugin lands (Phase 6).** The design docs tell agents not to
   use symbol characters as icons. **Why:** the bundled fonts cover text only, so symbols fall
   back to a mismatched system font. Bundling symbol fonts would be the wrong fix; icons should
   be vector elements.

### D39: Editor editing foundation (2026-11-18)

1. **No optimistic writes.** The editor sends a transaction and waits for the server's
   `result`; the next `change` repaints. **Why:** the server owns the document (golden rule 2)
   and a localhost round trip is about 1 ms, so optimistic state would buy nothing and add a
   reconciliation layer. Interactions (later: drag, resize) preview locally and commit one
   transaction at the end.
2. **Figma-style selection.** A click picks the top-level layer under the pointer; once inside a
   frame, clicks pick that frame's children. Double-click drills in, Esc selects the parents,
   Enter the first child, Ctrl+A the siblings. Locked layers pass clicks to their container.
   **Why:** auto-layout decks are deeply nested, so "innermost wins" would make frames almost
   impossible to select. The rules live in `model/selection.ts`, free of DOM, and are tested.
3. **The inspector reads the plugin's schema through JSON Schema**
   (`z.toJSONSchema(…, {io: "input"})`) and maps it to a small set of field kinds (enum,
   boolean, number, token, color, paint, length, text, rich text, read-only). **Why:** golden
   rule 5. Third-party plugins get a working inspector for free, and JSON Schema is a stable
   surface, unlike Zod's internals. Fields commit on Enter or blur and revert on Esc;
   `null` resets to the default.
4. **Undo toasts instead of confirmation dialogs** for destructive actions. **Why:** every edit
   is one undoable transaction, so a dialog only slows people down.
5. **Accessibility rules** from the ui-ux-pro-max skill's checklist (used as read-only guidance):
   visible labels and focus, SVG icons, 150–300 ms transitions, reduced motion, and a
   non-drag path for every drag (WCAG 2.5.7; Alt+↑/↓ reorders layers and slides).
   **Rejected from the skill:** its suggested palette, IBM Plex fonts and landing-page patterns.
   **Why:** they don't fit a dark, content-first editor whose chrome must stay quieter than
   the slide.
6. **`lucide-react` 1.67.0** for icons (ISC license; pinned past the minimum release age).
   **Why:** tree-shakable SVG icons with a consistent stroke, and a permissive license.

### D40: Custom dropdowns and quiet scrollbars (2026-11-18)

1. **A hand-rolled `Select` replaces every native `<select>`** (`components/Select.tsx`). It
   follows the WAI-ARIA "select-only combobox" pattern: focus stays on the trigger,
   `aria-activedescendant` marks the highlighted option, and the keyboard matches a native
   select. The keyboard logic is pure and tested (`model/listbox.ts`). **Why:** the native
   popup is drawn by the OS, so it can't follow the theme and looked dated. A library (Radix,
   MIT) would also work, but it adds about a dozen packages for one control.
   **Not used:** `appearance: base-select`. It is Chromium-only, so the editor would look
   different in other browsers during development.
2. **While open, the popup follows its trigger when a panel scrolls**, and it closes once the
   trigger is out of sight. **Why:** closing on any scroll fought inertial touchpad scrolling,
   whose late scroll events closed the popup right after it opened (seen in a browser test).
3. **Scrollbars have no track and no arrow buttons; the thumb is a slim pill** that brightens
   while the pointer is over the panel. Chromium (Electron) is styled with `::-webkit-scrollbar`.
   The standard `scrollbar-width`/`scrollbar-color` properties go only to engines without it.
   **Why:** Chromium ignores the webkit rules once the standard properties are set, and the
   standard ones can't hide the arrow buttons.

### D41: Scrubbable numbers, live previews, tooltips and switches (2026-11-18)

1. **Live previews are local** (`preview.ts`). While a number is scrubbed or nudged, its ops
   are applied to a copy of the deck that only this tab's canvas renders; one transaction is
   sent when the gesture ends (pointer up, key up, blur). **Why:** D39's "preview locally,
   commit once": a drag stays one undo step and one message, and other clients never see
   half-finished values. The preview is dropped when the transaction resolves; the server
   sends `change` before `result`, so the value never flashes back.
2. **The inspector reads the committed deck, never the preview**; fields show their in-flight
   value themselves. **Why:** a field compares against its committed value to decide whether
   anything changed and what Esc restores. Comparing against the preview would discard every
   scrub.
3. **Scrub feel:** one step per pixel, Shift 10×, Alt 1/10, a 3 px threshold so a label
   click still focuses the field, clamping without a dead zone, and Esc to cancel. ↑/↓ nudge
   with the same modifiers. Rounding applies to the change, not the value, so set precision
   survives (60.5 → 61.5). The math is pure and tested (`model/scrub.ts`).
4. **An unset number scrubs from what you see.** The order is the schema's `default`, then
   the rendered CSS property of the same name (`fontSize` → `font-size`) if it fits the
   field's bounds, then the minimum. **Why:** text sizes come from style tokens, so starting
   from 0 would jump. Reading by CSS name keeps the editor free of plugin-specific code.
   `exclusiveMinimum` (`.positive()`) now maps to a minimum just above the bound.
5. **One global tooltip layer** (`data-tip`, `data-keys`) replaces `title`. It has a 500 ms
   delay, instant neighbours, shows on keyboard focus, is dismissible and hoverable
   (WCAG 1.4.13), and shows platform shortcut chips. **Why:** native tooltips are slow,
   unstyled and mouse-only. One document listener is cheaper than a wrapper per button.
6. **Switches are real checkboxes** (`role="switch"`) drawn with background gradients, which
   work in every engine. Textareas grow with `field-sizing: content`; engines without it keep
   a resize grip.
7. **`tests/integration/phase3-editor.test.ts`** drives these controls in real Chromium and
   counts the transactions the server receives.

### D42: Infinite scrubbing with pointer lock (2026-11-18)

1. **A scrub that reaches the window's left or right edge locks the pointer** (Pointer Lock
   API). Movement keeps arriving past the edge, and a virtual cursor wraps around the window
   (`components/virtual-cursor.ts`), Blender style. On release the lock is dropped and the
   real cursor reappears where it froze. **Why:** a page can't move the OS cursor, as Blender
   does. Pointer lock is the standard web equivalent and works in Electron.
2. **The lock is only requested at the edge (16 px zone), not when a scrub starts.** Short
   scrubs (most of them) never lock. **Why:** in a browser tab, Chrome shows a "Press Esc
   to show your cursor" notice whenever the lock engages, and the page can't hide it. Users
   found it annoying on every scrub; now it only appears when a scrub really goes past the
   edge. A plain label click never locks. Chrome grants the lock seconds after the press
   (tested at 6 s); if it ever refuses, the fallback below applies.
3. **Robustness:**
   - "Locked" is read from `document.pointerLockElement` on every event, because it is set
     before the `pointerlockchange` event fires.
   - The first event after locking and jumps over 300 px are ignored, because Chromium
     reports a bogus jump when the lock engages.
   - Losing the lock mid-scrub (Esc in a browser, switching windows) cancels, like Esc.
   - Engaging the lock releases pointer capture, which is not treated as the end of the
     gesture.
   - Accelerated (OS) movement is used: `unadjustedMovement` isn't supported everywhere, and
     accelerated movement feels like the normal cursor.
4. **Fallback:** when the lock is refused (no API, or Chrome's cooldown right after Esc), the
   scrub works as before and stops at the screen edge.
5. **Tests:** headless Chromium emulates the lock by snapping its synthetic cursor back after
   each move (+N, then -N), so real mouse moves can't drive a locked scrub. The suite refuses
   the lock by default, which covers the fallback path. The locked tests take a real press
   and a real lock, then deliver movement events directly. They check wrapping, the
   ignored glitch events, one transaction, and the cancel on lock loss.
6. **Test stability:** after waiting for the server, tests also wait for the editor to receive
   and paint that version (`synced()`). Without that, CI once pressed Space on a switch that
   still showed the old state. `VELOCE_TEST_CPU_THROTTLE=4` runs the suite on a 4× slower
   CPU, which it passes. Past that, headless Chromium's own pointer-lock emulation stalls,
   even on a blank page (2 fps at 8×), so higher rates aren't meaningful.

### D43: Direct manipulation on the canvas without Moveable (2026-11-18)

1. **Own handles and geometry instead of Moveable.** Pure maths in `apps/editor/src/model/`
   (`geometry.ts`: anchored/rotated resizing, rotation; `snapping.ts`; `reorder.ts`: insertion
   slots and drop targets; `manipulate.ts`: the ops), a small DOM bridge
   (`components/canvas-space.ts`) and three drag objects (`components/canvas-drags.ts`).
   **Why:** Moveable drives CSS transforms on the target element, but our layers are placed
   by the layout engine (golden rule 4) and every change must be a previewed op, not a DOM
   mutation (D39, D41). Most of the work (reordering stacks, dropping into frames) is
   structural, which Moveable doesn't do. Owning ~600 lines of pure, unit-tested geometry
   beats adapting a large dependency. This supersedes "Moveable" in the stack list.
2. **What a drag does depends on the parent frame.** In a free (absolute) frame it changes
   `position`, snapping edges and centres to siblings and the frame's content box (6 screen
   px, magenta guides). In a stack or grid it reorders, live. Over another frame it drops
   into it (`node.move`; entering a free frame sets `position`, leaving one removes it). Near
   the edge of a frame that sits in a row/column means "beside it". Ctrl/Cmd keeps the layer
   in its frame; Alt turns snapping off; Shift locks the axis. **Why:** the default slide
   root is a stack, so for most decks "move" is really "reorder" (Figma's auto-layout
   behaviour, which designers already know).
3. **Drop targets and slots use the layout frozen at drag start.** **Why:** the live preview
   reflows the layout under the pointer. Hit-testing the live DOM oscillates (a hugging
   stack shrinks when its child leaves, the pointer exits it, the child comes back…).
4. **Resize keeps the opposite side fixed, also for rotated layers** (movement measured along
   the layer's own axes). Sides change one dimension (a text keeps its "hug" height),
   corners both; Shift keeps the ratio, Alt resizes around the centre. Sizes are whole
   pixels, rounded _before_ anchoring so the anchor never drifts. The rotate knob sits below
   the layer (Shift: 15° steps), so it never collides with the name tag.
5. **Same contract as scrubbing (D41):** preview locally once per frame, ONE transaction on
   release, Esc/blur cancels without a trace. Pointer capture starts only when a press
   becomes a drag. **Why:** while captured, Chrome sends click/dblclick to the capturing
   element, which broke double-click drill-in (caught by the browser test). The capture is
   on the canvas, never on a handle (handles can unmount mid-drag).
6. **Keyboard path (WCAG 2.5.7):** arrow keys move free layers by 1 px (Shift 10). Held keys
   preview, and releasing the last one commits one transaction. Stack layers reorder with
   Alt+↑/↓; sizes and rotation are in the inspector.
7. **Tests:** pure modules are unit-tested; `tests/integration/phase3-canvas.test.ts` drives
   every gesture in Chromium (one transaction each, exact stored values, undo). The browser
   suites share `tests/integration/editor-harness.ts`.

### D44: Typing on the slide with TipTap, inside the layer's own box (2026-11-19)

Double-click a text layer (or press Enter with it selected) to edit it in place.

1. **TipTap 3 (`@tiptap/core`, `@tiptap/pm`, `@tiptap/starter-kit`, pinned 3.33.1, MIT; ProseMirror
   and linkifyjs underneath, MIT)**, used through `@tiptap/core` directly (no `@tiptap/react`:
   the editor mounts imperatively into the stage). Limited to what the core rich text model
   holds: headings, quotes, code blocks, rules and hard breaks are off. A heading is a text
   _style_ here (`$text.h1`), not a node type. **Why:** ProseMirror is the proven model for
   rich text with an explicit schema. A bare `contenteditable` would have us re-implementing
   selection, marks, lists and paste normalisation.
2. **Pure mapping in `apps/editor/src/model/rich-text-doc.ts`.** Flat paragraphs tagged
   `list` + `level` become nested `bulletList > listItem > paragraph`, grouped exactly like the
   renderer groups `<ul>`/`<ol>`. Coming back, the tree is flattened, adjacent runs with the
   same marks merge, and every value is re-validated with the core schemas (links, colors,
   text style tokens). Unformatted text goes back to the plain string form. Paragraph
   alignment and text style are global attributes; color is our own mark that keeps the core
   value (a token stays a token). **Why:** pasted HTML must never produce a transaction the
   server refuses (the whole edit would be lost) or a `javascript:` link. A no-op edit must
   not change the stored form either.
3. **The editor lives inside the layer's DOM box on the stage.** It mirrors the text plugin's
   box style, and the plugin's own render stays underneath (`visibility: hidden`). **Why:**
   it inherits the stage scale, ancestor rotations, theme CSS variables and fonts for free,
   so the text doesn't move when editing starts (the browser test checks every glyph to
   within 0.5 px). The hidden render, fed by the live preview, keeps laying the slide out,
   so a hug-height box grows and its stack reflows as you type. The renderer only rewrites
   its own child and the box's inline style, so the extra child and the `data-text-editing`
   attribute survive re-renders. Limited to the built-in `text` type for now. Other plugins
   would need a plugin API hook to declare an editable rich text prop and its box style.
4. **Same contract as every gesture (D41):** typing only previews (once per frame). Ending the
   session commits ONE `node.update` of `props.content` ("Edit text …"), so a whole typing
   session is one undo step; inside it, Ctrl+Z is TipTap's own history. It ends on Esc (the
   layer stays selected), a press elsewhere on the canvas, a selection change, the layer
   being deleted (nothing is sent then), or a slide/deck switch. "Follow the AI" doesn't jump
   slides while you type.
5. **Floating toolbar** (bold, italic, underline, strike, code, bulleted/numbered list, link)
   above the layer, outside the `aria-hidden` overlay, `role="toolbar"`. Buttons keep focus in
   the editor. Links use an inline field, not `window.prompt` (Electron has none). Bare
   addresses are completed (`veloce.dev` → `https://…`, `a@b.co` → `mailto:`) and other
   schemes are refused. Text color and per-paragraph style/alignment round-trip; their
   toolbar controls came later (D61).
6. **TipTap is a lazy chunk** (~122 KB gzip). It's prefetched as soon as a text layer is
   selected, so the main bundle grew only ~4 KB. **Why:** most sessions never type on the
   slide, and startup matters more than the first keystroke after a double-click.

### D45: Marquee, spacing indicators, slide dragging and the clipboard (2026-11-19)

1. **Marquee:** dragging on the empty canvas (or from a locked layer) selects every layer the
   box touches, live. It catches top-level layers, or the deepest ones with Ctrl/Cmd, never
   locked or hidden ones. Shift adds to the selection. It runs through the canvas gesture
   engine (D43) as a drag whose command is always null. **Why touch, not contain:** that's
   what Figma and Keynote do, so a quick sweep is enough.
2. **Spacing indicators** (red, with a number): while moving or resizing an unrotated free
   layer, the gap to the nearest neighbour that faces each side (same row or column), else
   to the frame's content edge. With Alt held, the gaps between the selection and the
   hovered layer: the four inner gaps when one contains the other, the horizontal and
   vertical gaps when they're apart. With nothing else hovered, it measures to the
   selection's parent (the slide edges at the top level). Pure maths in `model/spacing.ts`.
3. **Slide dragging in the rail:** pointer events, not HTML5 drag-and-drop. **Why:** we need a
   click/drag threshold, an insertion line, Esc to cancel and auto-scroll near the edges.
   HTML5 DnD gives none of those reliably, and its drag image can't be styled. The rows are
   measured once at the start (as on the canvas), and the slot comes from the same
   `insertionIndex` as stack reordering. One `slide.move`, and the moved slide is selected.
   Alt+↑/↓ stays the keyboard path.
4. **Clipboard through the real `copy`/`cut`/`paste` events,** not key handlers. The payload is
   the copied layers as JSON under `application/x-veloce+json`, plus a plain-text version.
   **Why:** the system clipboard carries it between slides, decks, editor tabs and restarts,
   and the browser's Edit menu works too. Text fields and the on-slide text editor keep
   their own clipboard.
   - **Where a paste lands:** nothing selected → the slide; one other frame selected →
     inside it; otherwise → right after the selection.
   - **What the paste looks like:** fresh IDs everywhere. In free frames the position is
     kept, shifted 20 px while it's taken; in stacks and grids it's dropped.
   - **Validation:** the payload is re-validated with `NodeSchema` before use.
   - **Text from other apps** becomes a new text layer.
   - **Images from another deck** are refused with a clear message, because core rejects
     references to assets the deck doesn't have. Copying the asset files along belongs to
     asset import.

### D46: A history panel fed by a server-side log (2026-11-19)

1. **The doc-server keeps the history, not the editor.** Each open deck keeps a bounded log
   (`HISTORY_LIMIT` = 500) of `{ version, origin, label, slideIds, at }`. It's sent in the
   `snapshot`, and every `change` message now carries the server's timestamp `at`. **Why:**
   the AI usually builds a deck _before_ anyone opens the editor (and tabs reload), so a
   client-only log would start empty exactly when it's most interesting. Adding fields keeps
   the protocol compatible (`SYNC_PROTOCOL_VERSION` stays 1; the client tolerates an older
   server without `history`).
2. **Session-only, not saved** in the `.veloce` file. **Why:** undo stacks are per session
   too, and saving history is a file-format decision (size, privacy of agent activity) for
   later. When the server restarts, the history starts fresh.
3. **The panel** is a third left-panel tab. It lists changes newest first, grouped into runs
   by author (You / the agent's name from its MCP client). It shows the slides each change
   touched (click to go there), how long ago, and an All / You / AI filter. **Undo stays per
   origin (golden rule #7):** the panel shows the AI's changes, but Ctrl+Z only ever takes
   back yours, and the panel's footer says so.
4. **One name helper:** `originName` in `model/history.ts` replaces the top bar's own copy.
   The panel's root class is `.history-panel`: `.history` was already the top bar's
   undo/redo group, and the clash stacked those buttons vertically. A browser test now
   checks that layout.

### D47: Theme picker, palette and font editing, token-aware pickers (2026-11-19)

1. **Theme changes are whole-theme `deck.setTheme` ops** (the op the AI's `set_theme` sends),
   built by pure helpers in `model/theme-edit.ts`. **Why:** golden rule #1 (same ops for
   humans and agents), and swapping a theme or one token restyles every slide at once and is
   one undo step. Editing a token renames the theme "Name (custom)" once, so the picker and
   the AI can tell a tweaked theme from the built-in one (`builtinIdOf` compares by value).
2. **The Theme section lives in the inspector when nothing is selected**, under the slide's
   settings: built-in theme cards (each previewed in its own background, heading font and
   colors), the palette (each swatch opens the system color picker), contrast warnings, and
   one font picker per font token. **Why:** it's the deck-level equivalent of "properties of
   the selection", where Figma and Keynote put document settings; no new panel or modal.
3. **Native `<input type="color">`, wired to the gesture contract (D41)** by
   `useColorPicker`: the `input` event previews (once per frame), the native `change` event
   (the picker closing) commits one transaction. **Why:** no color-picker dependency, it's
   accessible, and the OS picker has an eyedropper. Trade-off: no alpha, so editing a
   translucent token makes it opaque. The hook binds through a callback ref, so a picker that
   mounts later (a gradient replaced by a color) still gets its listeners.
   **Superseded by D64** (the editor's own picker, with alpha).
4. **Contrast warnings in the palette** check the pairs slides lean on most (text and muted
   on background/surface: 4.5:1; primary on background: 3:1; on-primary on primary: 4.5:1),
   the same WCAG math lint uses. **Why:** a bad palette breaks every slide at once; it should
   be caught where it's made, not slide by slide in lint.
5. **Four more bundled fonts (OFL 1.1, @fontsource-variable, pinned 5.3.0):** Manrope, Space
   Grotesk, Fraunces, Lora, alongside Inter and JetBrains Mono. Core's `BUNDLED_FONTS`
   catalogs them (family, stack, category, one-line note) for the editor's font picker and
   the AI's `get_docs("theme")`. Only Inter and JetBrains Mono load at startup; the rest load
   when a slide uses them (`document.fonts.ready` covers measurement). Two new built-in themes
   use them: **Paper** (Fraunces + Lora, warm light) and **Studio** (Space Grotesk + Manrope,
   dark with an electric lime). A test makes sure every built-in theme only uses bundled fonts.
   **Why:** a deck must look identical on every machine and in headless previews, and
   "pick any system font" breaks that. Arbitrary fonts arrive with asset import (font files
   in the `.veloce` zip).
6. **Token-aware pickers:** font and text-style dropdowns show each option in its own
   typeface (`SelectOption.fontFamily`). A color field holding a raw hex offers "Use theme
   color 'x'": the nearest theme color by redmean distance. **Why:** raw colors don't follow
   theme switches; one click puts a stray color back on the theme.
7. **Undo passes through dropdowns.** The shortcut guard treated our `Select` trigger
   (`role="combobox"`) like a text field, so Ctrl+Z did nothing right after picking from any
   inspector dropdown until focus moved. Undo/redo now pass through non-text comboboxes
   (`deckKeysPassThrough`; D48 extends it to copy and paste); every other shortcut is still
   blocked there.
   `tests/integration/phase3-theme.test.ts` covers it.
8. **Inspector spacing rhythm:** sections are divided by a rule with 18–20px of padding, rows
   inside are 10px apart, and a titled `Group` inside a section ("Colors", "Fonts") adds 12px
   above a smaller sentence-case heading. History author groups follow the same spacing.
   Section titles use a class (`.inspector-section-title`), not `.inspector-section h3`:
   that descendant rule made every heading inside a section look like a section title.
9. **No in-app logo or wordmark.** The top bar opens with the deck: title (or the deck
   picker), slide position, undo/redo. The app's name lives in the window/tab title
   ("Deck title – Veloce"), as in Figma, Keynote and other professional tools. **Why:** a
   gradient logo plus name in the toolbar read as toy-like, and the document should lead.
   App identity belongs to the OS chrome (window title, dock/taskbar icon, About dialog).

## D48 — Asset import: the server decides what a file is; one transaction per import

**Status:** Accepted (2026-11-19)

Images and fonts get into a deck by dropping them on the canvas, pasting (a screenshot or
copied files), "Replace…" on an image, "Add font file…" in the theme, copying layers from
another deck, or the agent's new `add_asset` MCP tool.

1. **Upload, then one transaction.** Clients `POST /api/decks/:id/assets` with the raw bytes.
   The doc-server inspects them, stores the content-hashed file and replies `{ id, info }`.
   Nothing is in the document yet. The client then commits `asset.add` together with the
   layers that use it (or the theme change, or the swapped image prop) as **one**
   transaction, so a drop is a single undo step. That's the same `asset.add` op the agent
   uses (golden rule #1). Unreferenced uploads are just bytes in the store, never in the
   saved `.veloce` (the writer only packs registered assets).
   **Why:** the server stays the only writer of bytes, and the document stays ops-only;
   upload progress and failure never leave a half-applied transaction behind.
2. **The server sniffs bytes; nothing trusts the client.** `inspectAsset` reads magic bytes
   and headers: PNG, JPEG (SOF scan), GIF, WebP (VP8/VP8L/VP8X), AVIF (`ftyp` + `ispe`), and
   SVG (root `<svg>` after BOM/declaration/comments/doctype); fonts TTF/OTF/WOFF/WOFF2
   (collections refused). The declared MIME type and extension are ignored. `asset.add` is
   refused (`INVALID`, "use the asset info the upload returned") unless its mime and size
   match what the server inspected, so a client can't relabel an SVG as a PNG. SVG stays
   `<img>`-only (Phase 1 rule).
   **Why:** the file lands in a FOSS app's documents that other people open, so the
   server is the security boundary, not the browser.
3. **Upload hardening.** It requires an `x-veloce-upload: 1` header (a cross-site form
   can't set it, so a hostile page can't push files into a deck, on top of D34's
   Host/Origin checks). It is capped at 50 MiB (`MAX_ASSET_BYTES`), by `content-length` and
   again while streaming. The file name comes URI-encoded in `x-veloce-filename`, and only
   its basename is kept. Errors are 403/404/413/415 with a reason the editor shows as a
   toast.
4. **Fonts are named by the file.** The server reads the `name` table (typographic family,
   nameID 16, else nameID 1), OS/2 weight/italic, and the `fvar` `wght` range. It
   decompresses WOFF with zlib and WOFF2 with brotli, with output caps. Variable fonts
   without nameID 16 get trailing style words stripped ("Manrope ExtraLight" → "Manrope").
   It falls back to the file name. The result is stored as `AssetInfo.font`
   `{ family, weight (number or [min,max]), style }`, an **additive, optional field**:
   format v1 hasn't shipped, so no migration. Editor tabs and the render page register
   each deck font as a `FontFace` (`deck-fonts.ts`), swapping the set when the deck
   changes, and the canvas re-measures on `loadingdone`. Theme font pickers list deck
   fonts first (hint "deck"), as the stack `"Family", system-ui, sans-serif`.
   **Why:** users and agents pick fonts by family name; requiring them to type it would
   break on the first file whose name doesn't match its family.
5. **Placement.** Dropped images are centered on the drop point, inside the deepest free
   (absolute) frame under it that isn't locked or hidden. They keep their own pixel size,
   shrunk to at most 60% of that frame and never upscaled. Several files cascade by 24px.
   Pasted files go where pasted layers go. In stacks and grids they're appended, and the
   layout places them (golden rule #4). Replacing an image keeps the layer's box and
   removes the old file when nothing else uses it.
6. **Cross-deck paste copies files.** The clipboard payload records the source deck and the
   infos of the assets the copied layers use. On paste into another deck, the editor
   fetches each missing file from the source deck and uploads it to this one, then pastes:
   `asset.add` + nodes in one transaction. If the source deck is gone, the paste is
   refused with a reason, and never yields layers pointing at missing files.
7. **`add_asset` (MCP, tool 14).** It takes `files: [{ path } | { data, name }]`, 1–20 per
   call. Paths must be absolute regular files under the size cap, and base64 is accepted for
   generated images. It's one commit for all files, deduplicated. Its reply gives each
   image's `"asset:<id>"` with a usage example, and each font's family with a `set_theme`
   example. Deck fonts also appear in `get_docs` (theme section).
   **Why:** agents need images (logos, charts, photos) and brand fonts, and a path is
   cheaper than pasting megabytes of base64 into a tool call.
8. **Dropdown triggers pass copy/paste through.** `undoPassesThrough` from D47 §7 is now
   `deckKeysPassThrough` and also covers the clipboard. Ctrl+V right after switching decks
   in the deck picker did nothing, because focus stayed on that combobox.

`tests/integration/phase3-assets.test.ts` covers this in real Chromium: drop (position,
one transaction, undo), refusals, screenshot paste, cross-deck paste, Replace…, and a font
dropped → offered in the theme → rendering. HTTP and MCP paths are covered in
`phase2.test.ts` and `mcp.test.ts`.

## D49 — Free positioning per layer: `positioning: "free"`, one shared rule

**Status:** Accepted (2026-11-19). Extends D43 §2 (what Ctrl/Cmd does in a move).
Amended by D58: positions are measured from the frame's edges, not its content box.

Agents build slides as stacks and grids (golden rule 4), so a person could only reorder
layers, never put one where they wanted. Now any layer in a stack or grid can leave the flow
and sit at its own position on top of it, like Figma's "ignore auto layout".

1. **An explicit field: `positioning?: "auto" | "free"`** on every node, next to
   `position`. It's optional and additive. Format v1 hasn't shipped, so there's no migration
   (same call as D48 §4). **Why:** a `position` alone can't mean "free". Decks already carry
   stale positions on stack children (left over from switching a frame out of absolute), and
   agents write `position` in stacks expecting it to work. An enum matches the inspector
   (Position: Auto / Free) and Figma's `layoutPositioning`, and leaves room to grow.
2. **One rule: `isFreeLayer(node, parentLayout)` in core.** A layer is placed by its own
   position if its parent is absolute, or if it's `"free"` in a stack or grid. The root never
   is. The renderer, the editor's `isFree`, paste, lint and the MCP outline all call this
   one rule. Free children of stacks and grids get exactly the CSS of absolute-frame children.
   They're absolutely positioned from the content box, so flexbox and grid close up around
   them. They paint in document order, the same as everything else.
3. **Going free never jumps.** The position comes from the layer's layout offset in its frame
   (`offsetLeft/Top` minus the padding). That ignores transforms, so rotation and the canvas
   zoom can't skew it. Sizes that the flow was stretching get baked to pixels (`freeSizing`).
   That covers `fill`, `auto` across a stretching stack, and a grid cell's width (and its
   height, unless aligned). `auto` that was fitting its content becomes `hug`. Fixed and hug
   sizes stay. It's one transaction; Auto removes `positioning` and `position` again.
4. **Ctrl/Cmd-drag pulls a layer out of its stack** at the spot you let go. D43 already made
   Ctrl/Cmd mean "stay in this frame", so this extends it to "stay in this frame, right
   here". It's read live, so pressing or releasing it mid-drag switches between reorder and
   place. While pulling, the layer snaps only to the frame's content box, because its
   siblings are reflowing and their start rectangles would be stale guides. Free layers then
   move, nudge, snap and resize by position like any free-frame child. **Why Ctrl:** Alt
   (no snap) and Shift (axis lock) were taken, and the old Ctrl-only reorder within the
   frame is still the default whenever the pointer stays in that frame.
5. **Free siblings aren't reorder slots.** Insertion works on the flowing siblings, and
   `childIndexForSlot` maps the slot back to a child index. A layer dropped after the last
   flowing sibling goes before any trailing free ones, so those stay on top.
6. **Changing frames resets it.** Dropping a free layer into another frame clears
   `positioning`, because "free" was about the frame it was freed in. Pasting keeps free
   layers free in stacks (stepping off taken spots like D45 pastes) and drops the flag in
   absolute frames. Switching a frame from absolute to stack or grid clears its children's
   now-ignored positions in the same transaction.
7. **Agents:** the MCP node input documents `positioning`. `get_docs("layout")` has a "Free
   layers" section (badges, stickers, arrows on top of a flow). The outline marks
   `[free at x,y]`. A new lint rule, `ignored-position` (warning), names any `position` a
   stack or grid ignores and offers both fixes: add `positioning: "free"` or remove the
   position.

`tests/integration/phase3-free.test.ts` covers this in real Chromium. Free layers render out
of the flow. Inspector Free doesn't move the layer by a pixel, and the flow closes up. Ctrl-drag
pulls a layer out. Free layers move by position without reordering, and reorders skip them.
Every gesture is one undo step.

## D50 — Switching a frame to Free pins everything where it was

**Status:** Accepted (2026-11-19). Builds on D49.

Switching a stack or grid to Free (absolute) used to pile every child at 0,0, and a frame
that hugged its content collapsed. Now nothing on screen moves.

1. **One transaction: `switchLayout`** (in `model/manipulate.ts`). It contains the layout
   change and the ops from `freezeFrameOps`. Each child gets its measured layout offset as
   `position`, plus `freeSizing` for what the flow was stretching (D49 §3). Children that
   were already `"free"` keep their position and drop the flag, which is redundant in an
   absolute frame. Hidden children can't be measured, so they're left as they are.
2. **The frame keeps its own size.** Free children don't size their frame. So on each axis
   where the frame was fitting its content (`hug`, or `auto` that its parent doesn't stretch,
   `stretchedBy`), its rendered pixels are baked. Stretched or fixed axes stay, and the
   root always fills the stage.
3. **The new layout is sent whole.** Core replaces a layout object when its `mode` changes
   (the discriminator rule, json.ts). The old editor-side `replacePatch` only sent the keys
   that changed, so every mode switch silently **lost the frame's padding**. Padding now
   always carries over, and gap carries over between stack and grid. `replacePatch` is
   removed.
4. **Going back to a stack or grid** removes the positions the flow would ignore (D49 §6).
   Sizes that were baked stay baked. Undo is the way back to the exact earlier layout.
   **Why:** guessing which pixel widths were "really" `fill` would be wrong as often as right.

Agents switching a frame over MCP get no baking (they describe structure and set their own
positions; lint's `ignored-position` and `off-canvas` catch mistakes).
`tests/integration/phase3-free.test.ts` checks in Chromium that the frame and its children
stay within 1px, in one undo step.

## D51 — Layers panel drag and drop: pointer-driven, frozen panel, one move command

**Status:** Accepted (2026-11-19).

Rows in the Layers panel can be dragged to reorder layers, or to move them into and out of
frames, by themselves or with the whole selection.

1. **Pointer events, not HTML5 drag and drop.** **Why:** we need a live canvas preview, our
   own indicator, Escape to cancel, and the same 4 px threshold as the canvas, so a click
   still selects. Native DnD gives a ghost image and none of the rest.
2. **Drop zones (`layerDropAt`, pure).** Ordinary rows split into halves: before or after.
   Frame rows split into quarters: top = before, middle half = **into** (appended to its
   children), bottom = after. Below an expanded frame, "after" means before its first
   child, which is what's drawn right underneath. Below the last child of a frame, the
   pointer's x picks the level, Figma-style: drag left to drop after the frame (or after
   its own parent, and so on). Locked frames and a layer's own subtree refuse drops. A line
   with a ring, indented to the drop's depth, or an outlined frame row, shows where the
   layers go.
3. **One command (`moveLayers`, pure).** It takes the top-level selected layers in document
   order, and the target is "in parent P before sibling S", skipping past dragged siblings.
   It replays the moves on plain child lists to get each `node.move` index, because every
   move shifts the next one's. Layers that change frames follow the canvas rules (D43,
   D49): entering a Free frame, they keep their spot on the slide (measured at the press);
   entering a stack or grid, they drop `position`; and they always drop `positioning`.
4. **The panel is frozen while dragging.** It keeps rendering the slide from the press,
   while the canvas shows the live preview. **Why:** the preview reorders the document, and
   rows moving under the pointer would make the target oscillate (D43 §3, same lesson).
5. Panel order stays document order (first child on top), not Figma's paint order (last
   child on top). **Why:** decks are mostly stacks, where document order _is_ top-to-bottom
   on the slide.

`model/layer-drop.test.ts` covers the zones and the move replay.
`tests/integration/phase3-layers.test.ts` checks in Chromium: reorder, drop into a frame,
pull out to the left, drop into a free frame without moving, Escape, and click-to-select.

## D52 — Merge patch "shape rule": switching `padding` to another form replaces it

**Status:** Accepted (2026-11-19). Extends D18.

`padding` is a number/token, `{ x, y }`, or `{ top, right, bottom, left }`. The two object
forms have no tag, so D18's discriminator rule didn't apply. Patching `{ x, y }` with
`{ top, … }` merged into `{ x, y, top, … }`, which matches no form, and failed with a bare
`set.layout.padding: Invalid input`. An agent run hit this, and the workaround it had to
guess was `"x": null, "y": null`.

1. **The shape rule.** In `json.ts`, fields whose object forms have disjoint keys are listed
   by field name (only `padding` today). When a patch's first non-null form key belongs to
   a different form than the target's, the object is replaced, not merged. `diffPatch`
   applies the same rule, so undo inverses stay exact
   (`mergePatch(from, diffPatch(from, to)) = to`). **Why per field name:** plugin props are
   arbitrary JSON, and `{ x }` merged with `{ top }` must still merge there (the same
   scoping D18 uses for `type`).
2. **Errors say how to fix the call.** `PaddingSchema` has its own union message: one form,
   pixels/token, `{ x, y }`, or `{ top, right, bottom, left }`, "not a mix of the two
   objects". A bad value inside a valid form is still reported at that value
   (`padding.left: Too small`).
3. **Swept for the same trap.** Every other union in core and the built-in plugins is either
   tagged (layout `mode`, paint `type`) or a union with primitives, which merge patch
   replaces anyway. Future untagged unions of objects (anchors were designed with a single
   `{ x, y }` shape partly for this reason) go in the same table.

`json.test.ts` covers the rule and the `diffPatch` round trips. `ops.test.ts` switches a
frame's padding form through `node.update` and back with its inverse, and checks the error
wording.

## D53 — Product shape: Blender-style workspaces, Figma-clean panels, and a 1.0 line

**Status:** Accepted (2026-11-19).

The user's direction for the app: a Blender and Figma hybrid. Blender's **workspaces**, one
per kind of work (designing, animating, presenting, later 3D), and its app-level menus and
Preferences. Figma's **easy panels**, with the important options always in reach.

1. **Workspaces are views, not modes of the document.** Each workspace is a preset of panels
   over the same deck, the same ops and the same server (golden rules 1 and 2), so nothing in
   core changes per workspace. **Why:** the editor is already a client; Blender works the
   same way (one file, many workspaces).
2. **Fixed presets first.** Panels resize and collapse, but there's no Blender-style "split
   any area into any editor" before 1.0. **Why:** that freedom is a large part of why Blender
   is hard to learn, and "Figma-easy" is half the goal. Custom layouts wait for user demand.
3. **A workspace appears only when its phase ships.** Design now; Animate and Present with
   Phase 4; 3D after 1.0. No empty tabs.
4. **AI stays global.** The deck switcher, Follow AI / Live and Present stay in the top bar on
   every workspace. **Why:** AI-first means agent activity is never hidden in one workspace.
5. **Preferences are app settings, not document content.** They're stored in a user settings
   file owned by the server, outside `.veloce` files and outside ops. Deck-level settings
   (stage size, theme) stay in the deck. GPU choice is a launch switch, so it arrives with
   Electron (Phase 7) and needs a restart.
6. **The app shell comes before Motion** (Phase 3, round 5). **Why:** Phase 4 then lands as
   the Animate and Present workspaces instead of being squeezed into today's screen and
   rebuilt later.
7. **A 1.0 shipping line.** The roadmap's phases hold only 1.0 work; everything else waits in
   "After 1.0" (3D, custom layouts, PPTX, phone remote, recording, suggestion mode,
   community plugins…). **Why:** the user wants to ship; a roadmap where everything is
   "next" never ships. Items move up only when the user says so.

## D54 — Group and ungroup keep every pixel where the layout allows it

**Status:** Accepted (2026-11-19). Extends D49 and D50.

Ctrl+G wraps the selection in a new frame named "Group"; Ctrl+Shift+G dissolves selected
frames into their parents. Both are editor op builders (`apps/editor/src/model/group.ts`)
over existing ops (`node.insert`, `node.move`, `node.update`, `node.remove`) in one
transaction. There's no new op and no MCP tool: an agent groups with the same ops.

1. **Two kinds of group, picked by how the members are placed.**
   - Members placed by a stack's or grid's flow get a **flow group** with the same layout
     (direction, gap, align, wrap; a grid keeps its gap with as many columns as it has
     members). It takes the first member's slot and fits its content. It fills the main
     axis when a member did, so the space stays taken.
   - Members placed freely (an absolute parent, or `positioning: "free"`) get a **free
     group**: an absolute frame cut to their bounding box, rotation included. Positions are
     rebased onto it, and it goes where the frontmost member was, so stacking order holds.

   **Why:** "keeps its layout" was the requirement. One rule for both kinds would either
   drag flow layers out of the flow (breaking agents' auto-layout slides) or reflow free
   layers.
2. **Mixed or cross-frame selections are refused with a toast** that says what to do, not
   guessed at. **Why:** a mix has no layout that keeps both kinds in place; cross-frame
   grouping would silently move layers.
3. **Ungroup keeps pixels whenever a child ends up free.** That's when the new parent is
   absolute, the child was free, or the frame was free. The child gets its measured spot,
   the frame's rotation added to its own, and the sizes the frame's flow was stretching
   (`freeSizing`, D50). Opacity and hidden carry over. Otherwise children join the parent's
   flow in the frame's slot. Fill, stroke and padding go with the frame, as in Figma.
4. **Measurements come from the canvas, the decisions from the model.** The model takes a
   `GroupMeasure` (sizes, sizing, `positionIn`), so it's unit-tested without a browser.

## D55 — Align and distribute act on free layers, on the slide

**Status:** Accepted (2026-11-19). Extends D49.

The inspector shows an alignment bar (left, horizontal centers, right, top, vertical
centers, bottom; distribute horizontally and vertically) with Figma's keys: Alt+A/H/D,
Alt+W/V/S, Alt+Shift+H/V. The keys are matched by physical key, because Alt+letter types
symbols on macOS. Op builders live in `apps/editor/src/model/align.ts`; each action is one
transaction of `node.update`s.

1. **Only free layers.** The bar appears, and the keys work, only when every selected layer
   is placed by `position`. **Why:** a stack's or grid's layout places its children
   (golden rule #4); there the frame's align/justify is the tool. Writing positions the
   flow ignores would trip the `ignored-position` lint.
2. **The geometry is on the slide.** Boxes come from the canvas (rotation included), so
   free layers in different frames align with each other. Each shift is turned back into
   the parent's space by undoing ancestor rotation.
3. **One layer aligns within its frame's content box** (as in Figma). Distribute needs
   three or more layers. It keeps the outer two in place and makes the gaps equal, even
   between boxes of different sizes.
4. **Moving bakes "fill" on that axis.** A free layer that fills its frame along an axis
   (text does by default) stretches to the frame's far edge, so moving it would resize it.
   Moving bakes that size to its rendered pixels, the same rule as going free (D49/D50).
   A layer that doesn't move keeps "fill".

## D56 — Layers panel: Shift selects a range, Ctrl/Cmd toggles; the canvas keeps Shift

**Status:** Accepted (2026-11-19). Extends D39.

In the Layers panel, Shift+click selects every visible row from the anchor (the last row
clicked without Shift) to the clicked one, on top of what was selected when the anchor
was set. Shift-clicking again from the same anchor replaces the range, so it can shrink.
Ctrl/Cmd+click toggles one row. Pure logic in `apps/editor/src/model/layer-select.ts`.

- **Why:** this is how Figma's layer list and every file manager work. With align,
  distribute and group, selecting many layers became common, and one Shift-click per
  layer didn't scale.
- **The canvas keeps Shift = toggle.** Layers on a slide have no row order to make a range
  from. Figma's canvas also uses Shift to toggle, and Ctrl/Cmd on our canvas already means
  "pull out of the layout" when dragging (D49).
- **A stale anchor isn't trusted.** If the anchor is no longer selected or visible (a click
  on the canvas, a collapsed frame), the range starts from the last selected visible row.
  If there's none, Shift just adds the row: Shift never drops what was selected.
- Shift and Ctrl/Cmd presses never start a row drag (D51), so a selection click can't
  move a layer.

## D57 — Anchors: `position` measured from the frame's start, end or middle

**Status:** Accepted (2026-11-19). Extends D49.

Free layers get an optional `anchor: { x?, y? }` with `"start" | "center" | "end"` per axis
(default `"start"`, i.e. left/top as before). It's Figma's constraints, minus "scale" and
"left & right": the two cases agent decks actually hit are a badge in a card's corner and
something centred.

1. **`position` keeps its single `{ x, y }` shape; the anchor changes what it measures.**
   - `"end"`: the inset from the content box's right/bottom edge, positive inward (CSS
     `right`/`bottom`).
   - `"center"`: the offset of the layer's centre from the content box's centre.

   **Why:** no union of position shapes (the trap D52 fixed for padding), and existing
   decks, which have no anchor, mean exactly what they did. It's an optional field, so no
   migration.
2. **The renderer uses the matching CSS:** `right`/`bottom` for "end"; for "center", the
   midpoint plus a `translate(-50%)` placed before the rotation. "fill" takes the content
   box minus the inset from the anchored edge.
3. **The math lives in core** (`anchor.ts`): `shiftAnchored` (a move of the start edge plus
   any growth, in a layer's anchor), plus `startPosition` and `anchoredPosition`
   (conversions). Every editor gesture already computed "start edge + delta". Moves, resizes,
   nudges and align now route that delta through `movedPosition`, so they work unchanged
   for anchored layers. A resize keeps the anchored edge still.
4. **Switching the pin never moves the layer.** The inspector's Pin X / Pin Y convert the
   position using the layer's and the frame's layout sizes, which rotation doesn't change.
5. **An anchor belongs to its frame.** Moving a layer into another frame by dragging, putting
   it back in the flow, or switching its Free frame to a stack drops the anchor. Group and
   ungroup re-measure the layer on screen and drop it too. **Paste is the exception:** it keeps
   the anchor, so a badge copied from one card lands in the other card's corner.
6. **Agents** get the field with a description, a docs paragraph with a badge example, a
   `[free at 16,16 from top-right]` outline marker, and the `ignored-position` lint for an
   anchor the flow ignores.

## D58 — Free layers are measured from the frame's edges; strokes take no room

**Status:** Accepted (2026-11-19). Amends D49 and D57. From the first agent test of anchors.

An agent pinned a badge "16px from the top-right" and it landed 80px from the card's right
edge, because positions were measured inside the padding. Changing the padding moved the
badge, which contradicted our own docs. The agent had to wrap the card in an unpadded frame.
It also had to give the other cards invisible strokes to line up with a stroked one.

1. **`position` is measured from the frame's own edges, for every free layer** (in absolute
   frames and `positioning: "free"` in stacks/grids, with any anchor). **Why:** that's
   Figma's model, and what people and agents expect. Padding spaces a frame's flow; it was
   never meant to move layers that left the flow. Pinned corners now survive padding changes.
2. **Padding on an absolute frame does nothing**, so it isn't rendered. Lint flags it
   (`ignored-padding`), the inspector shows a hint instead of the field, and switching a
   frame to Free drops it (the frozen positions already include it). The schema still
   accepts it, so older decks and agents' habits don't fail validation.
3. **Strokes are an inset outline, not a border.** Adding a stroke never moves or shrinks
   the content (Figma's inside stroke). **Why:** a border took layout space, so a 4px stroke
   shifted text 4px and made stroked cards lay out differently from unstroked ones.
4. **No format migration** (format v1 is unshipped). Free layers inside padded frames shift
   by the padding. The user's decks were migrated once through the running server's MCP: 3
   layers in 2 decks, one undoable transaction per deck, after a backup. The script isn't
   idempotent, so it isn't kept in the repo.
5. **Editor measurements follow the frame's edges:** `offsetInParent`, `positionIn`,
   `frameSize` for anchors, align's single-layer container, and the drop corner in Free
   frames. Image drops already used the frame's outer box; they're consistent now.

The same feedback round also fixed:

- `empty-space` no longer flags centred slides (balanced bands) and ignores free layers.
  One small label in a corner used to count as filling an empty half.
- `overlap` gives free-layer advice (fill-width text needs `width: "hug"`).
- Theme docs say which deck's theme they describe.
- The layout docs cover negative offsets and how `fill` shares space after padding.
- The outline shows rotation.

## D59 — A frame's overflow counts its flow children only

**Status:** Accepted (2026-11-19). From the agent retest of D58.

An agent hung a rotated "Save 20%" sticker 12px past a CTA card's corner, the pattern our docs
recommend. Lint reported it as an error, "children are 23px too tall". There was no way to say
it was intended, so the final lint run never came back clean.

1. **Free layers (absolutely positioned) don't count toward their frame's overflow.** The
   renderer's `measure` leaves them out of a frame's content extents. **Why:** they are placed
   by hand, so hanging past an edge is a design choice, not a frame too small for its
   content. The flow is where the "this doesn't fit" bugs come from, and it is still
   measured. A free layer's own content overflow (text too big for its fixed box) is still
   reported on it.
2. **Leaving the slide is still caught,** by `off-canvas`, for free layers too.
3. **This also applies to Free (absolute) frames.** Every child there is free, so they never
   report overflow. A fixed-size Free frame is a canvas you place things on, as in Figma,
   where content past a frame is shown unless the frame clips.
4. **Marking any finding as intentional** is a separate, wider feature (Phase 9), so it isn't
   bolted onto this rule.

## D60 — Canvas zoom and pan: a camera on the stage, as view state

**Status:** Accepted (2026-11-19).

1. **The renderer's StageView takes a camera** `{scale, x, y}`. `null` means fit, which
   thumbnails and playback keep using. Layout still runs at stage size and only the picture
   is transformed, so text wraps the same at every zoom. A set camera stays put when the
   window resizes; a fitted one refits.
2. **The math is pure** (`model/camera.ts`, unit-tested):
   - zoom keeps the point under the pointer still
   - preset steps
   - capped wheel factors: pinch is smooth, a mouse notch is about 22%
   - `keepVisible` keeps 64px of the slide on screen
   - `cameraFor` zooms to fit a rect (fit and Zoom to selection)
3. **Input follows Figma's keys.** Shift+digits are matched by `e.code` (Shift+1 types "!").
   Mod + "+" / "-" are matched by the character typed (`zoomKeyDirection`), because "+" sits
   on a different key on many layouts (German), where the physical-key match let the browser
   zoom the whole page instead. Space is claimed
   only while the pointer is over the canvas and nobody is typing, so a space typed into a
   text layer or a field stays a space. Handles hide while the hand tool is up.
4. **Updates land once per animation frame,** and nothing moves the camera while a drag
   runs, whichever input asks (wheel, keys, the zoom pill, a camera queued just before the
   drag began), so the drag's start coordinates stay valid. A window or slide-size change
   re-applies `keepVisible`, so shrinking the window can't strand a zoomed slide off-screen.
   A Space + double-click (two quick pans) is never a double-click on the canvas: it would
   hit no layer and clear the selection. A middle-button press on the canvas is the hand
   tool, never Linux's primary-selection paste: while it's down, `paste` / `beforeinput`
   (insertFromPaste) are swallowed in the capture phase, until the release has been handled
   (Figma does the same; otherwise every middle-drag over a text layer being edited pasted).
5. **Zoom is view state, not document state.** No op, no undo entry, not shared with other
   tabs or agents. It resets to fit when the deck changes. **Why:** golden rule 2, the
   document is the deck and the view is per viewer.
6. **The overlay needs no zoom-specific code.** It already measures the rendered DOM, so
   outlines, handles, guides and the text editor stay exact at every zoom.
7. **The browser's page zoom is blocked app-wide** (`page-zoom.ts`, installed at startup):
   Ctrl/⌘ + scroll and pinch over a panel do nothing, and Mod + "+"/"-" zoom the canvas
   even while typing in a field (like Figma). Both listen in the capture phase on `window`,
   because the inspector's fields stop their keys from reaching editor shortcuts. **Why:**
   scaling the whole UI by accident is never what you meant in a design tool. People who
   need a bigger UI keep the OS display scale, and Preferences (D53) will get a UI scale.

## D61 — Text toolbar: style, color and alignment; whole-text formatting lives on the layer

**Status:** Accepted (2026-11-19).

1. **Three menus in the typing toolbar:** Style (the theme's `$text.*` styles, each shown in
   its own font with its size and weight), Color (the theme's swatches first, then the
   system picker) and Align (left, center, right, justify; Ctrl/Cmd+Shift+L/E/R/J, Google
   Docs' keys). Style and alignment format whole paragraphs, color formats the selected
   text. Each control shows the selection's effective value (its own format, else the
   layer's), or "Mixed".
2. **The menus never take the focus.** They're plain buttons in a popup that cancel their
   mousedown, not the inspector's `Select`. **Why:** the text selection stays visible while
   you pick, and the next keystroke keeps typing (D44's toolbar rule). Esc closes an open
   menu before it ends the session. The color picker (D64) is shown inline in the Color menu
   and keeps the focus too; only its hex box takes it while you type, and hands it back.
3. **Formatting that covers the whole text moves to the layer** when the session ends
   (`model/text-box.ts`): every paragraph h2 → the layer's `style: "$text.h2"`, every plain
   run accent → `color`, every paragraph centered → `align`. Overrides that only repeat the
   layer's value are dropped. **Why:** the inspector shows the layer's props, so "select
   all, center" must change what it shows, and an agent reading the deck should see one
   `style`, not the same override on every paragraph. The same rich text otherwise has many
   spellings, and the shortest one is the one people and agents can read.
4. **Every rewrite is visually a no-op,** and the unit tests pin each rule:
   - A paragraph style beats the layer's font overrides (`fontSize`, `font`…), because it's
     set on the paragraph. So hoisting a style clears those overrides, and a paragraph style
     equal to the layer's is only redundant when the layer has none.
   - Links are colored by the browser, not by the layer, so a link's own color never moves
     to the layer and is never dropped.
   - Typing previews the text as typed. Only the commit hoists, so the toolbar keeps reading
     paragraphs against the layer as it was when typing started. A no-op session still sends
     nothing (both sides are compared after the same treatment).
5. **A styled paragraph gets the whole text style,** letter-spacing and case included. Before
   this, only font, size, weight and line-height applied, so a "display" paragraph inside a
   body layer didn't match a "display" layer. Core's `TEXT_STYLE_CSS` / `textStyleCss` is now
   the one list that the text plugin and the editor's typing surface both apply. **Why:** the
   two had drifted apart once already, and that caused this bug.

## D62 — Creation tools live in the top bar's centre, not floating over the canvas

**Status:** Accepted (2026-11-19). Extends D53.

The editor gets a tool bar (Select, Frame, Shape, Text, Image, Hand). Figma floats its
tools in a pill at the bottom of the canvas; Veloce puts them in the centre of the top bar,
between the deck switcher and menus (left) and Follow AI / Live / Present (right).

1. **Next to the rest of the app's controls.** **Why (the user's call):** Veloce has a top
   bar and Figma doesn't, so the tools sit with the menus and the deck controls, a short
   trip from one to the other. Keynote, Google Slides and PowerPoint put insert tools at
   the top too, so it's where presentation users look.
2. **In the bar, not floating over the canvas's top edge.** **Why:** a floating bar there
   would collide with what already pops up above layers (the text toolbar, D61, and
   selection labels), and it would cover the part of the slide where titles usually are.
   In the bar it covers nothing.
3. **Creating a layer is one `node.insert`,** the same op an agent sends (golden rule 1), so
   undo, history and the AI's view of the deck need nothing new.
4. **Narrow windows fold the tools into one menu,** so the bar never wraps or hides the AI
   controls (D53: AI activity is never hidden).

## D63 — Colors at an opacity: `$color.name/NN`, rendered with `color-mix()`

**Status:** Accepted (2026-11-19). Extends D47.

Glows, glass panels and tinted cards need translucent colors. Until now the only way was a
hex with alpha (`#818cf84d`), which stays behind on a theme switch. Any color token now
takes an opacity in percent: `"$color.secondary/30"`.

1. **A suffix on the token string, in percent (0–100), whole numbers only.** **Why:** a color
   stays one string everywhere (props, paints, gradient stops, strokes, text runs), so no
   schema grows an object form and every place that takes a color takes this too. It reads
   like Tailwind's `primary/30`, which agents already know. Whole percents keep the JSON
   Schema a plain `pattern` (MCP) and make typos like `/300` or `/30%` invalid, not clamped.
   The value is additive and format v1 hasn't shipped, so there's no migration (D48 §4).
2. **Rendered as `color-mix(in srgb, var(--v-color-x) 30%, transparent)`.** **Why:** it
   stays on the theme variable, so a theme switch restyles without a re-render, like every
   other token. Mixing with `transparent` multiplies the theme color's own alpha, so an 80%
   theme color at 30% is 24%, the same rule `resolveColor` uses for swatches. Chromium
   (the editor, the render page and Electron) has supported it since 111. Core's
   `colorCss` is the one implementation; the plugin API's `cssColor` calls it.
3. **Lint treats `$color.x/30` as `$color.x`** for unknown-token errors, so typos still get
   "Did you mean". Contrast is measured on the rendered page, where Chromium reports
   `color-mix()` as `color(srgb r g b / a)`. `parseCssColor` reads that form, and the
   renderer finds it inside gradients (`CSS_COLOR_FN`), so translucent text, fills and
   stops are flattened like any other alpha.
4. **The editor: an opacity box next to every color field's hex, and the color keeps its
   opacity.** **Why:** the system picker had no alpha (D47; the picker that replaced it has
   one, D64). Figma keeps a fill's opacity
   when you change its color, so a swatch, a picked hex or "Use theme color" all keep the
   current opacity (`keepOpacity`). On a raw hex the box edits the alpha byte, so the
   control works the same on both kinds of color. 100% writes the plain form (`$color.x`,
   `#rrggbb`). Scrubbing and arrow keys preview live, then commit one transaction. The field
   shows a token by its name (`primary`), so it fits beside the opacity box; typing a name,
   `name/30` or a hex without `#` works too.

## D64 — The editor's own color picker, replacing `<input type="color">`

**Status:** Accepted (2026-11-19). Supersedes D47 §3.

On Linux/Wayland the browser's color popup opened off the screen's edge, past the
inspector. Chromium places that popup itself, and on Wayland it can't know where its window
sits on the screen, so it can't keep the popup on-screen. The page only controls the
invisible input it's anchored to. So the editor now draws its own picker.

1. **Plain DOM, no dependency:** a saturation × brightness square, hue and opacity sliders,
   an eyedropper (Chromium's `EyeDropper` API, shown only where it exists), a hex box and
   an opacity percent box (`components/ColorPicker.tsx`, color math in `model/color.ts`).
   **Why:** each picker library we'd add is more than this (~300 lines), and we need the
   gesture contract and focus rules below anyway.
2. **Placed by us, always inside the window** (`model/popover.ts`): beside the inspector,
   level with the swatch, like Figma's pickers left of its properties panel, so it covers the
   canvas and not the fields being edited. With no room there, it goes below or above the
   swatch, clamped to the window. **Why:** this was the bug, and the same code runs on every
   OS. The system picker also looked different on each OS, and on macOS it's a floating
   panel that outlives the page.
3. **Alpha everywhere.** The opacity slider edits a token's opacity (`$color.x/30`, D63) or a
   hex's alpha byte. Moving only the opacity keeps a token a token (`fromPicked`), so a
   theme color stays theme-following. Theme palette colors can now be translucent (D47's
   trade-off is gone).
4. **The gesture contract (D41):** dragging previews on every move and commits once on
   release; each arrow key, typed hex or eyedropper pick is one commit. Holding the HSV
   state in the picker keeps a gray's hue while you drag through it.
5. **Focus:** pressing the square or a slider cancels the press, so the focus stays where it
   was. In the text toolbar the picker sits inline in the Color menu and the selection stays
   highlighted while you drag (D61). The popover closes on Esc (without deselecting the
   layer) or on a press outside it; a hex typed but not entered still commits.

## D65 — Unused asset bytes are swept from memory, keeping what undo can restore

**Status:** Accepted (2026-11-19).

An upload is stored before anything is added: the server inspects the bytes, returns the ID,
and the client then sends `asset.add` (golden rule 1: the same path for agents and the
editor). A cancelled drop, a paste that fails halfway, or an agent's `add_asset` batch with
one bad file leaves bytes nothing uses. Saving never wrote them (`bundle` writes only the
deck's assets), but they stayed in the open deck's memory for the whole server session,
and a phone photo can be 40 MB.

1. **Keep exactly what can still be used:** the deck's assets, every asset some origin's
   undo or redo would add back (`DeckDocument.restorableAssetIds`: the `asset.add` ops in
   its stacks), and uploads younger than 10 minutes. Everything else is dropped.
   **Why:** an asset can only come back through `asset.add` (a node can't reference an
   asset that isn't in the deck), so undo never finds its bytes missing. Steps that fall off
   the history limit stop holding their assets, which bounds the memory too.
2. **A 10-minute grace period for uploads,** restarted when the same bytes arrive again.
   **Why:** the gap between an upload and its `asset.add` is a network round trip, not a
   person deciding, so 10 minutes is far more than any client needs, and still bounded.
   The restart covers an orphan that's uploaded again just before it would expire. A late
   `asset.add` gets "upload it again" in its error, so an agent can fix the call.
3. **When:** after every save (saves follow edits), and on a timer (every 10 minutes,
   `unref`'d) for decks nobody edits. **Why:** "on close" was the plan, but nothing is
   staged on disk, and decks stay open for the server's life, so closing frees everything
   anyway. The timer does what a sweep on close would have done, while the server runs.

## D66 — The paint picker: gradients and image fills by hand, plus conic gradients

**Status:** Accepted (2026-11-20).

The format has had linear and radial gradients and image fills since phase 1, and agents
used them, but the inspector could only replace them with a swatch. Golden rule 1 says
humans and agents can do the same things, so fills and backgrounds now get Figma's paint
picker in the color popover (D64).

1. **One field, tabs in the popover:** Solid | Linear | Radial | Angular | Image
   (`components/PaintPicker.tsx`, model in `model/paint.ts`). Fill and background fields (a
   frame's fill, the slide background, any plugin prop whose schema allows a paint) get it.
   Plain color fields (text color, strokes) keep the plain picker. **Why:** Figma users look
   for paints exactly there, and one field means no new inspector rows.
2. **Switching tabs converts at once,** in one undo step: a color becomes a gradient from it
   to itself at 0% (`$color.primary` → `$color.primary/0`, so it stays a theme color, as
   Figma does). Gradients keep their stops, and their angle and center where the new kind
   has them; a gradient becomes its first stop's color. Image waits for a file. **Why:**
   instant feedback without losing work while comparing kinds.
3. **Stops on a bar:** click it to add a stop, colored like the gradient is there. Between
   two stops of the same theme color the new stop is that token at the opacity in between;
   otherwise a mixed hex. Drag a stop to move it, past its neighbours too; drag it 32px away
   to remove it (at least two stay). Each stop is a slider (←/→, Shift ×10, Delete). The
   selected stop's color uses the theme swatches and the same picker, so tokens and `/NN`
   work in gradients. Stops are kept sorted, and offsets rounded to 0.1%. **Why:** CSS
   draws an out-of-order stop at the previous one's position, so a sorted list renders the
   way it reads.
4. **Conic gradients are new in the schema:** `{ "type": "conic-gradient", "angle"?, "center"?,
   "stops" }`, CSS `conic-gradient(from …deg at x% y%, …)`. The type name follows CSS like the
   other two; the UI calls it Angular (Figma's name). Adding it to the union is additive,
   and format v1 hasn't shipped, so no migration. Contrast lint measures it like the other
   gradients (it samples stops from the computed style). **Not added:** diamond gradients (no
   CSS equivalent), and video fills (they belong to the video plugin).
5. **Image fills** upload through the same route as drops (D65 sweeps a cancelled one), or
   reuse one of the deck's images, with a fit: Cover, Fit, Stretch, Tile. The upload's
   `asset.add` goes in the same transaction as the paint change. An image the paint stops
   using is unregistered in that step when nothing else uses it (like replacing an image
   element's picture), so undo brings both back.
6. **Objects are written whole:** angle, center and fit are always included, even at their
   defaults. **Why:** `node.update` merges an object of the same `type` into the old one, so
   a field left out would keep its old value.
7. **The popover closes like Figma's (amends D64 §5):** a header with what's being edited and
   a ✕, Esc, the trigger, or a press elsewhere in the panels. Presses on the canvas don't
   close it, so panning (middle button, Space + drag) and zooming keep it open while you
   look at the result. Selecting another layer (or slide) does close it: the inspector's
   fields are keyed by what they show, so they remount instead of a picker carrying over
   to a layer of the same type. Tooltips sit above the popover.
8. **Later:** on-canvas gradient handles (drag the ends of a linear gradient, the center of
   a radial one on the slide). That's canvas tool work, so it waits for round 5's tool bar
   (D62).

## D67 — Image optimization on import: the smallest file that still looks the same

**Status:** Accepted (2026-11-20).

A phone photo is 4–12 MB at 4000–8000 px, and a slide is 1920 px wide: decks got huge for
pixels nobody sees. Imports now work like TinyPNG, but per image: Veloce measures how much
each photo can lose before it shows.

1. **Resize to at most 3840 px** on the long side (twice the stage: sharp when zoomed in
   and in 4K exports), never up. This is most of the saving: a 5K wallpaper went
   3.8 MB → 128 KB.
2. **Quality searched per image, measured with SSIM.** Six 256 px tiles at full resolution
   (the five most detailed plus the smoothest non-flat one, where banding shows) are
   encoded, decoded and scored; a binary search over q55–95 finds the lowest quality that
   still scores 0.94. The score blends the mean with the worst 1% of windows, so one
   damaged patch (text on an empty slide) fails it. The 0.94 bar was checked by eye at 2×
   zoom on real photos and UI screenshots: grainy photos land around q88, clean ones
   around q75, and subpixel text stays identical. **Why:** one fixed quality smears grain
   in some photos and wastes bytes in others; searching on tiles costs ~0.8 s instead of
   ~8 s for full-size tries.
3. **WebP only, lossy or lossless, whichever is smaller.** Lossless WebP competes only for
   lossless sources (PNG, lossless WebP): screenshots and logos stay exact when that's
   smaller. Sharp RGB→YUV is used for those (crisp colored edges), not for photos.
   **Why:** every Veloce renderer is Chromium, so WebP always shows. MozJPEG was measured
   too, and at the same score WebP was 20–40% smaller on 6 of 7 photos while doubling the
   search time. AVIF encodes 5–10× slower in WebAssembly. GIF, SVG, AVIF, animated PNG or
   WebP, CMYK JPEGs and files under 32 KB (unless oversized) are left alone.
4. **Only clearly smaller results are used:** at least 10% smaller, or resized and smaller.
   Otherwise the original stays. Rotation from EXIF is applied to the pixels; the ICC color
   profile is copied into the new file (Display P3 photos keep their colors); EXIF itself
   (camera data, GPS location) and thumbnails are dropped, which is a privacy bonus. The
   name follows the format (`beach.png` → `beach.webp`).
5. **Keep original.** The server stores both files and returns
   `{ id, info, optimization: { original, method, quality, resized } }`. The editor adds the
   optimized file and shows "beach.png optimized: 3.4 MB → 98 KB (−97%), looks the same ·
   Keep original" for 12 s. Keep original swaps every reference deck-wide (images, fills,
   backgrounds), adds the original and removes the optimized file in one undo step
   (`swapAssets`). Whichever file isn't used is swept after the 10-minute grace (D65).
   Agents get the savings in `add_asset`'s reply and can pass `optimize: false` per file.
   A copy between decks (`x-veloce-optimize: 0`) is never optimized again. The same file
   uploaded twice reuses the first result.
6. **New package `@veloce/images`** (Node only, no Veloce dependencies), used by
   `doc-server`. Codecs are jSquash's WebAssembly builds of MozJPEG, libwebp, the PNG codec
   and the Lanczos resizer (Apache-2.0 wrappers around BSD/MIT/Apache code; no native
   binaries per OS). libimagequant (TinyPNG's palette PNGs) is GPL-3, so it's out, and so
   is `libimagequant-wasm`, which is labelled MIT but wraps it. SSIM, tile sampling and the
   container work (EXIF, ICC, animation and CMYK detection) are our own code.
7. **Off the main thread:** a 4K photo takes 1.5–4 s of CPU, which would freeze sync and MCP
   for everyone. One worker thread handles images one at a time (bursts queue up instead
   of competing for cores and memory). It starts on the first image and stops after 30 s
   idle to give back its WebAssembly memory, which only grows. A crash or a run over 60 s
   keeps the original: optimizing never makes an import fail. The package imports its
   own files as `./x.ts` (`rewriteRelativeImportExtensions` turns them into `.js` when
   built) so the worker runs the TypeScript source directly under Node's type stripping
   in tests and dev (Node 22.18+, where stripping is on by default: `engines` says so). The
   `ImageData` stand-in the codecs need is installed only when
   they load, so it lives in the worker and the server's globals stay untouched.
8. **Packaging (Phase 7):** the Electron build must ship `@jsquash/*`'s `.wasm` files and
   `@veloce/images/dist/worker.js` as real files (unpacked from asar, not bundled into
   one file), because the worker is started from its own URL.

## D68 — Each agent session keeps its own deck

**Status:** Accepted (2026-11-20). Supersedes the agent half of D28. From the round-4 agent test.

The test agent was building its deck while the user browsed other decks in the editor. Its
next `upsert_slide` went into the user's "SunBrew" deck, and the call after that failed with a
"did you mean" hint for a slide in a third deck. The active deck was global (D28), so whatever
the editor or any other agent opened last became every agent's write target. No tool took a
deck ID, so an agent had no way to protect itself.

1. **Every MCP session pins its deck:** `create_deck` and `open_deck` set it (and still switch
   the user's editor, as D28 wants). Otherwise it's the deck the editor showed at the
   session's first call. The user or another agent switching decks never moves it.
2. **Agent writes don't drag the editor back.** The user chose to look elsewhere.
   `get_deck_summary` tells the agent so ("The user's editor is showing another deck…;
   open_deck(…) shows it to them"), and `list_decks` marks both decks. **Why:** the agent can
   decide whether its work needs the user's eyes; switching the screen under someone is rude.
3. **Not chosen:** a `deckId` on every write tool (more to send on every call, and agents
   would still need a "current" one), and failing writes whose target moved (it was the
   global pointer that was wrong, not the agent).
4. Docs, deck resources and `list_decks` use the session's deck. A pinned deck that's gone
   from the workspace gives an error that says to `open_deck` another.

## D69 — Agent feedback round 3: what the round-4 deck test found

**Status:** Accepted (2026-11-20). A 15-slide MCP test deck covering every round-4 feature.

1. **Slide backgrounds sit on the theme background** (`cssSlideBackground`). A translucent
   gradient on a slide was drawn over the white page under the slide, so a purple glow on
   Midnight came out as a near-white ellipse. A color paint becomes a one-color gradient
   layer, since only the last CSS background layer may be a plain color.
2. **Links take the text's own color, underlined** (renderer and the in-place text editor),
   instead of the browser's #0000EE, which ignores the theme and failed contrast on dark
   slides. A run color still wins. **Why not the primary color:** the text color always has
   the contrast the text already has.
3. **Contrast lint samples a gradient under the text,** not every stop
   (`gradient-sample.ts`). The geometry is parsed from the computed CSS: linear projects the
   text box's corners on the gradient line, radial takes the nearest and farthest points
   from the centre, and conic takes the angles the box spans (two ranges when it wraps).
   Text at the faded end of "primary → primary/0" was an error at 1.70:1 though readable. A
   rotated box is still sampled whole.
4. **empty-space counts what's drawn:** elements, frames with a fill, stroke or shadow, and
   free layers taller than 8% of the slide. Still not counted: frames that only arrange, a
   painted backdrop at least 90% of the slide tall, and small free labels. It fired on 4 of
   15 balanced slides, which teaches agents to ignore lint.
5. **off-canvas reports painted frames** (a box in a diagram), once per box rather than once
   per text inside it. An unpainted frame's elements are reported as before.
6. **Error messages:** an opacity out of range says so ("must be a whole percent from 0 to
   100, got 150") instead of the paint union's bare "Invalid input". `anchor.x: "right"`
   suggests `"end"`. An image layer's `fit: "tile"` points at frame image fills.
7. **Font stacks fall back to the same kind of face:** imported fonts are classified serif,
   sans or monospace from their OS/2 table (PANOSE first, then the family class), stored as
   `font.category` (additive; format v1 hasn't shipped). Caladea now gets
   `"Caladea", Georgia, serif`. Fonts that don't say (many web builds, like Fontsource's Lora,
   ship an empty PANOSE and class) keep the sans fallback.
8. **Sizes are decimal** (`formatBytes`: 3,907,925 bytes is "3.9 MB", like file managers and
   `ls --si`), shared by add_asset's reply and the editor's toast.
9. **Docs:** every text run and layer prop, each text style's font and case in the theme
   docs, an image's 400 × 300 default even in a stretching column, how tiles are sized, how
   each visual lint rule measures, deck fonts' missing weights, and per-session decks.
10. **Kept as they are:** text over a shape isn't an `overlap` (shapes are usually
    backgrounds; documented). Screenshots stay lossy WebP when that's smaller and passes the
    SSIM bar: the 3× zoom check in D67 showed identical text, and that's TinyPNG's trade too.
    Contrast messages name the layer, not the run (later, if agents trip on it).

## D70 — Errors in the terms the agent sent

**Status:** Accepted (2026-11-20). From the D68/D69 retest (5-slide fix-check deck: 8 of 9
fixes confirmed, F7 partly).

1. **apply_ops is keyed on `op`.** Its input was a plain union of the shorthand inserts and
   core's strict `OpSchema`. When an inserted node was invalid, both branches failed, and the
   error picker preferred core's: "node.kind: Invalid discriminator", which told the agent to
   add a field that wasn't the problem and hid D69's anchor hint. Now each op is checked
   against one schema. The shorthand `node.insert` takes a superset of core's node, so
   nothing that used to pass is refused.
2. **Element errors carry a path into the tree** (`node.children[0].props`,
   `slide.root.children[2].props`). MCP drops the IDs it generated itself from messages
   ("The image element", not "nd_6xahrxrndl", which the agent never saw). For upsert_slide
   it also drops the internal `ops[0] (slide.insert)` prefix and maps paths to the slide that
   was sent (`slide.children[0].props`). **Why in MCP:** core can't know which IDs were made
   up; the tool that generated them can.
3. **Contrast:** the message reads "has a contrast of 1.20:1 against what's behind it". When a
   gradient is behind the text, the fix talks about the gradient (move the text, change that
   stop), not tokens the text already uses (`TextSample.gradient`).
4. **list_decks** marks a deck both `CURRENT` and `in the user's editor` when the user is
   watching the agent's deck. Before, "no editor open" looked the same. It's described as
   "most recently used first", which is what the sort does: opening a deck counts.
5. Docs: node.insert takes the upsert_slide node shape; the empty-space threshold (40%, unless
   the bands are about equal).

## D71 — Reverting AI changes, and agents hearing about it

**Status:** Accepted (2026-11-20). First item of round 5's parity checklist.

1. **Parity means the document, not the tools.** Whatever an agent can set, the user can see
   and change in the editor; otherwise the AI hands over a deck only the AI can fix. Tools
   that exist because the agent can't see (`render_preview`, `get_docs`, `get_deck_summary`,
   `list_element_types`) get no editor twin.
2. **Revert is the user's own change.** The History panel's Revert (one change, or "Revert
   all" on an agent's run) applies the stored inverses of those changes, newest first, as a
   `user` transaction. It doesn't pop the agent's undo stack. **Why:** the user's Ctrl+Z (or
   the toast's Undo) brings the work back, undo stays per origin (golden rule #7), and the
   agent's stack stays consistent. Inverses only touch the fields a change set, so later
   edits to other fields survive, like any undo; when the deck moved on so a change can't be
   taken back (its slide was deleted), the revert fails and nothing changes. Only agents'
   changes, still in effect, within the last 500 (the server's history keeps each change's
   inverse; asset bytes a revert could add back are kept from the sweep).
3. **Reverted state follows undo and redo.** Core's undo/redo results now say which
   transaction they take back (`reverses`), so the server knows when a revert was undone or
   redone. Change messages and history entries carry `reverts` / `restores`, entries a
   `reverted` flag (struck through, "Reverted" chip). Shared `appendHistory` keeps client and
   server marking alike.
4. **No "are you sure?".** Like other destructive edits, a toast with Undo. If the revert
   touched slides you edited after the agent (a reverted "Add slide" takes your edits on it
   too), the toast names them.
5. **Agents hear about it, in-band.** Every tool result (errors too) starts with what others
   changed since that session's last call: who, labels, slides changed or removed, and
   reverts of its own work with "that's the user's decision: don't redo it unless they ask".
   **Why in-band:** MCP is request/response and clients rarely show server-pushed
   notifications to the model, so a digest in the next result is what reliably lands. The
   session tracks the versions it made, so it never hears about its own work (another
   session with the same client name is "another session of you").
6. **upsert_slide won't resurrect a removed slide.** A slide another origin removed (deleted
   or reverted) is refused unless `overwrite: true`. **Why:** without it, an agent rebuilding
   from its own plan fights the user, the failure mode that made this a package deal.
7. **Kept out:** reviewing changes before they land (suggestion mode), reverting per slide,
   and reverting the user's own older changes (Ctrl+Z covers those).

## D72 — The revert retest: errors and digests that don't mislead

**Status:** Accepted (2026-11-20). From REPORT-3 (all 12 agent steps passed; these are its
findings).

1. **An ID someone removed says so.** When an op fails on a node or slide that another change
   removed this session, the error says who removed it and where (`Node "sub4"
   ("Questions?") was deleted by the user (it was on slide s4)`), and gives no nearest-match
   suggestion. **Why:** core's "did you mean sub1?" pointed the agent at a node on another
   slide that the user had just edited, so an agent fixing errors on autopilot would have
   overwritten the user's work. That was the one real temptation in the run. The doc-server
   keeps who removed each node (walking only the slides a change touched, at most 10,000
   entries) and lists the removed nodes on each history entry.
2. **The digest names removed nodes** (`removed node sub4 ("Questions?")`), so the agent
   knows which IDs are dead without calling get_slide on every slide.
3. **The digest doesn't lose anything.** Each change is reported once, so whatever the digest
   cuts is never seen. A revert undone right away becomes one "…, then undid that (no net
   change)" line (with no "user's decision" rule). The newest lines are kept, and older ones
   fold into an "Earlier: N more updates" line naming the slides they changed or removed.
   Before, it kept the oldest 8 and said "…and 7 more", which cut the newest changes.
4. **Wording:** a restore says "restored slides", labels' inner quotes become single quotes,
   and the digest shares the first text block with a blank line before the result, since
   clients join blocks without a break. A text edit's History label names the new text
   ("Edit text "Edited by me""), or the layer's name if it has one.
5. **The revert toast counts only real edits.** Your own reverts and undos of them are
   user-origin but only move AI content around, so they no longer count as "edited since".
   Slides are numbered as they were before the revert, so a removed slide is "slide 1",
   not "a slide".
6. **undo_agent_changes** says which slides it changed or removed, and returns lint like the
   other editing tools.
7. **Kept out:** text diffs in the digest (`"Revert Test" → "Edited by me"`). They'd cost tokens
   on every call, and get_slide is one call away.

## D73 — Lint in the editor: the agents' issues, worded for people

**Status:** Accepted (2026-11-20). Round 5 parity checklist.

1. **The server lints, the editor shows.** A `DeckLinter` in the doc-server re-lints a deck
   250 ms after a burst of changes, only while an editor tab has it open, never twice at once,
   and drops a result a newer change made stale. It pushes a `lint` sync message (`version`,
   `issues`, `visual`). **Why:** the issues are then exactly the ones agents get, from the same
   headless renderer and the same core rules. With `CachedRenderService`, a slide is measured
   once per version, whoever asks first, so the editor costs almost nothing extra. Measuring
   in the user's tab would compete with editing and could disagree with what agents see.
   `lintWithRender` is the one code path; MCP's lint uses it too.
2. **Core's wording stays agent-shaped; the editor rewrites it.** Agents need IDs and prop
   syntax (`text "nd_x7"`, `height: "hug"`); people need names and the inspector's words. The
   editor keeps core's measurement (which layers, by how much). It swaps IDs for layer names
   ("Text "Our tagline"", "this slide"), adds a short title per rule ("Text doesn't fit"),
   and writes fixes in UI terms ("Set its height to Hug content"). Unknown rules from a newer
   server fall back to core's text.
3. **Quiet by default.** An Issues tab (inactive tabs shrink to their icon, so four fit in the
   248 px panel), badges with the problem count on the tab and the thumbnails (bottom corner,
   clear of the slide actions), and a dot on layers. Tips (info) don't badge and stay folded
   behind "Show N tips". Clicking an issue goes to its slide and selects its layers. When the
   server has no renderer, the panel says the layout checks are off and why.
4. **Later:** a Preferences switch (lint on/off, which rules), and ignoring an issue on one
   element, which agents should respect too.

## D74 — Frame border and shadow in the inspector

**Status:** Accepted (2026-11-20). Round 5 parity checklist.

1. **Absent until added, Figma style.** "Border" and "Shadow" are inspector sections whose
   header carries **+** (add) or **−** (remove). **Why:** most frames have neither, and five
   empty fields per section would bury Fill & shape (D47's airy rule). An unbordered card
   shows two one-line headers. `Section` gained an optional header `action` and a compact
   `is-empty` state, so later optional sections (effects, per-corner radius) reuse it.
2. **Theme-first defaults.** A new border is 2px (1px is a hairline on a 1920px slide) in
   `$color.border`. A new shadow is the theme's `$shadow.md` token (else the first token, else
   explicit soft values), so it follows theme switches. **Why:** the AI and the theme speak
   in tokens; a hand-added shadow should look like the ones agents add.
3. **Presets, then Custom.** The Shadow menu lists the theme's shadows plus Custom. Custom
   copies the token's values into the frame, so nothing jumps and X, Y, Blur, Spread and
   Color appear to tweak. Picking a theme color for a shadow stores its hex (`ShadowSchema`
   takes hex only), at the shadow's current opacity like any new color, so it stays soft.
4. **Required fields have no reset.** Fields gained `required`: no reset button, and
   clearing one is ignored. A text draft whose commit is rejected (a cleared required color,
   or text that isn't a color) now snaps back to the document's value instead of leaving
   text on screen that was never applied. That also fixes the existing quirk for typos.
5. Edits are ordinary `node.update` merge patches (`{style: {stroke: {width: 6}}}`), the same
   ops agents send (golden rule 1). Pure logic lives in `model/frame-style.ts`.

## D75 — Per-side padding: one field or four, a control shared with radius

**Status:** Accepted (2026-11-20). Round 5 parity checklist.

1. **One field, plus "Individual sides".** The Padding row keeps its usual length field
   (Default, theme tokens, Custom px), with a toggle beside it that opens Top, Right, Bottom
   and Left. **Why:** most frames have even padding, so the common case stays one row; per-side
   values (which agents write as `{ x, y }` or four sides) are no longer read-only "set by AI".
2. **It opens by itself when the sides differ,** so a mixed padding is never shown as one
   misleading value. Turning it on changes nothing; edits do.
3. **Editing one side spells out all four,** so `{ x: 40, y: 20 }` with Left set to 80 becomes
   `{ top: 20, right: 40, bottom: 20, left: 80 }` and no side moves. Core already replaces
   rather than merges across padding forms, and `diffPatch` keeps each patch minimal.
4. **Turning it off keeps the value most sides have** (ties: the top's), as one value, in one
   undoable step. **Why:** a card with one odd side keeps the look of the other three; picking
   "top" alone would follow an accident of order. Per-corner radius should do the same.
5. **Compact side rows.** A side in pixels is the number plus a narrow token menu (▾) on one
   row; a side on a token is the menu alone. **Why:** the first cut stacked "Custom…" over the
   number, eight rows for four sides; one row each keeps the panel airy (D47) while each side
   can still take a theme token, as agents can (golden rule 1).
6. **`SidesField` is generic** (keys, labels, live handlers, a collapse callback) and knows
   nothing about padding, so per-corner radius reuses it after its schema change. The padding
   logic is pure in `model/sides.ts` (`uniformValue` and `mostCommon` are generic too).

## D76 — A File menu and Deck info: the deck's meta, edited and actually used

**Status:** Accepted (2026-11-20). Round 5 parity checklist.

1. **A File menu now, the menu bar later.** The top bar starts with "File" (New deck…, Deck
   info…), a WAI-ARIA menu button (`MenuButton`). **Why:** these commands need a home before
   the full app menu bar exists; the bar will be a row of the same component, so nothing is
   thrown away. Picking a command gives focus back to the button first, so a dialog it opens
   returns focus there when it closes.
2. **Dialogs are native `<dialog>` with `showModal()`.** The browser traps focus, handles
   Esc, makes the page inert and restores focus. **Why:** that's the hard, bug-prone part of
   any modal, and the platform does it right. What we add: focus on the first field (React's
   `autoFocus` runs before the dialog is shown), never leaving focus on a removed field (keys
   sent to a detached element never reach the window, so every shortcut went dead), the
   editor's shortcuts ignoring keys inside an open dialog (Delete on a button must not delete
   layers), and an opacity-only open animation (a transform would shift fixed popups).
3. **Popups go into the dialog they're opened from** (`popupHost`): a dropdown portaled to
   `<body>` from inside a modal dialog is inert, visible but unclickable. Select and the color
   picker use it.
4. **Deck info** edits title, description, authors (comma separated) and language as one
   `deck.updateMeta` with only the changed keys. Limits mirror `DeckMetaSchema`, and errors
   show in place. Language: common languages by name (`Intl.DisplayNames`), or "Other…" for
   any BCP 47 tag, tidied by `Intl.getCanonicalLocales` and named as you type. Validation is
   grammar only, like the schema, so a tag an agent wrote is never rejected.
5. **The meta is used, so the dialog's promises are true.** Agents' deck summaries now show
   "About:", authors and language when set, so they write for that audience in that language.
   The renderer sets `lang` on the slide stage, so screen readers (and hyphenation) follow it.
   **Why:** the dialog's hints said both; before this, nothing read the description or the
   language at all.

## D77 — New deck from the editor, the way agents make one

**Status:** Accepted (2026-11-20). Round 5 parity checklist.

1. **A `create` sync message** (`title`, optional built-in `theme` ID) runs
   `workspace.create`, the same path as MCP's `create_deck`. The new deck becomes the active
   one, so every tab switches to it through the existing `decks` event. **Why:** golden rule 1;
   no editor-only creation path, and an agent's next call sees the new deck as current, as if
   it had made it. An unknown theme is an error that lists the built-in ones.
2. **File → New deck** asks for a title ("Untitled deck", selected so typing replaces it) and
   a theme, picked from the same cards as the inspector's Theme section. Colors and fonts are
   tuned afterwards in the inspector.
3. **An empty deck can be started by hand.** The empty state's "Slides appear here as your
   agent builds them" now also offers **New slide** (or **New deck** when there's no deck).
   **Why:** without it, a deck made by hand was a dead end for anyone not using an agent.

## D78 — Theme styles: a dialog for text styles and the scales

**Status:** Accepted (2026-11-20). Round 5 parity checklist.

1. **A dialog, not an inspector section or a workspace.** Four tabs (Text styles, Spacing,
   Radius, Shadows) open from File → Theme styles… and from the inspector's Theme section,
   which keeps colors and fonts. **Why:** eight text styles of six fields each don't fit an
   inspector column, and a whole workspace for an occasional task is too heavy. Workspaces
   don't exist yet either.
2. **A draft, saved as one `deck.setTheme`.** That's the op `set_theme` uses (golden rule 1),
   so a whole session in the dialog is one undo step. Cancel or Esc drops it. The dialog shows
   each value as itself: the sample text in the style, bars for spacing, a corner for radius,
   a card wearing the shadow. The canvas preview runs too, but the modal covers most of it.
3. **Save merges by group onto the deck's current theme.** Only the groups changed in the
   dialog are written. **Why:** an agent can recolor the deck while the dialog is open, and
   a whole-theme save from the dialog's stale copy would silently undo that. When both sides
   changed the same group, the user's version wins, because they pressed Save last.
4. **Tokens can be added and removed, as agents can.** New names follow the token rule
   (letters, digits, `-`), and a new token starts as a copy of the selected one. A token the
   deck uses (an exact `$group.name` reference anywhere in the slides) can't be removed, and
   the dialog says how many layers use it. **Why:** removing it would leave broken references
   that lint would then flag.
5. **The units people expect.** Letter spacing shows in % like Figma (stored in em, the unit
   agents write, to 0.0001em so nothing is rounded away), weights by name ("Semibold · 600")
   with an agent's in-between weight kept, and case options shown in their own case.
6. **Enter and Esc act on the field** (`Dialog`'s `fieldKeys="field"`). Enter commits it and
   Esc reverts it, as in the inspector; only the buttons save or close. **Why:** in a dialog
   with dozens of fields, Esc to fix a typo must not throw away the whole draft.
7. **App dialogs open from anywhere** through a small store (`dialogs.ts`), and App renders
   them at the top level. **Why:** a dialog inside the inspector would unmount, losing its
   draft, whenever the inspector re-keys (for example, when Follow AI switches slides).

## D79 — Plugins extend the app, sandboxed like Figma

**Status:** Accepted (2026-11-20). Extends D22, which stays the contract for element types.

The user wants plugins like Blender's, Obsidian's and Figma's: plugins that add **tools**
(commands, panels, automations), not only new kinds of content. D22 only covers element
types (text, chart, lottie…). Of the three trust models, the user chose **Figma's: plugin
code runs sandboxed** and reaches the app only through an API. **Why:** Veloce is a FOSS app
people will install community plugins into, and it runs in Electron, where a trusted plugin
(Obsidian, Blender) gets the whole computer. Decks are also shared, and opening a deck
someone sent you must never run their code unsandboxed.

1. **One plugin package, several contributions.** A plugin's manifest declares what it
   contributes: commands (with menu places and default shortcuts), panels, and element types
   (D22). It declares them statically, so the app can list, search and show them without
   running plugin code. It also declares an `apiVersion`: the plugin API is semver'd, and
   frozen as v1 at 1.0.
2. **The sandbox.** Each third-party plugin runs in its own sandboxed iframe with an opaque
   origin (no `allow-same-origin`) and a strict CSP: no network unless its manifest allows a
   domain, and no Node, filesystem or Electron APIs ever. Plugin panels are sandboxed
   iframes too. Everything crosses a `MessageChannel` as an async RPC. **Why:** the browser's
   own isolation is the most battle-tested sandbox we can ship without native code; this is
   Figma's model (logic plus an iframe UI over `postMessage`).
3. **The document API is ops (golden rule 1).** Plugins read the deck, the selection and
   changes, and write only through transactions with a new origin, `plugin:<id>`. **Why:** a
   plugin then gets everything agents get, with no special cases: validation, per-origin
   undo, History ("Chart Maker changed slide 3"), Revert (D71) and lint. A plugin can't make
   a change the user can't see or take back.
4. **Commands are the extension point.** The menu bar, the command palette, the tool bar and
   keyboard shortcuts all read one command registry, and built-in commands register through
   it exactly as plugins do (golden rule 6, extended from elements to commands). **Why:**
   round 5 builds the menu bar and palette next. Designing their registry as the public
   API now is cheap; retrofitting it later isn't.
5. **Permissions, asked once.** Plugins can read the open deck and edit it through
   transactions by default (an edit is always visible and undoable). Anything else is
   declared and shown at install: network domains, asset upload, clipboard. A plugin that
   asks for more in an update is disabled until the user agrees. Plugins keep their own
   settings in plugin storage, outside decks.
6. **Clean lifecycle, like Obsidian.** Enabling loads a plugin, and disabling removes
   everything it registered (commands, panels, element types, frames, listeners) with no
   restart. The conformance kit checks this, as it checks elements' `dispose()`.
7. **Content plugins in decks.** A deck already records the element plugins it uses
   (`plugins.lock.json`). Opening a deck never installs or runs a plugin by itself. A missing
   plugin's elements show a placeholder that names the plugin. Third-party element types
   mount inside the sandbox; the renderer drives `seek(t)` over RPC and waits for the frame
   before capturing, so export stays deterministic (golden rule 3).
8. **First-party plugins** (`veloce.*`, shipped in the app and reviewed with it) use the same
   API but can be hosted in-process. **Why:** a sandbox per text box would cost too much
   for elements on every slide. The API is the same; only the transport differs, and the
   conformance kit runs plugins both ways.
9. **Agents can use plugins.** A command can opt in to being an MCP tool, with an input
   schema (golden rule 5). The agent calls it, and its transaction carries the plugin's
   origin. Agents work with no editor tab open (golden rule 2), so these commands run in the
   server's headless render page, the one that already measures slides for lint. This is a
   capability Blender, Obsidian and Figma don't have.
10. **Installing.** For 1.0: from a file or a folder, plus a developer mode that loads an
    unpacked folder and reloads it on save. A plugin directory and marketplace come after 1.0.

**Not decided yet (settle when the phase starts):** whether plugin logic gets a Worker
inside its iframe; the exact RPC shape (a typed proxy generated from the API's types is
likely); the package format and signing.

## D80 — A shape's outline uses the frame's Border section

**Status:** Accepted (2026-11-20). Round 5 parity checklist; extends D74.

1. **Strokes are found by their schema, not by their name.** A prop whose JSON Schema is
   `StrokeSchema`'s shape (a color, a number width, an optional line style, nothing else)
   is a `stroke` field. **Why:** golden rule 5. Any plugin that uses `StrokeSchema` gets the
   editor, not only shapes, and an unrelated object that happens to have `color` and `width`
   isn't mistaken for one.
2. **Same UI, same defaults as a frame's border.** A stroke field renders as its own Border
   section below the element's properties: **+** adds a 2px line in the theme's border color,
   with color, width and style, and **−** removes it. The helpers take a path (`style.stroke`
   for frames, `props.<key>` for elements), so the two can't drift apart. **Why:** a shape's
   outline was read-only, so only agents could add one. People shouldn't need to learn two
   UIs for the same line.
3. **The roadmap item for nested props shrinks to the image focus point.** It was the only
   other read-only built-in prop. A generic editor for any nested object waits for
   third-party plugins (D79) that actually need one.

## D81 — Adding layers: tools to draw, an Add menu at the pointer, one command registry

**Status:** Accepted (2026-11-20). Builds D62's tool bar; starts D79 §4's command registry.

The user asked for Blender's way in: click a tab to pick what to add, **or** press Shift+A
to open it where the cursor is. Both, plus Figma's drawing tools.

1. **Tools draw; the Add menu adds at a spot.** The tool bar (Select V, Frame F, Rectangle R
   / Ellipse O in one slot, Text T, Image, Hand H) arms a tool: a click adds the layer at its
   default size, a drag draws it (Shift: square, Alt: from the centre), live-previewed. After
   one layer it's back to Select, and Esc goes back too (Figma). **Why:** single letters are
   the fastest path for the few things added all the time, and they're what Figma, Keynote
   and PowerPoint users look for.
2. **The Add menu opens at the pointer, searchable.** Shift+A over the canvas opens it there,
   and the layer lands there. A right-click on the canvas opens the same menu, and so does
   the tool bar's ➕. Typing filters it by word starts ("circ" → Ellipse), arrows and Enter
   pick, and the last three used sit on top (per viewer, in browser storage). **Why:** six
   tool buttons can't hold what plugins will add (charts, code, video…), but a searchable
   menu can. The right-click and the tooltip teach Shift+A, which nobody guesses.
3. **Where it lands follows the drag-and-drop rules.** The innermost unlocked frame under the
   point; in a stack or grid, the slot nearest the point (free layers aren't slots); in a free
   frame, centred on the point and kept inside it. Away from the canvas (the ➕ button,
   Shift+A over a panel) it goes where a paste would: into the selected frame or after the
   selected layer. **Why:** one mental model for "where does this go", and golden rule 4:
   in a stack the engine places it, we only choose the slot.
4. **One `node.insert` per layer (golden rule 1).** New layers use theme tokens (a frame is a
   stack card in `$color.surface` with `$radius.md`; shapes take the plugin's default fill),
   and a new text layer starts typing with its "Text" placeholder selected, so typing
   replaces it and nothing empty is left behind. **Why:** undo, History, Revert and the AI's
   view of the deck need nothing new, and agents never meet an empty text layer.
5. **One command registry (D79 §4).** Each tool and each Add entry is a command (ID, label,
   icon, shortcut, menu, enabled/checked, run) in one registry that the tool bar, the Add
   menu, the folded narrow-window menu and the keyboard all read. The Add menu lists every
   registered element type, so a plugin's element appears without editor code. Shortcuts
   need exactly their modifiers and are ignored while typing. **Why:** the menu bar, the
   command palette and plugin commands then become more views and more entries, not new
   plumbing. The older shortcuts (undo, align, group…) move in with the menu bar.
6. **The tools stay centred.** The top bar is a three-column grid; the sides shrink and
   truncate, so the AI's activity pill appearing never shifts the tools under the pointer.

## D82 — An image's focus point is a dot on the picture

**Status:** Accepted (2026-11-20). Round 5 parity checklist (its last item); extends D80.

1. **Found by its shape, like a stroke (D80).** A prop that is exactly `{ x, y }` numbers, on
   an element whose schema also has an asset prop, is a focus on that picture. **Why:** golden
   rule 5. Any plugin with a picture and a point gets the control (a video's poster frame, a
   map pin), and a point with no picture to aim at stays read-only rather than guessing.
2. **The picture shows the result, not just the point.** The inspector shows the whole
   picture with the part the layer keeps lit and the cropped-away rest dimmed (for `cover`,
   the default fit; from the layer's size on the slide), plus a percentage readout. Drag
   the dot or click anywhere on the picture; the slide previews it live, and releasing is
   ONE transaction. **Why:** "focus 0.3, 0.2" means nothing until you see what's cut off;
   two number fields would have been parity on paper only.
3. **Keyboard too (WCAG 2.5.7).** The dot is a slider: arrows move it 1%, Shift 10%,
   committed when the key is released (one undo step per press); Esc puts it back. Reset
   clears it to the centre (the prop removed, as for any field).
4. **Stored to 0.1%, kept on the picture.** Values are clamped to 0–1 and rounded to three
   decimals. Out-of-range values an agent wrote still render (the renderer is unchanged)
   and show clamped. **Why:** no schema change, so no file-format change.

## D83 — A free canvas with structured blocks; layout says where things rest, not how they move

**Status:** Accepted (2026-11-20). Builds on D3, D49 and D50; doesn't change D3's engine or
the file format.

A slide made by hand started as the same centred column agents build, so dragging reordered
instead of placing, and the slide's own layout couldn't be changed at all (its root frame
can't be selected). Every hand-made deck tool (Keynote, PowerPoint, Canva, Figma) is a free
canvas at the slide level, with structure opted into per block.

1. **Slides made in the editor start Free** (`HAND_SLIDE_LAYOUT`, `{ mode: "absolute" }`).
   Agents' slides still start as a stack (`createSlide`). **Why:** people place things;
   agents describe structure and do pixel maths badly (D3). Both kinds of slide are the
   same document, so either can be edited by the other.
2. **The slide's layout lives in the Slide section** ("Layout": Free / Stack / Grid and that
   mode's settings), the same `LayoutSection` a frame shows as "Auto layout". Stack/Grid →
   Free moves nothing (D50). Free → Stack/Grid re-arranges the layers, so it shows a toast
   with Undo instead of asking first (the app's rule for edits that change a lot).
3. **Add auto layout (Ctrl+Alt+A, a layer button, a registry command).** It reads the
   arrangement already on screen: layers spread out sideways become a row, else a column;
   reading order along it; their average spacing as the gap; cross-axis start. Several free
   layers are wrapped in a stack that hugs them, at their corner (in front of what they were
   in front of). One Free frame becomes a stack in place, padded by where its children sat.
   Layers already in a flow are grouped like Ctrl+G, whose frame copies their flow. One
   transaction. **Why Ctrl+Alt+A:** Figma's Shift+A opens the Add menu here (D81).
4. **Agents see and keep a Free slide.** The outline shows `[at x,y]` for every layer placed
   by its position (an absolute frame's children too, not only `positioning: "free"`), and
   `get_docs("layout")` says to keep a person's arrangement and not switch their root.
5. **Layout is where a layer rests; motion is a transform on top; depth is a transform too.**
   The rule for Phase 4: animations move layers with transforms and opacity (x, y, z,
   rotations, scale, blur) relative to their rest position, whatever placed them. Free
   layers suit motion paths and hand-made Magic Move; stacks add layout animations (FLIP:
   measure before and after, animate the difference) and staggering in reading order.
   Nothing animates width or height frame by frame (it reflows the slide every frame and
   breaks `seek(t)`). 2.5D (perspective, z depth) is transform state on frames and layers;
   real 3D scenes are plugin elements with their own camera on the one clock. **Why:** this
   is how motion tools keep layout and animation from fighting, and it means the free/flow
   choice never limits what can be animated.

`model/auto-layout.test.ts` covers the flow guess and each case; `phase3-free-canvas.test.ts`
covers it in real Chromium (Free without a pixel moving, Ctrl+Alt+A, the toast's Undo, new
slides Free).

## D84 — Crop mode: a `crop` rectangle, edited on the canvas like Figma's

**Status:** Accepted (2026-11-20). Extends D82 (focus point) and D83.

Images could only be fitted (cover/contain/fill) and aimed (focus), so resizing one re-fitted
the picture and nothing kept a chosen part of it.

1. **`crop: { x, y, w, h }`, fractions of the picture** (`CropSchema` in core), on the image
   element. It must stay on the picture (x + w ≤ 1, y + h ≤ 1), so a crop never shows empty
   space; the error shows a valid example. Fractions, not pixels, so replacing the asset or
   optimizing it (D67) keeps the crop. No format version change: it's an optional prop.
2. **Rendered as CSS `object-view-box`.** The picture is cut to the crop first, then `fit`
   and `focus` apply to that part as before, and the percentages are of the picture itself,
   so the plugin never needs its pixel size. **Why:** a few lines instead of a wrapper that
   needs the picture's size before it loads. Chromium only, which is every surface that
   renders a deck today (Electron, the headless renderer, export). An HTML export for other
   browsers will need a fallback (a positioned `<img>` in a clipping box).
3. **Found by its shape, like the focus (D82):** an `{ x, y, w, h }` number prop next to an
   asset prop is a crop field, so a plugin's picture element gets crop mode too.
4. **Crop mode on the canvas.** Double-click an image (or Crop image in the inspector) to
   enter it. The whole picture shows behind the layer, dimmed outside it: drag inside the
   layer to move it over the picture, drag the dimmed picture to pan it behind the layer,
   drag the layer's edges to trim, drag the picture's round corner knobs to scale it (Alt:
   from its centre). Moving and trimming keep the picture put on the slide and change the
   layer's position and size. **Why move, not pan, inside:** you grab the selection, as in
   Photoshop, Canva and phone photo editors (the first version panned there, and moving the
   selection is what people reached for). A layer its stack or grid places can't move, so
   there the picture pans the other way: the same part comes into view. Enter, Esc, a double-click, a click elsewhere or another selection leaves.
   Entering and leaving are view state; each gesture is one "Crop image" transaction (crop,
   plus size and position for a trim). The maths (`model/crop.ts`) works in the layer's own
   axes, so rotated layers crop the same way. With no crop yet, it starts from what the
   layer shows now (cover, aimed by the focus).
5. **Outside crop mode:** dragging an image's corner keeps its aspect ratio unless Shift is
   held (the other way round from other layers, like Keynote and Canva), so resizing scales
   the picture instead of re-cropping it; edges still change the shape. Ctrl/Cmd-dragging any
   handle trims, like crop mode (Figma's quick crop), read live during the drag.
6. **The inspector:** Crop shows Crop image / Done, how much is kept, and Reset (the whole
   picture again). Focus hides while a crop is set: with the layer at the crop's shape there's
   nothing left for it to aim.

`model/crop.test.ts` covers the maths; `phase3-crop.test.ts` covers crop mode, both resize
rules and reset in real Chromium.

## D85 — Grids align their items across the cell too (`justify`)

**Status:** Accepted (2026-11-20).

A grid had only `align` (vertical, CSS `align-items`), so any layer narrower than its
column sat at the column's left: a 200px logo couldn't be centred in its cell.

1. **`justify` on grid layouts**: start | center | end | stretch (default stretch), rendered
   as CSS `justify-items`. **Why `justify`:** it's CSS's word for the inline axis and what
   stacks already use for their main axis, so agents guess it; stack values like
   space-between don't apply to one item in a cell, so a grid takes the four alignments
   only. Optional and additive, so no format change.
2. **Sizing follows it**, as `align` does for height: `"auto"` width stretches across the
   cell only while `justify` is stretch (`stretchedBy`), `"hug"` fits its content and
   follows `justify`, fixed widths are placed by it, `"fill"` always stretches. Grouping a
   grid's layers copies `justify` with the rest of the flow (D54).
3. **The inspector names the axes:** a grid shows Horizontal (Left / Center / Right /
   Stretch) and Vertical (Top / Middle / Bottom / Stretch) instead of one "Align". Stacks
   keep Align and Justify, where cross and main axis is what matters.
4. **Agents:** `get_docs("layout")` documents both, with the logo example.

`phase3-grid-align.test.ts` covers it in real Chromium.

## D86 — The selection's size badge

**Status:** Accepted (2026-11-20).

1. **Always under the selection, not only while dragging:** `176 × 36` in slide pixels,
   centred under the selection's on-screen bounds. One layer shows its own size (rotation
   aside, like the inspector's Width and Height); several show the size of their bounds.
   Whole pixels, or one decimal when a size isn't whole (text that fits its content).
2. **Live, from the canvas:** it's measured from the rendered layer, like the outlines, so
   during a resize it follows the preview with no extra plumbing. The resize and trim
   drags dropped their own size badge at the pointer, which only repeated it; rotate (°)
   and crop scale (%) keep theirs.
3. **Clear of the rotate knob:** when the knob shows below the layer it pushes the badge
   further down (where the knob is, from the layer's rotation); otherwise the badge sits
   8px under the selection. Hidden while typing and while drawing a marquee.

## D87 — On-canvas gradient handles

**Status:** Accepted (2026-11-20). Fulfils D66 §8. §3's linear and radial handles amended by D88.

1. **They show while the paint picker edits a gradient,** on what it paints: the layer, or
   the slide for its background. The layer's resize and rotate handles step aside meanwhile,
   like Figma's. Closing the picker (or leaving the gradient tab) removes them.
2. **The picker stays the owner.** It publishes the gradient it shows, its selected stop and
   its own preview/commit in a small store (`gradient-edit.ts`); the canvas draws from that
   and changes the gradient through the same calls. **Why:** one path for both, so a drag on
   the canvas is one undo step with the same label as a drag on the stop bar, the selected
   stop is shared, and a drag on the bar shows on the canvas live.
3. **What each kind gets**, all in the layer's own axes (the handle layer is sized and
   rotated like the outline), matching what CSS draws (`model/gradient-handles.ts`):
   - linear: its gradient line through the box, as long as CSS makes it; the end knobs
     turn it (Shift: 15° steps). The schema stores an angle, not two points, so the ends
     turn the gradient about the centre rather than moving freely;
   - radial: the centre knob moves the centre; the stops show on a ray to the farthest side;
   - angular: the centre knob, and a knob on a ring that turns where it starts.
4. **Stops are chips beside the guide, on a stem,** not on it. **Why:** a linear
   gradient's 0% and 100% stops sit exactly on its end knobs, and a radial gradient's 0% on
   its centre; beside the line every handle stays grabbable. Drag a chip along to move it,
   away to remove it (at least two stay); click the guide to add a stop colored like the
   gradient is there.
5. **Esc cancels a drag and leaves the picker open:** the popover listens first, so it
   skips Esc while a handle is dragged. Middle-button and Space still pan.

## D88 — Gradients placed freely, and Delete removes a stop

**Status:** Accepted (2026-11-21). Amends D87 §3.

1. **Gradients aren't locked to their box (Figma lets you place them anywhere).** Additive,
   optional fields (format v1 hasn't shipped, so no migration):
   - linear `start`/`end` (default 0 and 1, bounds ±10): where offsets 0 and 1 sit along
     CSS's gradient line, as fractions of it. CSS: each stop at `start + offset·(end − start)`
     percent, which can run past 0–100%;
   - radial `radius {x, y}` (fractions of the box's width and height, > 0): the ellipse
     offset 1 reaches, CSS `rx% ry% at …`. Unset is still `farthest-side`;
   - radial and conic `center` may sit outside the box (the schema never limited it; the
     handles kept it inside).
2. **A linear gradient still runs through the box's centre.** Its knobs go anywhere along
   and around it: the dragged knob lands under the pointer, the gradient turns about the
   centre, and the other knob keeps its place along the line. **Why not two free points
   like Figma:** sliding a linear gradient sideways changes nothing it draws, and two
   points only become a CSS angle with the box's pixel size, which CSS can't know for a
   hug or fill layer. Rendering it any other way (an SVG image) would bake theme colors in,
   losing live theme switches (tokens are CSS variables). So the only visible freedom
   Figma's points add is the ramp's start and end, which `start`/`end` give.
3. **Radial gradients get size knobs** on their ellipse (dashed outline), horizontal and
   vertical; Shift keeps the proportions. Moving the centre pins the size it showed, so the
   glow keeps its shape instead of growing with the distance to the far side.
4. **Delete and Backspace remove the selected stop while the handles show,** wherever the
   stop was selected (canvas chip or the picker's bar), and never delete the layer whose
   paint is open. With two stops left, a toast says a gradient needs two. Typing in a field
   still edits the text. **Why:** deleting the whole layer while editing its fill was a
   trap (before, only a focused stop on the bar caught the key).
5. **Contrast lint follows:** the gradient sampler reads a sized ellipse (`40% 50% at …`,
   verified against what Chromium reports); stops past 0–100% already parse.

## D89 — Every shortcut is a command; the menu bar is a view of the registry

**Status:** Accepted (2026-11-23). Completes D81 §5; round 5's menu bar.

1. **No hard-coded editor keys left.** Undo/redo, the clipboard, duplicate, delete, select
   all/parent/children, edit text, align, distribute, group, auto layout, layer and slide
   order, slide navigation, zoom and the panels are registry commands. One dispatcher
   (`installCommandKeys`) finds the command for a key press; App's 100-line handler and the
   canvas's zoom keys are gone. Gestures stay where they are: arrow nudging (a live preview
   committed on release), Space to pan, F2 in the Layers panel, text formatting inside the
   text editor, and Delete on a selected gradient stop (D88 §4, which runs first). **Why:**
   the command palette, Preferences → Keymap and plugin commands (D79 §4) need every
   command in one list, with its key.
2. **A command says when its keys apply, not just whether it can run.** New spec fields:
   `moreKeys` (Ctrl+Y for Redo, PageDown for Next slide, never shown), `matchKey` (zoom's
   "+" is matched by the character typed, per layout; the clipboard's keys return false
   because the browser's copy/paste events carry them), `inFields` (`"always"` for zoom,
   `"dropdown"` for undo, D73's pass-through), `repeat` (held keys repeat only where it
   makes sense: undo, duplicate, slides, reorder; never Delete) and `keyWhen` (the arrows
   change slides only with nothing selected; Delete removes the slide only from the slide
   list). A key goes to the **first registered command that applies**, so one key can mean
   several things by context: Esc leaves a tool, else selects the parent; Enter edits a text
   layer, else goes into a frame; Delete removes layers, else the slide; Alt+↑/↓ moves a
   layer, else the slide. A test lists the keys shared on purpose and fails on any other
   clash. **Why VS Code's model (`when` on the key, separate from enablement):** the menu
   must still run "Delete slide" when focus isn't in the slide list.
3. **Zoom keys work in fields; the rest wait their turn.** The dispatcher listens twice: in
   the capture phase for `inFields: "always"` commands (fields that stop their keys can't
   swallow Ctrl + "+"), and in the bubble phase for everything else, so menus, the rename
   field, the Add menu and the text editor handle their own keys first. A modal dialog owns
   the keyboard. Commands reach the canvas camera through `camera-controls.ts`, registered
   while the canvas is mounted.
4. **Menu bar: File, Edit, View, Insert, Slide, Arrange, Help.** Each command names its menu
   (`menu`) and group (`section`, a line between groups), so a plugin's command lands in its
   menu without editor code. The roadmap listed six menus; **Slide** was added (new,
   duplicate, delete, reorder) like Google Slides and Keynote, because slide commands in
   Edit or Insert are hard to find. Menus are text only, a check column when an item can be
   checked (panels are radio items, Follow AI a check box), shortcuts on the right. It
   behaves like a desktop menu bar: ←/→ move between menus, open or closed, and while one
   is open, pointing at another opens it. **Why:** this is what Figma, Google Slides and
   every desktop app teach (familiar interactions).
5. **Clipboard from the menu:** Cut and Copy run `execCommand`, which fires the same copy
   event the keys do, so layers reach the system clipboard. Browsers never let a page read
   the clipboard from a click, so Paste from the menu shows a toast naming Ctrl+V (Google
   Docs does the same). The desktop app (Phase 7) can paste from the menu for real.
6. **Narrow windows:** below 1600 px the undo/redo buttons go (the Edit menu and Ctrl+Z
   remain); below 1280 px the menu bar folds into one ☰ menu with each menu's name as a
   heading, scrolling if it's taller than the window. **Why:** at 1440 px (the common
   laptop) the deck name was cut to three letters; tools stay centred (D81 §6).
7. **Help → Keyboard shortcuts (Ctrl+/)** lists every command with a key, by menu, plus the
   canvas gestures. It's a view of the registry, so plugin shortcuts appear there too, and
   Preferences → Keymap grows from it.
8. **No zoom pill on the canvas** (it was D60's): View holds zoom in/out, fit, 100% and
   selection, each with its key, so the floating pill only covered the slide's corner.
   **Trade-off:** the zoom percentage is no longer shown anywhere; if it's missed, it goes in
   the top bar (Figma's spot), not back on the canvas.

## D90 — Workspace panels resize and collapse; the switcher waits for a second workspace

**Status:** Accepted (2026-11-24). Implements D53 §1–3.

1. **A workspace is a preset of panels** (`model/workspace.ts`, pure): each panel has a
   label and, if its edge resizes it, a size range and the most of the window it may take
   (left panel 180–400 px, at most 20 % of the width; inspector 260–480 px, at most 26 %).
   Design is the only one; Phase 4 adds Animate and Present as more presets. **Why:** D53
   keeps workspaces as views over the same deck, so a preset is all a workspace needs.
2. **No switcher until there's a second workspace.** **Why:** a switcher with one choice is
   an empty control, and D53 §3 already rules out empty tabs. The layout is already stored
   per workspace, so Phase 4 only adds presets and the switcher.
3. **Side panels resize by their edge, VS Code's sash:** drag to resize; drag past half the
   minimum to collapse (the size is kept for reopening) and back out to reopen; double-click
   for the preset size. The edge lights up after a short rest. It's the WAI-ARIA window
   splitter, so the keyboard works too: arrows resize (Shift: ×4), Home/End go to the
   smallest/largest, Enter collapses or reopens. Its keys never reach the editor's own (the
   arrows change slides there).
4. **Collapsed side panels come back** from a button in their corner of the canvas, from
   View → Left panel / Inspector (check boxes), or Ctrl+\ for both (Figma's Show/Hide UI).
   Alt+1–4 or View → a tab opens the left panel on that tab.
5. **Speaker notes only collapse,** from their header (PowerPoint's Notes button) or View.
   **Why:** they already grow with their text, so a height to drag would fight that.
6. **During a drag the panel is sized directly in the DOM** (`--panel-size`), and the layout
   is saved once, on release. **Why:** the layout re-renders the whole editor, and doing that
   on every pointer move is wasted work.
7. **The layout is stored per browser profile (localStorage), not in the settings file.**
   **Why:** it's how this window was left, like VS Code's layout, not a preference (D53 §5).
   A stored layout is parsed defensively (unknown workspaces or panels and broken values are
   dropped, sizes clamped), so another version's layout can't break the app. Trade-off: the
   web editor on another port or machine starts from the presets.

## D91 — Preferences: one settings file the server owns, applied live

**Status:** Accepted (2026-11-24). Implements D53 §5.

1. **One file per user, owned by the server** (`SettingsStore`, doc-server): where each OS
   keeps app settings (`~/.config/veloce/settings.json` on Linux, `%APPDATA%\Veloce` on
   Windows, `~/Library/Application Support/Veloce` on macOS), or `--settings` /
   `$VELOCE_SETTINGS`. Never in a `.veloce` file, never an op: no undo, no history, agents
   don't change it. **Why:** they're how this person works, not the deck (D53 §5); the
   server already owns every file, and Electron will use the same folders.
2. **No setting ships that does nothing.** The Interface tab (UI scale, light/dark) waits
   for Phase 7: CSS `zoom` on the page moved every popover (the View menu opened 27 px off
   its button at 125 %), while Electron's zoom factor scales everything consistently; and
   there's no light token set yet. A tab with nothing in it would be an empty tab (D53 §3).
3. **One Zod schema in core** (`SettingsSchema`) serves the file, the sync protocol and the
   dialog. Reading is forgiving field by field: a missing, broken or out-of-range value
   falls back to its default and the rest is kept; a file that isn't JSON is copied to
   `settings.json.broken` before anything overwrites it. Writing is strict: a patch with an
   unknown field or a bad value is refused with the field named. A `version` field leaves
   room for a migration. **Why:** a hand edit or another version's file must never stop
   the app from starting, and nothing invalid ever gets written.
4. **Live over the sync socket.** Every tab gets a `settings` message on connecting and after
   every change; `settings.update` changes some fields. The server applies the autosave
   pause and undo depth to the running workspace at once (the undo limit is read at each
   step). The decks folder and the port apply at the next start, and the dialog says what's
   in use now. Precedence at start: a flag, then the environment, then the setting, then
   the default, so a one-off `--port` never changes what's saved. **Why:** settings are
   server state like the deck, so no tab can disagree with the file.
5. **No Save button** (VS Code, Figma): each change applies and is saved at once, and
   nothing changes optimistically (the server answers in about a millisecond). Fields read
   like the inspector's: the default as a grey placeholder, a changed value with a reset
   button.
6. **What each setting changes:** Snapping off works like holding Alt on every drag. The
   nudge distances replace 1 / 10 px. Lint off, or a muted rule, only changes what this
   editor shows (the Issues tab and badges): agents always get every issue. Follow AI sets
   the top bar switch when the setting arrives or changes.
7. **Keymap is the shortcut list with a search** (by name, keys or keywords), the same view
   of the registry as Help → Keyboard shortcuts (D89). Rebinding waits for after 1.0.

## D92 — The command palette: one search over commands, settings, slides and layers

**Status:** Accepted (2026-11-24). Implements D53's palette; reads the registry (D81, D89).

1. **Ctrl/Cmd+K** opens it (Figma, Linear, Slack, Notion), and so does **View → Command
   palette…**. Ctrl/Cmd+Shift+P works too, unlisted, for VS Code hands. A search box near
   the top of a dimmed window; arrows, Enter, Esc; a press outside closes it; focus goes
   back where it was. **Why:** one place to reach everything is what keeps a big app easy
   to learn, and it's the one most tools agree on.
2. **It lists the registry**, so every menu command, tool and Add menu layer is in it with
   its keys, and a plugin's commands will be too with no extra code (D79). A command can
   opt out (`palette: false`): key-only plumbing (Esc's "Back to Select") and the palette
   itself. **Commands that can't run now stay listed, dimmed and last**, and Enter leaves
   them alone. **Why:** hiding them makes "Align left" look missing when nothing's selected
   (JetBrains' Find Action does the same).
3. **Settings:** on/off ones (Snapping, Check slides, Follow AI at start) flip in place with
   a check mark; the rest open Preferences on their tab. **Slides** (by number, name or first
   text) go to that slide; **layers** of every slide go to the slide and select the layer.
4. **Ranking:** every word typed must start a word of the name, its context (menu, slide)
   or its keywords. The best matches lead, whatever their kind: a label that starts with
   the query, then whole words, then word starts, then context or keywords. Sections
   (Commands, Settings, Slides, Layers) follow their best match. So "1" puts Slide 1 before
   Zoom to 100%, and "snapping" puts the setting before Preferences…. Words are letters
   and digits of any script ("Café", "日本"). Each kind shows its best few (layers 12), so
   a deck with thousands of layers stays instant. **Why:** a fixed kind order made the
   first result wrong for numbers and setting names, which the test caught.
5. **With nothing typed:** the last 5 commands run (this browser, like the Add menu's
   recent list; storage is optional), then every command.

## D93 — Versions: named copies of the deck, kept inside its file

**Status:** Accepted (2026-11-24). Round 5's "snapshots" (the sync protocol's `snapshot`
message is something else, so code and UI say "versions").

1. **Inside the `.veloce` file:** `versions/<id>.json`, each `{ name, savedAt, deck }` with
   the whole deck. Asset files are shared with the deck by content hash, so a version
   costs its JSON (a 6-slide deck: ~4 KB zipped). A format addition: an older reader skips
   the folder as unknown files, and no Veloce has shipped without it. **Why not beside the
   file:** a copied, mailed or moved deck would lose its safety net, and the format
   promises one self-contained file.
2. **Untrusted like the rest of the file, never fatal:** each version is migrated and
   validated like the deck, its assets hashed (each file once), and a version that isn't
   JSON, is too new, is invalid or misses an asset is skipped with a warning while the
   deck opens. Writing refuses bad version IDs and bytes nobody registers. At most 100
   versions per deck. **Why:** a damaged version must never cost you the deck.
3. **Saving and deleting aren't ops:** they change no slide, so there's nothing to undo,
   and they're the user's file management, not edits. The file is written at once (not
   after the autosave pause), and every tab of the deck gets the new list. Delete asks
   twice ("Delete … for good") because it can't be undone.
4. **Restore is one ordinary transaction** (`restoreOps`): remove every slide, drop the
   assets the version didn't have, add the ones it had, insert its slides, and set its
   theme and meta if they differ, as the client's origin. So Ctrl+Z (or the toast's Undo)
   brings back what was there, including an agent's rewrite, and agents hear about it like
   any change (D71 §5). Not the stage: no op changes it. **Why remove-and-insert every
   slide:** plain and always correct; the history holds a big step only as long as it
   holds any.
5. **Read-only preview** in File → Versions: the version's slides drawn by the same
   renderer from the deck the server sends (`version.open`), so nothing in it can be
   edited. The server keeps every version's asset bytes (the sweep, D65) and serves them
   (`assetInfo` checks the versions too), so a version's images show and come back on
   restore.
6. **Kept out for now:** agents saving versions (an MCP tool, or a version made
   automatically before an agent's first change of a session), renaming, and comparing
   versions. **Privacy:** a shared file carries its versions, old content included.
   Delete version clears them; Phase 8 adds "Save a copy without versions", and exports
   never include them.

## D94 — Components: saved subtrees, inserted as plain copies

**Status:** Accepted (2026-11-24). Round 6. Linked components stay in "After 1.0".

1. **Copy on insert, never linked.** A component is a template node plus a few params;
   inserting one (`instantiateComponent` in core) makes an ordinary node with fresh IDs.
   Nothing on a slide points at a component, so undo, morph, lint, export and every op work
   on copies as they do today, and changing or deleting a component never touches its
   copies. **Why:** linked instances need an override model and invertible ops across
   instances (After 1.0); copies give agents the win now (a card defined once instead of
   rebuilt 4–8 times per slide) with no new rules anywhere else.
2. **Stored per deck, in `document.json`:** `components` keyed by name, omitted when there
   are none. A format addition: optional, so files without it mean what they did, and no
   Veloce has shipped without it. Names are words in any script joined by single spaces,
   `-` or `_` (agents type them in `use`), unique ignoring case. At most 200 per deck, 20
   params each. Template IDs are their own namespace (a copy gets fresh ones).
3. **Saving and removing are ops** (`component.save`, `component.remove`), each with an
   exact inverse, unlike versions (D93 §3). **Why:** a component is part of the document an
   agent builds with, so it's undone with the change that made it (undo per origin, golden
   rule 7), agents hear about it, and versions restore it (`restoreOps` diffs components).
   A component's image counts as a use: `asset.remove` is refused under it, and its bytes
   are kept.
4. **Params are pure data:** `{ description?, targets: ["<node ID>.<field>"…] }`. Inserting
   `{ "use": "Card", "with": { "title": "Q3" } }` writes each value at its targets (`null`
   removes the field), then the copy is validated like any node: a value that doesn't fit
   is reported against its param (`with.title: …`), an unknown param suggests the nearest.
   Targets can't write `id`, `kind`, `type` or `children`, only fields an edit may change,
   and writing walks own keys only (no prototype keys, even `constructor`). No code, no
   expressions. **Why:** the schema stays the one source of truth for what's valid
   (golden rule 5), and a malicious file can't do more than a bad edit.
5. **Readable IDs for copies:** the copy's root takes the given `id`; inner nodes get
   `<copy id>-<template ID>`, without the template root's prefix (`card-title` in copy `c1`
   is `c1-title`), or a generated ID when that's taken. **Why:** an agent can edit a copy's
   title right after inserting it, without reading the slide back.
6. **MCP:** `save_component` (a `node` like upsert_slide's, or `from` a node on a slide;
   params as one target, a list, or `{ description, targets }`; replacing needs
   `overwrite: true`) and `list_components` (params and template outline). `{ use, with }`
   works anywhere a node goes, and is expanded where MCP input is normalized, so core ops
   and the undo log only see plain nodes (golden rule 1). The deck summary names the
   components; `get_docs("components")` explains them. save_component lists a compact
   schema (its `node` is upsert_slide's), keeping tool listings small.
7. **Editor:** Arrange → Save as component… (one layer; no shortcut, Ctrl+Alt is AltGr,
   D89) offers each text as a param, renamable or left out, and drops where the layer sat
   (position, anchor, free): a copy is placed where it's inserted. The Components tab
   (Alt+5) lists them A to Z with a preview: the template laid out at the deck's stage
   size, the camera framing its measured box (at most 50%). A click inserts a copy where
   the Add menu would put a layer; the bin deletes the component (one undo step, copies
   stay). The command palette finds components by name ("Insert component").
8. **Kept out for now:** dragging a component onto the canvas, editing a component in
   place, a library shared between decks, and linked instances (After 1.0). Slide layouts
   come next, as slide-level components with the same `use`/`with`.

## D95 — Slide layouts are slide-level components, with built-in ones

**Status:** Accepted (2026-11-24). Round 6. Builds on D94.

1. **A slide layout is a component with `slide`** (`{ background? }`): its node is a
   slide's root frame, and `use` makes a whole slide (`instantiateSlide`). Same record,
   ops, params, undo and file storage as components; one name space. **Why:** one
   mechanism for agents and code, not a second, parallel store.
2. **Slots:** a component (layout or not) may name a frame as its `slot`; children given
   with `use` replace that frame's placeholder content. `Title and content` fills its
   `content` frame this way, so an agent writes a whole slide in one call:
   `{ "use": "Title and content", "with": { "title": … }, "children": [ … ] }`. Without a slot,
   children are refused with a hint (insert them with node.insert).
3. **Built in, from theme tokens only:** Title, Title and content, Two columns, Section
   header (on the primary color), Big number and Quote live in core (`BUILTIN_LAYOUTS`), not
   in files, so every deck has them and they take on its theme (a test checks each token
   exists in every built-in theme). A deck's own component with the same name (ignoring
   case) replaces the built-in for that deck. Names follow D94's rule, so "Title and
   content", not "Title + content": agents type them.
4. **IDs from the slide's:** a slide `s3` made from a layout has `s3-title`, `s3-content`.
   When an agent rebuilds its own slide with upsert_slide, the old slide's IDs are free again,
   so the copy gets the same readable IDs (applies to D94 copies inside it too).
5. **MCP:** `upsert_slide` (and `slide.insert`) take `use` / `with` on the slide; `layout`
   and `style` are refused next to `use` (they come from the layout). `save_component`
   `from: "<slide id>"` saves a slide layout, and `slot` names a slot. `list_components`
   lists layer components, then every layout (own and built-in), with slots; the deck
   summary names the layouts. Mixing them up (a layout as a node, a component as a slide)
   says which to use.
6. **Editor:** Slide → New slide from layout… shows every layout drawn in the deck's theme,
   the deck's own first; a click adds the slide after the current one and goes there. The
   deck's own can be deleted (one undo step; slides made from them stay). Slide → Save slide
   as layout… saves the slide on screen (its background too), its texts offered as params.
   The command palette finds layouts ("New slide from layout"). Previews are decorative
   (`aria-hidden`), so a card's name is its accessible name.
7. **Kept out for now:** applying a layout to an existing slide, editing a layout in place,
   per-theme layout variants beyond tokens, and layouts shared between decks (After 1.0).

## D96 — Documentation: a map now, user docs before 1.0, generated wherever possible

**Status:** Accepted (2026-11-24).

1. **Now:** a README that gets someone running (quick start, connecting Claude Code, what
   works) and [ARCHITECTURE.md](ARCHITECTURE.md), a one-page map of the packages, how a
   change flows and where to start reading, linking here for the why. **Why now:** the
   architecture is settled and the project is big (8 packages, 95 decisions); a map pays
   off at once for every session and contributor, and it barely goes stale. CLAUDE.md
   asks that a change that makes it wrong updates it in the same change.
2. **Before 1.0, not after:** the user guide, plugin developer docs (Phase 9) and the
   `.veloce` format spec (Phase 10). **Why:** 1.0 is the public launch: it promises
   third-party plugins and a stable file format, and an app people install needs a guide.
   **Why not now:** half the UI (Animate, Present, desktop, export) doesn't exist yet, so
   walkthroughs and screenshots written today would be rewritten before launch.
3. **Generated, not written, wherever the app already knows the answer:** keyboard
   shortcuts from the command registry, element props from their Zod schemas, MCP tools from
   their definitions, lint rules from `LINT_RULES`, as the agent docs already are (D13).
   **Why:** hand-written references drift; generated ones can't.
4. **After 1.0:** tutorials, videos and translated docs.

## D97 — Slide numbers, footers and sections

**Status:** Accepted (2026-11-24). Round 6, its last item.

1. **Fields are text runs:** `{ "text": "", "field": "slideNumber" | "slideCount" | "date" |
   "deckTitle" | "section" }`, like PowerPoint's and Keynote's fields, not a `{{slide}}`
   syntax in strings (that would turn a code slide's literal braces into numbers). `text`
   keeps what the field showed when written: search, copy and lint read it, and a lone
   element drawn outside a slide shows it.
2. **The renderer fills them in, the plugin draws them.** `ElementContext.fields()` gives the
   slide's values (core `fieldValues`); the text plugin draws `runText(run, values)`. Values
   change without the slide changing (another slide moved, the deck was renamed), so every
   render compares them and calls `update(props)` on the elements whose props hold a field
   run. **Why not substitute in the renderer:** it can't tell a text run from another
   plugin's own `field` key (a chart's data field); a false positive here only costs a
   redundant `update`. The date is today's (an option pins it for tests and exports), long
   style in the deck's language.
3. **The footer is deck settings:** `footer: { text?, slideNumber?, date? }`, set with a new
   `deck.setFooter` op (whole value, `null` removes it; versions restore it), drawn by the
   renderer over every slide as core's `footerNode` (date left, text centered, number right,
   `$text.small` in `$color.muted`, inside the slide's margin), through the same code as
   the slide's nodes. Its IDs start with `_`, which deck IDs can't, so selection, lint and
   ops never meet it; it's click-through and not measured. A slide opts out with
   `hideFooter`; the built-in Title and Section header layouts set it (PowerPoint's "Don't
   show on title slide"), and saved layouts keep it. **Why not nodes on each slide:** one
   setting changes every slide, agents can't forget a slide, and nothing drifts.
4. **Sections are markers, not a list:** `section: "<name>"` on the slide that starts one;
   it runs to the next. Slide ops can never leave a list out of step, and it's one field
   for agents. The editor keeps PowerPoint's behaviour on top (`model/sections.ts`): a
   section keeps its slides when its first slide moves away or is deleted, Alt+↑/↓ cross a
   section's edge into the next one without moving, a drag drops where the rail shows it
   (above a header ends the section before; under it, starts that one), and a duplicate
   joins its original's section. A section left with no slides is gone (sections can't be
   empty here). Agents' raw `slide.move`/`slide.remove` move the marker with the slide,
   which the docs say.
5. **Editor:** Insert → Footer and slide numbers…; Show footer in the Slide settings; the
   text toolbar's Insert field menu (fields are atoms you step over, shaded while typing);
   Slide → Add, Rename, Remove section and Move section up/down; section headers in the
   rail collapse (per tab), rename on double-click and remove (the slides stay).
6. **MCP:** `section` and `hideFooter` on slides, `deck.setFooter` in apply_ops, field runs
   in the text docs, the summary marks where sections start and shows the footer (only when
   there is one: tokens), and the design docs say to set the footer instead of drawing
   numbers by hand.
7. **Later:** sections in presenter view come with presenter view (Phase 4); a footer
   overlapping a free layer isn't linted yet; numbering that skips hidden slides or starts
   at another number waits for a user who needs it.
8. **After the first agent test:** the Title layout's title is a `deckTitle` field and the
   Section header's a `section` field until a param replaces them, so they follow renames
   (the editor asks for the new section's name when a Section header is added, and its
   preview shows a sample). A slide's ID works as `parentId` for node.insert/node.move
   (its root frame's ID is generated, and unknowable for a slide made in the same batch),
   and apply_ops lists new slides' root and inner IDs. Field runs may leave out `text`
   (MCP fills `""`); outlines show them as `{slideNumber}`. The empty-space hint points at
   a frame that fills the slide (a layout's content slot) and says it can be left. A
   `get_docs("sections")` topic covers all of it. **Why:** an agent building a sectioned
   deck hit each of these; none showed up in scripted tests. The retest added a
   `section-field` lint (a section field on a slide in no section shows nothing; a title
   showing the name of a section that started earlier is a stale section header), a
   `[no section]` mark in the summary, a "a run needs text or field" error, and a worked
   example of a corner label as a free layer (free positions ignore the frame's padding,
   which the schema description had wrong). Round 2: apply_ops also lints slides a change
   moved into another section without naming them (a section field there may now be
   wrong); numbered lists get room for their markers (1.8em, bullets 1.2em); and the
   empty-space hint no longer says to center a layout's slot, which floats the content away
   from its title. Round 3: free layers among a layout slide's `children` go on the slide,
   not in the slot (a corner label in one call, even on a layout with no slot); a bad
   footer key's hint names the footer's keys; the summary says "no footer" only when the
   deck has one. Round 4 found no bugs; apply_ops now also says which slides a change
   moved into another section, and outlines keep paragraphs apart (" / ").

## D98 — A `lead` text style, format v2, and layouts that fill the slide

Four agent test rounds (D97 §8) hit the same three things: the built-in Title and content
and Two columns layouts set short text in `$text.body` and look empty, every such slide drew
an empty-space hint, and agents reached for `$text.h2`/`h3` to make bullets bigger, which are
bold headings.

1. **`$text.lead`:** large body text, regular weight, in the body font: 1.5× `body`,
   otherwise like it (48px in the built-in themes; PowerPoint's 28pt body is ~56px on this
   stage, so `body` at 32 reads small for bullets). Like Keynote's and Google Slides' large
   body styles. The two layouts also put `$space.lg` between title and content. The two content layouts set their text in it, and the docs steer bullets
   to it.
2. **Format v2:** themes live inside each deck, so a deck from before has no `lead`. The
   v1→v2 migration (the first) adds it, derived from that deck's own `body` the same way,
   so a theme with its own fonts keeps them; a theme that already has one keeps it.
   **Why a migration, not a lookup fallback:** `theme.text` is read directly (theme CSS,
   the style picker, the theme dialog, the theme docs); filling it once at load keeps every
   reader simple, and an older Veloce refusing a v2 file is right, since it would show
   `$text.lead` as missing. The migration's logic is its own, not core's, so it never
   changes after release. Fixture: `packages/format/src/__tests__/fixtures/v1-*.json`.
3. **Empty space in a content area:** a short list at the top of a frame that fills the
   slide under its title is the usual slide (PowerPoint anchors content to the top), so
   the hint there waits for 70% empty instead of 40%: one line under a title, not three
   bullets. Elsewhere it's unchanged.
4. **A label on many slides:** the sections docs show saving the corner label once with
   save_component and adding `{ "use": "Section label" }` to each slide; with D97 §8's
   routing it lands on the slide, even on a layout with no slot.
5. **From the agent retest of this:** a copy inserted without an ID is named after its
   component (`section-label`, `section-label-2`), not `nd_…`, so lint messages and Layers
   read like the deck (slide layouts keep the slide's prefix); a frame written with
   `"type": "frame"` gets a hint saying frames have no `type`; and the summary says
   `Footer: none.` when there's none, so a removed footer isn't mistaken for a hidden line.
   The summary's `[no section: slides 1–3]` says how far the slides before the first section
   run, and the sections docs say how to rename one.

## D99 — Deleting decks: to a trash folder, with Undo

There was no way to remove a deck. File → **Move deck to trash** (also in the command
palette) takes the open deck away; a toast offers **Undo**, as for other destructive edits
(no "are you sure?").

1. **A trash, not a delete:** the file moves to `.trash/` in the decks folder, named
   `<ms>-<file>`, like Google Slides' trash or the OS trash. Undo (sync `restore`) moves it back
   this session, under its old name if it's free, and makes it the active deck. Trashed
   files over 30 days old are removed when the workspace opens; the trash isn't scanned
   as decks. **Why our own folder, not the OS trash:** Node has no trash API without a
   dependency, the server may run headless, and it keeps Undo exact. Electron can switch to
   `shell.trashItem` later.
2. **Safe against late saves:** pending edits are saved before the file moves, so a restore
   brings back exactly what was there; after that, a save of the removed deck does nothing
   (a stale `OpenDeck` someone still holds can't write the file back).
3. **Every tab follows:** deleting the active deck makes the most recent other one active
   and every tab switches to it; with none left, tabs show no deck and File → New works.
4. **Manage decks** (File → Manage decks…): every deck, most recently edited first, with
   search, to open one or trash several in a row. Its Undo was a bar inside the dialog,
   because a modal `<dialog>` made the toast behind it inert (superseded by D108: the toast
   now shows inside the dialog). Restoring
   makes the deck active only if it was active when trashed, so undoing the trash of some
   other deck doesn't move anyone's view.
5. **Not for agents:** MCP has no delete tool: removing a whole deck is the user's call. An
   agent whose current deck was trashed is told the user moved it to the trash and not to
   recreate it.

## D100 — Motion is the animation driver; GSAP isn't shipped

**Status:** Accepted (2026-11-24), at the Phase 3 → 4 gate. Supersedes D14. §1 superseded by
D105 (our own timeline in core; Motion optional).

1. **Motion** (motion.dev, MIT) is the only `AnimationDriver` Veloce bundles. GSAP isn't
   shipped, not even as an optional plugin. **Why (new information since D14):** GSAP's
   Standard "No Charge" License (Webflow, 2025-04-30) has a "Prohibited Uses" clause: no use
   in tools that let people build visual animations without code in a way that competes with
   Webflow's visual animation builder. Veloce's Animate workspace is a no-code visual
   animation builder, and Phase 8 exports animated standalone HTML: at best a gray area, and
   "competing" is the licensor's call. On top of that, the license isn't OSI-approved (no
   GPL forks, no Debian main). Motion has none of these limits.
2. **Nothing else changes:** decks store animation intent (D5), the driver sits behind
   the `AnimationDriver` interface, and plugins still implement `seek(t)` on the one clock
   (golden rule 3). Check Motion's license and version when it's added (CLAUDE.md), and
   use only its MIT core, not the paid Motion+ extras.

## D101 — Suggestion mode fits without a format break; what Phase 4 must keep true

**Status:** Accepted (2026-11-24). A design note, not a feature: suggestion mode ships after
1.0. Resolves the Open question that gated Phase 4's timeline schema.

**The question:** could agent edits later be held as a reviewable change set (the user sees
them, then accepts or rejects them, per origin like undo) without breaking `.veloce`?
**Answer: yes**, if Phase 4 keeps the six rules in §2.

1. **The shape it would take:** a suggestion is a list of ordinary transactions held
   **beside** the deck, not applied to it. Nothing about suggestions goes in
   `document.json`, and nothing like Google Docs' inline suggestion markup either.
   - _Preview_ applies them to a copy of the deck. Structural sharing makes that cheap, and
     the read-only versions preview (D93 §5) already draws a deck that isn't the live one.
   - _The agent sees its own work:_ its session reads, lints and previews the live deck
     with its pending ops applied on top. When the live deck changes, those ops are
     re-applied (rebased) to it.
   - _Accept_ applies the ops to the live deck as one **`user`** transaction ("Accept:
     <label>"), the same way Revert is the user's own change (D71 §2). So Ctrl+Z takes it
     back, undo stays per origin, and the agent hears about it in its digest (D71 §5).
   - _Reject_ throws the ops away. The deck never changed, so there's nothing to undo.
   - _Conflicts:_ an op that no longer applies (its node was removed) fails, like a stale
     revert. A field the user changed since the suggestion was made is caught by
     comparing the suggestion's inverse (the values it saw) with the live deck. The review
     UI shows those ops as conflicts instead of silently overwriting the user's edits.
     **Why beside, not inline:** inline markup would change the document format and every
     reader of it. Ops held beside the deck are the same ops humans and agents already send
     (golden rule 1), so the feature adds a holding area and changes nothing in the model.
2. **What Phase 4 must keep true** (these also serve concurrent editing today):
   1. **Animations have IDs and are edited by their own ops**, like nodes
      (`animation.insert/update/remove/move` keyed by animation ID, or the same thing
      under other names). They must not be one array patched on the slide. **Why:** a
      merge patch replaces an array whole. A held suggestion that rewrote `animations`
      would wipe, on accept, every animation the user had added since. The same thing
      happens right now if the user and an agent edit one slide's animations at the same
      time (Phase 3's "Done when": no conflicts). MCP's `set_animations(slideId, steps)` can
      stay a friendly whole-slide call, turned into per-animation ops the way `upsert_slide`
      input is normalized.
   2. **References use IDs, never positions.** An animation's `target` is a node ID, and
      steps aren't numbered in storage (the step order can be derived from triggers), so a
      held op still means the same thing after other edits.
   3. **Removing a node removes the animations that target it, inside the same op,** and the
      inverse puts them back exactly. **Why:** otherwise a rebased suggestion (or an undo)
      ends up with animations pointing at nothing, and whether that fails depends on
      ordering.
   4. **Ops stay deterministic:** `applyOp` never makes IDs, reads the clock or uses
      randomness (true today: components make IDs while building ops, not while applying
      them). Rebasing re-applies ops, so the same ops must give the same deck.
   5. **Only document state goes through ops.** Presenter state (current slide or step,
      timer, laser pointer) and the Animate workspace's playhead are view state, like zoom
      (D60), not deck fields. Anything else in `document.json` changes only through ops.
   6. **Transitions and morph settings are slide or node fields patched by key** (objects,
      not arrays), so the existing merge-patch rule applies field by field.
3. **No new origin kind.** Pending ops keep their author's origin (`agent:<id>`); "pending"
   is where they sit, not who made them. When suggestion mode is built, the sync protocol
   gets additive messages (`suggestion.*`, an `accepts` link on change entries, next to
   `reverts` / `restores`). That's the protocol, not the file format.
4. **If suggestions are ever kept in the file**, stored ops become part of the format. The
   choice then is `suggestions/<id>.json` with the format version it was written in,
   handled like versions (D93 §2): an older reader skips the folder, and a suggestion that
   is too new or can't be migrated is dropped with a warning, never fatally. The first
   version can keep suggestions in memory only, for the session, and avoid this entirely.
5. **Kept out:** building any of it before 1.0, suggestions from the user (the "track
   changes" mode for people), and partial accept below one op.

## D102 — Visual regression tests: frozen reference decks, compared pixel by pixel

**Status:** Accepted (2026-11-24). Phase 4's first item, so the renderer work after it
can't silently move a pixel in existing decks.

1. **What's compared:** reference decks in `tests/visual/decks/` (5 decks, 14 slides, 5
   built-in themes), covering text styles, rich runs, lists, fields and the footer;
   stacks, grids, wrap, sizing, padding; free layers, anchors, rotation and opacity; every
   paint, strokes, shadows, clip; image fit, focus and crop; the built-in slide layouts and a
   component. Each slide is rendered by the real render worker
   (`PlaywrightRenderService.screenshot`, the same path as `render_preview`) at the stage's
   full size and compared with `tests/visual/screenshots/<deck>--<slide>.png`.
2. **The decks are frozen "existing decks":** JSON as stored, loaded like a file (migrated
   from its format version, validated, written as a `.veloce` and opened by the
   workspace), so a future migration is tested on them too. They were built once through
   MCP, the way an agent builds a deck, then saved. Don't edit one to make a test pass: add
   a deck or a slide. Nothing in them changes by itself: no `date` field or footer date.
3. **Comparison:** pixelmatch (ISC) with pngjs (MIT), root dev dependencies. Anti-aliased
   pixels are detected and ignored; everything else must match (threshold 0.1, **0 differing
   pixels allowed**). A 1px move of a rotated shape gives 14 differing pixels, of a small
   text label 119, both caught. **Why not a tolerance:** the same baselines match exactly on
   Fedora 44, Ubuntu 24.04 and Ubuntu 26.04 (CI's `ubuntu-latest`), checked in containers,
   because Chromium brings its own FreeType and HarfBuzz and the fonts are bundled. Raise
   the limit only with a CI diff that is noise, and record it here. **Why not SSIM** (which
   `@veloce/images` has): it scores how alike images _look_, so a small shift scores near 1.
   **Why not Playwright Test's `toHaveScreenshot`:** a second test runner beside Vitest.
4. **Workflow:** a mismatch writes `<slide>.actual.png` and `<slide>.diff.png` to
   `tests/visual/.output/` (git-ignored; CI uploads it as the `visual-diffs` artifact). After a
   deliberate visual change: look at the diffs, run `pnpm test:visual:update`, and commit the
   new screenshots with the change, so the review shows the before and after. Stored
   screenshots of slides that no longer exist fail the test. 14 screenshots are ~0.9 MB.

## D103 — The motion slot: the renderer draws motion on top of the rest position

**Status:** Accepted (2026-11-24). Phase 4's foundation, implementing D83 §5's rule
"layout is where a layer rests; motion is a transform on top".

1. **`MotionState` in core** (`motion.ts`): offsets from rest (`x`, `y`, `z`, `rotate`,
   `rotateX`, `rotateY`, `scale`, `scaleX`, `scaleY`, `opacity`, `blur`), all optional.
   Not document data: the timeline will produce it for a moment on the one clock, and
   nothing stores it. `resolveMotion` clamps it (opacity 0–1, no negative blur or scale,
   non-finite values at rest), so a plugin effect or an easing overshoot can't produce
   invalid CSS or a mirrored layer. It's in core because the clock that produces it will be.
2. **The renderer is the only writer** of a layer's `transform`, `opacity` and `filter`:
   `SlideRenderer.setMotion(map)` (and `SlideView.setMotion`) keeps each layer's motion and
   `nodeBoxCss` composes it with the layer's rotation, anchor shift and opacity
   (`drawnCss`). **Why:** `applyCss` clears an element's inline style on every restyle, so
   motion written by anyone else would vanish when an edit lands mid-playback; and the
   rotation and anchor centering already live in `transform`, so a second writer would
   overwrite them.
3. **Composed directly, not through CSS variables.** **Why:** custom properties inherit, so
   a parent's motion variables would reach every child without its own and move it twice.
4. **Transform order** (right to left, about the box's centre): scale and the 3D flips act
   along the layer's own axes, then its rotation (its own plus the motion's), then the move
   along the frame's axes, then a centred anchor's shift. So a rotated sticker moves where
   you point, stretches along its own edges and stays centred on its anchor, as in After
   Effects. Proven by real-Chromium geometry (`tests/integration/phase4-motion.test.ts`),
   which fails when the order is broken.
5. **At rest nothing changes:** a layer without motion gets byte-identical CSS (document
   values are never rounded; animated ones round to 4 decimals for short, stable strings),
   and the visual regression tests (D102) showed 0 changed pixels.
6. **Cheap per frame:** `setMotion` replaces the whole map each call (the clock passes
   everything that moves), touches only layers whose motion changed (compared by value),
   writes only those three properties, and never calls plugins or re-runs layout. IDs not
   on the slide are kept, so a layer an edit adds mid-playback starts where it should.
   `measure()` reports where layers are drawn, motion included: lint measures at rest.
   No `will-change` yet: promoting every animated layer to its own GPU layer costs memory;
   decide with the Phase 10 performance budget, measured.
7. **What it means for the rest of Phase 4:** FLIP layout animations need the clock and the
   timeline (they animate between two layouts), so they move after them. 2.5D needs new
   document fields (perspective on frames), so it lands with the other schema changes.
   The morph match key, the timeline, 2.5D, the motion level and `$motion` tokens (D104)
   ship together as **one** format version (v3), one migration and one "this file needs a
   newer Veloce" step for users, not several.

## D104 — Motion levels, motion tokens and choreography: animation-heavy without lag

**Status:** Accepted (2026-11-24). The user's product direction: Veloce is animation-heavy
and unique in it, not a copy of other apps, and never lags the device. The user (or an
agent, on the user's word) chooses between a simple deck with simple animations and a
heavy deck with an absurd amount of them.

1. **A motion level, set by the user or an agent:** `calm`, `subtle`, `lively`, `intense`,
   `absurd`, on the deck, with per-slide overrides (a wild intro, calm data slides).
   Stored in the deck (format v3), so every agent and person sees the same setting
   (golden rule 1), and set from the New deck dialog, the Animate workspace and MCP.
   **Why a level, not a list of effects:** "make it calm" or "go absurd" is how people
   describe motion, and one setting keeps a whole deck coherent.
2. **`$motion` tokens in themes,** next to `$color`, `$text` and `$space`: easing family,
   durations, stagger rhythm and signature transitions. A theme gives a deck a motion
   personality; the level scales it. **Why:** it's what makes Veloce's motion its own, and
   it fits the structured model (agents pick tokens, not milliseconds).
3. **Choreography from intent:** a rule-based engine turns an intent ("reveal the points one
   by one, punch the number") into ordinary animations, from each layer's role (title,
   body, number, visual), reading order, the slide's level and the theme's tokens. MCP
   exposes it (few tools, high leverage: a tiny payload buys a whole sequence), and the
   editor's "Animate this slide" calls the same engine with no AI key. Its output is
   plain, editable animations. **Why:** parity (golden rule 1) and the unique part no
   other tool has.
4. **No lag, by design and by measurement:**
   - Layers animate only through the motion slot (D103): transform and opacity, which the
     browser composites cheaply; layout never runs per frame.
   - **A performance test comes first in Phase 4:** 300+ animated layers, with blur, on a
     modest machine, played by main-thread `setMotion` and by the browser's compositor (Web
     Animations API, which can also seek). The numbers decide how presenting plays; seeking
     for scrubbing and export stays frame-exact either way.
   - **Performance lint:** the render worker measures frame times, and agents and people
     get "this slide will drop frames: 40 blurred layers" with a fix, so "absurd" stays
     smooth by rule, not by luck.
   - **Reduce motion:** a viewer whose OS asks for less motion gets the deck's calm
     version, in presenter mode and the HTML export.
5. **Taste still matters:** the design docs and lint keep `calm` to `lively` tasteful by
   default; `intense` and `absurd` are opt-in.

## D105 — Our own timeline in core; proven libraries draw. Motion-graphics scope

**Status:** Accepted (2026-11-24). Supersedes D100 §1 (Motion as the only animation
driver); D100 §2 (GSAP isn't shipped) stands. §3 amended by D124: the `vector` element moves to
Phase 4.

**New information:** the user wants 2D animation at motion-graphics level (After Effects,
not PowerPoint), and three constraints rule out handing the timeline to a library: core
depends on nothing (D2) and the clock lives there; `seek(t)` must give the same frame
every time (MP4 export, the determinism test, golden rule 3), while libraries run their own
playback loop; and the timeline is saved in `.veloce` files, so a library's internal data
can't be the file format.

1. **We write the timeline evaluator** (core, pure, no dependencies): keyframe tracks,
   cubic-Bézier easing, springs, stagger, seeded randomness and motion paths, evaluated at a
   time `t` into `MotionState`s and property values. Well-known math, a few hundred lines,
   heavily tested. **Any number or color in an element's Zod schema can be a keyframe
   track** (golden rule 5): chart values, gradient stops, a plugin's props.
2. **Proven technology draws**, per kind of layer: the browser's DOM and compositor for
   text, layout and images (through the motion slot, D103); SVG for vector motion
   graphics (path morphing, draw-on strokes, masks); **PixiJS** (MIT) in a built-in
   plugin for particles, glow, displacement and shader transitions; **dotLottie** (MIT)
   for designers' After Effects files. **Motion** (MIT) is optional: its spring and easing
   math, or compositor playback, if the performance test (D104 §4) shows it pays.
   Licenses are checked again when each one is added (CLAUDE.md). Not used: Theatre.js
   (its studio is AGPL) and Remotion (its company license isn't open source).
3. **Motion-graphics scope becomes its own phase**, Phase 5, after the motion core: a curve
   editor, motion paths, a vector element (paths, polygons, stars, lines and arrows, with
   a strict path-data validator) with draw-on strokes and shape morphing, text animators
   (per character, word or line), animated masks and mattes, blend modes, the WebGL
   effects plugin, a camera (zoom, pan, parallax over 2.5D) and animated components.
   Lines and arrows move there from the plugins phase, and path shapes from After 1.0.
   **Phases renumbered** (2026-11-24): Plugins 5 → 6, Desktop 6 → 7, Export 7 → 8, AI
   knowledge 8 → 9, Launch prep 9 → 10. References in this log, the docs and the code were
   updated to the new numbers.
4. **The cost, said plainly:** the evaluator is the small part; the timeline and curve
   editors, presets, text animators, morphing and performance work are the large part, and
   they'd exist with any library.

## D106 — Animation UI: three depths, no mode switch

**Status:** Accepted (2026-11-24).

Animating has to be easy for everyone, yet whatever an agent can do over MCP, a person can
do in the editor (golden rule 1). A Simple/Advanced switch was considered and not chosen.

1. **One UI with three depths, all writing the same animations:**
   - **Depth 1, one click:** the motion level slider; **Animate this slide** (the
     choreography engine, D104 §3); a preset gallery that **previews live on hover**;
     transitions as thumbnails. Also in Design: right-click → Animate…, and a badge on
     animated layers.
   - **Depth 2, tune:** the steps list (on click, with previous, after previous; drag to
     reorder) and a few plain controls per effect: speed, direction, intensity, delay.
   - **Depth 3, full control:** the timeline panel, collapsed at the bottom of the Animate
     workspace: keyframes, the curve editor, motion paths, text animators and masks,
     everything MCP can do.
     **Why not modes:** a global switch hides features ("where did that go?"), means two
     UIs to build and keep in step, and its "Advanced" side becomes a junk drawer simple
     users never discover. The workspaces already separate _what_ you're doing (D53);
     depth separates _how much_ you control.
2. **Hover previews are free:** they're temporary `setMotion` calls (D103), never ops, so
   nothing enters the document or undo until a click applies the preset.
3. **Your own presets:** Save as preset keeps a tuned animation in the deck, like
   components (D94); agents use it by name and it follows the motion level.
4. **Nothing is locked:** animation an agent built at depth 3 shows at depth 1 as
   "Custom", with its live preview, so a simple user can still keep, tweak or remove it.
5. **Remembered, not moded:** whether the timeline panel is open is panel state, stored per
   workspace (D90), not a setting that changes what the app can do.

## D107 — Presenting plays motion on the compositor; seeking and export stay on the clock

**Status:** Accepted (2026-11-24). The measurement D104 §4 asked for, before the timeline.
§1's easing hand-over (native `cubic-bezier()`/`linear()`) is superseded by D115 §2: motion
goes over sampled.

**The test** (`tests/perf/motion/`, `pnpm perf:motion`): one 1920×1080 slide of 300 to 3000
layers (shapes and text) all moving at once (move, turn, scale, fade; blur on one layer in
three), drawn by the real renderer. Two ways to play it: the main thread evaluates motion
every frame and calls `setMotion` (D103), or the renderer composes the same motion into
keyframes with its own `drawnCss` and hands them to the browser's compositor (Web Animations
API). Three conditions: normal, the main thread slowed 4× (a weak laptop), and a 250 ms long
task every second (autosave on a big deck, a React re-render, a plugin mounting). Smoothness
comes from Chrome's own frame reports in a trace, on the real GPU (Intel Iris Xe, i5-12500H,
headless Chromium with `--enable-gpu`), median of 3 runs.

| Moving layers         | Main thread: normal / CPU 4× / long tasks | Compositor: normal / CPU 4× / long tasks |
| --------------------- | ----------------------------------------- | ---------------------------------------- |
| 300                   | 60 / 60 / 50 fps, **233 ms freezes**      | 60 / 60 / 60 fps, no drops               |
| 600                   | 60 / 53 / 50 fps                          | 60 / 60 / 60 fps                         |
| 1000                  | 53 / 32 / 44 fps                          | 60 / 60 / 60 fps                         |
| 3000                  | 17 / 10 / 15 fps                          | 30 / 30 / 30 fps                         |
| 1000, a third blurred | 37 / 25 / 31 fps                          | 34 / 37 / 34 fps                         |

Main-thread motion costs 2 ms of JavaScript per frame for 300 layers and 6 ms for 1000
(16 ms at 4× slower): cheap, but any long task freezes it for the task's length.

1. **Presenting plays transform, opacity and filter tracks on the compositor:** the timeline
   evaluator (core, D105) turns each track into Web Animations keyframes, composed by the
   renderer's `drawnCss`, so the renderer stays the only writer of those properties (D103 §2)
   and owns every `Animation` it starts. Easing goes over as `cubic-bezier()` or `linear()`
   (springs), not sampled, where the browser can express it. **Why:** it's the only way that
   stays at 60 fps while the app is busy, and it holds 60 fps up to 1000 moving layers even
   on a slowed CPU.
2. **Everything else plays on the clock (main thread):** tracks the compositor can't run
   (any schema property: chart values, colors, gradient stops, text animators) go through
   `seek(t)` and plugins, as golden rule 3 says.
3. **Seeking, scrubbing and export stay on the clock** (`setMotion` from the evaluator):
   frame-exact and deterministic. A test proves both paths draw the same frame at the same
   time (pixel comparison), so what you scrub is what plays.
4. **Budgets for performance lint (D104 §4),** measured on the machine above, with a margin
   for weaker GPUs: warn above about **600 layers moving at once** (1000 measured smooth) and
   about **100 blurring at once** (blur is the GPU's cost: 100 is smooth, 200 starts dropping,
   333 runs at 35 fps whichever path plays it). The exact numbers are set when the lint is
   built, from this test.
5. **Thousands of moving things are particles, not layers:** 3000 DOM layers top out at
   30 fps however they're played, so swarms, confetti and starfields belong in the WebGL
   effects plugin (Phase 5, PixiJS, D105 §2).
6. **Animate only what a track changes.** Animating `filter: none` on every layer made Chrome
   build a filter effect for each one and halved the compositor's frame rate at 1000 layers
   (35 fps → 60 fps once fixed). Keyframes carry a property only if the track moves it.

**Caveats:** one machine, headless Chromium at 60 Hz; CPU throttling slows the main thread
only. The numbers are recorded here, and the test is rerun when how motion is drawn or played
changes (CLAUDE.md).

## D108 — Toasts show inside the open modal dialog

**Status:** Accepted (2026-11-24). Supersedes D99 §4's Undo bar inside Manage decks.

A modal `<dialog>` makes everything outside it inert (D76), toasts included: an error from
a dialog's own action (Save version failing) or the Undo after trashing a deck in Manage
decks showed dimmed behind it and couldn't be clicked.

1. **Toasts are portaled into the topmost open modal dialog,** and back to the body when
   none is open. `Dialog` records itself when it opens (`trackModal` in `popup-host.ts`;
   it's the only caller of `showModal`), and `Toasts` follows the top of that stack. It's
   the same idea as popups (D76: portal into the dialog the trigger is in), for feedback that
   has no trigger.
2. **Not the popover top layer:** a `popover` shown after `showModal` is still inert in
   Chrome (checked in Chromium 156: the click lands on the dialog's backdrop).
3. **Dialogs animate opacity only,** never a transform, so `position: fixed` toasts inside
   them still place against the window (already true for popups, D76).
4. **Manage decks drops its own Undo bar:** the toast's Undo works over it now, the same as
   everywhere else.

## D109 — Morph match keys: a layer's key is its `matchKey`, else its ID

**Status:** Accepted (2026-11-24). The morph match key from Phase 4, the first part of
format v3 (D103 §7).

Morph moves a layer on one slide into "the same" layer on the next. Layer IDs are unique in
the deck, and Duplicate slide gives fresh ones, so matching by ID never finds anything.

1. **`matchKey` on every node** (optional, one line, up to 100 characters), and a layer's
   key is **its `matchKey`, or its ID when it has none** (`matchKeyOf` in `core/morph.ts`).
2. **Copies inherit their original's key unless the slide already uses it** (the editor's
   `cloneWithNewIds`): Duplicate slide keys every copy by its original, so the two slides
   pair with no key typed and the original slide untouched (one `slide.insert`, nothing to
   undo there, no clash with an agent editing it). Duplicating the duplicate keeps the chain.
   Pasting onto another slide keeps keys (a pasted logo morphs with the one it came from);
   duplicating a layer, or pasting it, next to its original gives the copy no key. The slide's
   root frame isn't a layer and never gets one.
   **Why not write keys onto the originals:** Duplicate slide would also edit the slide it
   copies, as a second op, on a slide an agent may be working on.
3. **Pairing** (`morphPairs`): by key first, then, among layers still unpaired, by name and
   type in tree order (PowerPoint's `!!name` idea without the prefix). Each layer pairs once;
   a key used twice on a slide pairs its first layer, and lint warns
   (`duplicate-match-key`), with the fix.
4. **Everyone can set it:** the inspector's **Morph key** field (placeholder "Auto"), agents'
   `matchKey` in `upsert_slide` and `apply_ops`, shown as `[key "…"]` in the deck summary.
5. **Format v3, still open:** `FORMAT_VERSION` is 3 and the v2 → v3 migration changes
   nothing (every v3 addition is optional; the number is what makes an older Veloce ask to
   be updated). No release has shipped, so v3 keeps growing with the timeline, 2.5D, the
   motion level and `$motion` tokens, and freezes when it ships.
6. **The agent retest** (CLAUDE.md) happens with the morph transition, when the key has a
   visible effect for an agent to check; scripted MCP tests cover the field, its errors,
   the summary and the lint now.

## D110 — The timeline schema: a slide's animations, in play order, edited one at a time

**Status:** Accepted (2026-11-24). Phase 4's timeline schema, part of format v3 (D103 §7),
keeping D101 §2's rules for suggestion mode and concurrent editing.

1. **`slide.animations`: a list in play order** (omitted when empty, up to 1000). Each
   animation has an `id` (in the deck's one ID space, with slides and nodes), a `target`
   (a layer on the same slide, never its root frame), a `trigger` (`onClick` by default,
   `withPrevious`, `afterPrevious`), `delay` and `duration` in milliseconds, an `easing`,
   `repeat` (a count or `"forever"`) and `alternate`, and either an **`effect`** (a preset
   by name with `params`) or its own **`tracks`**, never both.
   **Why a list with triggers, not numbered steps:** PowerPoint's model, which people know;
   and an op that adds or moves one animation means the same thing after other edits
   (D101 §2.2). `scheduleSlide` derives the steps: step 0 plays as the slide appears, each
   `onClick` starts the next.
2. **Edited only by `animation.insert/update/remove/move`,** by ID, each with an exact
   inverse; `slide.update` refuses `animations` (D101 §2.1: a merge patch would replace the
   whole list and wipe concurrent edits).
3. **Keyframe tracks** are keyed by what they move: a motion channel (`x`, `y`, `z`,
   `rotate`, `rotateX`, `rotateY`, `scale`, `scaleX`, `scaleY`, `opacity`, `blur`: drawn by
   the motion slot, D103) or a property path (`props.*` on elements, `style.*` on frames).
   A path's values are checked by setting each keyframe into the target's own schema
   (golden rule 5, D105 §1): `props.fill` takes what the shape's `fill` takes. Keyframes
   sit at `at` 0–1 of the duration, so a speed control is just `duration` (D106); where a
   track has no keyframe at 0 or 1, that end is the layer's own value, so
   `{ "opacity": [{ "at": 0, "value": 0 }] }` fades a layer in to however opaque it is.
4. **Easing:** CSS names, a cubic Bézier, or a duration-based spring (`{ spring: { bounce } }`).
   All three can go to the compositor exactly (`cubic-bezier()`, `linear()`, D107 §1).
5. **Removing a layer removes its animations** (its children's too) in the same op, and
   the inverse `node.insert` carries them back to their exact places (D101 §2.3). **Moving an
   animated layer to another slide is refused** with a hint: animations stay on their slide,
   and moving them along couldn't be undone exactly by one op.
6. **Copies:** Duplicate slide copies its animations with new IDs, pointed at the copies.
   `upsert_slide` rebuilding a slide keeps the animations of layers still on it (same ID)
   and says what it kept and removed. Duplicating or pasting single layers doesn't copy
   their animations yet.
7. **Not yet** (their own roadmap items): effect names are checked by the effect presets'
   registry (until then any well-formed name is accepted); `$motion` tokens for durations
   and easings; agents' animation ops and `set_animations` (`apply_ops` doesn't offer
   `animation.*` to agents yet, so nothing agents use changed beyond `upsert_slide`'s note);
   the evaluator and the clock that play it.

## D111 — Motion levels scale the theme's `$motion` tokens; explicit numbers never scale

**Status:** Accepted (2026-11-24). Phase 4's motion level and `$motion` tokens, making
D104 §1–2 concrete; part of format v3.

1. **The level:** `deck.motionLevel` (`calm`, `subtle`, `lively`, `intense`, `absurd`;
   omitted means `subtle`), set with `deck.setMotionLevel`, and `slide.motionLevel`, set
   with `slide.update`, overriding it. A slide moves at its own level, else the deck's.
2. **`$motion` tokens are a fixed set,** not open names like `$color`: durations
   `$motion.fast`, `.normal` and `.slow`; `$motion.stagger`; easings `$motion.enter`,
   `.exit` and `.move`. **Why fixed:** the schema catches a typo and lists the valid ones,
   agents learn seven words instead of picking milliseconds, and every theme can be swapped
   for another without a missing token.
3. **Themes hold the values at `subtle`** in `theme.motion`: their motion personality.
   Veloce (light and dark) is quick with a soft landing, Midnight cinematic, Ember springy,
   Paper gentle and editorial, Studio crisp. A theme without `motion` (custom ones) moves
   like Veloce. An animation's defaults are `$motion.normal` and `$motion.enter`, so an
   unconfigured animation follows the theme and the level.
4. **The level scales tokens, never explicit numbers** (`MOTION_LEVEL_SCALES` is the whole
   definition, tuned in one place):

   | level   | durations | stagger | distance | spring bounce |
   | ------- | --------- | ------- | -------- | ------------- |
   | calm    | ×1.25     | ×1.5    | ×0.5     | none          |
   | subtle  | ×1        | ×1      | ×1       | ×1            |
   | lively  | ×0.9      | ×0.8    | ×1.6     | ×1.3          |
   | intense | ×0.8      | ×0.6    | ×2.5     | ×1.6          |
   | absurd  | ×0.7      | ×0.4    | ×4       | ×2 (max 1)    |

   **Why explicit numbers don't scale:** a person or agent who typed 800 ms meant it; only
   "the theme's normal speed" should follow the level. Distance is read by the effect
   presets (how far a slide-in travels, how big a pop gets); the level's other powers
   (more effects, denser choreography) belong to the presets and the choreography engine.
5. **Migration:** a v2 theme still named like a built-in (editing one renames it
   "… (custom)") gets that built-in's motion from a frozen snapshot in the v2→v3
   migration, so it still matches its theme card; a test keeps the snapshot equal to the
   built-ins until v3 ships.
6. **Not yet:** setting the level in the editor (the Animate workspace's slider and the New
   deck dialog, D106) and over MCP (the MCP item: `set_theme` and `apply_ops` don't offer
   it yet, so nothing agents use changed); editing a theme's `$motion` values in the editor;
   a theme's signature transition (with slide transitions); reduce motion playing `calm`
   (presenter mode, D104 §4).
7. **The level also says how much moves** (added 2026-11-24, at the user's request): "calm"
   must mean fewer things move, not the same things slower, or an agent could animate 40
   layers slowly and call it calm. The same table holds, per level, which layers animate
   by role (`reach`), how many effects one layer gets, which layers keep moving after they
   arrive (`ambient`), and a one-line `summary` for people and agents:

   | level   | what animates                 | effects per layer | keeps moving |
   | ------- | ----------------------------- | ----------------- | ------------ |
   | calm    | key: the title and main point | 1 (soft fades)    | nothing      |
   | subtle  | content, in reading order     | 1                 | nothing      |
   | lively  | most: content and visuals     | 2                 | key elements |
   | intense | all, layered, with depth      | 3                 | content      |
   | absurd  | all, all the time             | no limit          | everything   |

   **Who reads it:** the choreography engine picks which layers to animate from their role
   and this table; agents get the summaries in the MCP docs, so "make it calm" means two
   things move, not twenty; lint warns (never errors) when a slide does far more than its
   level says, with the fix "remove the loops, or set the slide to lively". Each lands with
   its own roadmap item. Performance budgets (D107 §4) still cap every level.

## D112 — 2.5D: `perspective` on frames, `depth` on layers, layer order still decides

**Status:** Accepted (2026-11-24). Phase 4's 2.5D (D83 §5, D103 §7), part of format v3.

1. **`perspective` on frames** (stage pixels, 100–100 000; none by default): the viewer's
   distance for the frame's own children, with the vanishing point at its centre (CSS
   `perspective`). Smaller is more dramatic. A frame inside sets its own: only direct
   children share a frame's space. **Why per frame, not per slide:** a card can tilt its
   own content without the whole slide going 3D, and the slide is just its root frame.
2. **`depth` on any layer** (stage pixels towards the viewer, ±10 000): the rest position on
   the z axis, like `rotation` it changes neither layout nor what's in front. Animations'
   `z` moves it from there (D103's motion slot adds the two). **Why not `z`:** in every
   design tool and in CSS, "z" reads as stacking order (z-index), and depth here never
   changes stacking.
3. **The layer order decides what's in front,** whatever the depth: frames don't use
   `preserve-3d`, so each child is drawn in its own plane and painted in order. **Why:** the
   Layers panel stays the truth about stacking, and `preserve-3d` is flattened anyway by
   clipping, opacity and filters, which frames use constantly.
4. **Lint names the two traps:** `flat-depth` (warning: depth in a frame without
   perspective shows nothing) and `depth-behind-viewer` (error: depth at or past the
   perspective, so the layer isn't drawn), each with the fix.
5. **The editor's gestures work in drawn space:** a layer at depth d in perspective p is
   drawn p / (p − d) times bigger, and moves that many times further than its `position`.
   Move, resize, crop and align divide the pointer's delta by that factor (multiplied down
   the tree, after undoing ancestor rotation: `toLayerSpace`), so a deep layer stays under
   the cursor; resize doesn't snap a deep layer (its drawn edges aren't its size). Real
   Chromium tests prove the factor and the drag.
6. **Fields:** Depth beside Rotation in the inspector; Perspective in a frame's layout
   section (the slide's Layout section for its root).
7. **Not yet:** resting 3D turns (`rotateX`/`rotateY` exist as motion only); a camera
   moving over the 2.5D scene (Phase 5); agents' input fields, docs and outline for
   `depth` and `perspective`, with the MCP item's real-agent retest (core ops already
   accept them, and the two lint rules are in `get_docs("lint")`).

## D113 — Format v3: fixtures per version and an animated reference deck

**Status:** Accepted (2026-11-25). Completes Phase 4's schema work (D103 §7): one format
version, v3, for the morph key, the timeline, motion levels and tokens, and 2.5D.

1. **One migration, v2 → v3** (`motionRelease`): every v3 field is optional, so it only
   gives an untouched built-in theme its motion (D111). 2.5D needed nothing. It stays open
   while Phase 4 adds fields (transitions, saved presets) and freezes when v3 ships.
2. **A fixture per format version** (`packages/format/src/__tests__/fixtures/vN-*.json`,
   document and theme, frozen like the reference decks): each opens through `readVeloce`
   exactly as a file would. v1 Paper and v2 Midnight come out as today's built-ins, motion
   included, so the theme picker still knows them. The v3 fixture uses every v3 field, is
   read without migrating, is timed by its own tokens at its slide's level, and **saves
   back byte-for-byte the same JSON**. **Why the save-back:** a later schema change that
   drops, renames or defaults a v3 field fails here, before it silently rewrites users'
   files; a migration test alone only checks the way in.
3. **`tests/visual/decks/motion.json`**, a reference deck in format v3 that animates:
   depth and perspective (nested, a far layer drawn in front by layer order), every
   trigger, `$motion` times and easings, springs, cubic Béziers, motion, `props.*` and
   `style.*` tracks, repeats, a loop, a slide level over the deck's, and a match key across
   slides. **Built by a script through core's builders and `validateDeck`**, not through
   MCP as D102 §2 says, because agents can't set depth or animations yet (the MCP item);
   it's frozen from now on all the same. Its lint is clean: building it caught a real
   `flat-depth` trap (perspective only reaches a frame's own children).
4. **Drawn at rest until the clock lands:** the visual test renders where the layout puts
   each layer. The core clock item adds frames of this deck mid-step, so the same deck
   proves the evaluator and the compositor draw what the stored screenshots show.
5. **Effect names in frozen files are a promise:** the fixtures use `"fade-in"` (the
   name D110's docs teach), so the effect presets ship one by that name, and an unknown
   effect stays a warning when loading, like an unknown element type, never an error.

## D114 — The timeline evaluator: a moment is a time and its clicks

**Status:** Accepted (2026-11-25). Phase 4's evaluator (D105 §1), in core, no dependencies.

1. **A moment is `{ time, clicks }`:** milliseconds since the slide appeared, and when each
   step after the first began. Presenting passes the real clicks; scrubbing and export
   pass clicks that come as each step ends (`seek(step, t)` → `seekPosition`). **Why:**
   one pure function draws all three, and a `forever` loop from an earlier step keeps its
   real phase however long the presenter waited. A click during a step doesn't cut that
   step short: its animations play on by the clock, and the next step's take over the
   channels they share.
2. **Compile once, evaluate per frame:** `compileSlide(deck, slide)` resolves tokens at the
   slide's level, solves easings, parses colors and lays out the schedule; `at()` is only
   arithmetic. 300 layers × 3 tracks take ~0.1 ms a frame (Node, this machine).
3. **Which animation shows,** per layer and per channel or property: the one that started
   last (list order on a tie). Before any has started, the first one's start holds, so an
   entrance on a later click keeps its layer hidden until then (as PowerPoint does); after
   one ends, its end holds. A track without a keyframe at 0 or 1 runs from or to the
   layer's own value; a property the layer doesn't set holds its nearest keyframe. **Why
   not additive:** two animations of `x` adding up surprises everyone; composition modes can
   come with the timeline panel if needed.
4. **Easing is per stretch between keyframes** (as in CSS `@keyframes` and After Effects):
   each stretch uses its starting keyframe's easing, else the animation's. With two
   keyframes, which is most tracks, that's the whole animation. **Why not over the whole
   animation (the Web Animations effect easing):** a pulse `[{ at: 0.5, value: 1.4 }]`
   eased in-out as a whole turns around at full speed; per stretch it eases into the peak
   and out of it. Both map exactly onto Web Animations (keyframe easings) for the clock. The
   schema's comments said both; they now say this.
5. **Easings:** CSS names as CSS's own Béziers; Bézier solved by Newton's method, then
   bisection, to 1e-9 in time (browsers use far less). **Springs are duration-based:**
   damping ratio 1 − 0.9 × bounce (so bounce 1 still settles), stiffness solved so the
   swing is under 0.1% at the duration's end, and that 0.1% spread linearly so it lands on
   exactly 1 with no jump. The schedule's end times stay true, and the clock can sample the
   curve into CSS `linear()`. Overshoot: bounce 0.3 → 3.5%, 0.5 → 12.6%, 1 → 73%.
6. **Values:** numbers interpolate; colors (hex, tokens, `transparent`) blend in **OKLab with
   premultiplied alpha**, like CSS `color-mix()`, and come out as hex a document accepts;
   number tokens (`$radius.md`) resolve through the theme; anything else (a gradient and a
   color) switches halfway, as CSS does. Motion channels may overshoot (that's a spring;
   `resolveMotion` keeps them drawable), but a property never leaves the range its values
   give, so a bouncing radius can't go negative.
7. **Seeded randomness is stateless:** `randomAt(seed, i)` hashes the pair (MurmurHash3's
   mixer), so seeking needs no replay; `hashSeed` seeds from stable parts such as an
   animation ID. `staggerDelays` spreads items from the start, end, center, edges, an index
   or a seeded shuffle, optionally along an easing. Values are pinned by tests: exported
   videos replay them, so changing them changes old exports.
8. **Effects plug in:** an `EffectResolver` turns an effect into tracks with its own default
   duration and easing, which `scheduleSlide` also reads, so the schedule and the frames
   agree. Without one (until the presets item), an effect moves nothing but keeps its place
   in time.

## D115 — The clock: one player, motion sampled for the compositor, both paths proven equal

**Status:** Accepted (2026-11-25). Phase 4's core clock (D107 §1–3, golden rule 3).

1. **One `SlidePlayer`** (renderer) drives a `SlideRenderer` from the evaluator (D114).
   `seek(step, t)` / `seekTo(moment)` draw a moment on the main thread: `setMotion`, the
   slide re-rendered with its animated properties written in (`withProperties`, structural
   sharing; the document never changes), and every plugin's `seek(t)` in seconds. `play()`
   hands motion to the compositor from any moment; `next()` is a click (the next step
   starts now, motion is planned again from there); `pause(at)` freezes the compositor at
   that slide time and draws the rest of the moment on the main thread. Time is
   `document.timeline`, the clock Web Animations run on, so the two can't drift.
2. **Motion goes to the compositor sampled, not as native easings** (refines D107 §1).
   `planMotion` samples each layer's _composed_ motion from now on into keyframes, split
   adaptively until the straight line is within 0.25 px, 0.1°, scale 0.0005, opacity 1/255
   and blur 0.25 px of the real curve (from a 1/30 s grid, never closer than 4 ms). **Why:**
   a layer's channels come from several animations at once (a fade-in, a looping pulse),
   all landing in one `transform`; one Web Animation per animation would replace the others,
   not add to them, and composite modes can't express "the one that started last wins"
   (D114 §3). Sampling also covers springs and per-stretch easing with no special cases. A
   calm loop needs fewer keyframes than 60 Hz frames, a bouncy spring more; a test pins the
   accuracy every 1.7 ms.
3. **Clips:** one runs until the layer stops changing (`activity(clicks)` says when), then a
   loop clip over the period its loops share (their LCM) repeats forever, its last state
   equal to its first. Loops that don't line up within `MAX_LOOP_PERIOD` (60 s), or aren't
   whole milliseconds, play on the clock instead (`"clock"`). Layers that won't move again
   get no clips and hold where the moment put them.
4. **The renderer composes and owns every Web Animation** (D103 §2): every keyframe of a
   clip lists the same transform functions (`DrawnStructure`), so the browser interpolates
   numbers, never matrices; only properties that change go in; `startTime = origin +
   clip.start`. Animated properties (colors, radii, any schema value), clock loops and
   plugins stay on a frame loop on the main thread, which only redraws properties while one
   still changes.
5. **Proof, in real Chromium** (`tests/integration/phase4-clock.test.ts`): `motion.json` at
   seven moments mid-animation (springs, 3D turn, a loop with blur, a color, `repeat`, the
   absurd level), drawn both ways. Every layer's computed transform, opacity and filter must
   agree within the tolerances above, and the frames must match compared in 4×4 blocks
   (`compareScreenshots(…, { pool: 4 })`). **Why pooled:** Chrome stretches a layer it
   animates from a bitmap rasterized earlier, and when it re-rasterizes depends on load, so
   an exact comparison passed alone and failed in the full suite on edge softness alone
   (same position, measured). Pooled, a frame shifted by 1 px still fails (412 blocks); the
   softness doesn't. The test also cancels the animations to show the compositor really
   drew the moment, and freezing it at 97% of the time fails five of the seven.
6. **Render page and screenshots take a moment:** `ScreenshotOptions.at = { step, time }`
   (and `playback: "compositor"` on the render page, for the test). The visual test captures
   `motion.json` at six moments (`motion--<slide>@<step>-<ms>.png`), as D113 §4 promised.
   MCP's `render_preview` gets a step and time with its own roadmap item and an agent
   retest.

## D116 — Present comes early: a fullscreen Play before the Animate workspace

**Status:** Accepted (2026-11-25). A departure from the roadmap's order, on purpose.

1. **Why now:** after the clock (D115), decks could play, but nothing in the app showed it:
   presenter mode, the Animate workspace and the MCP tools sat at the end of Phase 4, about
   eight items away. Tests prove frames are right; they can't say a spring feels cheap or a
   step drags, and the maintainer hand-tests every UX change. So the core of presenter mode
   comes first, and every motion item after it (presets, transitions, choreography) can be
   watched. It's that item's first slice, not a throwaway: notes, the next-slide preview,
   the timer, a second window, the laser pointer and reduce motion stay in Presenter mode.
2. **Keys and entry points are the mainstream ones:** View → Present (Shift+F5, from the
   slide on screen) and Present from start (F5), PowerPoint's keys; a filled Present button
   at the top right, as in Google Slides. While presenting: →, ↓, Space, Page Down, Enter,
   N or a click move on; ←, ↑, Page Up, Backspace or P go back; Home and End; Esc leaves.
   The pointer hides after 2 s still.
3. **Navigation is a pure model** (`model/presentation.ts`) over `SlidePlayer`: next starts
   the slide's next step, then the next slide, then an end screen, as every tool does.
   Back goes one step back shown played out (as if it just ended, loops still going), and
   from a slide's first step to the previous slide fully built. Hidden slides are skipped.
   Moves run one at a time: a click while a slide loads (fonts, images) waits for it
   instead of being lost or starting motion on a half-drawn frame.
4. **A native modal `<dialog>` taken fullscreen**, like every dialog here (D76): the editor
   behind is inert and its shortcuts don't fire. Leaving fullscreen ends the show; if
   fullscreen is refused, the dialog still fills the window. It presents the deck as it
   was when it started, so an agent's edit meanwhile doesn't restart the slide on screen.
5. **Something to watch:** until the Animate workspace or the MCP tools land, the only
   animated deck is the reference deck `motion.json`. A copy goes into the maintainer's
   local `./decks` as "Motion demo"; the frozen original stays as it is, and the copy
   isn't committed.

## D117 — Effect presets are plugin contributions, shaped by the level

**Status:** Accepted (2026-11-25). Phase 4's effect presets (D106, D110, D113 §5).

1. **Effects come from plugins, like element types** (golden rule 6): `VelocePlugin.effects`,
   each an `EffectDefinition` with a name (bare for `veloce.*`, namespaced otherwise), a
   kind (entrance, exit, emphasis), a Zod `paramsSchema` whose fields are all optional, the
   element types it plays on (`targets`, optional), `aiDocs`, and a pure `resolve(params,
   { target, tokens })` that returns keyframe tracks plus the duration and easing it wants.
   **Why tracks, not a new animation kind:** the evaluator, the compositor plan (D115) and
   undo already handle tracks, and the timeline panel can open a preset up into its
   keyframes later. **Why pure:** the server, the editor and export resolve the same
   effect to the same tracks, so seeking stays deterministic (golden rule 3).
2. **The registry checks and resolves them:** `validateEffect` (unknown name with a "did you
   mean", params against the schema with the list of params, a target it doesn't suit) goes
   into core through `ApplyContext`; `resolveEffect` goes to `SlidePlayer` and
   `compileSlide`, and returns null (the animation keeps its time, moves nothing, D114 §8)
   when the effect is unknown, its params are bad, or the plugin throws or returns invalid
   tracks: a broken plugin never breaks a slide.
3. **Unknown effects: an error in an edit, a warning in a file** (D113 §5), like element
   types: an op can't add one, but a deck that has one opens, and editing that animation's
   timing without changing its effect is allowed.
4. **The level shapes presets, never numbers given** (D111 §4): how far a slide travels
   (80 px × the level's distance: 40 at calm, 320 at absurd), how small a scale-in starts,
   how blurred a blur-in begins, a flip's angle, an emphasis's size, and a pop's spring
   bounce (none at calm) all follow `tokens.distance` and the level's bounce. Durations
   and easings are `$motion` tokens (entrances `normal`/`enter`, exits `fast`/`exit`,
   emphasis `slow`/`move`), so the theme's personality shows. `distance: 200` is 200 at
   every level.
5. **The built-ins** (`plugins/effects`, `veloce.effects`): entrances fade-in, slide-in,
   scale-in, zoom-in, pop-in, blur-in, flip-in; exits fade-out, slide-out, scale-out,
   zoom-out, blur-out, flip-out; emphasis pulse, shake, wiggle, bounce, float, flash.
   **Text effects live in the text plugin**, since only it can draw them: two new text
   props, `reveal` and `countUp` (0–1, absent means 1), that `typewriter` and `count-up`
   animate. A typewriter keeps untyped characters in place but invisible, so nothing
   reflows; its duration follows the text's length (a tenth of `$motion.normal` per
   character, 8 s at most). Count-up counts every number in the text from 0, keeping its
   decimals and thousands separators, with no locale, so every machine draws the same.
   Both props are marked `.meta({ animationOnly: true })`, so the inspector doesn't show
   them as fields; agents' text docs don't teach them either (effects set them).
6. **A conformance kit for effects** (`checkEffectConformance`): at every level, `resolve`
   gives valid tracks, durations and easings, the same output twice, and tracks the target
   accepts; entrances land where the layer rests and emphasis starts and ends there, so
   effects stack with each other and with the layout. Tests prove the kit catches each.
7. **Proven on screen:** `tests/visual/decks/effects.json`, a reference deck built by a
   script like `motion.json` (D113 §3), plays every built-in at once on each slide and is
   captured mid-motion; `motion.json`'s `fade-in` now moves, captured at 200 ms and
   checked equal on the clock and the compositor. A copy with one click per effect goes in
   the maintainer's local `./decks` as "Effects demo", for hand-testing (D116 §5).
8. **Split off, on purpose:** Save as preset (D106 §3) needs a deck field and ops, and its
   button belongs to the Animate workspace, so it's its own roadmap item; "stagger" isn't a
   preset but timing across layers, which the layout-animation and choreography items
   already cover (`staggerDelays`, D114 §7).
9. **Agents:** effects are reachable today only through `apply_ops` with `animation.*` ops,
   which no agent doc teaches yet; the new effect errors follow the MCP standard (what's
   wrong, and the fix). Effect docs, the gallery for agents and the real-agent retest come
   with the MCP animation item, which changes those tools anyway.

## D118 — The Animate workspace's first slice, pulled forward

**Status:** Accepted (2026-11-25). Phase 4. Builds on D106; the rest of the Animate
workspace stays a roadmap item.

1. **Why now:** after effect presets (D117) nobody could add an animation except with raw
   ops: the editor had no animation UI and agents had no animation docs. Saved presets,
   FLIP, choreography and two lints came next, all invisible. The maintainer chose to pull
   a thin slice of D106 forward, so every effect can be tried by hand, and Save as preset
   gets a real home.
2. **Animate is the second workspace** (D53 §3, D90 §2): the same panels as Design, each
   workspace keeping its own sizes; its right panel is the Animate panel instead of the
   inspector. The switcher shows in the top bar (Blender's workspace tabs) now that there
   are two, and in View and the palette ("Animate workspace"). No shortcut: Ctrl+PageUp/
   PageDown, Blender's, switch browser tabs.
3. **The Animate panel, depths 1 and 2 of D106:**
   - **Motion:** the deck's level (with its one-line summary) and **Play**, which plays the
     slide on the canvas with the clicks taken for you (a short beat between steps), then
     goes back to rest.
   - **Steps:** the slide's animations grouped as they play ("As the slide appears",
     "Click 1"…), by layer name and effect, with entrance, emphasis and exit marked. A row
     selects the animation and its layer; selecting a layer on the canvas shows its first
     animation. ↑/↓ walk the list; Delete removes the animation, not the layer.
   - **Tune:** effect, start (on click, with previous, after previous), speed (the
     `$motion` durations, labelled with their length at the level, or the effect's own),
     delay, repeat, and the effect's own settings generated from its params schema (golden
     rule 5), unset meaning "follows the level". Preview plays it alone; Move earlier /
     later (PowerPoint's); Remove.
   - **Add effect:** the effects that suit every selected layer (no typewriter on a
     shape), grouped entrance, emphasis, exit. Resting the pointer on one for 150 ms
     plays it on the selection, looping; a click adds it: one animation per selected layer,
     the first on a click and the rest with it, right after the animation being tuned.
4. **Previews and Play are never ops** (D106 §2): `canvas-playback.ts` sequences a
   `SlidePlayer` (D115) on the canvas's own `SlideView`, playing a copy of the deck (only
   the previewed animations, for a preview). It stops when the document or the slide
   changes, on a press on the canvas, or when it ends; outlines hide while it plays. The
   panel asks for playback through the module; the canvas registers it, so neither holds
   the other.
5. **Every edit is one transaction of ordinary `animation.*` and `deck.setMotionLevel`
   ops** (golden rule 1), built by the pure `model/animate.ts`: on click is stored as no
   trigger, `subtle` as no level, a removed last setting removes `params`, and changing
   the effect drops the old effect's settings and any keyframes, keeping the timing.
6. **Tests:** the model and playback sequencing are unit-tested; `phase4-animate.test.ts`
   drives the built editor in Chromium: switch, hover preview (Web Animations running,
   no transaction), text-only effects, add, tune, undo, Play, Delete, back to Design.
7. **Left for the full Animate workspace item:** the level per slide and in the New deck
   dialog, editing `$motion` values, Animate this slide (choreography), transition
   thumbnails, dragging steps, the timeline panel, right-click → Animate… and a badge on
   animated layers in Design, and the Present workspace.

## D119 — Saved presets: a tuned animation kept in the deck, played by name, linked

**Status:** Accepted (2026-11-25). Phase 4. Builds on D106 §3 and D117 §8.

1. **A preset is how something moves, never when.** `deck.presets`, keyed by name, holds an
   installed effect with its settings, or keyframe `tracks`, plus `duration`, `easing`,
   `repeat` and `alternate`, and a `title` and `description` for people. Target, trigger and
   delay stay on the animation. **Why:** the same motion is reused on other layers and
   slides, each starting where it belongs; PowerPoint's Animation Painter and After
   Effects' animation presets also copy the motion, not the slot in the sequence.
2. **Played by name, like a built-in:** `{ "effect": { "name": "big-bounce" } }`. The
   animation's own fields win over the preset's, and its `params` merge over the preset's
   settings. **Linked, unlike components (D94):** changing a preset changes every
   animation that plays it, like a text style. **Why:** a preset has no ids or subtree to
   copy and no override model to invent (an animation's own fields already are one), and
   "make every entrance on this deck a bit slower" is the reason to save one.
3. **Expansion is the whole trick:** core's `expandAnimation` swaps a preset's name for
   what it holds; `compileSlide` expands first, so the schedule, the evaluator, the
   compositor plan and export never learn about presets, and a preset plays exactly as the
   same animation written out (tested frame by frame). It follows the level as the
   animation it came from did (D111 §4): unset settings and `$motion` times scale.
4. **Names:** lowercase words joined by `-`, like the built-ins' (agents type them), never
   dotted, so plugin effects (always namespaced) can't share one. `preset.save` refuses a
   new preset named like an installed effect (`ApplyContext.hasEffect`). In a file, the
   deck's preset wins over an effect a later Veloce adds under its name: the file means what
   it meant. A preset builds on an installed effect, never on another preset, so expansion
   never recurses. At most 200 per deck. The editor slugs the typed name ("Big bounce!" →
   `big-bounce`, `-2` when taken) and keeps the typed text as the title.
5. **Ops with exact inverses:** `preset.save` (new or replacing) and `preset.remove`. Saving
   checks the preset (its effect installed, settings valid) and that **every animation that
   plays it still suits its layer** (a typewriter only on text). Using one is checked as
   what it stands for, the error naming the preset. A keyframe preset takes no `params`.
6. **Removing is refused while animations play it,** like `asset.remove` (D65): the error's
   hint gives the exact `animation.update` that inlines one use. `inlinePresetOps` builds
   them all; the editor's Delete preset sends them and the remove as one transaction, so
   nothing on screen changes and one Undo brings the preset back. **Why not cascade inside
   `preset.remove`:** one op's inverse would have to restore many animations; ordinary ops
   in one transaction already do that, and agents can send the same ones (golden rule 1).
7. **Files and versions:** a v3 field (D113 §1 kept v3 open for it); the v3 fixture saves a
   preset and an animation that plays it back byte for byte. A preset whose plugin isn't
   installed opens with a warning, its animations keeping their time without moving
   (D117 §3); one can still be retitled while keeping that effect. `restoreOps` brings back
   a version's presets before its slides; `lockFor` locks a preset's plugin.
8. **Editor (Animate panel):** Save as preset… under the tuned animation (name and
   description; the animation then plays it, its own copies of the settings dropped);
   Update preset when an animation changes the preset it plays (Figma's "update style");
   presets first in Add effect as **Saved**, only where core says they fit, previewed on
   hover like any effect, with a bin that deletes; the steps list, the Effect picker and
   the settings show the preset's title and values. Tests: core ops, expansion and
   versions; the panel's model; `phase4-animate.test.ts` saves, reuses, updates, deletes
   and undoes in real Chromium.
9. **Agents:** presets work through `apply_ops` today (`preset.save`, effect names, errors
   with the fix); teaching them (docs, the deck summary) and the real-agent retest come with
   the MCP animation item, as for effects (D117 §9).

## D120 — Layout animations: layers that take space only while they're there, and stagger

**Status:** Accepted (2026-11-25). Phase 4, implementing D83 §5's "stacks add layout
animations (FLIP) and staggering in reading order" and D103 §7.

1. **What changes the layout mid-slide** (the maintainer's choice, over also gliding on any
   layout-changing keyframe, or deferring FLIP to morph): an animation's `space`.
   `"makeRoom"`: the layer is out of its stack or grid until this animation starts, then
   joins, and the others glide aside. `"collapse"`: it leaves when this animation ends, and
   the others glide into the gap. Default: a layer keeps its space the whole time, seen or
   not, as before. Framer Motion's `layout` with presence, Apple-keynote lists.
2. **Layout never changes while a slide plays.** The DOM keeps the rest layout (every layer
   present, D83 §5). A layer that's out is hidden (opacity 0, whatever its own animation
   says), and the layers around it are drawn where the smaller layout puts them, as motion
   offsets **added** to their own motion (FLIP: measure both layouts, animate the
   difference). **Only the layer's siblings move:** its frame keeps its rest size and place
   while measuring, as it's drawn while playing. (The first cut measured the real smaller
   layout, so a centred slide re-centred the shorter list and its title glided too: correct
   pixels, wrong feel. Found building the sample deck.) **Why not reflow:** display changes are main-thread layout that the
   compositor can't follow (D107), a reflow per state change costs a layout pass, and
   seeking would depend on DOM history. As transforms, a glide plans onto the compositor
   like any motion (`planMotion` samples it), seeking stays pure, and nothing reflows per
   frame. **Cost:** a hug frame keeps its rest size (its fill doesn't shrink), and a layer
   whose size changes with the layout (a `fill` item) keeps its rest size, placed by its
   start corner. Nothing animates width or height (D83 §5).
3. **Measured once per layout state, at compile time:** `compileSlide` takes a
   `LayoutMeasurer` (like the effect resolver, so core stays DOM-free): each layer's box
   relative to its parent frame, untransformed (`offsetLeft/Top`, so motion, rotation and
   zoom don't count, and a child's offset is in its frame's axes, which is where the
   motion slot moves it, D103 §4), with given layers taken out. The renderer's
   `measureLayout` holds their frames at their rest size, sets `display: none` on them,
   reads, and puts everything back, without re-rendering. `SlidePlayer` renders, then compiles, and measures again once fonts and
   images are in (`ready`). Without a measurer (no browser), layers still go out and come
   back, but nothing glides.
4. **The glide:** `$motion.normal` with `$motion.move` (the theme's own move, scaled by the
   level). **A layer that makes room enters after the glide:** on its trigger the others
   glide aside, and its own animation plays a glide later, so nothing overlaps (the first
   cut played both at once, and a pop-in landed on its neighbour). It's hidden while it
   waits. A glide that's interrupted starts the next from wherever the layer is. Steps last until their glides
   end, so seeking the next step finds them done. Events keep play order even when a click
   comes early, so every state the slide passes through is one that was measured.
5. **Stagger:** an animation on a frame with `stagger: { each?, from? }` plays on each child
   instead, in reading order (a stack's and grid's order; a free frame's top to bottom, then
   left to right), `each` apart (default `$motion.stagger`, so it follows the level), from
   the start, end, center, edges, or a shuffle seeded by the animation's ID. Its effect is
   resolved per child. It lasts until the last child's play ends. Checked against the frame
   only (frame-suited effects), so adding a child later never makes a saved deck invalid.
6. **Rules, with the fix in the error:** `space` only on layers a stack or grid places (not
   free ones, not the root); `collapse` never with `repeat: "forever"` (it would never
   happen); `space` and `stagger` not together (a staggered animation moves the children,
   not the frame).
7. **Editor:** in the Tune section, **Children** (Together, or one by one from the start,
   end, middle, edges or shuffled) and **Gap** for a frame's animation; **Make room** on an
   entrance and **Close the gap** on an exit of a layer in a stack or grid. The steps list
   says "one by one", "makes room", "closes the gap". Found on the way: undo did nothing
   right after flipping any switch until focus moved; switches now pass deck keys through,
   like dropdowns (`deckKeysPassThrough`).
8. **Tests:** core (`layout-motion.test.ts`, with a fake measurer: collapse, make room,
   offsets added to own motion, early clicks, no measurer, rules, stagger order); real
   Chromium through the render page (`phase4-layout-motion.test.ts`): glides land where
   the real smaller layout puts each layer (the list re-centring included), and the
   compositor matches the clock mid-glide; the Animate panel (`phase4-animate.test.ts`).
9. **Agents:** `space` and `stagger` work through `apply_ops` today (schema descriptions,
   errors with the fix); docs, choreography that uses them, and the real-agent retest
   come with the MCP animation item (D117 §9).

## D121 — Choreography from intent: "Animate this slide", from roles, the level and a pacing

**Status:** Accepted (2026-11-25). Phase 4, making D104 §3 and D111 §7 concrete.

1. **The intent is small and structured** (the maintainer's choice, over a button with no
   intent, or free text parsed by keyword rules): `pacing` and `emphasize`.
   - `auto` (the editor calls it "All in"): everything enters as the slide appears,
     cascading `$motion.fast` apart.
   - `build`: the title and the scenery come with the slide, then one point per click, a
     list one item per click.
   - `focus`: everything enters, then a click punches the main point.
   - `emphasize`: the layers to punch, which the editor takes from the selection.

   **Why not free text:** rules break on phrasing and only work in English, and agents can
   already write structure. **Why not intent-less:** an agent couldn't ask for one point
   per click without editing the result.
2. **A pure core engine** (`choreography.ts`): `choreograph(deck, slide, intent)` returns
   ordinary animations, and `replaceAnimationsOps` swaps them in as one transaction, so it's
   one undo step and everything stays editable. The editor calls it now; MCP calls the same
   function with the MCP animation item (golden rule 1). There's no AI and no key. The same
   slide and intent give the same result.
3. **How it reads a slide:**
   - **Units in reading order:** a layer; a card (a frame with a fill, stroke or shadow,
     animated whole); or a list (a stack or grid of two or more alike children, which
     staggers). Plain frames are see-through.
   - **Roles:** `title` (the first display, h1 or h2 heading); `number` (a short, large
     figure such as "42%" or "$4.2M"); `body`; `visual` (images and plugin elements);
     `accent` (shapes); `backdrop` (a free layer covering half the stage or more). A card or
     list takes the strongest role inside it.
   - **Main point:** the first number, else the first visual, else the first body text.
4. **The level decides how much moves** (D111 §7's table, read from `MOTION_LEVEL_SCALES`):
   - **Reach:** calm moves the title and the main point only; subtle moves content; lively
     adds accents; intense and absurd move everything.
   - **Effects-per-layer cap:** it bounds entrance + emphasis + loop.
   - **Ambient:** lively's main point drifts, intense's figures and visuals drift, and
     absurd's everything drifts.
   - **Entrances:** each level has its own per role, from calm's fades to absurd's flips. A
     figure counts up from lively on. A list starts from the center at intense and shuffles
     at absurd.
   - **Calm brings a list in whole:** one thing moving, not one per item. Found by the test
     over the reference decks: a bulleted main point made calm move as much as absurd.
   - **A punch at one effect per layer:** under `focus`, the punched layer enters on the
     click instead of getting a second effect. Under the other pacings it gets no extra
     punch, and a note says so.
5. **It always applies:**
   - An effect that isn't installed becomes a plain fade.
   - Count-up goes per item when the items are text; a card enters like a visual.
   - Names in `emphasize` that aren't on the slide are skipped, with a note.
   - Notes (what stayed still and why) come back for people and agents.
6. **Editor:** an **Animate automatically** section under Motion: Pacing, a hint saying what
   it does and which selected layers get the punch, and **Animate slide**. The button reads
   **Replace animations** when the slide already has some. A toast says how many layers
   move, with Undo.
7. **Tests:** core (roles, reach per level, ambient, count-up, fallback, the three pacings,
   emphasis, one undo step). Every slide of the visual reference decks at every level and
   pacing applies through the real registry and validates, and calm never moves more than
   absurd. The Animate panel end to end in Chromium.
8. **Animate whole deck** (added 2026-11-25, at the maintainer's request, so people with no
   AI subscription can animate a whole deck in one click): `choreographDeck` runs the
   engine on every slide with the same pacing, each at its own level. It's one transaction
   (one undo step, up to `MAX_TRANSACTION_OPS`; a bigger deck is told to go slide by slide).
   **Keep animated slides** (on by default) leaves slides that already have animations
   alone, so hand-tuned slides survive a later click. Nothing is punched by name: each
   slide's main point is its own.
9. **Not yet:**
   - The MCP call, docs and the real-agent retest come with the MCP animation item.
   - Transitions between slides come with their own item.
   - Exits are left out: a slide's content leaves when the slide changes.

## D122 — Sliders: custom-made, stepped and continuous; the level previews as you drag

**Status:** Accepted (2026-11-25). The maintainer's request: the editor had no range
slider, and advanced animation options will need one to stay friendly.

1. **Custom-made, like the editor's other inputs** (the maintainer's choice, over a styled
   native `<input type="range">`): notches, the stops' names under the track, a default
   mark and a gradient fill can't be drawn on a native range without fighting it. It's
   `role="slider"` with `aria-valuenow`/`-min`/`-max` and a spoken `aria-valuetext`
   ("Lively", not "2"). The keys work like a native slider: arrows, Shift for ten steps on
   a range, Page Up/Down, Home and End.
2. **Two flavours, one track** (`components/Slider.tsx`; pure math in `model/slider.ts`,
   unit-tested):
   - **`StepSliderField`** picks one of a few named stops. The thumb springs into each
     notch; a stop's name under the track jumps there on a click; a mark shows the
     default.
   - **`RangeSliderField`** picks a number in a range, with a typed value beside it: drag
     for feel, type for exact (the Figma and After Effects pattern). Nothing uses it yet;
     the advanced animation options come next.
3. **Preview while moving, commit once:**
   - `onPreview` runs as the value moves and is never an op (D106 §2).
   - `onCommit` runs once, when you let go: on release, on key up or on blur. So a drag is
     one undo step, and so is each key press.
   - The dragged value stays on screen until the commit lands, so the thumb never jumps
     back.
   - Double-clicking the thumb returns to the default.
4. **One drag helper:** `usePointerDrag` (pointer capture, fractions across and down, ends
   once even when the capture is lost) now serves both the color picker's square and bars
   and the sliders, instead of being hand-rolled in each. Writing it found a trap worth
   keeping in the comment: a fallback ref made per render forgets the drag at the first
   re-render.
5. **The motion level is the first stepped slider.** Its fill runs from a cool blue at Calm
   to a hot orange at Absurd, and the summary under it follows the level being dragged.
   **Preview levels** (a preference, `editing.previewLevel`, on by default; also in the
   command palette) plays the slide on the canvas at each level the thumb passes, so you
   feel the difference before you let go. Setting the level changes the deck, which ends
   any preview on the canvas (it redraws the document), so the panel plays the slide again
   at the new level once the commit lands.
6. **Tests:** the math (stops, snapping without float dust, keys); in Chromium, keys set
   and preview the level and undo works with the slider focused; a drag across three stops
   is one undo step; a stop's name jumps there; double-clicking resets; with the preference
   off, nothing plays.

## D123 — Slide transitions and morph: the theme's signature by default, two views, pure moments

**Status:** Accepted (2026-11-25). The maintainer chose "the theme's signature" as the
default: a slide with no transition arrives the way its theme moves.

1. **Schema.** `slide.transition?: { type: "none"|"fade"|"push"|"zoom"|"morph", duration?,
   easing?, direction? }` on the slide it leads into (PowerPoint's model, what people
   expect). An object patched by key with `slide.update` (D101 §2.6); only push has a
   direction, and the error says how to drop it in a patch. Optional, so format v3 needs no
   migration beyond the built-in theme snapshot below.
2. **Default: the theme's signature** (`theme.motion.transition`, D111 §6): Veloce a quick
   fade, Midnight a slow zoom, Ember and Studio a push, Paper a slow fade; a theme without
   one fades. **Why:** a deck should move like its theme with zero setup (D104's "the level
   is the knob"), and the agent shouldn't have to pick a transition per slide. At `calm`, a
   theme's push or zoom softens to a fade (the slide's own choice always wins: it was
   asked for). The v2→v3 migration snapshot gets the same signatures, kept equal by the
   existing test until v3 freezes.
3. **Tokens.** Duration and easing are `$motion` tokens (default slow / move) resolved at the
   arriving slide's level, so a transition follows the level like every other motion.
4. **Pure core, seekable** (golden rule 3). `transitionInto` resolves; `slidesAt` gives both
   slides' tween at eased progress (fade: the new one fades in over the old; push: both
   travel a stage width/height; zoom: the old grows 12% and fades, the new settles from
   88%); `compileTransition(t).at(ms)` any moment. The renderer samples those moments every
   frame into Web Animations (a spring's overshoot survives), so transitions run on the
   compositor like slide motion (D107), and seeking draws the same frame.
5. **Morph** = FLIP between two slides' measured **rest** boxes (layout offsets up to the
   stage: no motion, rotation or zoom), through the motion slot (D103), never layout:
   - Pairs from `morphPairs` (D109). A pair that looks the same draws once (the leaving one
     hides: no half-faded ghost); a pair that differs cross-fades while both travel.
   - Text and images keep their proportions (one scale), shapes and frames stretch;
     rotation differences turn.
   - **Nested pairs compose:** a travelling card's travelling title is solved against what
     the card's own move and scale already do (stage maps composed and inverted), so the
     title lands on its own box, not twice-moved.
   - Arriving layers nothing matched fade in, as whole subtrees with no pair inside.
   - Layers the slide's own motion moves or hides at the boundary (an entrance still to
     come, an exit that played) aren't paired: their animation decides when they show.
   - The arriving background fades in on a backdrop under its layers (z-index −1 inside
     the stage, the stage's own background lifted meanwhile), so travellers stay solid.
   - No pairs: it plays as a fade.
6. **Two views, taking turns** (`SlideShow`): the next slide is drawn in the back view,
   measured once its fonts load, then arrives over the old one and they swap; the retired
   view is cleared so its plugins free their resources. Frames move as whole slides (the
   view's viewport, not the stage, whose transform is the camera). The arriving slide's
   step 0 starts once it has landed.
7. **Presenting** (D116): moving on plays the transition; going back and First/Last cut
   (PowerPoint and Keynote do the same). A click while one plays lands it at once, then
   counts as usual, so rushing through a deck never queues up waits.
8. **Editor.** Animate panel → Transition: Arrives (Theme's (Zoom) / None / Fade / Push /
   Zoom / Morph), Travels for push, Duration on the continuous slider (D122, resets to the
   theme's pace), a hint (for morph: how many layers glide from the slide before, or how to
   make one glide), Preview (the slide before plays into this one on a `SlideShow` laid over
   the slide on the canvas, the first slide from black, never an op) and Use on every slide
   (one undo step).
9. **Agents.** `transition` in upsert_slide's slide, `get_docs("transitions")` (morph
   recipes included), "arrives: push up, 500ms" in slide summaries. Retested with a real
   agent (D109 §6): its findings added the `morph-unpaired` lint (a morph on the first slide
   shown, or with nothing matching the slide before, plays as a fade), errors that say a new
   transition needs its type and give the duration range with the tokens, and docs for the
   first slide, `use` slides and deck-unique IDs. The second pass came back clean.
10. **Tests:** core (resolution, calm, tweens, morph plans, nested composition); the
    Presentation model (forward plays, back cuts, a click lands it); canvas playback's
    transition mode; the panel model; MCP; in Chromium, Present morphs, pushes, lands a
    transition on a click and cuts back, and the panel picks, tunes, previews and applies to
    every slide.

## D124 — Head-to-head with Claude's slides: what it showed, and what moves up

**Status:** Accepted (2026-11-26). Amends D105 §3 (the `vector` element's phase) and the
Phase 6 placement of `icon`; both move into Phase 4.

1. **The test.** Same brief to two fresh agents, same model and effort (Opus 5.5, high):
   seven slides on "Minecraft: how a block game became the best-selling video game of all
   time" (title, origin, timeline, numbers as data, why it works, beyond the game, closing;
   speaker notes; no logos or screenshots). One agent had only Claude's Slides deck type,
   the other only the Veloce MCP tools; no web, no downloaded images, no repo access, each
   learning its tool from scratch. The maintainer judged the renders blind (A/B).
2. **Result.** The maintainer picked Claude's slides on looks: an isometric 3D block, a pixel
   font, and light and dark slides alternating. Veloce used 124k tokens, 47 calls and 4.9 min
   against 149k, 42 and 9.5 min; its text was larger and more legible, its chart told a
   better story (Minecraft against other games), and its built-in preview and lint caught
   a real contrast bug while the other agent assembled a preview by hand and never saw
   its animations play. Claude's slides still had **more motion** (a dropping block, growing
   bars, a count-up) because Veloce agents can't animate over MCP yet.
3. **What it showed.**
   - Range comes from the drawing kit. HTML, CSS and inline SVG let that agent draw
     anything; ours has rect, ellipse, text and images, so no angled lines, 3D-looking
     shapes or icons.
   - Taste follows what the tool makes easy: the pixel font wasn't reachable (6 bundled
     fonts, others only from a local file), and nothing nudges agents toward visual rhythm,
     so every slide got the same background.
   - Our best feature, motion, is locked to people until the MCP animation tools land.
   - Structure and self-checking (lint, `render_preview`) won on speed, cost and polish.
4. **Decision: close the range gap first, then win on what HTML in an artifact can't do**
   (motion levels, morph, choreography, determinism, a real editor, plugins up to 3D).
   Order in Phase 4: the MCP animation tools first, then the head-to-head block:
   - `vector` element (paths, polygons, lines and arrows) **moves up from Phase 5**, with
     importing an agent's SVG as safe vector shapes, since agents write SVG path data
     fluently. Draw-on strokes and shape morphing stay in Phase 5 on top of it.
   - `icon` plugin (Lucide, ISC) **moves up from Phase 6**: every deck needs icons, and the
     other side had about 30 built in.
   - New: more bundled display fonts, plus fetching an open-license font by name into
     the `.veloce` file (opt-in network; the font's license recorded with it).
   - New: visual rhythm: slide variants in a theme (dark, light, accent) picked by name,
     used by layouts, and design docs that tell agents to alternate; a bar-chart recipe in
     the docs until `chart` (Phase 6) lands.
   - New: scaling a component copy, so one drawing serves as a hero and as a small mark.
   - New: the agent's friction: one `apply_ops` failed with `ECONNRESET` (a retry
     worked; cause unknown), `padding` mixing `x` with `top`/`bottom` is rejected, and grid
     cells with labels of different line counts misalign a timeline.
   - New: the head-to-head becomes a standing benchmark (§1's brief and rules), rerun when
     these land and at phase gates, plus a motion-heavy brief.
     **Why:** each item is something the other agent used and ours couldn't, and the MCP
     animation tools are the most leverage for the least work (the engine, presets and
     choreography already exist). Charts and export stay where they are (Phases 6 and 8):
     both sides faked charts, and export matters but didn't decide this test.

## D125 — Roadmap consistency pass: names, parked items and the SVG rule

**Status:** Accepted (2026-11-26). The maintainer confirmed 3D and spell-check stay after 1.0.

1. **The Phase 5 WebGL plugin is `fx`**, not `effects`: `@veloce/plugin-effects` already holds
   the built-in effect presets (D117). **Why:** two plugins can't share a package name, and
   the presets were there first.
2. **3D stays after 1.0** (as D53 already said): `three` and `rive` sit with the parked
   plugins, not in Phase 6's folder list. **Spell-check suggestions stay after 1.0** too.
3. **Phase 6's SVG rule travels with `vector` and `icon`** into Phase 4: SVG becomes
   validated path data or loads through `<img>`, never inlined. **Why:** the rule was
   written for plugins in Phase 6; moving the items without it would leave the one path
   where an agent's (or a downloaded deck's) SVG reaches the page unguarded.
4. **Theme slide variants (D124) and frame style presets (`$style`, after 1.0) are one
   system**, designed so the second extends the first; both change the format, so the
   variants land before v3 freezes.
5. Also fixed: golden rules 5 and 6 now say what's true (guides are hand-written; third
   parties use the same API from a sandbox), "After 1.0" no longer lists what Present
   already does (D116), the Phase 7 item for a branded document icon and `preview.png`
   thumbnails was added (D10 reserved the file; nothing writes it yet), open questions got
   deadlines (the trademark search before Phase 7), and the head-to-head benchmark is the
   first case of Phase 9's eval suite.

## D126 — Agents animate: steps, choreography, the whole deck, and a moment in a preview

**Status:** Accepted (2026-11-27). Phase 4's MCP animation item; closes the "agents" parts
left open by D110 §7, D111 §6, D112 §7, D117 §9, D119 §9, D120 §9 and D121 §9.

1. **Agents write steps, core stores triggers.** `set_animations { slideId, steps }`:
   `steps[0]` plays as the slide appears, each later step is one click; inside a step
   everything starts together unless `"start": "after"`. `motion.ts` turns that into D110's
   list in play order (step 0's first as `withPrevious`, each click step's first stored with
   no trigger, as the editor does). **Why steps, not triggers:** agents reason in "what's on
   screen after each click", the same model the Animate panel shows; triggers are the
   storage that keeps concurrent edits meaningful (D101 §2.2), and agents still get them in
   `animation.insert` for single edits. A click step can't be empty (it would be a click
   that does nothing); `"steps": []` removes every animation.
2. **Two ways to choreograph, one engine.** `set_animations { choreograph: { pacing,
   emphasize } }` for a slide and `animate_deck { level, pacing, keepAnimated }` for the
   whole deck, both one undo step, both core's `choreograph` (golden rule 1: the editor's
   buttons call the same function). `animate_deck` sets the level first, in the same
   transaction, because the level picks which layers move (D111 §7); its result says that
   changing the level later rescales speeds but doesn't re-pick layers. **Why a deck tool
   on top of the slide tool:** it's the cheapest path from a built deck to a moving one,
   one call instead of one per slide, and token cost is the one place agents lost to
   Claude's slides on economy (D124).
3. **Shorthand, the same rules.** An effect may be just its name (`"effect": "fade-in"`),
   `id` is optional, and generated animation IDs are readable (`s3-a1`, reusing the IDs a
   replace frees), so an agent can `animation.update` one without a lookup. Everything
   else is core's own schema and checks (effect exists, suits the layer, params valid,
   `space`/`stagger` rules), with paths rewritten to what the agent wrote
   (`steps[1][0]`, `slide.steps[1][0]`).
4. **Build and animate in one call:** `upsert_slide` takes `steps` too, replacing the
   slide's animations (without `steps` a rebuild still keeps those of layers still there,
   D110 §6). Its listed schema shows `steps` loosely and checks it in full when the slide is
   normalized: the full step schema would have pushed the tool's listing past its 16 kB
   budget.
5. **Someone else's animations are protected** like slides (D72): replacing a slide's
   animations that the user or another agent made, or that predate the session, needs
   `overwrite: true`. A level change alone never touches them, and `animate_deck` keeps
   animated slides by default.
6. **`apply_ops` lists and teaches** `animation.insert/update/remove/move`,
   `deck.setMotionLevel`, `preset.save/remove` and `slide.update`'s `motionLevel`; results
   name new animation IDs, show the level's summary when it changed, and the steps of every
   slide whose animations changed.
7. **Reading motion back:** outlines list each slide's animations by step (`animations:` /
   `As the slide appears: s3-a1 title fade-in`), the deck summary its level and saved
   presets, layers their `[depth]` and frames their `[perspective]`. Tool results that
   change animations, and `get_slide`, add each step's length (with the effects' own
   durations, resolved through the registry).
8. **`render_preview { step, time }`** shows a moment: `time` ms into `step`, every step
   before it played out; `time` defaults to the step's end. The render page already seeked
   (D115), so this was plumbing; the caption says which moment it is, and a preview at rest
   of an animated slide says how to ask for one.
9. **`get_docs("animation")`** (also under motion, effects, presets, 2.5d…): the three ways,
   the level table, steps, `$motion` values at the deck's theme and level, the effect
   gallery generated from the installed plugins (golden rule 5), lists and layout,
   loops, keyframes, 2.5D, presets, checking with previews, and recipes. `depth` and
   `perspective` are in node and slide input.
10. **The real-agent retest** (Sonnet 5.5, high effort, a 7-slide deck through every tool,
    then trying to break it) animated a whole deck in four calls and judged the errors
    "mostly the best I've seen from an MCP". Its findings, fixed:
    - **Choreography:** a figure with a longer unit word ("70 cherries") now counts up (a
      year heading like "2026 roadmap" still doesn't); `flip-in` where the layer's frame
      has no perspective drew a flat squash, so the engine zooms instead and a note says to
      add a perspective to get the flip.
    - **Lint:** a layer with `depth` is drawn bigger than the box it takes, so its stack read
      as overflowing ("children are 32px too tall"). The renderer's measure now takes such a
      layer's layout box for its frame's overflow. A real-Chromium test over MCP reproduces
      the agent's exact error without the fix.
    - **Errors:** a typo of a saved preset gets "Did you mean the saved preset …?" (the
      registry only knew installed effects); a text-only effect on a frame says to animate
      the text inside it; an effect's params hint lists every param (it listed only those
      with defaults, so `distance` was missing); schema errors in a step get a hint for that
      field (`at` is 0–1 of the duration) instead of one generic line; and errors no longer
      name an animation ID the agent never saw.
    - **Output:** a preset shows as itself (`big-bounce (saved preset)`), not as what it
      expands to; `render_preview` past a step's end shows its end and says so; the deck
      summary gives each slide's animations one line (count, clicks, layers; get_slide has
      the steps), and `animate_deck` one line per slide without timing, since both were the
      heaviest outputs.
    - **Docs:** how steps map to triggers and why `animation.insert`/`move` can regroup
      steps; what `delay` counts from; `"start": "after"` after a loop waits one play;
      springs arrive early, so slowing down takes an easing as well as a duration; text-only
      effects and flips; a preview past a step's end.
      Left for later, on purpose: `count-up` on text with no number is accepted (the motion
      lint item can flag it); intense and absurd choreography repeat one pattern per slide
      (more variety, kinetic text and camera moves come with Phase 5's motion); a title
      slide under `build` puts its subtitle on a click, as the pacing says.
11. **The second retest** (a fresh 6-slide deck, the same brief) called the tools clean
    enough to ship and the errors their best part; the step/trigger docs matched what
    `animation.insert` and `move` did. Fixed from it: "1,200 °C" is a figure (degrees are a
    unit) so a big number counts up; `animation.update` takes an effect by name (dropping
    the old effect's settings, as the editor's picker does); `apply_ops` errors no longer
    name a made-up animation ID; rebuilding a slide keeps its own motion level; step error
    paths in `upsert_slide` all start at `slide.steps`; `absurd`'s summary promises only
    what plays today (kinetic text, particles and camera moves come with Phase 5); the docs
    say `count-up` doesn't hide its layer before it plays, and that scaling full-width text
    grows it from the slide's middle (give it `"width": "hug"`). Left for the motion lint
    item: `count-up` with no number, a manual `flip-in` without perspective, two entrances
    on one layer, and a loop that starts before its layer's entrance.
12. **The third retest** (a 4-slide deck, checking the fixes) confirmed them: degrees count
    up, `animation.update` takes an effect by name, a rebuilt slide keeps its level, a
    preview past a step's end says so, made-up IDs are gone from errors. Its one "blocker",
    `animation.insert` overwriting an animation with the same ID, didn't reproduce: core
    refuses a duplicate ID ("is already used in this deck"); `set_animations` reuses a
    slide's old IDs when it replaces the whole list, which is what the agent saw. Fixed from
    it: mixing `start` (steps) and `trigger` (the stored list) points to the other; a
    preset's effect given as a name says it's an object; the preview hint after
    `set_animations` asks for step 0 on a slide with no clicks; the docs say which figures
    choreography counts up and that a loop's step lasts one play. Left for the motion lint
    item: a child's own entrance under a staggered parent, and a slide whose step 0 is a
    bare `count-up` (the engine could pair it with a fade).
13. **The fourth test** (the maintainer's prompt: a 7-slide "Life of a Star" deck with a
    morph, 2.5D, presets and 10+ break attempts) rated the exact-control layer
    ship-quality and `animate_deck` not yet: its output had to be partly undone. Fixed:
    - **Choreography reads slides the way people build them.** A shape at least 160 px both
      ways is the slide's visual (a star, a planet), not an accent; a free-form frame of
      shapes (labels allowed) is one _drawing_, its parts cascading in. A kicker right
      before the title or big number, and a subtitle right after the title, come with the
      heading (`companion`). Under `build`, a slide whose headline is a big number opens
      with it and its caption, and a visual with nothing else beside the heading (a title
      slide's art) comes with the slide. Below `intense` only the visual loops; reading
      text never drifts. Five steps of rewriting on the agent's deck became none.
    - **Choreography leaves morph partners to the morph.** The renderer pairs only layers at
      rest at the cut, so an entrance on an arriving layer, or a loop on a leaving one, made
      the morph fade without a word. `morphPartners(deck, slide)` (core) names them;
      choreography gives them neither, with a note. The editor's Animate buttons, MCP and
      `choreographDeck` all pass the whole deck, so all of them get it.
    - **Motion lint, its first rules,** run where effects are known (`lintDeck({ motion })`,
      from `registry.motionLint`): `morph-blocked`, `flat-turn` (any `rotateX`/`rotateY`,
      from an effect or a track, in a frame with no perspective) and `effect-misfit`, which
      asks the effect itself through a new optional plugin hook, `EffectDefinition.check
      (target)`. **Why a warning, not an error:** files are validated on open, and a layer's
      text can change after it's animated; an error would lock the deck. count-up is the
      first to use it ("no number to count"). `set_animations` and `animate_deck` now
      return lint, so these show where the animation was written.
    - **`count-up` fades its layer in** as it counts (opacity 0 → 1 over its first 15 %), so
      it's a real entrance: before it plays, nothing shows, not a bare "0 °C".
    - **MCP:** `slide.update { perspective }` sets the slide's root frame, as upsert_slide
      does (errors keep naming the agent's own op); an `emphasize` ID not on the slide is an
      error with a guess, not a note; a move past the end says which index is the end
      (moves have no "omit it to append"); `params` beside `effect` points inside it;
      `preset.save` lists the animations that play it; an ambiguous "did you mean" lists
      every ID when there are few; get_docs("animation") says which deck it describes.
    - **Docs** stop promising parallax from turning a frame: D112 §3 draws frames without
      `preserve-3d`, so a turning frame is one flat card; move or turn the layers inside it.
      Left for later: an arriving morph partner could still get a loop once it's in; a
      preview of a transition (render_preview shows one slide).

## D127 — Vector: more shapes, lines and arrows, and paths (with safe SVG)

**Status:** Accepted (2026-11-27). Phase 4's head-to-head block, first item (D124 §4, D125 §3).
Amends D124's single `vector` element: one roadmap item, three element kinds.

1. **Three kinds, split the way people think of them** (and Figma, Keynote and PowerPoint
   split them):
   - **More shapes:** `shape` gains `triangle`, `polygon` (`sides`), `star` (`points`,
     `innerRadius`), `arrow` (a block arrow: `headLength`, `shaftWidth`) and `chevron`
     (`depth`), beside `rect` and `ellipse`. Same fill, stroke and box as today: they
     stretch with their box like any shape. **Why not a `vector` kind:** they're shapes to
     the person using them (the Shapes menu, swapping rect → star, morphing later), and
     every prop they share already works.
   - **`line`** (new element): two ends, `from` and `to`, as fractions of its box, a stroke
     (`color`, `width`, `dash`, `cap`) and an end at each side (`none`, `arrow`,
     `triangle`, `circle`, `square`, `bar`), sized by the stroke's width. Dragged by its ends
     in the editor. **Why fractions of the box:** the box stays the layout's (stacks,
     grids, `position`), so a line moves, aligns and animates like any layer, and an agent
     writes `{ "from": { "x": 0, "y": 1 }, "to": { "x": 1, "y": 0 } }` without coordinates.
   - **`vector`** (new element): path data (`d`, the SVG syntax agents already write) in a
     `viewBox` (default: the path's bounds), drawn to fit its box (`fit`: `contain` keeps
     its proportions, the default; `stretch` fills it), with `fill` and `stroke`. For
     icons, logos and an agent's drawings.
     `line` and `vector` live in a new built-in plugin, `@veloce/plugin-vector`.
2. **Paint is the same everywhere.** Filled shapes and paths are drawn as a box with CSS
   paint (`cssPaint`: colors, tokens, every gradient including conic, image fills),
   clipped to the outline by an SVG `clipPath` in the box's own units; the stroke is an SVG
   outline on top with a non-scaling stroke, so a 2 px stroke stays 2 px however the box is
   stretched. Lines draw in pixel space (percent coordinates), so their ends never distort.
   **Why:** SVG `fill` has no conic gradient or image fill, and one paint path means a
   gradient looks the same on a rect, a star and a logo.
3. **A strict path-data validator in core** (`vector/path-data.ts`, pure, no DOM): the SVG
   path grammar (M L H V C S Q T A Z, absolute and relative), finite numbers, arc flags
   0/1, at most 20 000 characters and 4 000 commands; it parses into commands (for bounds,
   and later morphing and draw-on strokes) and rejects everything else with the position
   and a fix. Every `vector` prop is checked by its Zod schema (golden rule 5), so files,
   ops, MCP and the editor share it. **Why core:** MCP validates agent input and SVG
   import runs on the server; neither may depend on a plugin, and export reuses it.
4. **SVG is never inlined (D125 §3).** An agent's (or a pasted, or a downloaded deck's) SVG
   is **imported**: core's own small parser (`vector/svg.ts`) reads only shapes (`path`,
   `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`), groups and their
   transforms, `fill`, `stroke`, `stroke-width`, opacity and `viewBox`, into a frame of
   `vector` and `line` layers. Anything else (scripts, `foreignObject`, links, `use`,
   images, styles, events, entities, a DOCTYPE) is dropped or refused, and the result says
   what was left out. Rendering only ever sets validated path data on elements made with
   `createElementNS`. **Why our own parser:** a general XML parser brings entities and
   DOCTYPEs (the XXE family); the subset agents write is small, and a parser that can't
   expand entities can't be tricked into it. SVG files as assets stay `<img>`-only (D44).
5. **The inspector shows a field only where it applies**: a prop's schema can say
   `.meta({ when: { shape: ["star"] } })`, and the generated inspector hides it for other
   kinds (`sides` only for polygons, `radius` only for rects). **Why:** flat props keep the
   inspector, MCP and docs generated from one schema (nested unions show read-only), and a
   plugin's element gets the same for free.
6. **Order:** core's path data and shape geometry → the shape kinds → `vector` and `line`
   with conformance tests → the editor (the Shapes menu, `when`, dragging a line's ends) →
   SVG import (MCP and paste) → docs and a real-agent retest. Draw-on strokes, shape
   morphing and curved or attached connectors stay in Phase 5 and after 1.0, on top of
   the parsed path data.
7. **How the pieces draw** (found while building them):
   - **Outline shapes clip with CSS `clip-path: polygon(%)`**, not an SVG `clipPath`: no
     document-wide IDs, and the fill stays the same CSS paint as a rect's (conic gradients
     and image fills included). The stroke is an SVG polygon at twice the width, clipped
     to the same outline, so it sits inside like a rect's border.
   - **A line draws its own heads in pixels**, not with SVG markers: it reads its box size
     (a `ResizeObserver`, disconnected on dispose) and computes the shaft and heads, so
     heads never stretch, a filled head's tip is exactly on the end (the shaft stops under
     its base, so a round cap can't poke out), and two heads on a short line share it.
   - **Drawing and dragging a line's ends** (editor): the Line (L) and Arrow (Shift+L)
     tools draw from the press to the release in a box that hugs the ends plus 16px for the
     heads; Shift snaps to 45°. A selected line shows two end knobs instead of resize
     handles. Dragging one end of a free, unturned line refits the box around both ends
     (the other end stays put, one `node.update`); in a stack or grid, or turned, the
     layout owns the box and the end moves inside it. **Why:** that's how Figma and
     PowerPoint behave, and a box that hugs the line keeps hit-testing and snapping honest.
   - **A vector draws in pixels too.** Core's `vector/transform.ts` fits the viewBox into
     the box (`contain` like SVG's `xMidYMid meet`, or `stretch`) and moves the path there
     (arcs stay arcs under a plain scale, and become curves under a turn, flip or skew).
     The fill is a CSS-painted box covering the drawing's area, not the whole layer, so a
     gradient spans the drawing, clipped with `clip-path: path(<fill-rule>, "…")` in
     pixels. It redraws when the box resizes (the same `watchBoxSize` as `line`). The
     stroke is an SVG path on top, **centered on the outline** as in SVG, not inside it
     like a shape's. **Why centered:** a vector is often a pasted or agent-written SVG, and
     it has to look the way it did there (outline icons are strokes on open paths, which
     have no inside). `fillRule`, `cap` and `join` are props because SVG import needs them.
   - **Lines and vectors are graphics, like shapes** (`isGraphic` in core): lint's
     `overlap` skips them (an arrow points at a card, an icon sits on one), choreography
     reads a line as an accent and a vector by its size like a shape, a free frame of them
     is one drawing, and morph keeps a `contain` vector's proportions while a line or a
     stretched path stretches. **Why one list:** four places named `"shape"` on their own,
     and each new graphic type would have slipped past one of them.
   - **SVG import, as built.** Core's `xml.ts` refuses any `<!` declaration (DOCTYPE,
     ENTITY), decodes only the five built-in and numeric entities, skips script and style
     bodies as raw text (so a `<` in a script can't fail the file), and caps the file at
     2 MB, 20 000 elements and 64 levels. `svg.ts` reads shapes, groups, `transform`,
     inherited fills and strokes (attributes and the `style` attribute), opacity,
     `display`/`visibility`, and linear and radial gradients (user-space ones, as Figma
     exports them, measured against the shape's own box), and reports everything else.
     Every shape becomes `vector` path data, `<line>` included (not the `line` element:
     an SVG's look is what it says, and a `vector` reproduces it exactly). Neighbours that
     look the same merge into one layer, within a path's limits (sizes summed, linear), so
     an icon is one vector; several layers come as a Free frame of stretched vectors at
     their exact places. `currentColor` becomes `$color.text`, so icons follow the theme.
     **For agents, no new tool:** `{ "svg": "…", "width": 200 }` goes wherever a node goes
     (like `use`), so slides and batches import inline, and the tool result lists what was
     left out; an unreadable or hostile file is an error pointing at `…svg` with a fix.
     It takes only the fields that place a drawing (ID, name, match key, size, position)
     to keep `upsert_slide`'s schema in its budget. **In the editor**, SVG text on the
     clipboard (Figma's "Copy as SVG", icon sites) pastes as vectors, an icon-sized one
     scaled up to 160 px and a huge one fitted to 80% of the slide, and a toast lists what
     was left out. SVG _files_ (dropped or uploaded) stay images (D44).
   - **`vector` isn't in the Add menu on its own.** An empty path isn't a useful insert
     without a pen tool (parked after 1.0). People get vectors by pasting SVG; agents
     write `d` or import an SVG.
8. **After the first real-agent retest** (an 8-slide deck built with only the MCP tools):
   - **A vector's stroke width is in its path's units, as in SVG** (supersedes "stroke in
     pixels" above; the stroke is still centered). Drawn at `width × √(scaleX·scaleY)` px.
     **Why:** in pixels, a 24-unit outline icon at 96 px drew hairlines and the agent had
     to work out `8 = 2 × 96 / 24` for every icon; an SVG's `stroke-width` means path
     units everywhere else, and import can then keep it exactly at any size. Decks made
     before this (days old, alpha) draw vector strokes thicker; no migration.
   - **A flat path with no viewBox runs the box's length** (a horizontal one gets the box's
     proportions as its viewBox) instead of being fitted into a square and drawn ~100 px.
   - **Contrast lint measures text against the layers painted under it**, not only its
     frames' fills: earlier siblings whose paint covers the text's middle (a chevron under
     a free label). The chevron's middle is what counts, so a label on an outline shape is
     measured against the shape. **Why:** text on shapes got a false 1.00:1 against the
     slide, and agents learned to ignore the rule.
   - **New lint `draws-nothing`**: a line whose ends meet, a vector with no stroke whose
     fill is transparent or whose path has no area, and a graphic laid out 0 px one way
     (a `hug` line). That last one used to be called "entirely outside the slide".
   - **SVG nodes:** `color` sets what `currentColor` becomes; an `id` names the layers
     `<id>-1`, `<id>-2`… so the agent can restyle them with `node.update` right away;
     `hsl()` and `$color.*` tokens written in the SVG are read; importing with no size at
     under 64 px says so. Wrong fields on an svg node get a hint naming its fields.
   - **Choreography:** a faint graphic (opacity or fill alpha under 50%) is an accent, not
     the hero; the hero that loops below `intense` is one thing (a layer or a drawing),
     never a list (a row of step cards floated forever); lines fade in (scale-in grew them
     from their middle) until a draw-on effect exists.
   - **Errors:** an unknown shape kind names the right one (`hexagon` → polygon with
     `sides: 6`, `line` → the line element, anything else → a vector); a number too big
     for a double says so instead of "found 1 where a number should be".
   - **Not changed, documented:** a frame from an SVG import doesn't scale its layers when
     resized (re-import at the new size); morph pairs across types and cross-fades (by
     design); props of another shape kind stay on a shape after its kind changes, so
     switching back keeps them (an editor convenience).
9. **After the second retest** (a 7-slide deck, "nearly ready": lint missed real defects):
   - **Contrast samples points along each line of text** (five per line, the first four
     lines) and tests each against the real outline under it: `clip-path: polygon()` and
     `path()` with `Path2D.isPointInPath`, a 50% radius as an ellipse. **Why:** a label
     running into a chevron's notch or off a star's point read as fine because only its
     middle was tested, against the shape's box. Several background layers
     (`linear-gradient(c, c), none`, how a slide's own background renders) are read; that
     used to make any text reaching the slide unmeasurable.
   - **The renderer waits two frames before measuring** (`ready()`, with a 100 ms fallback
     for hidden tabs). **Why:** `line` and `vector` draw from a ResizeObserver, which
     delivers after the next frame's layout (after its rAF callbacks), so lint measured
     them undrawn: text on a vector was never checked.
   - **`draws-nothing` grew:** a 0×0 graphic (`hug` both ways), a shape or vector whose
     fill is transparent or at `/0` with no stroke, and a graphic at opacity 0 that no
     animation brings in.
   - **Choreography:** a free frame of graphics and their text (a badge, a numbered circle,
     a chevron step) is one unit, so a loop moves the label with its shape; a lone digit
     is a step number, not a count-up; layers inside a frame that morphs away don't loop,
     and `morph-blocked` sees a loop inside a keyed frame and names the layer.
   - **MCP:** resizing a frame of stretched vectors (an imported SVG) returns a note that
     its layers don't scale and to re-import; an svg node with a `type` and a size of 0 get
     their own hints.
10. **After the third retest** ("not clean, but close"):
    - **Text drawn over is an `overlap`, not a contrast issue:** measurement also looks
      above the text (later siblings, clip-aware) and reports a solid layer (half opacity
      or more) hiding part of it. Graphics still don't count for overlap otherwise.
    - **A line's drawn ends are checked against the slide** (`off-canvas`), since `from` /
      `to` may lie outside its box; a line with a `/0` color draws nothing.
    - **An invalid SVG paint is ignored, as SVG does** (supersedes "drawn black"): fill
      falls back to the inherited one, stroke to none. A `url()` that isn't a `#gradient`
      link is reported.
    - **The looping hero is the biggest visual**, not the first, and never part of a
      connected diagram (a free-form canvas, at any level up, with a line on it): arrows
      would detach as it drifted.
    - **MCP:** removing a node frees its IDs for the rest of the batch, so a re-import in
      place keeps `<id>-1`…; the resize note says the resize was applied and gives the
      re-import recipe; `node.update` with `props` on a frame says frames have no props and
      names its first layer.
    - **Decided (maintainer, 2026-11-27): Figma-style constraints**, so an imported drawing
      scales with its frame. Free children get an optional `constraints: { x, y }` (each
      `start` default, `end`, `center`, `stretch`, `scale`), applied when an op resizes
      their frame: `node.update` of a frame's size re-places them in the same transaction
      (one undo step, the same for people and agents), as Figma does; layout stays plain
      pixels. Import gives its layers `scale`. A v3 addition (no migration). **Why not
      layers sharing the SVG's viewBox:** every layer's box would be the whole frame in
      the editor. **Why not scaling at layout time:** it needs a stored reference size on
      every frame for the rare frame whose size the layout changes. Its own entry once
      built. Line draw-on stays parked with trim paths.
11. **After the fourth retest** ("close, not clean"; no false positives):
    - **SVG import reads all 148 CSS named colors** (`css-colors.ts`); valid CSS it doesn't
      read (`oklch()`, `color-mix()`, `var()`) says so, instead of "as SVG does".
    - **An svg node's size is pixels only:** `"hug"` gave a 0 px import with a note saying
      the opposite.
    - **`draws-nothing`** also catches a star with `innerRadius: 0`, a filled path that
      encloses no area though its bounds do (a diagonal line: shoelace area per subpath,
      curve handles included, any real arc counts), a transparent stroke (said as such),
      and opacity 0 whatever animates it: motion multiplies the layer's opacity, so even a
      fade-in fades up to 0. Line width is 0.5–200, as documented.
    - **A slide's ID in `node.update` means its root frame** (as in `node.insert`'s
      `parentId`), and `slide.update` with `layout`, `padding`, `style` or `perspective`
      says they belong to the root frame (MCP still forwards `perspective`, D126).
    - **Choreography reads a free-form canvas in flow order** (left to right by middles in
      40 px columns, then top to bottom) instead of paint order, so a box, its label and
      the next arrow build together; a badge is at most two shapes and three texts with no
      line (a diagram had been read as one badge).
    - **Not changed:** a row of steps and a row of captions under it still build as two
      lists (pairing parallel rows is a later choreography change).
12. **After the fifth retest** (a 7-slide "How a Bicycle Works", 25+ break attempts; the
    agent would ship the drawing tools: no crash, no silent wrong result):
    - **`component.save` checks its param targets** (`componentTargetProblem`): the node
      is in the template and the field exists on it (node fields, a frame's `style` and
      `layout` keys, an element's `props` keys), with a did-you-mean. It runs in the op, so
      the editor and MCP get it alike (golden rule 1); the element types' prop keys come
      from an optional `ApplyContext.propKeys(type)` the registry supplies, and an unknown
      type's props go unchecked. Save-time only: decks on disk aren't re-validated, so an
      old deck still opens. **Why:** a typo in a target was accepted and failed only when
      a copy was inserted, far from the mistake.
    - **`component.remove` is in MCP's `apply_ops`.** Renaming is a save under the new name
      and a remove; no rename op.
    - **An SVG color we can't read (`oklch()`, `lab()`, `color()`, `color-mix()`, `var()`)
      draws in currentColor** (the svg node's `color`, `$color.text` by default), not the
      inherited black (supersedes §10 for these colors only; a value that isn't a color
      at all is still ignored as SVG does). **Why:** black was invisible on the dark
      themes, and the theme's text color is what currentColor already follows. A gradient
      stop has no currentColor and stays black, with a note.
    - **No viewBox and a size in % (or an empty viewBox) says so:** the import fits what
      it draws and suggests adding a viewBox.
    - **Errors:** `off-canvas` names both ends of a line when both are off; keyframing a
      line's `from`/`to` says a line's ends can't be animated; the props color error says
      named colors, `rgb()` and `hsl()` work only inside imported SVG text.
    - **Documented:** a frame's layers don't scale when it's resized or a component copy
      gets another size (use `fill` children, until constraints, §10); scale effects
      thin strokes mid-motion; turning a frame turns its text; a copy's inner IDs are
      `<copy id>-<template id minus the root's "<root id>-" prefix>`.
    - **Moved to constraints (§10):** a drawing component's size param not scaling its
      layers, and a lint for layers spilling out of a fixed-size frame. Constraints fix the
      cause; the lint lands with them. **Parked:** snapping a line's end to a layer
      (attached connectors, after 1.0).
13. **After the sixth retest** (a 5-slide "How a Lighthouse Works" on Midnight, checking
    §12: "yes, with fixes"; its silent failures were ones an agent can't see without a
    render):
    - **Choreography measures `fill` against the frame it fills** (`layerBoxes`; the root
      against the stage). **Why:** a rect filling a 170×400 group read as a slide
      backdrop, which `lively` doesn't move, so a lighthouse's tower hung there while its
      stripes and label cascaded in.
    - **A free group on a canvas, of shapes and short labels, is a drawing** (one unit, its
      parts in turn), and the parts of any free group that's split up move together: if
      one enters, all do. Notes name the layers that stay still and why.
    - **Equal delays cascade** (unchanged, now said in the docs): `withPrevious` + `delay`
      counts from the previous animation's start.
    - **New lint `invisible-graphic`** (warning): a line, or a shape or vector whose every
      paint matches what's painted behind it at every sampled point (a line: five along
      it; a shape: its middle, a cross and eight points near its edge). Core picks the
      points (`graphicProbes`), the renderer reads the flat color behind each (the text
      contrast machinery, the layer's own paint left out). Under 1.05:1 **and** no RGB
      channel more than 24 apart. **Why 1.05:** every built-in theme's surface on its
      background measures 1.09–1.13, a deliberate quiet panel. **Why the channel test:**
      contrast is lightness only, so red on a grey of equal lightness is 1.0:1 and plainly
      visible. **Why every point:** one point landing on another layer flagged a white hub
      on a white tower. Alpha and opacity are ignored (a matching color stays invisible at
      any opacity); gradients, images and unreadable points are skipped. No hits on any
      deck in `decks/`.
    - **Text running off the shape it sits on says so** (`low-contrast`, same id): text
      samples record the layer under them (`on`), and when the failing ones are past the
      shape and the ones on it pass, the message names the shape and the fix.
    - **`off-canvas` tells a line crossing the slide** (both ends past its edges, the middle
      showing: a warning) from one drawn entirely off it (an error).
    - **SVG import converts modern CSS colors** (`vector/modern-colors.ts`, pure math):
      `oklch`, `oklab`, `lab`, `lch` (D50, Bradford), `color(display-p3 | srgb-linear)`
      and `color-mix(in srgb | oklab | oklch)`, clipped to sRGB. Only `var()` and the
      rest fall back to currentColor (§12). **Why:** with the fallback, an icon's oklch
      fill and color-mix stroke both became the text color and its check mark vanished.
    - **Errors and docs:** the style-on-an-element hint names a prop that type has
      (`props.color` for text, not `props.fill`); an empty viewBox says so; a value of the
      wrong kind for a union says what was expected ("text (a string) or rich text
      paragraphs"). Documented: a shape's stroke is pixels and text doesn't scale in a
      drawing component; a `from`-saved component keeps the source's inner IDs;
      `animation.insert` without an index goes into the last click; keyframed opacity
      multiplies a paint's alpha.
    - **From the review, before commit:**
      - **Parsing attacker-controlled text is linear.** The color patterns backtracked
        on runs of spaces (`oklch(` + 4 000 spaces: 6.4 s), and `looksLikeSvg`, from the
        first SVG import, backtracked exponentially on comments (40 comments and an `x`:
        102 s). Color arguments are now cut by index and trimmed in code, `color-mix()`
        is read word by word, the comment skip uses `indexOf`, and a color over 200
        characters is unreadable (`MAX_COLOR_LENGTH`). Tests hold hostile inputs under
        50 ms. **Why it matters:** SVG arrives from agents, pastes and downloaded decks.
      - **Probing stays cheap on busy slides:** each measure caches bounding rects and
        each sibling's painted box (a point outside it skips the sibling), and a slide
        with over 40 graphics probes a shape at 5 points, not 13. 200 small drawings
        measured in ~860 ms before, ~100 ms after (81 ms with no probes).
      - **A union's error says "expected …" only when every branch failed on its type
        or value**, and lists the literals (`repeat: "foreverr"` → "expected a number or
        \"forever\""); text content's message checks the branch shape, not the name.
      - **A group on a canvas is a drawing only with no look and no figure** (a ring
        chart's "72%" still counts up; a card stays a card), and only groups of graphics
        and short labels move together (at `calm`, a title + image group moves only the
        title). **`fill` sizes:** exact for a free layer (its frame); in a stack, an upper
        bound shared among the `fill` siblings, good enough for the backdrop check, while
        the visual role and the hero still need an exact size; unknown in a grid.
    - **Next round (§14), from the seventh retest** ("yes, I'd ship them as they are"):
      an SVG shape with no fill, or colored by a `<style>` class, imports black (invisible
      on dark themes); choreography on diagrams (a callout line before its label, a
      nested group split into parts, a wide `zoom-in` past the slide's edge); a possible
      timing bug in previews of delayed loops; faint graphics (alpha or opacity near 0,
      a same-color gradient) and a line through text go unlinted.
14. **Round 7** (§13's queue, from the seventh retest):
    - **An SVG shape with no fill draws in currentColor** (the theme's text color by
      default), not SVG's initial black; an explicit `fill="black"` stays black, stroke
      still defaults to none, and the import says how many shapes it colored. **Why
      (orchestrator's call, departing from SVG fidelity):** in a themed deck an unthemed
      black icon is invisible on every dark theme, and agents write icons expecting them
      to follow the text, as currentColor icons already do.
    - **A small `<style>` subset is read** (`vector/svg-style.ts`): selectors that are one
      class, one tag or a comma list of them; `fill`, `stroke`, their opacities and
      widths, dash, cap, join, `fill-rule`, `stop-color`, `stop-opacity`; `url(#id)` for a
      gradient (the same fragment link attributes allow). Attribute < tag rule < class
      rule (later wins) < inline `style`. Everything else is listed as left out. At most
      20 000 characters, 500 rules, 32 classes per element; scanned by index, no nested
      quantifiers, with hostile-input timing tests. **Why:** Illustrator and Figma exports
      color with classes; dropping `<style>` turned them black. Nothing is ever emitted as
      CSS: rules are read into the same paint fields as attributes.
    - **Delays keep cascading** (D126 §13; a format-stability call: changing them would
      retime every saved deck). Two agents read `delay` as time from the step's start, so
      the steps outline now prints when each animation starts ("starts at 6s") and the
      docs give the three-loops example.
    - **Choreography on drawings** (superseded by D128): a free line on a canvas follows the later of the
      layers within 80 px of its ends (a callout after its label, an arrow once both its
      boxes are in), in that layer's step; this supersedes §11's "box, label, arrow, box".
      A line spanning 60 % of its canvas is an axis and keeps its place. A drawing may hold
      one nested drawing-like frame (a badge) and still enter as one. A layer whose grown
      size would exceed 85 % of the stage either way doesn't zoom or pop (fade at calm and
      subtle, slide from lively); backdrops are exempt. A graphic spanning 60 % of its
      canvas is ordered by paint: behind the row first, over it last.
    - **Lint:** `draws-nothing` also flags a graphic at under 5 % strength (opacity, its
      frames', times its strongest paint's alpha) unless an animation brings its paint
      up; `invisible-graphic` judges a gradient stop by stop; new **`line-crosses-text`**
      (warning) uses a new measurement of each text line's glyph box, ignoring a line that
      ends within 12 px of the glyphs. No hits on the 27 decks in `decks/`.
    - **Renderer fix found by that run:** images and videos are `<img>`/`<video>`, which
      the "what's behind this point" search skipped, so text and graphics over a photo
      were measured against the slide; those points are now unmeasurable, as intended.
    - **MCP:** tool results show lint issues new since the agent's last result in full and
      count the unchanged ones (the `lint` tool still lists all); a not-found ID among more
      than 12 lists the five nearest.
15. **Round 8** (the seventh retest's leftovers and the round-7 review):
    - **Lint diffing is exact and bounded:** an issue's key includes its severity and
      measured ratio, so a contrast that got worse shows again; the summary counts errors;
      the per-session memory keeps at most 400 slides.
    - **SVG colors:** gradient stops with no color fall back to currentColor, like shapes
      (§14); `<style type="text/less">` (or any non-CSS type) is skipped with a note; the
      vector docs no longer contradict the import's color rules. An import whose shapes
      come out near-black on a dark theme (contrast under 1.3:1) says so in the MCP
      result. **Why:** the agent can't see the slide; a note costs one line.
    - **`save_component` rejects a param aimed into a missing object prop** (a new
      registry hook, `propObjectFields(type, key)`, on `ApplyContext`) and lists every bad
      target at once. **Why:** before, the copy silently ignored the param.
    - **Did-you-mean from the right ID set:** animation targets suggest the slide's layers,
      `parentId` includes slide IDs, and unrecognized keys suggest the schema's keys at
      that path (`schemaKeysAt`). Low-contrast lint quotes the text, not its ID.
    - **`line-crosses-text` exempts a line** only when at most min(16 px, half the line
      height) of it is inside the glyphs, and skips rotated layers. No hits on 25 decks.
    - **The choreography fixes of §11, §13 and §14 are replaced by six rules (D128).**
16. **Review round 7: linear parsing, honest notes, errors with a fix.** SVG arrives from
    agents, pastes and downloaded decks, so parsing stays linear:
    - **Parsing:**
      - A gradient's stops are read and thinned once per gradient. 8000 shapes on a
        3000-stop gradient took 12–28 s.
      - Paint values over 500 characters are ignored and listed as left out, so
        `url(#a) url(#a) …` can't recurse.
      - `line-crosses-text` skips a line outside every text's box.
    - **Import:**
      - A gradient stop with no `stop-color` is currentColor, as §15 says.
      - Style sheets may set `display` and `visibility`.
      - `fill="url(#nowhere)"` is noted and drawn in currentColor.
      - An SVG whose viewBox or drawn size is out of range, or that nests `<style>`, fails
        at import with the limits and the fix, not as a validation error on an inner layer.
    - **Lint memory:**
      - `LintIssue.ratio` carries the measured contrast, so the agent's lint diffing never
        reads it out of the message, which quotes user text.
      - The memory keeps what was shown for measured rules across runs that couldn't
        measure.
    - **Errors and docs:**
      - Plugin prop errors and component-param errors say what a valid value is and where
        to look (`get_docs("element/<type>")`).
      - `node.remove` reports the animations it took along.
      - The docs spell out when `overwrite` and `keepAnimated` apply. `animate_deck` with
        `keepAnimated: false` re-animates every slide, the user's too.
17. **Retest 2's messages: hints scoped to the right object.**
    - **Key hints:** when the input is known, union options whose literal fields (such as
      `op`) disagree with it are dropped, so a typo in one op never suggests another op's
      keys. A key is never suggested for itself, and when nothing is close and the valid
      list is short, the error lists the accepted keys.
    - **Shape notes per op:** `animation.update` gets a plain note that it takes only the
      animation's ID.
    - **`index`** stays an argument of `upsert_slide`, not a slide property, and the error
      says so. **Why:** one place for it; the slide object stays pure content.
    - **`slide.update { layout }`** points to the root frame, and to `upsert_slide { use }`
      for named layouts.
    - **SVG imports** report shapes dropped by `display:none` or `visibility:hidden`.

## D128 — Drawing choreography as six rules

**Status:** Accepted (2026-12-06). Supersedes the choreography parts of D127 §11, §13 and
§14 (the 85 % grown-size rule, "box, label, arrow, box", `follows`).

Each drawing retest found a new choreography case and got a new patch; seven rounds in, the
patches interacted (a callout line entered before its label, a nested badge split, stack
children were read at (0, 0)) and nobody, agent or human, could predict a slide. The engine
now follows six rules, written in the header of `packages/core/src/choreography.ts`:

1. **Parts (D1):** a graphic, a short label, or a group of them (a free frame with no look).
2. **A drawing is one unit (D2):** one entrance moment, one click under `build`. A canvas's
   parts beside text form its _picture_, a drawing without a frame of its own. A drawing
   with labels or lines on it is a diagram, something to explain: under `build` it is a point.
3. **Inside order (D3):** flow order; a label right after what it sits on; a line right
   after the later part it touches; an axis or a canvas-wide graphic first if behind, last
   if over.
4. **Connectors (D4)** enter after the later of their ends **by entry time** (click, then
   place in it), not reading order. Ends are found only among free layers.
5. **Loops (D5):** connectors, what they touch and pictures never loop; a drawing loops
   only whole; below `intense` only the hero loops.
6. **Growing (D6):** zoom and pop only when the grown size fits the stage; atmosphere (a
   faint layer, or one spanning ≥ 95 % of the stage's width or height) fades, anything
   else slides. Text is never judged by its box.

**Why:** agents need to predict what `animate_deck` does to a diagram, and the rules fit in
one docs paragraph (`get_docs("animation")`). **Invariant tests on real agent decks**
(`choreography-invariants.test.ts`, decks in `__tests__/fixtures/choreography/`) replace
per-retest regression tests: no drawing part visible before its drawing, connectors after
both ends, a drawing never spans two clicks, no loop on a labelled or connected part,
deterministic output, and non-drawing slides byte-identical to before (a golden snapshot).
The engine is linear: 1 000 groups and 1 000 lines went from 1 070 ms to 15 ms.

**Intended changes on the 23 real decks:** scrims and glows fade instead of zooming; some
wide layers slide instead of zooming (`intense`, `absurd`); connectors enter with their
ends; the solar deck's slide 7 no longer loops parts at `absurd`.

**Amendment (2026-12-06, the heart retest).** A Sonnet agent built "How the Human Heart
Pumps Blood" with framed cards, imported SVG icons and a full-width ECG trace. It hit six
cases the six rules didn't cover. Each was fixed by a rule, not a patch, and each rule has an
invariant over the fixture decks:

- **D0 Sizes:**
  - Where the slide gives a size, it is used, with padding and gaps taken off: `fill`
    across a stack is exact, a free `fill` runs to the frame's edge, a text with no width
    fills its frame, and grids use their columns.
  - Where it doesn't (`hug`), the size is estimated: text from characters × 0.55 × font
    size, wrapped; stacks and grids from their children. The estimate is used for
    nearness and growth, never for roles.
  - **Why:** core has no fonts, and reading unknown sizes as 0 hid the paragraph a
    callout pointed at. An estimate gives the same answer on every machine.
- **D6 refined:** layers scale from their box's middle, the renderer's transform origin. So
  left- or right-aligned text is judged by its box, and centered text by its estimated ink,
  capped at the box.
  **Why:** "text is never judged by its box" let a 1728 px title zoom 2× off the slide.
- **D7 Cards:** anything with a look enters as itself, its contents riding along. It's never a
  list, never a drawing with its frame left standing, and one point under `build`.
  **Why:** since D121 the list check ran before the card check, so cards sat empty while
  their texts slid in one per click.
- **D8 Figures:** a figure starts and ends with a digit, and a list counts up only when every
  item is a figure.
  **Why:** "1. Fill" counted up, and so did the subtitle under it.
- **D9 Alike siblings:** frames built the same way take one role, the strongest among them,
  and share main-point status.
  **Why:** identical component copies got different effects depending on their words.
- **D10 Icons:** a frame of vectors only (what a multi-layer SVG import makes) is one layer,
  and a stack of a picture and a short caption (48 characters or fewer) is one unit.
- **D3 and D4 changed:**
  - Outlines fade like lines, because a stroke grown from small reads as a hairline.
  - Connector ends keep both the nearest label and the nearest other layer, so an arrow
    with a label by its head still waits for its box.
- **Review fixes:**
  - Stacks whose children are all free read in flow order.
  - The hero check walks the whole drawing for lines.
  - Nearness uses a capped spatial index, so 2 000 layers piled on one spot stay linear.
- **New invariants:**
  - I7: no card shows empty.
  - I8: count-up only on figures.
  - I9: alike siblings enter alike.
  - I10: no grown entrance passes the stage, by an independent estimate.
  - I2 is also judged by geometry, not only by the engine's own ends.
- **Open:** shapes, images, lines and vectors with no size still have no size in core (the
  renderer's defaults aren't known there). Fixing it would change roles across the
  snapshot, so it's left for its own item.

**Amended again (2026-12-06, the water retest and a second review):**

- **Labels and lines:**
  - A label follows the part painted under it that holds its middle. Only a label on
    nothing follows the part a line joins it to.
    **Why:** a flow arrow passing "Clean water" made the label enter before its shape.
  - A line also waits for the labels on the parts it joins.
- **Ground and growth:**
  - A drawing's ground (a graphic behind two or more parts it holds) enters first.
  - Only a layer covering the stage may grow past it or loop as a backdrop.
    **Why:** a 1000×700 tank, read as a backdrop, entered last and zoomed 2× over the title.
- **Sections:** a filled frame is a card only if it isn't a section (half the stage both
  ways, the title, or two cards inside).
  **Why:** one fill must not collapse a slide's bullets into one point.
- **Narrower reads:**
  - A look must show: no transparent fill, alpha 0 or 0-width stroke.
  - Icons are icon-sized: at most 8 vectors, at most 60 % of the stage's height.
  - Captions sit in a column and, under photos, are label-styled.
  - Alike copies choose their kind together.
- **Figures** are one well-formed number with a short unit (the display style allows any
  one word). Never a heading led by a number, a year or a run of digits.
- **Smaller fixes:**
  - The title is read once, h1 or display before h2.
  - Emphasis pulses the layer named (D11).
  - The hero is never one of alike units.
  - Centered free fills match the renderer.
  - The spatial index uses 160 px cells with up to 512 entries each, so a dense picture
    keeps the true nearest layer.
- **One reading for lint and choreography:** lint now asks choreography (`slideGeometry`,
  `isFigure`, `countUpMisfit`) instead of keeping its own estimate. So `effect-misfit`
  warns, with the same reading, on hand-written steps that grow a layer past the slide,
  loop a connector, or count up a step number or a year. An invariant (I14) proves
  choreography never writes what lint flags.
- **Not yet retested by a real agent** (the next session's first job).

## D129 — Choreography rules refined by the heat pump retest

**Status:** Accepted (2026-12-07). Amends D128's rules D0 and D3–D8 (the rules header of
`packages/core/src/choreography.ts` is the reference); nothing in D128 is superseded.

A Sonnet agent built "How a Heat Pump Works" (`dk_jl7ot5b6c0`) and found six things the
rules got wrong or didn't say. Each is fixed as a rule an agent can predict, not as a case:

1. **Labels beside parts (D3).** A note under its box ("Releases heat indoors" 12 px below
   the condenser) sat on nothing and no line joined it, so it kept its flow place and showed
   before the box. A label now follows, in order: the part it sits on; the part a line joins
   it to, only when the line's end is nearer the label than any part there (otherwise an
   arrow passing by a note made it follow the arrow's far end); the nearest part beside it,
   by the gap between their edges, within 80 px (the connector reach, D4), the ground
   aside; the ground it sits on; else its flow place. **Why edge gap:** centre distance
   favours small parts over the big one the note is actually under; 80 px is the reach
   already used for "touches", so one number. **Callout groups:** a group whose only drawn
   parts are lines, with their labels ("Heat in" over its arrow), is read like a line, by its
   lines' ends: it enters after the part its arrow touches, and it's a connector for D4/D5.
   Lines no longer wait for other lines' callout labels (that pushed every line in the
   coffee diagram to the end).
2. **Stat cards count up (D7).** A card whose strongest role is `number` entered as itself
   and its figure never counted. Now it enters as itself and each figure in it (D8, a large
   style) plays `count-up` at the same moment, at the levels where a lone figure counts up
   (`lively` and up), within the effects cap (two layers, one effect each). A list of stat
   cards plays card by card with each count. **Why not count-up only:** the card's look must
   still arrive; one feel per card.
3. **Where a box sits (D0, D6).** Growth was judged by size only, so a hugging h1 (1320 px at
   x = 96) zoomed 1.3× "fit" the 1920 px stage while its grown box started 102 px off the
   left. Choreography now estimates each box's place (free layers by position and anchor,
   stacks by padding/justify/align with stretch, grids by columns) and lint and
   choreography both ask `slideGeometry().grownPast(id, growth)`. **A zoom that would pass
   an edge starts from the most that fits** (`params.scale`, rounded down, ≥ 1.1×) rather
   than sliding: at `absurd` most titles keep a smaller zoom (most of the I6 snapshot's
   changes are slide-in → zoom-in at `absurd`; the rest are stat cards now counting up). Atmosphere still fades. A list's items and alike
   siblings (D9) are judged together, so copies grow alike. **No bleed allowance:** letting
   a layer reach a few px past the edge made full-width scrims zoom, against D128's "scrims
   fade".
4. **What's never a figure (D8).** Lint now flags count-up, with the reason, on a year (a
   bare 1000–2199, or before a word that isn't a unit: "2026 roadmap"; "2000 users" is a
   figure), a decade ("1970s", "'90s"), a range ("300–400%": both ends count from 0 at once,
   so no figure lands; choreography doesn't count one up either), a digit run and an h1–h3
   led by a number with no other number ("5 tips…"; "1 in 3 bites" may count when asked).
   An all-caps abbreviation may lead a figure with a decimal or unit ("COP 3.5"), not a
   bare code ("ISO 9001", "TOP 10").
5. **Count-up with no number.** The message said "…, so it shows nothing"; the text fades
   in, and the message (`plugins/text/src/index.ts`, `check`) now says so.
6. **Loops on nested parts (D5).** A `bounce forever` on a shape inside the group an arrow
   points at passed lint. Lint now looks inside a connector's ends at any depth, and says
   which group the arrow points at and to loop a frame holding both.

**Proven:** fixtures from the real deck (`heat-pump.json`: slides 3, 5, 6, 8;
`heat-pump-first.json`: slide 3's first build, flat) join the invariant run; new invariants
I15 (a label beside its part never shows first), I16 (a callout group after what its arrow
touches), I17 (a card's figures count up with it at lively+), I18 (no zoom or pop passes the
stage, by an independent place estimate) over every fixture slide, level and pacing; unit
tests for `isFigure`/`countUpMisfit`; lint tests on the real slides. **Not yet retested by a
real agent.**

**Review amendment (2026-12-07).** A review found the contract "choreography never writes
what lint flags" (I14) broken where the test's stand-in effects differed from the real ones,
and places estimated wrong. Fixed as rules (header D0, D3, D6, D8):

- **Emphasis grows too (D6).** `pulse` swells to 1 + 0.06 × distance (1.15× at `intense`):
  on a column-wide layer it passed the slide's edge, and lint (rightly) flagged
  choreography's own punch. A pulse now swells only as far as fits (at least 1.03×), else
  it flashes (`flash`: no growth). **Pops grow as they really spring:** the fixed 1.1× was
  `lively`'s; `absurd`'s spring overshoots to about 1.4×. Lint reads a spring's real
  overshoot (`springOvershoot`, the clock's own curve), and choreography lowers a pop's
  `bounce` to what fits (at least 0.1) before sliding it. **Why fit instead of refuse:** the
  zoom rule already did; one rule for every growing move, and the level's feel stays.
- **Where boxes sit (D0).** A frame with no width in a column stretches to the column (CSS's
  default), so a row of `fill` cards shares the column's width exactly (560 px each, not
  sized by content and clustered left, which let a 1.73× zoom crop the edge cards). Along a
  stack, `fill` children share what the others leave, by their estimates when a sibling
  hugs (a "Two columns" row under its title no longer reaches past the slide's bottom). A
  wrapping row's children get no place at all: where it breaks isn't known before drawing,
  so they're judged by size, never by a guessed line (which flagged a second-row card 635
  px past the right edge and refused every card's growth).
- **Figures (D8).** Not figures: a zero-padded label ("01": "01 / 02 / 03" step cards were
  counting up and dropping the zero), ordinals ("1st"), names of a number and capitals
  ("5G", "3D", "2FA"; "4K", "10GB" are quantities), "10% to 20%" (a range). A decade needs
  four digits or an apostrophe ("60s" is seconds). A four-digit number before a plural is a
  quantity ("1500 customers"), before a singular word a year ("2026 roadmap"). **Why a
  plural:** it's the one cue without a dictionary that separates the things counted from a
  year's topic, and it's easy to predict.
- **Callout groups fade (D3)**, like the lines they are: scaled from small, the arrow is a
  hairline. **A label as near two parts** (within 8 px: "vs" between two boxes) follows the
  later of them, not whichever sorted first.
- **Docs told an untruth:** "give a title `width: hug` to let it zoom". A short hugging title
  set left still grows from near the left edge; the docs now say to center it.

**Proven:** a new integration test (`tests/integration/phase4-choreography-lint.test.ts`)
runs lint with the **real** built-in effects over every reference and fixture deck, every
level and pacing: no misfit (46 before the fix). I14's stand-in now models real pulse and
pop growth; I10 and I18 use the real growth; tests for the stat-card row, a wrapping row, a
"Two columns" punch, a band that flashes, step cards, the figure cases, callout fades, the
"vs" tie and the pop's spring.

**Retest 4 amendment (2026-12-07, the vaccines deck `dk_r1lreku2s1`).** A real agent passed 9
of 10 checks; what it found, fixed as rules (header D3, D5, D8; fixture `vaccines.json`, its
slides 6 and 10):

- **Rows before columns (D3), a rule change.** Flow order was left to right by 40 px
  columns, then top to bottom, so a two-row diagram interleaved its rows ("Natural
  infection", row 2, came between "Dendritic cell" and "T cell", row 1). Now a drawing's or
  canvas's drawn parts that fall into bands at least 40 px apart, no part across the gap,
  read row by row, then by columns. Texts, lines and callout groups don't make bands: they
  go with the row their middle is in, else the nearest, so a note 16 px under its box stays
  in the box's row. **Why it's safe:** over every fixture (13 decks) only two orders
  changed, the vaccines diagram and solar-panels s4 (the "surplus to the grid" box under the
  inverter now comes after the row's "AC" arrow, which reads better); no drawing's part
  order changed, the I6 snapshot didn't, and columns-with-labels-above/below diagrams have
  one band (labels don't make rows). **Why 40 px:** the column width already used; boxes in
  one row overlap or sit closer.
- **A short label between two parts (D3)** replaces the 8 px tie, which a real layout
  missed ("vs" 80 px from one box and 24 from the other). It follows the later of the two
  when its middle lies between them along the axis that separates them, within their span
  the other way, and its box is within 80 px of each. It applies among a canvas's units too
  (the vaccines boxes are cards on a canvas, not a drawing's parts).
- **One-ended lines (D5).** D4's connector needs two ends, so an arrow whose tip touches a
  dot and whose tail touches nothing was neither a connector nor tied: lint let the dot and
  the arrow loop. Now any line touching a layer at either end is tied, and so is what it
  touches (lint's `connectors` lists them). Choreography never looped them already (a
  drawing loops whole), now proven over every level and pacing.
- **Count-up lint warns on any text that isn't a figure (D8).** "3 of 4 doses", "Phase 3"
  and "mRNA-1273 in 2020" passed: every number counts at once, so the preview read
  "mRNA-1221 in 1938". The reason picked is the best fit: a code or name with digits, two or
  more numbers, a number a word names ("Phase 3"), else words around a number. **"1 in 3"
  is now flagged too**, reversing D129's "a ratio may count when asked": both numbers count
  at once and mid-count it reads "0 in 2", a different ratio, which is exactly the "it reads
  as other numbers" problem. It's a warning, so an agent that wants it still can.
- **paragraph-build** no longer fires when none of a text's paragraph-in animations lands
  on a real paragraph ("paragraph 1 of its 1 has no paragraph-in" sent the agent the wrong
  way); effect-misfit already says those clicks show nothing.
- **Docs:** get_docs("ops") shows `slide.remove` with `id` and `animation.insert` with
  `slideId` side by side; animate_deck says `keepAnimated: false` redoes every slide with one
  pacing, so slides built with `build`, `focus` or an emphasis need set_animations again.

**Proven:** tests for "vs" at both x positions over every level and pacing, the two-row
order, one-ended loops (choreography and lint), the mixed count-up texts, paragraph-build's
silence, the docs; the real-effects integration test stays clean.

**Retest 5 amendment and the retest-4 review (2026-12-07, the internet deck
`dk_vmf16i8ifh`).** A reviewer showed retest 4's two reading heuristics broke shapes the
parent commit read right: the "between" rule paired a caption with the box under it, a
legend's text with the next swatch, a value over a column with its neighbours; and
single-part bands made a staircase read right to left and an alternating timeline read its
tops, then its bottoms. **The process changed first:** `canonical-layouts.test.ts` pins the
reading order a person expects on twelve canonical shapes (boxes with captions under them, a
2×2 grid with notes, a legend, labelled boxes in a row, a column chart with a short column,
cards with captions, tiles with a badge, an alternating timeline with and without dots, a
staircase with and without labels, "vs"/"→" between cards, a cycle, and the real vaccines
diagram), at every level and pacing. A new heuristic must keep them; the reviewer's harness
showed only the intended orders moved from the parent (2×2 grids now row by row; cycles
clockwise; "vs" hugging one card after both). Then, as rules (header D1–D5, D8):

- **Between (D3), narrowed.** A label is between two parts only when it's nobody's own: not
  on a part, its _ink_ about as near each (the farther at most twice the nearer, plus 4 px),
  the nearest part one of the two, and no third part nearer. **Why ink and a ratio, not a
  distance:** "vs" 5 px from one card and 15 from the other is between them, a caption 8 px
  under its box and 24 over the next isn't; their boxes look alike, their ink gaps don't
  (2× vs 3×), and the vaccines "vs" (61 / 117 px) has no part near at all. Among a canvas's
  units the label becomes a connector of the two, so under `build` it comes on the later
  one's click, never its own.
- **Rows (D3), narrowed.** A band is a row only with two or more parts, and each row must
  share a column with the next; markers on a line (dots a spine passes through) make no
  band. **Why:** a staircase is one part a band, an alternating timeline's cards above and
  below never share a column; both read left to right, as before retest 4.
- **A ring (D3), new.** With no rows, four or more parts on a circle (each middle within 20 %
  of the mean radius, no gap over twice an even share, none on the centre) read clockwise
  from 12 o'clock, a hub label first. **Why cheap and safe:** one pass over the parts; a 2×2
  grid's corners lie on a circle too, but it has rows, which win.
- **One tie set (D5, D128 I14).** Choreography tied only what its own connector units
  touched, so free lines on the slide's root (not a canvas) tied nothing while lint's
  geometry tied them: intense looped a box an arrow pointed at, and lint flagged it. Now
  `connectorsIn` is the one reading both use; choreography's tie set is its connectors plus
  that map, mirroring lint's check (a layer holding or inside what a line touches, unless it
  holds the line too). The integration test adds 120 seeded synthetic slides of free layers,
  half on the root, half on a canvas. **What a line touches (retest item 9)** is narrower
  for loops: the part at each end, else the label there; the markers it passes through; never
  the ground or a backdrop (an end on the panel names nothing). The spine now names its five
  dots, not a caption 40 px off its end and the panel; an arrow names its boxes, not a note
  75 px off its tail. Ordering (which labels a line waits for) is unchanged.
- **Figures (D8), widened, and every reason true.** "50K+", "1M+", "4.8★", "120 m²",
  "$9/mo" are figures; in display one word may follow a unit ("99.9% uptime", "1.5M
  users", "3× faster"). "120 m2" stays out with its real reason: count-up counts every
  number, so the 2 would count too (write "m²"). New reasons: a rank ("#1"), a lone digit,
  a unit with a digit, a number joined to its word ("12-month"), words before the number
  ("Up to"), words after it outside display; "a number among words" is gone.
- **Symbols (D1, D2).** A text with no letter or digit, at most two characters ("+", "→"),
  is never the title nor a heading, whatever its style: it's a label. A big "+" between two
  boxes no longer took the title's place.
- **A stack's joining text (D4).** "→", "+" or "vs" between two siblings of one kind in a
  stack is their connector, like a stack's arrow: it enters right after the later card.
- **Callout groups of any layout (D3).** A no-look frame of lines and short labels is a
  callout group whether free or a column stack; its lines' ends are found where the stack
  places them. **Why:** an agent built the arrow over its label as a column; it faded in at
  step 0 and the label came last.
- **Timelines (D2), a rule change.** A drawing with three or more markers on one line is
  read as events (each marker with the parts nearest it along the line); under `build` its
  ground comes with the slide, then one event per click. **Why only timelines:** a diagram
  is one picture and stays one click (a 30-part diagram in 30 clicks would be worse); a
  timeline's events are its points. I3 now allows exactly this. A year in h2 over its dot
  is a part (a word or two of 8 characters or less in h2/h3/lead on a drawing).
- **A list's lead paragraph (D130's grouping).** _Superseded by D130's retest 6 amendment:_
  ~~A plain paragraph right before a list paragraph joins its group (`paragraphGroups`,
  shared with the `paragraph-in` effect), so a column's bold heading comes with its first
  bullet instead of a click of its own.~~ It changed what a saved `paragraph-in` number
  names; the grouping is back and choreography brings the lead in with the title instead.
- **Docs and errors.** `build` on a canvas of boxes is one click per box (say so; `auto` or
  `focus` for a diagram in one go); `index` inside an `animation.insert`'s animation gets
  "index goes on the op: { op, slideId, index, animation }".
- **Perf:** `lineEnds` and the line-passes reading are memoized per frame and reading (lint
  and choreography ask the same frame), so the pile-of-2000 test stays at the parent's time.

## D130 — Building one text layer paragraph by paragraph

**Status:** Accepted (2026-12-07). From a real agent's report: a slide whose bullets are ONE
text layer (`content` paragraphs with `list`, the "Title and content" layout's text) got
one `slide-in` on the whole layer under `build`: no click per bullet, no warning.
PowerPoint and Keynote build a text box "by paragraph".

1. **A build group is a paragraph with what belongs to it** (`paragraphGroups` in core's
   rich text): a paragraph starts a group; a deeper list paragraph after a list paragraph
   (a sub-bullet) joins its parent's, as PowerPoint's default "by 1st level paragraph"; a
   blank line joins the group before it (spacing, not a point; blank lines before any text
   join the first). The text plugin, its effect and choreography all count through this
   one function, so "paragraph 3" means the same thing everywhere.
2. **An animation-only text prop, `build`** (like `reveal` and `countUp`, D117 §5): a record
   keyed `p1`, `p2`… (the group, from 1) of `{ opacity, x, y }`, how far that group has come
   in. A group not listed is simply there. Tracks address it by path:
   `props.build.p2.opacity`, `props.build.p2.y`. **Why one key per group, not one
   "paragraphs shown" counter:** the evaluator already composes per layer _and per path_
   (D114 §3), so each group's animation is independent. Before its click, a group's first
   animation's start holds (hidden), exactly like an entrance on a later click; deleting
   one animation leaves that paragraph simply there instead of shifting every later one; a
   counter would make animations depend on each other's order. **Why `x`/`y` in the prop,
   not a motion channel:** motion channels move whole layers; a paragraph is inside one.
3. **The `paragraph-in` effect** (text plugin, entrance, `targets: ["text"]`): params
   `paragraph` (1 the first; omitted: every group in turn), `direction` and `distance`
   (24 px at `subtle`, × the level's distance: 12 calm, 96 absurd; 0 fades only). One
   paragraph: that group fades in from `distance` away over `$motion.normal` with
   `$motion.enter`. All of them: one animation, each group `$motion.stagger` after the one
   before, each eased on its own stretch (D114 §4), the duration covering them all. It's
   ordinary tracks (D117 §1), so the clock, seeking, the compositor plan (properties stay
   on the frame loop, like the typewriter), export and the timeline panel need nothing new.
4. **Waiting paragraphs keep their place** (opacity 0 and `visibility: hidden`, so a link in
   one can't be clicked), as PowerPoint and Keynote do and as the typewriter already does.
   **Why not collapse them:** the text box would grow on every click and push whatever is
   below it (and a middle-aligned text would jump); the layout stays computed once (golden
   rule 4) and nothing reflows while presenting. A sub-bullet inside its parent's `<li>`
   rides with it (styled once, not faded twice).
5. **Choreography** (`choreography.ts`, rule 4 of its header). **Which texts build:** a
   body text (by role) with two or more groups whose paragraphs read as points: list
   paragraphs in any style but a label one (caption, small, overline, label, eyebrow), or
   plain paragraphs in `body`/`lead` that are each a sentence (4 words or more), when
   `paragraph-in` is installed. **Why the sentence test:** "Jane Doe / jane@acme.com / +1
   555 0100" took three clicks and a two-line caption two; a contact block, an address or a
   caption is one thing to read. Predictable and stated, unlike guessing from punctuation.
   **When:** `build`: one click per group (`paragraph-in` with `paragraph` 1, 2, 3…) at
   every level, calm included (build is about clicks), the title still with the slide, any
   emphasis or loop after the last; `auto` and `focus`: one cascading `paragraph-in`; at
   `calm` outside `build` it enters whole, as lists do.
   **Wherever the text is:** alone, or an item of a list (the "Two columns" layout's two
   bullet texts in a grid): each item's points in turn, the first column's then the
   second's, as PowerPoint builds one placeholder after another; under `auto` the second
   column's cascade starts after the first's (`afterPrevious`). A list of one-line texts
   still builds one text per click (each has one group). **Why:** the same bullets built
   point by point beside an image but whole in a grid depended on the container, not on
   what they are. **Inside a card** (D7) a text rides with its card and never builds:
   a card is one thing; the docs say to write steps to build it.
   **Subtitles:** a text of bullets, or of three or more paragraphs, is never read as the
   title's subtitle (a subtitle is a line or two); before, a lead-styled list or a short
   passage right under an h1 entered with the heading.
6. **Effect checks see params** (`EffectDefinition.check(target, params)`, D126): so lint
   warns when `paragraph` is past the text's groups ("which has 3"). Existing checks ignore
   the new argument.
7. **No format change.** Animations and documents keep their schema: `paragraph-in` is an
   effect name like any other and `build` is never stored (animation only, written into the
   frame by the evaluator). A file using `paragraph-in` opened by an older Veloce gets the
   unknown-effect warning and shows the whole text (D117 §3), so nothing is lost or
   hidden. `formatVersion` stays 3.
8. **Where people and agents see it:** the Animate panel's steps read "Paragraph in ·
   paragraph 2", its settings come from the params schema (golden rule 5); agents get the
   effect's docs in the gallery, a "Bullets in ONE text layer" line in get_docs("animation")
   and a pointer in get_docs("element/text"). **Proven:** unit tests on grouping, rendering
   (hidden in place, sub-bullet with its parent), the effect (conformance kit, tracks, the
   evaluator a click at a time), choreography (build, auto, calm, subtitle, not installed);
   a reference deck `tests/visual/decks/paragraphs.json` captured mid-build in the real
   renderer (render_preview's path).
9. **Lint for a build the text outgrew** (`paragraph-build`, `lint-paragraphs.ts`): a text
   with `paragraph-in` animations for some groups but not all (usually a bullet added after
   animating) warns that the others show from the start, and the fix names the next
   `paragraph` to add. The opposite (a paragraph removed, so a click shows nothing) is the
   effect's own check (§6, effect-misfit). Choreography always covers every group, so it
   never writes either (D6's promise).
10. **The rise near the slide's bottom edge isn't capped or linted**, like a slide-in's
    (D6 covers growing, not travel): a paragraph starts at opacity 0 and the slide clips
    it, so a last bullet rising 96 px at `absurd` shows faded and cut for a moment, as any
    slide-in from below does. Revisit both together if it reads badly in a hand test.
11. **Not yet:** an Animate-panel "By paragraph" action that writes one animation per
    paragraph in one go (today: add `paragraph-in` and set its paragraph, once per click);
    a real-agent retest of the docs.

**Retest 6 amendment and the review of 07804a4 (2026-12-07, the coffee deck
`dk_shhfcuyox1`, "From Seed to Supermarket").** A real agent built its slides its own way
and judged `animate_deck` lively/build bad on 4 of 11; a reviewer found two high and two low
issues in retest 5's rules. Every case went into `canonical-layouts.test.ts` first (a tight
2×2 grid, an org chart, a banner over cards, cards and a button, an h2 over a drawing, a
hero symbol, a line behind icons, a gridline across bars, a bar chart, and the coffee
slides s3, s4, s5, s8, s9 as `fixtures/choreography/coffee.json`, rebuilt from the slides'
nodes with the agent's animations stripped) and was compared with 5fd8423 and 07804a4.
Then, as rules (choreography header 2, 4, D1–D4):

- **A text's lead comes with the title (supersedes retest 5's lead grouping).**
  `paragraphGroups` is back to D130 §1: a plain paragraph before a list is a group of its
  own (`["Intro.", • a, • b]` is `[0, 1, 2]`, not `[0, 0, 1]`). **Why:** a saved
  `paragraph-in` with `paragraph: 2` must keep naming the same paragraph in every file
  (format stability); changing the grouping silently moved every saved build of such a
  text. Instead choreography, under `build`, brings a text's lead (the groups before its
  first list paragraph: an intro, a column's heading) in with the slide's first step, after
  the title, then the bullets one a click. The effect's docs, its check's message, the
  `paragraph-build` lint message and get_docs("animation") say the same.
- **A grid is never a ring (high).** Four boxes in a 2×2 grid with gaps under 40 px had no
  rows, and their corners lie on a circle: they read b01, b11, b10, b00. Parts that each
  share their middle's x with another and their y with another are a grid: a Z, never round.
  **And `ROW_GAP` is 16 px, not 40:** cards 24 px apart are two rows; nearer than 16 they're
  one object's stacked parts (the lighthouse's roof 6 px over its lamp reads by columns).
- **A lone part is a row (high).** Rejecting any one-part band broke an org chart (k1, root,
  k2…), a banner over three cards and three cards over a button. Now one-part bands are
  rejected only when every band is one part and they form a staircase: each shifted the
  same way along x by half a column or more, overlapping the one before by less than half.
  Left-aligned bars overlap wholly, so a bar chart reads row by row.
- **An h2 of words is a heading (low).** "Overview" in h2 on a canvas was a part (the MARK
  rule) and entered mid-drawing. The MARK rule now takes h2 only with a number ("1969"); an
  h2 of words is its own unit, before the drawing below it. A picture whose parts are named
  is a visual (it stays a point under `build`), not an accent with the slide.
- **A hero symbol is the title when nothing else is (low).** A slide of one big "?" or "🚀"
  and a lead had no title, so build's step 0 was empty. Symbols lose the title only to
  another candidate. `isSymbol` counts grapheme clusters (`Intl.Segmenter`, ES2022): "👩‍💻"
  and "❤️" are one character each.
- **Timeline markers are dots or ticks.** A shape or vector at most 48 px and a third of the
  gap to its neighbour, its middle on the line (within a quarter of its size, at least
  4 px). **Why:** 07804a4 read a decorative line behind four feature icons, and a gridline
  across four bars, as timelines: a click per icon. The canonical cases pin both.
- **A timeline of direct children (retest item 5).** The coffee s5 timeline is a canvas: a
  spine (a connector, its ends touching the first year and the last caption), five dots,
  years in h1 and caption sentences, all siblings. The dots were a picture; the years and
  captions, not labels, were units of their own, so build gave the dots with the slide,
  then a click per year and caption, and the spine at click 10. Now a canvas holding a line
  with three or more markers is one timeline drawing: its layers are its events whatever
  their style, the spine is its ground; only a layer as wide as 1.5 events or more, short
  of the ground, stays a unit. Build: the spine with the title, then dot + year + caption a
  click (5 clicks).
- **A drawn bar chart (retest item 6).** The coffee s9 chart (legend swatches, an axis line
  along the bars, a label + bar + value per row) read in a jumble. Four causes, four rules:
  rows of one part (above); the longest bar is no longer "spanning" (60 % of the frame) when
  it's one of a run of alike shapes (three or more of one kind and height); a line passing
  through two or more layers is an axis, and an axis comes first when it's painted before
  the first layer it overlaps, not before every layer (a legend painted first made it
  last); a label is between two parts only when its ink is level with both (a legend's text
  isn't between its swatch and the bar below). Order now: axis, legend, then each bar with
  its label and value. The geometric I2 invariant skips lines through two or more layers,
  as it skips wide axes.
- **A lone note keeps its flow place (retest item 7).** The coffee s8 note at the top left
  (800 px wide) sorted by its middle, between the first and second stair. A text farther
  than 80 px from every drawn layer names none: it reads by its left edge, so it's first.
- **Notes ride their unit's click (retest item 8).** The coffee s4 process (six cards, a
  note under each, arrows between) took 12 clicks under build, a note a click. On a canvas,
  a short non-heading text beside one non-text unit (within 80 px, the next at least twice
  as far, not reaching under a layer painted over it) is a one-ended connector of it: it
  enters in its unit's click, after it, before that click's lines (a line ending at a note
  waits for it). Six clicks now; the staircase (note + 4 stairs = 5), the timeline (5) and
  stat slides are unchanged otherwise.
- **Docs (retest item 9).** get_docs("animation") says once what a drawing is (one point)
  and what a canvas of cards is (a unit a click, its notes and lines in the same click), and
  gives a short recipe for writing a diagram's or chart's steps by hand.

**Retest 7 amendment and the review of 0a76e38 (2026-12-07, the city water deck
`dk_dws4ddc1u1`, "How a City Gets Its Water").** A real agent judged the engine good on 8
of 12 slides, OK on 3, bad on 1; a reviewer confirmed the 460 fuzz click changes of
0a76e38 are one improvement and found six issues. Every case went into
`canonical-layouts.test.ts` first, in two new describes: staircases at overlaps 0, 0.33,
0.6 and 0.8 rising and falling, as rects and as cards; names on diagram boxes; numbered
circles, a dot off the line and one hanging from it; lone texts above and below; a
vertical timeline's captions; repeated IDs; a quote mark; and the deck's s5, s6 and s9 as
`fixtures/choreography/city-water.json` (rebuilt from the slides' nodes, the agent's own
animations stripped; s6 and s9 were rewritten by hand after the engine, so the input was
reconstructed). All of them fail on 0a76e38. Then, as rules (choreography header D0–D4,
D8, D11):

- **A staircase is judged by both edges (high).** "Overlapping the one before by less
  than half" reversed a rising staircase whose steps overlap more than half: it was taken
  for rows. Now every band of one part is a staircase when each step's left and right
  edges both move the same way by half a column or more, however much they overlap.
  **Why:** what tells a staircase from a bar chart is the shared left edge of the bars, not
  the overlap; both edges moving says climbing.
- **A name on a box is its label (medium).** An h2 or h3 of 24 characters or less whose
  ink's middle lies on a drawn layer painted before it is a part ("API" on its box), so
  the diagram stays one drawing and one click. An h2 of words beside a drawing is still
  its heading (retest 6).
- **Timeline markers up to 64 px, anywhere across the line (medium).** Numbered circles of
  56–64 px, a 12 px dot 5 px off the line and a 24 px dot hanging from it were missed. A
  marker is now at most 64 px, a third of its spacing, and the line crosses its box (the
  centred-on-the-line test is gone; `linePasses` already asks that the line cross it).
  The third-of-the-spacing rule still keeps icons, bars and cards out. **Trade-off:** the
  fuzz harness (600 random clutters × 15) reads 36 more or fewer clicks under build, all
  three or more small boxes on a line becoming (or no longer being) a timeline; no target
  lost, no new lint.
- **A lone text above everything first, below everything last (medium-low).** Retest 6
  sorted every lone text by its left edge, so a summary under the cards came first. Now a
  lone text above every other layer gets the first place, one below every other layer the
  last; the rest keep the left edge (a note over a staircase).
- **A caption goes to its dot by its nearer edge.** In a vertical timeline a two-line
  caption set below and right of its dot rode the next event (its middle was nearer the
  next dot). A layer goes to the marker nearest its middle or its leading edge, whichever
  is nearer. In each event the marker comes first, then outward from the line: year, then
  caption (a label on a card right after its card).
- **Repeated IDs never hang (high, corruption).** A child with the root's ID, or an ID used
  twice, made `parentMap` point a frame at itself, and walking up looped forever. The
  first layer with an ID is its owner and the root is never anyone's child, so the parent
  chain is a tree.
- **The big quote mark comes with the quote (optional).** A symbol right before or after
  the title in its frame is the title's companion.
- **An org chart is a network of lines (retest item 7, bad).** City s9's root line, bus and
  stubs touch each other, not boxes, so each stub's top end was read as the box beyond the
  bus: five clicks with a stub dangling. Lines with a tip within 8 px of another free line
  are one network: a tip on a line names that line; each line waits for what its other tip
  touches, and a line touching nothing itself (the bus) for the network's first part. Notes
  now reach 100 characters (a box's two-line description). Build: title; root, its line,
  the bus; then a department a click with its description and stub. The geometric I2
  invariant skips a tip on another line.
- **Nothing in a timeline counts up; era dates aren't figures (retest item 8).** City s6's
  years ("312 BC") counted up and read "63 BC" mid-count. `isFigure` and lint treat a year
  with its era or "circa" ("312 BC", "AD 79", "c. 850", "1500 BCE", "79 A.D.") as a date
  ("a date (…): counting it up from 0 looks broken"), and a timeline never counts up nor
  becomes a `number` unit; auto plays it event by event, like build.
- **Emphasis inside a card at one-effect levels (retest item 9).** Under focus with
  `emphasize: ["k2-n"]` (a figure in a grid of stat cards) at `calm` and `subtle`, the grid
  took its own click and nothing pulsed: a layer plays one effect there, so the punch was
  dropped for an own click. Now only a unit named itself gives up its pulse; a layer
  inside it is punched (the grid with the slide, then one click pulses `k2-n`), at every
  level.
- **A text's `lineHeight` wins over its paragraphs' style (retest item 10, renderer).** A
  numbered list whose paragraphs carried `style: "$text.lead"` ignored the layer's
  `lineHeight: 1.8`: each paragraph set the style's line height inline. The layer's
  override now spaces every paragraph, styled or not; other overrides (size, weight) still
  give way to a paragraph's own style. **Why:** `lineHeight` is set on the layer to space
  the whole text, and a paragraph style has no way to say "keep the layer's spacing". Unit
  test in the text plugin, browser test in phase 2 (measured height grows).
- **Errors and docs (retest item 11).** `animation.insert` without `slideId` says it names its
  slide, with the op's shape. `animate_deck { level }` that keeps every slide leads with
  "Only the deck's motion level changed…" and how to re-pick (keepAnimated: false).
  get_docs("animation") says `emphasize` names any layer at any depth (with an example),
  how a free-form frame is read as a drawing or a canvas (an example each), the new marker
  and network rules, and that dates never count up.

**Retest 8 amendment and the review of 0f5e7da (2026-12-07, the online shop deck
`dk_e33fvea1f9`, "Launching a Small Online Shop").** A real agent judged 8 of 11 slides
good or OK and 1 bad, but the bad slide keeps moving to a new structure, so this round
favours general structural rules over special cases. Every case went into
`canonical-layouts.test.ts` first: points beside a photo or card, arrows fanning in and
out, spokes from a hub, two offset cards, headings and sentences between rows, chart rows,
legend rows and icon rows as stacks, two lists read as a table, and slides s3, s5, s6, s7
and s8 as `fixtures/choreography/online-shop.json`. The input was rebuilt from the slides'
nodes with the agent's animations stripped; the agent rewrote s3, s6 and s7 by hand. All
the synthetic cases fail on 0f5e7da. Then, as rules (choreography header D3, D4, D8, D10):

- **A note is a label, not a sentence (high, a regression).** Retest 7's 100-character
  notes swallowed the points beside a photo or card: a photo and three sentences became
  one click. A note is again label-like: label-styled, or 48 characters or less, never a
  heading or a lead. The one exception is a description of 100 characters or less set
  under a card or shape, within its width (the org chart's). Two or more body texts beside
  one unit are its points. **Why:** D10 already said a photo beside a sentence is two
  units, and the old rule depended on how far the neighbours were. The org chart
  descriptions and the coffee s4 notes are unchanged.
- **A tip inside a part is at that part (medium).** Arrows fanning out of one box, or
  spokes from a hub's middle, met within 8 px of each other. Line networks took them for a
  T junction and dropped the box: an arrow came before its source. A network now needs a
  tip on a line with no part around it.
- **Arrows lead (general rule).** On a canvas, what an arrow leaves reads before what it
  points at, whatever the rows. An arrow is a line with a head at one end only and a part
  at each. Fan-in now reads the three sources, then the target. Fan-out and a left-pointing
  arrow read their source first. **How:** a stable topological sort by flow place (Kahn's
  algorithm on a heap, n log n). A loop of arrows starts at its earliest box. Where no
  arrow points back, the flow order stands.
- **A staircase has three steps (low).** Two offset cards (top right, bottom left) read
  bottom first. Two bands are two rows, top first.
- **Era words in capitals (very low).** "3 ad" and "12 ce" are counts, not dates.
- **Standing texts (general rule, two pre-existing cases).** A 2-line h2 over a row of
  cards played mid-row whenever the gap was 70 px or less, and a sentence between two rows
  of cards played inside the second row. A text that isn't a label, or a lone one, whose
  middle is level with no drawn layer now stands between strata and reads top to bottom.
  It works by middles, because estimated line breaks often reach the row below. Standing
  texts side by side share their place, left first. This replaces retest 7's lone-text
  zones (a special case of it).
- **A picture and its words are one unit (retest item 6, bad; general rule).** The s6 bar
  chart was a column of row stacks `[label, bar, value]` with a free axis. Its bars came
  with the slide, then a click per label and per value: 13 clicks. D10's "picture and its
  caption" now covers any stack with no look, row or column: one picture (an image, a
  non-line graphic, an icon, a drawing) and one to three short texts (48 characters or
  less, no heading but a figure). That makes a chart row, a legend row, an icon row and an
  icon over its name one unit each, with the value counting up with its row. s6 now plays
  the axis with the title, then a bar a click, then the total: 7 clicks. A photo with a
  body sentence is still two units.
- **Two lists stacked are a table (retest item 7).** s3 put a row of three chevrons over a
  row of three cards: six clicks, every chevron before any card. Under `build`, lists in
  one frame read column by column when they're stacked one under another, have as many
  items each, lay their items side by side, and overlap item over item by half the
  narrower width or more. s3 is now three clicks, each a chevron and its card. The solar
  panels s2 steps and their descriptions read the same way (the I6 snapshot changed for
  that slide only). A header row over a list of another count, or a row over a column of
  points, isn't a table.
- **The org chart's bus stays with the root (retest item 8, decided).** Entering the bus
  with the last child would leave the first stubs hanging from nothing for two clicks.
  Growing it with each child needs a line drawn on along its length, which no effect does
  yet (parked with "bars growing from their axis"). The bus is the root's reach, so it
  comes with the root.
- **The editor keeps a text's lineHeight (review item 3, data loss).** Re-saving a text
  whose paragraphs share a style hoisted the style and cleared the layer's `lineHeight`.
  Since retest 7, the layer's line height wins over a paragraph style's, so a style no
  longer replaces it: `textPatch` keeps it. The TipTap editor now leaves a styled
  paragraph's line height to the layer's when the layer sets one, so edit mode matches the
  slide.
- **animate_deck counts clicks (retest item 9).** Each slide's line now starts with its
  click count. The result gives `Clicks: s1 0, s2 3, …` and names any slide over 8 clicks,
  suggesting `pacing: "auto"` for it or fewer, bigger steps. The text docs give the
  default theme's sizes on the 1920×1080 stage, and the sections docs give a whole
  `deck.setFooter` call.

## D131 — Closing the choreography retest loop: new shapes join the canonical suite

**Status:** Accepted (2026-12-07)

**Context.** Retests 3–8 (D129, D130) took the rule-based choreography engine from four
slides in eleven judged bad by an agent building a deck its own way (retest 6) to one in
eleven or twelve (retests 7 and 8). Each of the last three retests found exactly one bad
slide, every time on a structure never seen before (an org chart's bus, a bar chart as
stack rows, chevrons over cards). That is the long tail of a heuristic engine: patching it
retest by retest wouldn't reach zero, and the roadmap stood still meanwhile.

**Decision.** The drawing-choreography retest is done. From here, a slide structure the
engine reads wrong is a "known shape": it goes into `canonical-layouts.test.ts` with the
reading order a person expects (compared with the previous engine), then the fix,
preferring a general structural rule (D130's retest 8 amendment: a picture with its words
as one unit, stacked lists as a table) over a case of its own. Agent retests of
choreography come back with the standing benchmark (D124 §1) and at phase gates, not as a
loop of their own.

**Why.** The canonical suite plus the real-effects lint test (choreography never writes
what lint flags) keep fixed shapes fixed, which was the real risk; one bad slide per deck
on a new structure is an agent writing its steps by hand, which the docs now show how to
do. The time is better spent on what agents' decks visibly lack (constraints, icons,
fonts, visual rhythm: D124).

## D132 — Constraints: free layers follow a resized frame; anchors stay the pin

**Status:** Accepted (2026-12-07). Builds what D127 §10 decided and §12 moved here (a
drawing component's size not scaling its layers, and a lint for layers spilling out of
their frame).

1. **One model: `anchor` pins, `constraints` adds `stretch` and `scale`.** Free layers keep
   `anchor: { x?, y? }` (`start` / `center` / `end`: which edge `position` is measured
   from, D57) exactly as it is, and gain an optional `constraints: { x?, y? }` whose values
   are only `"stretch"` (Figma's "Left & right") and `"scale"`. Figma's five constraints
   are the two fields together; the editor shows them as one control per axis, as Figma
   does.
   - **Why not five values in `constraints`:** start, end and center already exist, in
     saved decks and in agents' habits (`anchor: { x: "end" }` for badges), and they work
     _at layout time_, so a pinned badge stays in its corner whatever changes the frame's
     size (an op, `hug` growing with text, `fill`), which re-placing at op time can't do.
     A second field saying the same thing would sooner or later disagree with the first.
     `constraints: { x: "end" }` (Figma's word for it) is refused with the anchor to
     write instead.
   - **Why not `constraints` superseding `anchor` (anchor read as its alias):** it renames
     a field in every saved deck, outline marker and agent's prompt, for no new behaviour.
   - **Why not `anchor: { x: "scale" }`:** the anchor says where `position` is measured
     from; stretch and scale say what a resize of the frame does to the layer's box. They
     combine (a layer pinned to the right can scale), so they're two fields.
   - **Neither needs the anchor.** Scaling a frame scales every distance in it, so `scale`
     multiplies the position (from whichever edge it's measured) and the pixel size by the
     factor. `stretch` keeps both margins, so the size grows by the frame's growth and the
     position stays: from the start or end edge it's that margin, and from the middle the
     offset is (left margin − right margin) / 2, which doesn't change either.
2. **When it applies:** an op changes a frame's `width` or `height` from one number of
   pixels to another. The frame's free layers (every child of an `absolute` frame, and
   `positioning: "free"` children of stacks and grids) with a constraint on that axis are
   re-placed; flow children are placed by the layout and ignore it (lint's
   `ignored-position` says so, as for an anchor). A child frame whose pixel size changed
   re-places its own free layers by theirs, recursively, at any depth. A frame sized
   `hug` or `fill` (before or after) has no pixel size core knows, so nothing moves
   (layout stays plain pixels, D127 §10); a layer sized `hug` or `fill` keeps that sizing,
   and only its position follows.
3. **In the op, with an exact inverse.** `node.update` of a frame's size re-places its
   layers in the same op: one undo step, the same for people and agents, and the editor's
   live preview of a drag shows them following. Its inverse carries every re-placed layer's
   old box in a new optional field, `layers: [{ id, set }]` (box fields only: `position`,
   `width`, `height`; layers inside that frame only). An op that has `layers` applies them
   instead of computing, so undo and redo put back exactly what was there and never
   re-derive it; `layers: []` resizes the frame alone (Figma's Ctrl-drag, for whoever needs
   it). **Why a field on the op, not extra ops in the transaction:** every op has one
   inverse op, the forward op replays the same on every client (it's pure), and expanding
   transactions would need the server to rewrite ops before broadcasting them.
4. **What scaling a layer changes: its box only** (position, width, height), for every
   element type. What lives in fractions of the box follows by itself: a line's `from`
   and `to`, a stretched vector's path, an image's crop and focus point. A vector's stroke
   is in path units (D127 §8), so it scales with the drawing, as in the SVG it came from.
   A shape's or line's stroke width, a radius, a shadow and a text's font size stay as
   they are. That's Figma's constraints too (scaling those is its Scale tool, K, which is
   parked here). **Text keeps its font size:** sizes are theme tokens, and scaling would
   write raw numbers over them; the text reflows in its new box.
5. **Rounding:** re-placed values are rounded to 0.01 px (as SVG import places layers),
   and a size is at least 0.01 px. Resizing back restores a layer within about 0.01 px ÷
   the smaller of the two factors, so repeated resizes can drift by that per round trip;
   undo is exact, because it restores stored values. The editor already rounds a frame
   it resizes to whole pixels.
6. **SVG import** gives every layer of a multi-layer import `constraints: { x: "scale",
   y: "scale" }`, so resizing the drawing's frame scales the drawing (a single-vector
   import has no frame and always resized freely). Imports saved before this have no
   constraints and behave as they did. Format v3 gains an optional field: no migration.
7. **Components:** a copy whose frames come out at another size than the template's (a
   size param, or `width`/`height` beside `use`) re-places their layers as if the
   template had been resized: params are written at the template's size first, then
   every frame whose size changed passes the change to its layers (core's
   `constrainTree`). This fixes D127 §12's drawing component whose size param didn't scale
   it, for components whose layers have constraints (an imported drawing saved as one, or
   any template given them).
8. **Lint `outside-frame`** (measured; its threshold is superseded by §11): a frame with
   a pixel width or height that doesn't clip, whose free layers reach well past an edge of
   it (by more than a quarter of its size on that axis and more than 24 px of the
   1920-wide stage), usually a frame resized while its layers stayed put. A sticker
   hanging over a card's corner is a design, so small overhangs aren't reported. The fix
   names the ways out: size the frame to its layers, `clip` it, or give its layers
   constraints and set the size again.
9. **Agents** get `constraints` on every node they write (its description from the schema),
   the note after resizing a drawing says its layers followed (or, for one imported before
   constraints, how to give them `scale`), and get_docs "layout", "components" and
   "element/vector" each have a short example. **People** get "Left & right" and "Scale"
   in Pin X / Pin Y (Figma's Horizontal / Vertical constraints), and resizing a frame with
   the mouse goes through the same `node.update`, so its layers follow while dragging;
   Shift and Alt still keep the ratio and resize from the centre. Joining a stack or grid
   drops a layer's constraints with its anchor; grouping and ungrouping keep them (they're
   proportions, not a distance from an edge of the old frame).
10. **As built** (2026-12-07):
    - **Core:** `constraints.ts` (`frameResize`, `constrainBox`, `constrainTree`,
      `constrainResized`), the `constraints` field in `nodeCommon` (its errors point a pin
      written as a constraint, `"right"`, `"end"`, `"center"`…, at `anchor`), `layers` on
      `node.update` (checked: layers inside that frame, box fields only, valid values).
      `ignored-position` also flags constraints on a layer a stack or grid places.
    - **Editor:** Pin X / Pin Y keep their names (D57; a person reads "Pin X: Scale" fine,
      and renaming them to Figma's "Horizontal / Vertical" would only move labels) and gain
      "Left & right" / "Top & bottom" and "Scale" (`setPin`, one command: a pin converts the
      position as before and drops that axis's constraint). Resizing a frame needed no new
      code: `resizeTo` sends `node.update`, and the live preview applies it through core.
      Constraints are dropped where a layer joins a flow (Put back in layout, a Free frame
      switched to a stack, dropped into a stack, pasted into one, Add auto layout, ungroup
      into a flow) and left out of a component's template root.
    - **MCP:** `upsert_slide`'s schema budget goes from 16 000 to 16 600 characters: a field
      on every node costs about 550 there (four node shapes share one definition), and the
      schema had 10 to spare. A `use` given only a width (or height) while its layers scale
      the other way too gets a note saying the copy was stretched and to give both.
    - **Tests:** `constraints.test.ts` (property tests over seeded boxes: scale is
      proportional from any anchor, stretch keeps both margins from any anchor, the middle
      offset holds, resize-and-back within the rounding rule; the op's exact inverse and
      redo; `layers` checks; components; SVG import; the lint), editor `manipulate.test.ts`
      (`setPin`, `resizeTo` with undo), MCP (resize note, legacy drawing recipe, pin error,
      copies by param and by size), and `phase4-constraints.test.ts` in Chromium (resize an
      imported SVG's frame with the mouse: layers follow live, one transaction, Ctrl+Z
      restores every box; Pin X shows Scale).
    - **Parked:** scaling text, strokes and radius with a layer (Figma's Scale tool, K);
      re-placing layers when a frame's size changes through layout (`fill`, `hug`, a new
      stage size), which would need the stored reference size D127 §10 turned down.
11. **After review and the first real-agent retest** (2026-12-07; the retest, "Our Brand
    Kit", found discovery easy and every scale, stretch, pin and undo case working):
    - **Undo and redo are lenient, hand-written `layers` stay strict.** Each `layers` entry
      an inverse carries also says what it expects to find, `from` (the box the resize
      produced). Replaying it skips a layer that's gone or no longer in the frame (another
      origin removed or moved it: undo used to fail with NOT_FOUND after the history entry
      was taken, so the resize could never be undone), and leaves any field whose value
      isn't `from`'s any more (another origin moved it since: undo used to take back the
      user's edit, breaking undo-per-origin, golden rule 7). The inverse of a replay names
      only what it applied, so redo is exact too. An entry without `from` (written by hand)
      still errors on an unknown layer. **Why `from` rather than a "replay" flag on the
      op:** it's per field, which is what decides whether a value is still ours, and it
      needs no notion of who's replaying. There's no channel to report a skipped field in
      an undo's result; the deck simply keeps the other origin's value.
    - **Slot children aren't scaled.** `instantiateComponent` takes the copy's `size`
      (`width`/`height` beside `use`) and re-places the template's layers before the slot's
      children go in; MCP passes it instead of resizing the finished copy (which scaled a
      slot child given at the new size a second time).
    - **`outside-frame`, redefined to what it's for** (supersedes §8's first threshold, "a
      quarter of the frame's size past an edge", which flagged deliberate bleeds): the parts
      of the frame's free layers outside it add up to **at least half the frame's own area**,
      and one reaches **more than 24 px** (of a 1920 stage) past an edge. Not counted:
      lines and text (callouts and labels start past a card's edge), a layer covering the
      whole frame (an oversized background), layers with `depth` or in a frame with
      `perspective` (their drawn box is projected). **Why area:** a drawing left behind by a
      resize spills several times the frame's area; a blob bleeding off a corner, a
      sticker or a callout spills a fraction of it. A layer drawn deliberately outside a
      frame by more than half its area is rare enough to accept as a warning (the fix
      says to ignore a meant bleed). No opt-out field: `clip` is the opt-out when the bleed
      should be cropped, and the rule no longer fires on small ones.
    - **The resize note tells the truth per axis.** An axis whose old size was `"fill"` or
      `"hug"` has no old pixel size, so its layers stay put; the note now names it, why, and
      the fix (set its current size in pixels, then resize), and says the others followed
      "on its height" only. It reads the deck as each op finds it (earlier ops in the batch
      applied), so `"fill"` then `600` in one batch is reported right.
    - **SVG import's "black on a dark theme" note** judges a dark layer against the shape
      of the same import under its middle before the slide (a #111 star on a lime disc
      isn't reported).
    - **Errors and docs:** a width or height of 0 or less names the layer, the value and the
      fix (the line advice only for lines), in upsert_slide and in node.update; "did you
      mean" no longer suggests a key whose every letter differs (`"z"` → `"x"`), and a `z`
      on a position says positions are 2D and nearness is `depth`. The layout docs give
      the one-line rule (keep its size and follow a corner: `anchor`; grow with the frame:
      `stretch` / `scale`), the fill/hug case and the lint's threshold; the vector docs
      and the svg field say an import given both sizes is fitted inside that box, and the
      frame is the fitted size.
