/**
 * What agents learn from (D13): short server `instructions` (always loaded) plus deeper topics
 * fetched on demand with `get_docs`. Theme and element docs are generated from the live theme
 * and plugin registry, so they can't drift from what the engine actually accepts.
 */
import {
  BUILTIN_THEMES,
  BUNDLED_FONTS,
  type Deck,
  deckFontFamilies,
  deckFontStack,
  EASING_NAMES,
  type EasingValue,
  LINT_RULES,
  MOTION_CHANNELS,
  MOTION_LEVEL_SCALES,
  MOTION_LEVELS,
  motionTokens,
  STAGGER_FROM,
  type TextStyle,
  type Theme,
} from "@veloce/core";
import type { PluginRegistry } from "@veloce/plugin-api";

export const INSTRUCTIONS = `Veloce builds presentation decks. The user watches the deck update live in the Veloce editor.

Workflow:
1. get_deck_summary to see the current deck. If it already has slides and the user asks for a new presentation, create_deck (choosing a theme) instead of changing theirs. Your current deck stays yours for this session: create_deck and open_deck set it, and the user (or another agent) switching decks doesn't move it.
2. Build each slide with upsert_slide: describe structure (frames with stack/grid layout), not pixel positions. The engine lays it out.
3. Read the lint issues returned with every change and fix them (overflow, contrast, overlaps).
4. render_preview a slide to check it visually when it matters. Fix, then move on.

Rules:
- Use theme tokens ("$color.primary", "$text.h1", "$space.lg"), not raw colors and font sizes.
- One idea per slide, short text, strong hierarchy. Detail goes in speaker notes.
- Use the IDs returned by tools to edit nodes (apply_ops with node.update / node.insert / node.remove).
- Drawings and diagrams: "shape" draws rects, ellipses, triangles, polygons, stars, block arrows and chevrons; "line" draws lines and arrows between two points (connectors, timelines); "vector" draws any SVG path (icons, logos, curves). An SVG file goes in as { "svg": "<svg…>", "width": 200 } wherever a node goes: it's imported as vector layers. See get_docs("element/shape"), get_docs("element/line"), get_docs("element/vector").
- Something repeats (cards, tiles, badges, an icon, a drawing made of shapes)? Build it once, save_component it with params, then insert copies with { "use": "<name>", "with": { … } } wherever a node goes. Copies are plain nodes you edit like any other.
- Slide layouts (Title, Title and content, Two columns, Section header, Big number, Quote, and the deck's own) start a slide: upsert_slide { "slide": { "use": "Title and content", "with": { "title": "…" }, "children": [ … ] } }.
- Motion: once the slides are built, animate them. animate_deck({ "level": "lively", "pacing": "build" }) animates every slide in one call; set_animations animates one slide, from an intent ({ "choreograph": { "pacing": "focus" } }) or as exact steps (steps[0] as the slide appears, then one step per click); upsert_slide also takes "steps". render_preview with step and time shows a moment of the motion. See get_docs("animation").
- Transitions: every slide arrives with its theme's signature transition. Set "transition" on a slide to change it; { "type": "morph" } glides layers that share a matchKey from the slide before (a logo, a title, a hero image moving between slides). See get_docs("transitions").
- Sections, slide numbers and footers: "section" on a slide starts a named section; the deck's footer (date, text, slide number on every slide) is one deck.setFooter op; live text like "Slide 3 of 12" uses field runs. See get_docs("sections").
- Users edit the same deck. Don't undo or overwrite their changes; undo_agent_changes only reverts yours. upsert_slide only replaces slides you created in this session.
- Tool results start with what the user (or another agent) changed since your last call. A revert or a deleted slide is the user's decision: don't redo that work unless they ask.

Docs: get_docs("layout"), get_docs("design"), get_docs("theme"), get_docs("ops"), get_docs("components"), get_docs("sections"), get_docs("animation"), get_docs("transitions"), get_docs("element/text"), get_docs("element/vector").`;

const LAYOUT = `# Layout

A slide's content is a tree. **Frames** lay out their children; **elements** (text, shape, line, vector, image…) draw things.
Describe structure and let the engine compute positions: content reflows when text changes.

## Frame layouts (\`layout\`)
- \`{ "mode": "stack", "direction": "row" | "column", "gap", "padding", "align", "justify", "wrap" }\`: a row or column (flexbox).
  - \`align\` (cross axis): start | center | end | stretch (default stretch).
  - \`justify\` (main axis): start | center | end | space-between | space-around | space-evenly.
- \`{ "mode": "grid", "columns": 3, "gap", "rowGap", "padding", "align", "justify" }\`: equal-width columns.
  - \`align\` (vertical, within each cell) and \`justify\` (horizontal): start | center | end | stretch (default stretch). A layer with a fixed or hug width sits at the cell's start unless \`justify\` places it: \`"justify": "center"\` centres logos in their cells.
- \`{ "mode": "absolute" }\`: children use \`position: { x, y }\` from the frame's edges (padding does nothing here). Only for overlaps and decoration.

## Free layers (\`positioning: "free"\`)
One layer that should sit on top of an auto-layout frame (a badge on a card, a sticker, an arrow pointing at something) doesn't need an absolute frame: give it \`"positioning": "free"\` and a \`position: { x, y }\`, measured from the frame's own edges: the frame's padding spaces its flow, never its free layers, and strokes take no room. It leaves the flow: its siblings close up as if it weren't there, and it's drawn above the siblings before it. Keep everything else in the flow. A \`position\` without \`positioning: "free"\` is ignored in stacks and grids (lint: ignored-position).

## Slides people made (a Free root)
Slides made by hand in the editor start Free: the root is \`{ "mode": "absolute" }\` and the person placed every layer (\`[at x,y]\` in get_slide). Keep their arrangement: add a node with a \`position\` where it fits, and put anything with structure (a list, a row of cards) in a stack or grid frame placed by its \`position\`. Don't switch the root to a stack or grid unless they ask: that re-arranges their whole slide.

**Anchors** pin a free layer to an edge or corner of its frame, so it stays there when the frame, its padding or the layer's own text changes size: \`"anchor": { "x": "end", "y": "start" }\` measures \`position\` from the top-right corner, where \`{ "x": 16, "y": 16 }\` means 16px in from the frame's right edge and its top edge. \`"center"\` measures from the middle (\`position\` is the offset of the layer's centre). Omitted axes are "start" (left / top). Badge on a card's corner: \`{ "type": "text", "props": { "content": "New" }, "width": "hug", "positioning": "free", "anchor": { "x": "end" }, "position": { "x": 16, "y": 16 } }\`. Give anchored text \`"width": "hug"\`: text fills its frame's width by default. Negative values reach past the edge (a sticker hanging over a corner: \`{ "x": -12, "y": -12 }\`).

**Anchor or constraints?** To keep its size and follow a corner or the middle, \`anchor\`; to grow with the frame, \`"stretch"\` (keeps both margins) or \`"scale"\` (keeps its proportion of the frame).

**Constraints** say what a free layer does when its frame is resized (by node.update of the frame's \`width\`/\`height\` in pixels, or a component copy given another size), per axis: \`"scale"\` scales its place and size with the frame (a drawing's parts), \`"stretch"\` keeps both its margins, so it grows with the frame (a bar spanning a card). Without one it stays where its \`anchor\` pins it, at its size. They're applied in the same change, so a resize is one undo step. A drawing that scales: \`{ "layout": { "mode": "absolute" }, "width": 400, "height": 300, "children": [ { "type": "shape", "position": { "x": 40, "y": 40 }, "width": 120, "height": 120, "constraints": { "x": "scale", "y": "scale" }, "props": { "shape": "ellipse" } }, … ] }\`, then \`{ "op": "node.update", "id": "<frame>", "set": { "width": 800, "height": 600 } }\` doubles every part. Only the box scales: stroke widths, radius and font sizes stay (text reflows in its new box). Pinning to an edge is \`anchor\`'s job: constraints are only "stretch" or "scale". Imported SVGs come with scale on every layer. get_slide shows them as \`[at 40,40, scale]\`. They scale from the frame's old size in pixels: a frame whose width (or height) was \`"fill"\` or \`"hug"\` has no old pixel size, so resizing it to pixels leaves its layers where they are on that axis (the result says so): set its current size in pixels first, then the new one. Lint's \`outside-frame\` warns when a fixed-size frame that doesn't clip has layers spilling well out of it: the parts outside add up to half the frame's own area or more and reach over 24 px past an edge (lines, text, a background covering the frame and small bleeds don't count).

\`gap\` and \`padding\` take pixels or space tokens ("$space.md"). Padding can be one value, \`{ x, y }\` or \`{ top, right, bottom, left }\`.

## Sizing (\`width\` / \`height\` on any node)
- \`"fill"\`: take the free space (in a row: share the width; in a column: share the height). Siblings share what's left after their own padding, so cards that should be equal widths need equal padding (or fixed widths).
- \`"hug"\`: fit the content.
- a number: fixed pixels.
- omitted: the element's default (text: fill width, hug height; shape 200×200; image 400×300).

## Frame style (\`style\`)
\`{ "fill": color | gradient | image, "stroke": { "color", "width" }, "radius": "$radius.lg", "shadow": "$shadow.md", "clip": true }\`
Paints (a frame's or slide's \`fill\`/\`background\`, a shape's \`fill\`): a color; a gradient, \`{ "type": "linear-gradient", "angle"?: 180, "stops": [{ "offset": 0, "color": "$color.primary" }, { "offset": 1, "color": "$color.secondary/40" }] }\` (angle: 0 = towards the top, 90 = right; optional \`start\`/\`end\`, default 0 and 1, place offsets 0 and 1 along the gradient line across the box, so \`"start": 0.4, "end": 0.6\` is a sharp band in the middle and values past 0–1 run beyond the edges), \`"radial-gradient"\` (\`center\`: \`{ "x": 0.5, "y": 0.5 }\` as fractions of the box, and it may sit outside it for a glow from off the edge; offset 1 reaches the farthest box sides, or the ellipse \`radius\`: \`{ "x": 0.3, "y": 0.3 }\` in fractions of the box's width and height) or \`"conic-gradient"\` (an angular sweep: \`angle\` where offset 0 starts, clockwise from the top, and \`center\`; repeat the first color last for a seamless wheel); or an image, \`{ "type": "image", "asset": "asset:<sha256>", "fit"?: "cover" | "contain" | "fill" | "tile" }\` ("tile" repeats it at its own pixel size from the top-left corner). 2–16 stops, offsets 0–1. A slide background is drawn over the theme's background color, so translucent stops fade into it.
Strokes are drawn inside the frame's edge and take no room: adding one never moves the content or the free layers (still measured from the outer edge), so a stroked card lines up with unstroked ones.

## Rotation (\`rotation\` on any node)
Degrees, clockwise, around the layer's centre. It doesn't affect layout: \`position\`, \`anchor\` and sizes describe the upright box, so a rotated sticker at \`{ "x": -12, "y": -12 }\` has its upright box 12px past the corner and its turned corners a little further. get_slide's measured bounds for a rotated node are the upright box it covers on screen (larger than its own size).
Rotating a frame turns everything in it, text included: to spin a gear with a label on it, animate the shape inside (the gear), not the frame.

## Patterns
Title slide (the slide root is a column centered top-to-bottom; its children stretch across, so add \`"align": "center"\` to the slide layout to center hug-width things like a button frame):
\`{ "children": [ { "type": "text", "props": { "content": "Acme", "style": "$text.display" } }, { "type": "text", "props": { "content": "Tagline", "style": "$text.h3", "color": "$color.muted" } } ] }\`

Two columns:
\`{ "layout": { "mode": "stack", "direction": "row", "gap": "$space.lg", "padding": "$space.xl", "align": "center" }, "children": [ { "children": [ …left… ], "width": "fill" }, { "type": "image", "props": { … }, "width": "fill", "height": 600 } ] }\`

Three cards:
\`{ "layout": { "mode": "grid", "columns": 3, "gap": "$space.md" }, "children": [ { "layout": { "mode": "stack", "gap": "$space.sm", "padding": "$space.md" }, "style": { "fill": "$color.surface", "radius": "$radius.md" }, "children": [ … ] }, … ] }\`

Slide with a title on top and content below: set the slide \`layout\` to \`{ "mode": "stack", "gap": "$space.lg", "padding": "$space.xl", "justify": "start" }\`.`;

const DESIGN = `# Design rules

- **One idea per slide.** The title states the takeaway ("Revenue doubled in Q3"), not the topic ("Revenue").
- **Hierarchy:** one dominant element per slide. Use $text.display/h1 for the main point, $text.lead for bullets on a content slide (large, not bold: h2/h3 are bold headings), $text.body/small for denser support, $color.muted for secondary text.
- **Brevity:** ≤ 6 bullets, ≤ ~12 words each; ≤ ~40 words of body text per slide. Put detail in speaker notes (\`notes\`).
- **Whitespace:** keep the slide padding; prefer $space tokens for gaps. Don't fill every pixel.
- **Consistency:** same layout for slides of the same kind; same title position across content slides.
- **Color:** text on $color.background or $color.surface uses $color.text/$color.muted; text on $color.primary uses $color.on-primary. Accent colors for emphasis only.
- **Translucent color:** add an opacity in percent to a color token: "$color.primary/15" for a tinted card, "$color.secondary/30" for a glow or glass layer. It follows theme switches; a hex with alpha doesn't.
- **Icons:** draw them as a \`vector\` (path data in a 24-unit viewBox, the way icon sets are drawn; get_docs("element/vector")), and save one you reuse as a component. Arrows between things are a \`line\` with a head. Never use symbol characters (arrows, dingbats, emoji) as icons: the bundled fonts only cover text, so they render in a mismatched fallback font.
- **Structure:** in a longer deck, start each part with \`section: "<name>"\` on its first slide (upsert_slide), often a Section header slide. Slide numbers and a footer line come from the deck's footer, set once with deck.setFooter (get_docs("sections")), never drawn by hand on each slide; Title and Section header slides leave it off.
- **Numbers:** show a big number ($text.display, $color.primary) with a short caption instead of a sentence.
- **Check your work:** fix every lint error; run render_preview on slides with images, many elements or custom layouts.`;

const COMPONENTS = `# Components

Save a node (and everything in it) once, then insert copies anywhere. Copies are plain nodes:
editing a copy, or the component later, never changes the others.

**Save** with save_component: \`name\`, a \`description\` (what it's for), the template as
\`node\` (same shape as upsert_slide nodes) or \`from\` (the ID of a node already on a slide),
and \`params\`. A param maps one value to fields inside the template, as
\`"<node ID>.<field>"\`:

\`\`\`json
{ "name": "Feature card", "description": "Icon-less card: title and one line",
  "node": { "id": "card", "layout": { "mode": "stack", "gap": "$space.sm", "padding": "$space.lg" },
            "style": { "fill": "$color.surface", "radius": "$radius.md" },
            "children": [ { "id": "card-title", "type": "text", "props": { "content": "Title", "style": "$text.h3" } },
                          { "id": "card-body", "type": "text", "props": { "content": "Body", "style": "$text.body" } } ] },
  "params": { "title": "card-title.props.content", "body": "card-body.props.content",
              "accent": { "description": "Card fill", "targets": ["card.style.fill"] } } }
\`\`\`

**Insert** with \`{ "use": "<name>", "with": { <param>: <value> } }\` anywhere a node goes:
upsert_slide children, frame children, or a node.insert op. Params left out keep the
template's value; \`null\` removes the field. A value is anything its field takes: a text
param takes rich text too, e.g. a bold heading line over plain ones:
\`[{ "runs": [{ "text": "Plan", "bold": true }] }, { "runs": [{ "text": "$3.9M" }] }]\`. The copy's own fields (\`id\`, \`width\`,
\`position\`, \`name\`…) can be set next to \`use\`.

\`\`\`json
{ "layout": { "mode": "grid", "columns": 3, "gap": "$space.md" }, "children": [
  { "use": "Feature card", "id": "c1", "with": { "title": "Faster", "body": "2× the speed" } },
  { "use": "Feature card", "id": "c2", "with": { "title": "Cheaper", "accent": "$color.primary" } } ] }
\`\`\`

**IDs:** the copy gets its \`id\` (or a generated one), and each inner node
\`<copy id>-<its ID in the template>\`, where the template root's own ID plus a dash is dropped
when the inner ID starts with it: \`card-title\` (template root \`card\`) in copy \`c1\` is
\`c1-title\`, but \`ring\` stays whole: \`c1-ring\`. (An ID already taken, or over 64
characters, gets a generated one: get_slide lists the copy's real IDs.) Edit it later with
node.update like any node.

**Resizing and scaling:** a copy given another size than its template (a size param, or
\`width\`/\`height\` beside \`use\`) re-places its free layers by their \`constraints\`
(get_docs("layout")), as if the template were resized: \`"scale"\` layers scale with it,
\`"stretch"\` ones keep their margins, the rest stay put. For a drawing component, give its
layers \`"constraints": { "x": "scale", "y": "scale" }\` (an imported SVG's layers have them)
and make the frame's size a param that sets both: \`"size": ["logo.width", "logo.height"]\`,
then \`{ "use": "Logo", "with": { "size": 240 } }\`. Giving only \`width\` scales it one way.

Two things inside a drawing component don't scale with it: a **shape's** \`stroke.width\` is in
pixels (a vector's stroke is in path units and does scale), and **text** keeps its font size.
For outlines that must scale, draw them with a vector, or make the stroke width a param
(\`"weight": "ring.props.stroke.width"\`); for text, make its \`props.style\` (or font size) a
param so each copy can set it.

**Saved with \`from\`:** the component keeps the source copy's IDs inside (a copy "b2" saved
from has "b2-art", "b2-label"…): params target those IDs (\`"b2-label.props.content"\`), and
list_components shows them.

**Removing and renaming:** \`{ "op": "component.remove", "name": "<name>" }\` in apply_ops deletes
a component (copies already on slides stay, and undo brings it back). There's no rename: save
it under the new name with save_component, then component.remove the old one.

save_component checks each param's target when it saves: the node must be in the template and
the field a real one (an element's props, a frame's style and layout, or a node field like
\`width\`, \`opacity\`, \`position\`), or it says which and lists the valid ones.

list_components shows the deck's components with their params and templates. Saving under an
existing name needs \`overwrite: true\` (copies already on slides don't change).

**Slots:** a component can name a frame as its \`slot\` (save_component \`slot\`); \`children\`
given with \`use\` go there, in place of the template's placeholder.

# Slide layouts

A slide layout is a component for a whole slide: \`use\` it as the slide in upsert_slide (or a
slide.insert op). Params go in \`with\`; \`children\` fill its slot, except free layers
(\`positioning: "free"\`), which sit on the slide itself, so any layout takes a corner label or
a sticker; the slide's own \`id\`,
\`name\`, \`notes\`, \`background\`, \`hidden\`, \`section\`, \`hideFooter\` and \`transition\` sit next to \`use\` (not
\`layout\` or \`style\`: those come from the layout). Inner IDs start with the slide's:
\`s3-title\`. The root frame's ID is generated: to add a node to the slide itself, give the
slide's ID as \`parentId\` (node.insert takes it, even for a slide inserted earlier in the same
apply_ops).

The content slot (\`s3-content\` in Title and content, \`s3-columns\` in Two columns) fills
the slide under the title (\`height: "fill"\`), and its children start at its top, under the
title, as in PowerPoint. A short list leaves space below: fill it (larger styles, cards with
\`height: "fill"\`, a visual), rather than centering the list away from its title.

\`\`\`json
{ "slide": { "id": "s3", "use": "Title and content", "with": { "title": "Three reasons" },
  "children": [ { "use": "Feature card", "with": { "title": "Faster" } } ] } }
\`\`\`

Built in (they follow the deck's theme): **Title** (title, subtitle), **Title and content**
(title, body; slot: content), **Two columns** (title, left, right; both set their text in
\`$text.lead\`: give your own children \`"style": "$text.lead"\` to match), **Section header** (title,
subtitle; on the primary color), **Big number** (number, caption), **Quote** (quote, author).
Leave out Title's \`title\` and it shows the deck's title live; leave out Section header's and
it shows its section's name live (start the section on that slide with \`section\`). Both
leave the footer off. The Quote layout adds no quote marks: put them in \`quote\`.
Save a slide of your own as a layout with save_component \`{ "name": "…", "from": "<slide id>" }\`;
one named like a built-in replaces it in this deck.`;

const SECTIONS = `# Sections, footer and fields

**Sections** group slides (the editor's slide list shows them as headers). Put
\`"section": "<name>"\` on the slide that starts one (upsert_slide, or slide.update): it runs to
the next slide that starts a section. Slides before the first section are in none.
**Rename** a section: slide.update its first slide's \`section\` (its slides and section
fields follow). **End** one at a slide: slide.update \`{ "section": null }\` (its slides join
the section before; a Section header slide there would then show that section's name: give
it a section of its own, or remove it).
The summary marks starts as \`[section "Results"]\`, and the slides before the first section
as \`[no section: slides 1–3]\`. A raw slide.move or slide.remove takes the
marker with that slide: moving a section's first slide moves where the section starts, and
a slide moved above the first section is in none. slide.move's \`index\` is 0-based: the
slide's position once it's moved (index 2 = the 3rd slide). apply_ops says which slides a
change moved into another section ("Sections: s7 is now in no section") and lints them.

**The footer** is set once for the whole deck:
\`{ "op": "deck.setFooter", "footer": { "date": true, "text": "Acme · Confidential", "slideNumber": true } }\`
(apply_ops; \`"footer": null\` removes it). The whole call:
\`apply_ops { "label": "Add footer", "ops": [{ "op": "deck.setFooter", "footer": { "text": "Acme · Q3 review", "slideNumber": true } }] }\`. It's drawn along the bottom of every slide inside its
margin: the date left, the text centered, the number right, small and muted. It takes no
room in the layout, so keep content above the bottom margin. A slide leaves it off with
\`"hideFooter": true\` (\`false\` shows it again); Title and Section header slides do already. Never draw slide numbers
by hand.

**Fields** are live values inside any text, as runs: \`{ "field": "slideNumber" }\`, with
\`"slideCount"\`, \`"date"\` (today, long form, in the deck's language), \`"deckTitle"\` or
\`"section"\` (the name of the section the slide is in; empty before the first section). They
stay right when slides move, the deck is renamed or a section is renamed. "Slide 3 of 12":
\`{ "content": [{ "runs": [{ "text": "Slide " }, { "field": "slideNumber" }, { "text": " of " }, { "field": "slideCount" }] }] }\`
Summaries show them as \`{slideNumber}\`. Lint warns when a section field shows nothing (a
slide in no section) or titles a slide that doesn't start the section it names (a section
header whose section was ended).

**A small label on any slide** (the section's name in a corner), even a layout with no slot:
a free layer anchored to a corner, in the slide's \`children\` (with \`use\` too: free layers
go on the slide, not in the slot), or node.insert into the slide later. Free positions are
measured from the slide's edges (its padding doesn't apply; the stage is 1920×1080):
\`{ "op": "node.insert", "parentId": "<slide id>", "node": { "type": "text", "width": "hug", "positioning": "free", "anchor": { "x": "end" }, "position": { "x": 96, "y": 40 }, "props": { "content": [{ "runs": [{ "field": "section" }] }], "style": "$text.small", "color": "$color.muted" } } }\`.
At y 40 the label sits in the top margin, above the title (which starts at the slide's padding,
96px). Keep it clear of the footer, which sits along the bottom; content stays clear of the
footer by staying inside the slide's padding.

**On many slides, save it once:** save_component \`{ "name": "Section label", "node": <that
label node> }\`, then put \`{ "use": "Section label" }\` in each slide's \`children\` (it's free,
so with \`use\` it goes on the slide, not the slot), even on Big number or Quote.`;

const TRANSITIONS = `# Transitions

A transition is how a slide arrives, set on that slide (the one it leads into), as in PowerPoint.

- Omitted: the slide arrives with its theme's **signature** transition (Veloce: fade, Midnight: zoom, Ember and Studio: push, Paper: a slow fade). At the "calm" motion level a theme's push or zoom softens to a fade. Most decks need nothing more.
- \`"transition": { "type": "fade" | "push" | "zoom" | "morph" | "none" }\`, plus optional \`"duration"\` (ms, or a token: \`"$motion.fast"\`, \`"$motion.normal"\`, \`"$motion.slow"\`, default slow), \`"easing"\` (default \`"$motion.move"\`) and, for push only, \`"direction"\` (\`"left"\` default: the new slide comes in from the right; \`"right"\`, \`"up"\`, \`"down"\`). \`"none"\` cuts.
- Durations: 0–600000 ms; most transitions want 300–1200 ms (or a token, which follows the deck's motion level).
- Works on any slide, including one built from a slide layout (\`use\`): \`"transition"\` sits next to \`use\`.
- Set it in upsert_slide (\`"transition"\` on the slide) or with \`{ "op": "slide.update", "id", "set": { "transition": { "type": "push", "direction": "up" } } }\`. It's a merge patch: \`"transition": null\` goes back to the theme's; switching a push to another type, send \`"direction": null\` too; on a slide with no transition yet, send the \`"type"\` with a duration or easing.

## Morph

Morph moves what two slides share: a layer on the slide before and a layer on this slide that are "the same thing" glide from the old box to the new one (position, size, rotation); everything else on this slide fades in over the old one.

- Layers pair by **matchKey** (set the same \`"matchKey": "logo"\` on both), else by the same name and type. IDs are unique across the deck, so the two layers have different IDs (\`s1-title\`, \`s2-title\`) and the same matchKey. One layer per key per slide: a second one is ignored (lint warns, duplicate-match-key).
- Morph pairs with the slide shown before (hidden slides skipped). On the first slide, or with nothing that matches, it plays as a fade and lint warns (morph-unpaired).
- Pairs that look the same (same props) travel as one; pairs that differ (a recolored card, or even different types: a frame into a vector, a shape into an icon) cross-fade as they travel.
- Great for: a title shrinking into a header, a hero image moving to the side to make room for text, a card expanding into a full slide, a step-by-step diagram where shapes move. Keep the content of the paired layers similar.
- A layer that has its own entrance animation on this slide isn't morphed: its animation decides when it shows.
- No pairs: it plays as a fade.

Get a layer's matchKey with get_slide (\`[key "logo"]\`); duplicating a slide in the editor keys copied layers automatically.`;

const OPS = `# Ops (apply_ops)

All edits are ops applied as one atomic transaction (all or nothing), undoable with undo_agent_changes.

An op names what it changes by its own \`id\` (a slide's, a node's, an animation's); only an insert names where the new thing goes instead (\`parentId\` for a node, \`slideId\` for an animation). For example:
- \`{ "op": "slide.remove", "id": "s4" }\`: the slide's ID as \`id\` (not \`slideId\`).
- \`{ "op": "animation.insert", "slideId": "s4", "animation": { "target": "s4-title", "effect": "fade-in" } }\`: the slide as \`slideId\`, the layer as the animation's \`target\`.

- \`{ "op": "slide.insert", "slide": <slide like upsert_slide>, "index"? }\`
- \`{ "op": "slide.remove", "id" }\`, \`{ "op": "slide.move", "id", "index" }\` (index 0-based: the slide's position after the move)
- \`{ "op": "slide.update", "id", "set": { "name"?, "background"?, "notes"?, "hidden"?, "section"?, "hideFooter"?, "transition"?, "motionLevel"? } }\` (\`"section": null\` ends a section there; transitions: get_docs("transitions"))
- \`{ "op": "node.insert", "parentId": <frame id, or a slide id for its root frame>, "node": <node>, "index"? }\` (index omitted = last). The node is written as in upsert_slide: \`kind\` and \`id\` are optional (new IDs are returned).
- \`{ "op": "node.remove", "id" }\`
- \`{ "op": "node.move", "id", "parentId", "index"? }\`
- \`{ "op": "node.update", "id", "set": { … } }\`: JSON Merge Patch. Objects merge, \`null\` deletes a field. A slide's ID as \`id\` means its root frame: that's how to change a slide's \`layout\`, \`padding\` or \`perspective\` after upsert_slide.
  e.g. \`{ "op": "node.update", "id": "title", "set": { "props": { "content": "New title" }, "width": "fill" } }\`
  Resizing a frame in pixels re-places its free layers that have \`constraints\` (scale, stretch) in the same op (get_docs("layout")); add \`"layers": []\` to resize the frame alone.
Shapes differ: **animation.insert** takes the slide (\`{ "op": "animation.insert", "slideId": "s3", "animation": { "target": "title", "effect": "fade-in" } }\`); **animation.update**, **animation.move** and **animation.remove** take only the animation's own ID, no slide (\`{ "op": "animation.update", "id": "a7", "set": { "duration": "$motion.slow" } }\`).
- \`{ "op": "animation.insert", "slideId", "animation": { "target", "effect": "fade-in" | { "name", "params" }, "trigger"?, "delay"?, "duration"?, … }, "index"? }\`: one animation at \`index\` in the slide's play order (omitted = last). \`trigger\`: \`"onClick"\` (default: starts a new step), \`"withPrevious"\`, \`"afterPrevious"\`. \`id\` is optional (a readable one is returned). To set a whole slide's animations at once, use set_animations.
- \`{ "op": "animation.update", "id", "set": { "duration": "$motion.slow", "effect": { "params": { "direction": "left" } } } }\`: merge patch, like node.update (\`null\` removes a field). \`{ "op": "animation.remove", "id" }\`, \`{ "op": "animation.move", "id", "index" }\`. IDs: get_slide or the deck summary.
- \`{ "op": "deck.setMotionLevel", "level": "calm" | "subtle" | "lively" | "intense" | "absurd" | null }\`: the deck's motion level. A slide's own: slide.update \`{ "motionLevel": "intense" }\`.
- \`{ "op": "preset.save", "name": "big-bounce", "preset": { "title"?, "description"?, "effect": { "name": "pop-in", "params": { … } } | "tracks": { … }, "duration"?, "easing"?, "repeat"?, "alternate"? } }\`: a tuned animation saved in the deck, played by name like any effect (\`"effect": "big-bounce"\`). Changing it changes every animation that plays it. \`{ "op": "preset.remove", "name" }\`.
- \`{ "op": "component.remove", "name" }\`: deletes a saved component (copies already on slides stay; undoable). Components are saved with save_component; to rename one, save it under the new name, then remove the old. See get_docs("components").
- \`{ "op": "deck.updateMeta", "set": { "title"?, "description"?, "authors"?, "language"? } }\`
- \`{ "op": "deck.setFooter", "footer": { "text"?, "slideNumber"?: true, "date"?: true } }\`: a footer along the bottom of every slide (date left, text centered, number right), drawn inside the slide's margin; \`"footer": null\` removes it. Slides with \`hideFooter\` leave it off.

Notes:
- IDs are shared by slides and nodes and unique per deck. Slide roots are frames: insert into them with the root's ID (see get_slide).
- To replace a whole slide, use upsert_slide instead.`;

/** "spring (bounce 0.3)", "ease-out", "cubic-bezier(…)": a theme easing, readable. */
function easingLabel(easing: EasingValue): string {
  if (typeof easing === "string") return easing;
  if ("spring" in easing) return `spring (bounce ${easing.spring.bounce ?? 0})`;
  return `cubic-bezier(${easing.cubicBezier.join(", ")})`;
}

/** The effect gallery, from the plugins installed (golden rule 5: it can't drift). */
function effectGallery(registry: PluginRegistry): string {
  const effects = registry.describeEffects();
  const kinds = [
    ["entrance", "Entrances (a layer arrives; it's hidden until it plays)"],
    ["emphasis", "Emphasis (a layer that's already there moves, then comes back to rest)"],
    ["exit", "Exits (a layer leaves; it stays gone until the slide changes)"],
  ] as const;
  return kinds
    .map(([kind, title]) => {
      const lines = effects
        .filter((e) => e.kind === kind)
        .map((e) => {
          const props = Object.keys(
            (e.paramsJsonSchema as { properties?: Record<string, unknown> }).properties ?? {},
          );
          const only = e.targets ? ` (${e.targets.join(", ")} only)` : "";
          const params = props.length ? ` Params: ${props.join(", ")}.` : "";
          return `- \`${e.name}\`${only}: ${e.aiDocs}${params}`;
        });
      return lines.length ? `### ${title}\n${lines.join("\n")}` : "";
    })
    .filter(Boolean)
    .join("\n\n");
}

/** The deck's saved presets, if any. */
function presetDocs(deck: Deck | null): string {
  const presets = Object.entries(deck?.presets ?? {});
  if (presets.length === 0) return "This deck has no saved presets yet.";
  return `This deck's presets:\n${presets
    .map(
      ([name, p]) =>
        `- \`${name}\`${p.effect ? ` (${p.effect.name})` : " (keyframes)"}${p.description ? `: ${p.description}` : ""}`,
    )
    .join("\n")}`;
}

function animationDocs(registry: PluginRegistry, deck: Deck | null): string {
  const level = deck?.motionLevel ?? "subtle";
  const tokens = motionTokens(deck?.theme, level);
  const themeName = deck?.theme.name ?? "Veloce";
  const levels = MOTION_LEVELS.map(
    (l) => `- \`${l}\`${l === level ? " (this deck)" : ""}: ${MOTION_LEVEL_SCALES[l].summary}`,
  ).join("\n");
  const about = deck
    ? `This page is written for your current deck, "${deck.meta.title}" (${themeName}, level ${level}): after create_deck or open_deck, read it again.\n\n`
    : "";
  return `# Animation

${about}Slides animate in **steps**: step 0 plays as the slide appears, then each click plays the next step. The **motion level** (deck-wide, or per slide) decides how much moves and how fast; the theme gives the motion its personality (\`$motion\` tokens).

## Three ways, from quickest to most exact
1. **animate_deck** \`{ "level": "lively", "pacing": "build" }\`: every slide at once, written by the choreography engine from each layer's role (title, big number, visual, body, accent, backdrop), reading order and the level. Slides that already have animations stay (\`keepAnimated: false\` redoes them, every one with this call's single pacing, default \`auto\`: a slide you'd animated with \`build\`, \`focus\` or an emphasis loses it, so set_animations those slides again after).
2. **set_animations** \`{ "slideId", "choreograph": { "pacing": "focus", "emphasize": ["kpi"] } }\`: the same engine on one slide, with the layers to punch.
3. **set_animations** \`{ "slideId", "steps": [...] }\` (or \`"steps"\` in upsert_slide's slide): exactly what you write. Exact \`steps\` are played as written: the choreography rules (stagger, ordering, pacing) don't apply to them, and lint flags the ones that are unsafe.

Pacings: \`auto\` (default): everything comes in as the slide appears, cascading; \`build\`: the heading (with its kicker and subtitle) with the slide, then one point per click (a list one item per click, and a text of bullets one point per click, its sub-bullets with it, see "Bullets in ONE text layer" below; a slide whose headline is a big number opens with it and its caption); \`focus\`: everything comes in, then a click punches the main point. **How a free-form frame is read** (absolute layout, or every child free): it's a drawing when everything in it is a part (shapes, lines, vectors, short labels: a caption-style text, a symbol, an h3 name on a box, frames of only such parts), and a canvas when it also holds anything else (a card, an image, a paragraph): then its parts together are one picture and every other layer a unit. A drawing: \`{ "layout": { "mode": "absolute" }, "children": [box, "API" (h3) on it, arrow, box, "DB" on it] }\`. A canvas: the same frame with three cards (filled frames with text) instead of the boxes.
**Drawing or canvas of cards: what a click is under \`build\`.** A drawing (a free-form frame of shapes, lines, short labels and groups of them, or those parts on a canvas) is ONE point: one click, its parts one after another in it. A canvas of cards (or other units: filled frames, images, paragraphs) is one point per unit: a card a click, its notes (a label beside it: caption-style, or 48 characters or less; or a description of 100 characters or less under a card or box, like an org chart's) and the lines joining it to the one before in the same click, after it; never a click for a note or an arrow. Sentences beside a photo or card are points, not notes: a photo with three sentences beside it is four clicks. Two lists stacked as a table (a row of three chevrons over a row of three cards, item over item) build a column a click: chevron 1 with card 1. Lines joined to lines (an org chart's line down from the root, its bus, the stubs down to each box) are one network: the root's line and the bus come right after the root, each stub with its box; lines meeting inside a box (arrows fanning out of it, spokes from a hub's middle) belong to that box. Arrows lead: what an arrow (a head at one end) leaves comes before what it points at, so sources fanning into a target come first, then the target. Fifteen cards are fifteen clicks: for a diagram that appears in one go, use \`auto\` (it cascades in as the slide appears) or \`focus\`. A timeline (three or more dots, ticks or numbered circles, 64 px or less and a third of their spacing, that one line runs through) is the exception: its spine with the slide, then one event per click, each dot, then its year, then its caption, whatever their style, laid out freely as siblings or as a drawing; nothing in a timeline counts up (its numbers are dates). Dots must be markers: bars a gridline crosses or icons over a decorative line don't make a timeline.
**Writing a diagram's or chart's steps by hand** (set_animations \`steps\`, when choreography's order isn't yours): steps[0] is what's there as the slide appears (the title, the axis, the legend, a timeline's spine); then one step per click, each an array whose first animation is the thing you're adding and the rest its companions with \`"start": "after"\` or a \`delay\` (its label, its value, the arrow from the step before), so nothing gets a click of its own. A bar chart drawn with shapes: steps[0] the title, axis and legend, then per row the bar (\`zoom-in\` or \`slide-in\` from the axis side), its label and its value (\`count-up\` on a figure). A process: per step the card, then its note, then the arrow into it. Give every layer an id you can name, and render_preview a step to check.
Choreography leaves morph partners to the morph (no entrance on a layer arriving by morph, no loop on one leaving by it), loops only the slide's visual below \`intense\` (one thing to look at: a single layer or a drawing, never a row of cards), and treats big shapes and vectors (160 px or more both ways, like a full-width trace in a column), free-form frames of shapes, lines and vectors (a drawing) and icons as visuals; lines, small single shapes and faint layers (a glow under half opacity) are accents. Lines, arrows, outlines (a shape or vector drawn by its stroke alone) and callout groups (an arrow with its label) fade in. A free frame of shapes with their label on them (a star with "22%", a numbered circle, a chevron step) moves as one, so the label stays on its shape. Only a figure counts up: one well-formed number with a symbol or a short unit ("42%", "$4.2M", "1,200 °C", "12k", "2.1 billion", "50K+", "4.8★", "120 m²", "$9/mo"; in the \`$text.display\` style one word may follow, "70 cherries", "99.9% uptime", "3× faster"). An all-caps abbreviation may lead it when the number has a decimal or a unit ("COP 3.5", "USD 4.2M"; not "ISO 9001"). A step number or numbered label ("1", "2.", "1. Fill"), a zero-padded label ("01", "02"), a heading led by a number ("5 tips for choosing a heat pump": the title), a year (a bare number from 1000 to 2199, "1856", or one before a word that isn't what it counts, "2026 roadmap"; "2000 users", "1500 kg" are figures), a date with its era in capitals ("312 BC", "AD 79", "c. 850"), a decade ("1970s", "'90s"; "60s" is seconds), a range ("300–400%", "10% to 20%", "$10 to $20": both ends would count from 0 at once), an ordinal ("1st"), a rank ("#1"), a name ("5G", "3D"; "4K" and "10GB" are quantities), a unit with a digit ("120 m2": its 2 would count too; write "m²"), words before the number ("Up to 40%": set "Up to" apart) and digit runs ("1,2,3") don't, and a list counts up only when every item is a figure. A card whose point is a figure (a stat card) enters whole while its figure counts up with it, at \`lively\` and up.

A card (a frame with a fill, stroke or shadow that shows: not transparent, alpha 0 or a 0-width stroke) enters whole, its text with it: one point under \`build\`, never its lines one by one. A filled frame that is a section of the slide (half the slide or more both ways, or holding the slide's title, or two or more cards) isn't a card: what's in it builds as usual, one bullet per click. The slide's title is its first \`h1\` or \`display\` text, else its first \`h2\`; a symbol ("+", "→", "🚀": no letters or digits, at most two characters) is a label whatever its style, and the title only when the slide has nothing else that can be (a hero slide of one big "?" and its lead); right before or after the title in its frame (a quote's big "“"), it comes in with the title. An icon (an imported SVG: a free frame of at most 8 vectors, no bigger than 60% of the slide's height) enters whole; a bigger one is an illustration, drawn part by part. A stack (column or row, no fill) of one picture and one to three short texts (48 characters or less each) enters as one: an icon over its name, an icon row, a legend's swatch and name, a bar chart's row \`[label, bar, value]\` (its value counts up with it), so a chart of such rows builds a bar a click. With a photo the texts are in a label style (\`caption\`, \`small\`, \`overline\`), \`h3\` or a figure; with an icon, drawing or shape also a short body or lead line; a photo beside a lead or over a body sentence is two units. Copies of one component in the same frame play the same way, even when one's words run longer (a longer caption doesn't split it from the rest). \`emphasize\` names any layer on the slide by its id, at any depth, and that layer is what gets punched (a card pulses, or a text inside it pulses alone): \`{ "choreograph": { "pacing": "focus", "emphasize": ["k2-n"] } }\` brings the slide in, then one click pulses the figure \`k2-n\` in the second stat card, at every level. Sizes you don't give (\`hug\`) are estimated from the text (characters × font size), so a callout to a paragraph card waits for the card.

A drawing (a free-form frame of shapes, lines, vectors, short labels and groups of them, or those parts on a canvas beside text) enters as one: all its parts on one click, one after another in reading order: row by row when its parts fall into rows at least 16 px apart (notes and arrows go with the row they're in; a single part, like an org chart's root, a banner or a button, is a row too), then left to right, then top to bottom; a grid reads as a Z, row by row. A canvas of cards and texts reads the same way; a heading or sentence (or any text far from every part) between rows reads where it stands, top to bottom: a heading over a row of cards before it, whatever the gap, a sentence between two rows between them, a summary or footnote last; a far text level with a part reads by its left edge. Its ground (a shape painted behind two or more parts, holding them, like a tank behind its layers) comes first; a label comes right after the part it names: the part painted under it; else the part a line joins it to; else the nearest part beside it, within 80 px edge to edge (a note under its box; a short label between two parts, like "vs" between two boxes, after both, when it sits about as near each: twice as near one, it's that one's, like a caption under its box); else it keeps its place. Rows share columns with the next row; a staircase (three or more steps, one part a row, each step's left and right edges shifted the same way; two offset cards are two rows, top first) or an alternating timeline reads left to right, left-aligned bars read row by row, and a ring of four or more parts (a cycle, not a grid) reads clockwise from the top. An \`h2\` of words over a drawing ("Overview") is a heading, not a part: it comes before the drawing; an \`h2\` or \`h3\` name set on a box ("API" on its box) is that box's label. A line through two or more parts (an axis along bars) comes first when painted before them. A symbol or "vs" between two siblings in a stack row (\`[card, "→", card]\`) enters right after the later card, like an arrow between steps. A line comes right after the parts it joins, and so does a callout group (a group with no look of an arrow and its label, like "Heat in", laid out freely or as a column): it waits for the part its arrow touches. A line between two layers (a callout to a paragraph, an arrow between steps in a row) enters right after the later of them. Lines touching a layer at either end (a connector, or an arrow pointing at a dot from nowhere), what they touch (the part at each end, else the label there; the dots a timeline's spine passes through; never the panel under them; and every layer inside it, like a shape in the group an arrow points at), and loose pictures never loop: the tip would drift off; a drawing loops only whole. Layers grow from their box's middle, where the box sits on the slide, and the grown box must stay on the slide: a hugging title 1320 px wide set left at x = 96 grown 1.3× starts about 102 px off the left edge, and even a short hugging title set left grows from near the left edge, so it zooms only a little. How much each move grows: \`zoom-in\` from 1 + 0.25 × the level's distance (2× at \`absurd\`), \`pop-in\` springs past its size by its bounce (about 1.11× at \`lively\`, 1.4× at \`absurd\`), \`pulse\` to 1 + 0.06 × distance. A move that would pass an edge grows only as far as fits: a zoom starts from less (\`params.scale\`, at least 1.1×), a pop springs less (\`params.bounce\`, at least 0.1), a pulse swells less (at least 1.03×, else it flashes); a list's items and copies of one component alike, and a note names them. Otherwise a scrim, band or glow fades in and anything else slides in (each part of a drawing too, and a backdrop smaller than the slide). Lint warns when exact steps grow a layer past the slide (effect-misfit), with the side and how far. To let a title grow fully, center it (\`"align": "center"\`, its width left to fill the column): it grows from the column's middle, judged by its words. Layers in a wrapping row (\`"wrap": true\`) are judged by size only: where the row breaks isn't known before it's drawn.

**Replacing existing animations, exactly:** a slide with no animations is always free to animate. **set_animations** with \`steps\` or \`choreograph\` on a slide that already has animations is refused when the slide was last edited by the user or another agent, or wasn't created by this session (it was there when you connected: the user's, or an earlier session's); a slide you built with upsert_slide in this session, and haven't seen the user edit since, is yours to redo. Then \`overwrite: true\` replaces them, but only when the user asked to redo that slide's motion; otherwise change single animations with apply_ops (animation.update / insert / remove). \`level\` alone never needs it. **animate_deck** has no \`overwrite\`: with the default \`keepAnimated: true\` it skips every slide that has any animation (whoever made it) and lists them as kept; \`keepAnimated: false\` re-animates every slide, the user's too, so use it only when asked or on a deck that's all yours. Removing a layer (node.remove) removes its animations, and the result says how many.

A good flow: build the slides, animate_deck once, then hand-tune the slides that matter most (the title, the key number, the big reveal) with set_animations or animation.update. The results list every animation's ID; get_slide and the deck summary list them too.

## Motion levels
${levels}
Set the deck's with animate_deck \`level\` or apply_ops \`deck.setMotionLevel\`; one slide's with set_animations \`level\` (a calm deck with one absurd finale). Set the level **before** choreographing: it picks which layers move. Changing it later rescales speeds and distances of what's written, not which layers move.

## Steps
\`\`\`json
{ "slideId": "s3", "steps": [
  [ { "target": "s3-title", "effect": "fade-in" },
    { "target": "s3-sub", "effect": "slide-in", "start": "after" } ],
  [ { "target": "chart", "effect": "scale-in" },
    { "target": "chart-label", "effect": { "name": "slide-in", "params": { "direction": "left" } }, "delay": 150 } ],
  [ { "target": "kpi", "effect": "count-up" } ]
] }
\`\`\`
- \`steps[0]\`: as the slide appears (\`[]\` if nothing should). Each later step: one click, never empty. \`"steps": []\` removes every animation.
- Inside a step everything starts together; \`"start": "after"\` waits for the animation before it to end. \`delay\` (ms) shifts one.
- Fields: \`target\` (a node ID on the slide), \`effect\` (a name, or \`{ "name", "params" }\`: params go inside the effect, never beside it) or \`tracks\` (your own keyframes), \`delay\`, \`duration\`, \`easing\`, \`repeat\` (a count or \`"forever"\`), \`alternate\`, \`space\`, \`stagger\`, \`id\` (optional).
- \`delay\` counts from where the animation would start: with the one before it, from that one's start; with \`"start": "after"\`, from its end; the first of a step, from the step's start. So a chain of animations that each say \`"delay": "$motion.fast"\` cascades (each starts that long after the one before it), even though their delays look the same. Three loops each with \`"delay": 1200\` start at 1.2, 2.4 and 3.6 s; to start several at once, give the first the delay and the others none. get_slide and set_animations show when each one starts ("starts at 3.6s").
- A step lasts until its last animation ends; a loop counts one play from when it starts, its delay included.
- After a loop (\`"repeat": "forever"\`), \`"start": "after"\` waits for one play of it (its delay included). A loop with \`"start": "with"\` and no delay starts at the previous animation's actual start, that one's delay included, not at the step's start.
- A layer can have several animations: an entrance, then an emphasis on a later click, then an exit.
- Layers with an entrance are hidden until it plays. A layer with no animation is simply there.

## Steps and triggers (apply_ops, get_slide)
Stored, a slide's animations are one list in play order, each with a \`trigger\`: \`"onClick"\` (the default when it's left out) starts a new step, \`"withPrevious"\` and \`"afterPrevious"\` join the step of the animation before it. Animations before the first \`onClick\` are step 0 (as the slide appears). So steps map to triggers like this: steps[0]'s animations are \`withPrevious\`, each later step's first is \`onClick\` and the rest \`withPrevious\` (or \`afterPrevious\` for \`"start": "after"\`).
That's why \`animation.insert\` and \`animation.move\` can regroup steps: an \`onClick\` animation inserted or moved to index 0 makes the old step 0 part of click 1, and a \`withPrevious\` one put first starts a step 0. To reshape steps, prefer set_animations with the whole list; use the ops for one change in place (\`animation.update\` of its \`duration\`, \`effect\` or \`trigger\`). In \`animation.update\`, \`"effect": "pop-in"\` (a name) swaps the effect and drops the old one's params; \`"effect": { "params": { … } }\` merges into them. \`animation.insert\` with no \`index\` goes last, so into the last click: to put one in an earlier step, give an \`index\` inside that step and the right \`trigger\` (\`"withPrevious"\` to join it, \`"onClick"\` to start a click), or use set_animations with the whole list. \`animation.move\` needs its \`index\` (the last index is the end). Every result shows the steps as they now play.

## Timing: \`$motion\` tokens
Durations and easings are best given as tokens: they follow the theme and the level. At ${themeName}, level ${level}: \`$motion.fast\` ${tokens.fast}ms, \`$motion.normal\` ${tokens.normal}ms, \`$motion.slow\` ${tokens.slow}ms, \`$motion.stagger\` ${tokens.stagger}ms; easings \`$motion.enter\` ${easingLabel(tokens.enter)}, \`$motion.exit\` ${easingLabel(tokens.exit)}, \`$motion.move\` ${easingLabel(tokens.move)}.
Numbers (ms, up to 600000) are used as given at every level.
**Springs arrive early.** A spring (some themes' \`$motion.enter\`) covers most of the way in its first fifth and spends the rest settling, so a longer \`duration\` alone barely looks slower. For a slow, visible move, give an easing as well: \`"easing": "ease-in-out"\` (or \`"linear"\` for a steady one) with \`"duration": 2000\`. Easings: ${EASING_NAMES.map((n) => `"${n}"`).join(", ")}, \`{ "cubicBezier": [x1, y1, x2, y2] }\`, \`{ "spring": { "bounce": 0.4 } }\` (0–1), or a token.

## Effects
Effects without params follow the level (how far a slide travels, how hard a pop bounces); a number you give is used as is.
Text-only effects (\`count-up\`, \`typewriter\`, \`paragraph-in\`) go on text layers: for a card or a list, animate the text inside it (one animation each), or give the frame an effect for any layer. \`count-up\` needs a number in the text (choreography counts up a figure: one number with an optional sign, symbol or short unit, like "75 %", "$4.2M", "1,200 °C", "70 cherries" in \`$text.display\`); it fades its layer in as it counts. **Every number in the text counts at once**, from 0: "mRNA-1273 in 2020" mid-count reads "mRNA-1221 in 1938". So lint warns (effect-misfit, with the reason) when there's no number (it just fades in) or the text isn't a figure in its style: a step's number ("1. Screen"), a zero-padded label ("01"), a year or a date ("312 BC"), a decade, a range, an ordinal, a name ("5G"), a code ("mRNA-1273"), two or more numbers ("3 of 4 doses", "1 in 3"), a number a word names ("Phase 3"), a digit run, a heading led by a number, or other words around a number. Put the figure in its own text layer and count that up. \`flip-in\`/\`flip-out\` and \`rotateX\`/\`rotateY\` tracks turn in 3D: give the layer's frame (or the slide) a \`perspective\`, or they read as a flat squash; lint warns (flat-turn), and choreography zooms instead.

Scale effects (\`scale-in\`, \`pop-in\`, \`zoom-in\`) scale a layer's strokes with it, so a thin outline looks like a hairline mid-animation, then thickens as it settles. Prefer a fade or slide for fine line art, or accept the hairline for a quick pop.

${effectGallery(registry)}

## Lists, cards and the layout
- **One by one:** put the animation on the list's frame with \`"stagger": { "each"?: ms or "$motion.stagger", "from"?: ${STAGGER_FROM.map((f) => `"${f}"`).join(" | ")} }\`: its children play in reading order. One animation instead of one per item.
- **One item per click:** one step per item instead.
- **Bullets in ONE text layer** (\`content\` paragraphs with \`list\`, as the "Title and content" layout's text): \`paragraph-in\` builds it a paragraph at a time, one step each: \`[ { "target": "body", "effect": { "name": "paragraph-in", "params": { "paragraph": 1 } } } ], [ { "target": "body", "effect": { "name": "paragraph-in", "params": { "paragraph": 2 } } } ]\`… (\`paragraph\` 1 is the first). A sub-bullet (a deeper \`level\`) and a blank line come with the paragraph before them; a plain paragraph before the bullets (an intro sentence, a column's heading) is a paragraph of its own (paragraph 1), and under \`build\` choreography brings it in with the slide's first step, the title's, so it can be said before bullet 1; a paragraph waiting for its click is hidden but keeps its place, so nothing moves. Without \`paragraph\`, every paragraph comes in one after another in one animation. A slide-in or fade-in on the text moves the whole layer at once. Choreography does this for you, for a body text with two or more points: list paragraphs in any style but a label one (caption, small, overline), or plain \`body\`/\`lead\` paragraphs that are each a sentence (4 words or more; a name, an email and a phone enter whole). \`build\`: one point per click at every level, also when the text is one of several side by side (two columns of bullets: the first column's points, then the second's; a list of one-line texts still goes one text per click). \`auto\` and \`focus\`: each text's points cascade in one animation, column after column; at \`calm\` (outside \`build\`) the text enters whole. A text inside a card (a frame with a fill, stroke or shadow) enters with its card, all at once: to build its bullets, write the steps yourself. Lint warns when the text has a paragraph no paragraph-in brings in (it shows from the start: paragraph-build, often after a bullet was added) and when \`paragraph\` is past its last (that click shows nothing: effect-misfit). Paragraphs rise from below like a slide-in; a last bullet at the slide's bottom edge starts faded and clipped by the slide.
- **Make room / close the gap** (layers in a stack or grid): \`"space": "makeRoom"\` on an entrance keeps the layer out of the layout until it plays, then the others glide aside; \`"space": "collapse"\` on an exit closes the gap after it. Not on free layers, not with \`stagger\`, and \`collapse\` never with \`repeat: "forever"\`.

**Scaling text:** \`pulse\`, \`pop-in\` and other scale effects grow a layer from its centre. Text fills its frame's width by default, so a left-aligned line scales from the middle of the slide and can drift off its left edge: give text you scale \`"width": "hug"\`.

## Ambient motion and loops
\`"repeat": "forever"\` (with \`"alternate": true\` for back and forth) keeps a layer moving after it arrives: \`float\` on a hero image, \`pulse\` on a call to action. Use them sparingly below \`intense\`: one or two per slide.

## Keyframes (\`tracks\`)
For motion no effect gives: \`{ "target": "logo", "duration": 1200, "tracks": { "rotate": [{ "at": 0, "value": -90 }, { "at": 1, "value": 0 }], "opacity": [{ "at": 0, "value": 0 }] } }\`.
- Keys: motion channels ${MOTION_CHANNELS.map((c) => `\`${c}\``).join(", ")} (stage pixels, degrees, 1 = own size, opacity 0–1, blur in px), drawn on top of the layout; or a property path: \`"props.fill"\` (elements), \`"style.fill"\` (frames), any number or color the layer has.
- A keyframed \`opacity\` multiplies the layer's own paint alpha: a fill at \`$color.accent/33\` with \`opacity\` 0.5 draws at about 16%, not 50%.
- A line's \`from\`/\`to\` can't be keyframed (\`"props.to.x"\` is refused): animate the line as a layer, or use another line.
- \`at\` is 0–1 of the duration, in order. An end with no keyframe is the layer's own value, so \`{ "opacity": [{ "at": 0, "value": 0 }] }\` fades in to however opaque it is. Each keyframe may have its own \`easing\`.

## 2.5D: depth and perspective
Give a frame \`"perspective": 1200\` (the viewer's distance for its own children; 800 is strong, 2000 gentle; on a slide, set it on the slide) and its children \`"depth"\` (stage pixels towards the viewer, negative away). Nearer layers are drawn bigger and drift more when they move or turn inside that frame. A frame turning itself (a \`rotateY\` track on it) turns as one flat card: its children's depth doesn't parallax then, so for a 3D group, move or turn the layers inside the frame, not the frame. On a slide, set \`perspective\` on the slide (upsert_slide, or \`slide.update\`). Layer order still decides what's in front. Lint flags depth without perspective (flat-depth) and depth at or past it (depth-behind-viewer). A layer with depth takes only its own size in the layout, though it's drawn bigger: keep gaps generous so near layers don't cover their neighbours.

## Saved presets
Tune an animation once, save it with apply_ops \`preset.save\`, then play it by name anywhere: \`"effect": "big-bounce"\`. Linked: changing the preset changes every animation that plays it. An animation's own fields win over the preset's. ${presetDocs(deck)}

## Checking it
- render_preview \`{ "slideId", "step": 1, "time": 200 }\`: the slide 200ms into the first click (every step before it played out). \`time\` omitted, or past the step's end: the end of that step (a loop's step lasts one play of it). \`"step": 0, "time": 0\`: before anything entered. Look mid-motion for overlaps and landings; at the end for the final state.
- Transitions between slides (and morph) are separate: get_docs("transitions"); render_preview can't show them. A layer a morph carries mustn't have its own entrance (arriving) or a loop (leaving): it would fade instead of gliding. Lint flags it (morph-blocked).
- Lint also flags motion that silently doesn't show: \`flat-turn\`, \`effect-misfit\`, \`morph-blocked\`. \`effect-misfit\` also catches an entrance that grows a layer past the slide (a wide title zooming in, judged from the layer's box middle) and a loop on a connector or on a part one joins, at any depth (a shape inside the group an arrow points at).

## Recipes
- **Title slide:** title \`blur-in\` or \`scale-in\`, subtitle \`slide-in\` with \`"start": "after"\`.
- **Big number:** \`count-up\` on the figure (it fades in as it counts), the caption \`fade-in\` with it; at lively and up, \`pulse\` it on the next click.
- **Bullets:** the list frame with \`slide-in\` and \`stagger\` (all in), or one step per item (build).
- **Hero image:** \`zoom-in\` as the slide appears, then \`float\` with \`"repeat": "forever", "alternate": true\`.
- **Replace one thing with another:** the old layer \`fade-out\` with \`"space": "collapse"\`, then the new one \`pop-in\` with \`"space": "makeRoom"\` on the same click.
- **Calm, professional:** level \`calm\` or \`subtle\`, pacing \`build\`, fades and slides only. **Keynote energy:** \`lively\`, springy \`pop-in\`s, one ambient loop per slide. **Show-off:** \`intense\`/\`absurd\` with 2.5D depth and \`flip-in\`.`;
}

/**
 * The color pairs agents actually use, in one line. Shown wherever a theme takes effect, so an
 * agent never has to guess (e.g. on-primary is dark in Midnight, white in Light).
 */
export function paletteLine(theme: Theme): string {
  const c = theme.colors;
  return `Palette (${theme.name}): background ${c.background}, surface ${c.surface}, text ${c.text}, muted ${c.muted}, primary ${c.primary} (text on primary fills: $color.on-primary ${c["on-primary"]}), secondary ${c.secondary}, accent ${c.accent}.`;
}

/** The fonts this deck carries (added with add_asset), ready for its theme. */
function deckFontsLine(deck: Deck): string {
  const families = deckFontFamilies(deck);
  if (families.length === 0) return "";
  return `This deck's own fonts (added with add_asset): ${families
    .map((f) => `${f} (\`${deckFontStack(deck, f)}\`)`)
    .join(
      ", ",
    )}. They have only the weights of their files: other weights snap to the nearest (a weight-600 style on a 400/700 font renders bold, so bold runs inside it don't stand out).\n\n`;
}

function themeDocs(deck: Deck | null): string {
  const current = deck?.theme ?? null;
  if (current === null) {
    return `# Theme

No deck is open, so there is no current theme yet. Token values depend on the deck's theme:
pick one with create_deck({ theme }) and call get_docs("theme") again for its full token list.

## Built-in themes
${Object.entries(BUILTIN_THEMES)
  .map(([id, t]) => `- \`${id}\`: ${paletteLine(t)}`)
  .join("\n")}`;
  }
  const list = (record: Record<string, unknown>, group: string, show: (v: never) => string) =>
    Object.entries(record)
      .map(([name, v]) => `- \`$${group}.${name}\`: ${show(v as never)}`)
      .join("\n");
  const themes = Object.entries(BUILTIN_THEMES)
    .map(
      ([id, t]) =>
        `- \`${id}\`: ${t.name} (background ${t.colors.background}, primary ${t.colors.primary})`,
    )
    .join("\n");
  return `# Theme

Content references theme tokens; switching themes (set_theme) restyles everything.
This is the theme of the open deck, "${deck?.meta.title ?? ""}": **${current.name}**. ${paletteLine(current)}
After create_deck or open_deck, call get_docs("theme") again: each deck has its own theme.

## Built-in themes
${themes}

set_theme also takes overrides on top of a theme, e.g. brand colors:
\`{ "theme": { "base": "light", "colors": { "primary": "#e11d48" } } }\`

## Colors
Any color token takes an opacity in percent (0–100): \`"$color.primary/30"\`.
${list(current.colors, "color", (v: string) => v)}

## Text styles (use as \`style\` on text)
${list(current.text, "text", (v: TextStyle) => `${v.size}px, weight ${v.weight}, $font.${v.font}${v.transform && v.transform !== "none" ? `, ${v.transform.toUpperCase()}` : ""}`)}

## Spacing / radius / shadow
${list(current.space, "space", (v: number) => `${v}px`)}
${list(current.radius, "radius", (v: number) => `${v}px`)}
${list(current.shadow, "shadow", () => "shadow")}

## Fonts
${list(current.fonts, "font", (v: string) => v)}

${deck ? deckFontsLine(deck) : ""}Bundled with Veloce (they look the same on every machine; other fonts only render where
installed, unless the font file is added to the deck with add_asset). Set them with set_theme, e.g. \`{ "theme": { "fonts": { "heading": "Fraunces, Georgia, serif" } } }\`:
${BUNDLED_FONTS.map((f) => `- ${f.family} (\`${f.stack}\`): ${f.note}`).join("\n")}`;
}

export function docTopics(registry: PluginRegistry): string[] {
  return [
    "layout",
    "design",
    "theme",
    "ops",
    "components",
    "sections",
    "animation",
    "transitions",
    "lint",
    ...registry.types().map((t) => `element/${t}`),
  ];
}

/** Markdown for a topic, or null if the topic doesn't exist. */
export function getDocs(topic: string, registry: PluginRegistry, deck: Deck | null): string | null {
  const key = topic
    .trim()
    .toLowerCase()
    .replace(/^elements?[/:]/, "element/");
  switch (key) {
    case "layout":
      return LAYOUT;
    case "design":
      return DESIGN;
    case "ops":
      return OPS;
    case "components":
      return COMPONENTS;
    case "sections":
    case "section":
    case "footer":
    case "fields":
    case "field":
    case "slide numbers":
      return SECTIONS;
    case "animation":
    case "animations":
    case "animate":
    case "motion":
    case "effects":
    case "effect":
    case "steps":
    case "choreography":
    case "presets":
    case "2.5d":
    case "depth":
      return animationDocs(registry, deck);
    case "transitions":
    case "transition":
    case "morph":
      return TRANSITIONS;
    case "theme":
      return themeDocs(deck);
    case "lint":
      return `# Lint rules\n\n${Object.entries(LINT_RULES)
        .map(([rule, what]) => `- \`${rule}\`: ${what}`)
        .join(
          "\n",
        )}\n\nVisual rules (overflow, off-canvas, overlap, contrast, small text, empty-space) need the headless renderer.\n\nHow they measure:\n- **Contrast:** each text run against what's drawn behind it, translucent layers composited down to the slide. On a gradient, only the part under the text counts. Over an image it can't be measured (check with render_preview).\n- **Overlap:** text and images covering each other. Shapes, lines and vectors don't count (backgrounds, decoration, arrows pointing at things, icons on cards), except a solid one drawn over text (after it in its frame), which hides it and is reported. A line whose ends are drawn off the slide is off-canvas.\n- **off-canvas:** elements, and frames that draw something (fill, stroke, shadow), reported once per box.\n- **invisible-graphic:** a line, shape or vector whose every paint matches what's behind it at every sampled point (a line: five along it; a shape: its middle, a cross and eight points near its edge). It fires only under 1.05:1 contrast **and** with no RGB channel more than 24 apart, so red on an equally light grey is fine. Alpha and opacity are ignored (a matching color stays invisible at any opacity); a gradient is judged by its stops (flagged only when every stop matches); images and points it can't read are skipped.\n- **draws-nothing** also flags a graphic drawn at under 5% strength (its opacity, its frames' too, times its strongest paint's alpha), unless an animation brings its paint up.\n- **line-crosses-text:** a line whose drawn part runs through a text's letters for more than a touch (about 16 px, or half the text's line height when smaller): a strike-through from the label's edge, or a callout ending well inside it. A callout that stops at its label is fine. Rotated lines and text aren't checked.\n- Nothing drawn over an image or a video is measured: check those with render_preview.\n- **empty-space:** an empty band over 40% of the slide's height above or below the content (unless the bands above and below are about equal: centred content is fine). Content means elements, frames that draw something, and free layers taller than 8% of the slide (a small page number doesn't count).`;
  }
  if (key.startsWith("element/")) {
    const registered = registry.get(key.slice("element/".length));
    return registered ? registered.definition.aiDocs : null;
  }
  return null;
}
