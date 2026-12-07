/**
 * Choreography from intent (D104 §3, D111 §7, D121): "Animate this slide". A rule-based
 * engine, no AI, that turns a small intent (how it's paced, what to punch) into ordinary,
 * editable animations, from each layer's role on the slide, reading order, the slide's
 * motion level and the theme's `$motion` tokens. The editor's button and MCP call the same
 * function, so a person (one click) and an agent (one call) get the same slide (golden
 * rule 1). Pure: the same slide and intent give the same animations, IDs aside.
 *
 * How it reads a slide:
 * 1. **Units, in reading order.** Each layer that would animate on its own: a text, an
 *    image, a shape, a card (D7), an icon or a picture with its caption (D10), a list (a
 *    stack or grid of two or more alike children with no look, played one by one), or a
 *    drawing (see below). Plain frames are see-through: their children are the units.
 * 2. **Roles.** `title` (the first display/h1 text, else the first h2, that isn't a
 *    number nor a symbol, else a symbol: a hero slide's big "?" over its lead; read once
 *    for the whole slide, before any unit), `number` (a
 *    short, large text that's a figure, D8: "42%", "$4.2M"), `body` (other text), `visual`
 *    (images, plugin elements like charts, and graphics at least 160 px both ways: a full-
 *    width trace in a column is one), `accent` (small shapes: dots, dividers) and `backdrop`
 *    (a free layer covering most of the slide). A card or list takes the strongest role
 *    inside it; alike siblings share one (D9).
 * 3. **The level decides how much moves** (`MOTION_LEVEL_SCALES`): its reach picks the
 *    roles that animate (calm: the title and the main point only), its effects-per-layer
 *    cap bounds entrance + emphasis + loop, and its ambient reach picks what keeps moving.
 * 4. **The intent decides when:** `auto` plays everything as the slide appears, cascading;
 *    `build` brings the title in with the slide, then one point per click (lists one item
 *    per click); `focus` brings everything in, then punches the main point on a click.
 *    **A text that builds by paragraph** (D130) is a body text with two or more points
 *    (a paragraph with its sub-bullets): list paragraphs in any style but a label one
 *    (caption, small, overline, label, eyebrow), or plain paragraphs in `body`/`lead` that
 *    each read as a sentence (4 words or more: not a name, an email and a phone). Its
 *    **lead**, the plain paragraphs before its first list paragraph (an intro sentence, a
 *    column's heading, "Pros:"), is a point of its own (`paragraphGroups`: a saved
 *    `paragraph-in` number keeps naming the same paragraph), but under `build` it comes
 *    with the slide's first step, the title's, never on a click of its own (D130
 *    amendment, retest 6). Under
 *    `build` it plays one point per click at every level, whether it stands alone or is an
 *    item of a list (two columns of bullets: the first's points, then the second's); under
 *    `auto` and `focus` its points cascade in one `paragraph-in` (a list's items one after
 *    another), and at `calm` it enters whole, as lists do. Inside a card it rides with the
 *    card (D7). A text of three or more paragraphs, or of bullets, is never a subtitle.
 *    `emphasize` names the layers to punch (else the main point: a number, a visual, or
 *    the first body text).
 *
 * Effects are the built-in effect presets by name (the effects and text plugins). When the
 * caller says one isn't installed, a plain fade stands in, so the result always applies.
 *
 * ── Drawings and connectors (D128) ──────────────────────────────────────────────────────
 * These rules replace the per-retest patches of D127 §11–§14. They are few on purpose, so an
 * agent can predict what a slide will do. D129 (the heat pump retest) refined D0 and D3–D8:
 * where a box sits, labels beside parts, callout groups, figures in cards, what's a figure.
 *
 * D0. **Sizes:** where the slide gives a size (a number, `fill`) it's used, padding and gaps
 *     taken off; where it doesn't (`hug`), the engine estimates it: a text from its
 *     characters (each about 0.55 of its font size wide) wrapped at its width, a stack from
 *     its children, a grid from its columns. Core has no fonts, so it's an estimate, the
 *     same on every machine, used for nearness (D3, D4) and growth (D6), never for roles.
 *     Where each box sits is estimated the same way: a free layer at its position, a
 *     stack's flow from its padding by `justify` and `align`, a grid's cells by its
 *     columns. Across a stack, a frame with no size there stretches to the room (CSS's
 *     default): a row of cards in a column is as wide as the column. Along it, `fill`
 *     children share what the others leave: exactly when every other is a number or a
 *     fill, else by the others' estimates (a fill row under a hugging title takes the
 *     rest). A wrapping row's children have no known place (where it breaks depends on
 *     sizes only estimated): they're judged by size alone. An ID used twice (a corrupt
 *     deck) names its first layer; the slide's own root is never anyone's child.
 *
 * D1. **A part** is a graphic (shape, line, vector), a short label (a caption/small/label
 *     style, a symbol in any style: "+", "→", "🚀", no letter or digit, at most 2
 *     characters as a reader sees them, grapheme clusters; a word or two of 8 characters or
 *     less in h3/lead on a drawing, or in h2 holding a number: "1969" over a dot, never an
 *     h2 of words like "Overview", which is a heading over the drawing; an h2 or h3 of 24
 *     characters or less whose ink's middle lies on a drawn layer painted before it, its
 *     name: "API" on its box; or a non-heading text of 24 characters or less), or a group
 *     of parts (a
 *     free-form frame with no look, recursively). Inside a group, an image and a figure
 *     ("72%" on a ring chart) are parts too. A group may have a look when its only texts
 *     are label-styled (a framed picture, like a tile with its name).
 * D2. **A drawing** is a free-form frame (absolute, or every child free) with no look whose
 *     children are all parts, at least two of them drawn (not text). On a canvas that also
 *     holds other things (reading text, headings, cards, images), the canvas's parts are
 *     its **picture**: one drawing with no frame of its own (at least two drawn parts).
 *     A drawing is ONE unit: one entrance moment, never split across clicks; under `build`
 *     it is one point. It takes the strongest role inside it (a group counts as a visual).
 *     **A timeline** is the exception: a drawing with three or more markers on one line
 *     (layers the line passes through, both its tips beyond them, that are dots, ticks or
 *     numbered circles: a shape or vector at most 64 px and a third of the gap to its
 *     neighbour, the line anywhere across its box, so a dot hanging from the line or a few
 *     px off it counts; bars a gridline crosses, icons over a decorative line, cards on a
 *     route aren't) is read as events, each marker with the layers nearest it along the
 *     line, by their middle or their leading edge, whichever is nearer (a two-line caption
 *     set below and right of its dot is that dot's, not the next one's), its ground first
 *     (what spans half the line or more: the spine, a panel). In each event the marker
 *     comes first, then outward from the line (its year, then its caption; a label on a
 *     card right after its card). Nothing in a timeline counts up (its numbers are
 *     dates), and it plays event by event under every pacing. On a canvas, such a line makes the whole canvas the timeline, whatever its
 *     texts' styles (a year in h1, a caption sentence); only a layer as wide as 1.5 events
 *     or more, short of the ground, stays a unit of its own. Under `build` (above `calm`)
 *     the ground comes with the slide, then one event a click. A symbol is never a heading
 *     and the slide's title only when nothing else can be: it's a label (D1). A picture
 *     whose parts are named (a text other than a symbol in it) is a visual, not an accent.
 * D3. **Inside a drawing** parts enter one after another, `$motion.stagger` apart, in flow
 *     order: row by row, then left to right by 40 px columns, then top to bottom. Rows are
 *     the bands the drawn parts (not texts, lines, callout groups, nor markers on a line)
 *     make when each is at least 16 px below the one above (cards 24 px apart; nearer,
 *     they're one object's stacked parts) with no part across the gap, and each shares a
 *     column with the next (parallel rows: an alternating timeline's cards above and below,
 *     never sharing a column, read left to right). One part is a row too (an org chart's
 *     root, a banner over cards, a button under them, a bar of a bar chart), unless every
 *     band holds one part and they climb or fall as a staircase (three steps or more, each
 *     step's left and right edges both shifted the same way along x by half a column or
 *     more, however much the steps overlap: left-aligned bars share a left edge, so
 *     they're rows; two offset cards are two rows, top first). A text or line goes with the row
 *     its middle is in, else the nearest (a note under a box stays in the box's row). With
 *     no rows, **a ring** of four or more parts (their middles on a circle round their
 *     centre, each within 20 % of the mean radius, no gap over twice an even share, none
 *     on the centre, and not a grid: parts each sharing their middle's x with another and
 *     their y with another read as a Z) reads clockwise from the top, a hub label first;
 *     else it's columns only. **A standing text** (one farther than 80 px from every drawn
 *     layer, or any text that isn't a label: a heading, a sentence) whose middle is level
 *     with no drawn layer (lines aside) reads where it stands, top to bottom: a heading
 *     over a row of cards before the row whatever the gap, a sentence between two rows
 *     between them, a summary or footnote last; standing texts side by side, left first.
 *     Else a text far from every drawn layer reads where it starts, by its left edge (a
 *     note over a staircase). **Arrows lead:** what an arrow (a line with a head at one
 *     end only, a part at each) leaves reads before what it points at, whatever the rows
 *     (sources fanning into a target, then the target; a loop starts at its earliest
 *     box). A canvas's units read the same way (D4). A nested group enters
 *     whole. **The ground goes first:** a graphic or image painted behind two or more drawn
 *     parts whose middles it holds, bigger than each (a tank behind its layers of water
 *     and sand), whatever its column. **A label follows the part it names**, the first of:
 *     (1) the part it sits on, the smallest drawn part painted below it that holds its
 *     middle, the ground aside; (2) the part a line joins it to, when the line's end is
 *     nearer the label than any part there (a callout); (3) the nearest part beside it, by
 *     the gap between their edges, within 80 px, the ground aside (a note under its box);
 *     (4) the ground it sits on. Else it keeps its flow place. **A short label between two
 *     parts** ("vs" between two boxes: its middle between them along the axis that
 *     separates them, within their span the other way and its ink level with each: a
 *     legend's text isn't between its swatch and the bar below; its box within 80 px of
 *     each)
 *     follows the later of them, in a drawing and among a canvas's units (there it is a
 *     connector of the two, D4) — only when it's nobody's own: not on a part, its ink about
 *     as near each (the farther at most twice the nearer, plus 4 px: a caption 8 px under
 *     its box and 24 px over the next is its box's), the nearest part one of the two, and
 *     no third part nearer than either (a value over a short column). A line waits for
 *     the labels
 *     on and beside the parts it joins (not other lines' callouts). A line whose end
 *     touches a part (within 80 px) enters right after the later of the parts it touches;
 *     a line touching nothing, passing through two or more layers (an axis along a bar
 *     chart's bars), or spanning 60 % of the frame, goes first when it's painted before the
 *     first layer it overlaps (before every layer, when it overlaps none) and last
 *     otherwise, as does any graphic that wide but one of a run of alike shapes (the
 *     longest bar of a chart: three or more shapes of one kind and height). **A
 *     callout group** (a group whose only drawn parts are lines, with their labels: "Heat
 *     in" over its arrow) is read like a line, by its lines' ends: it enters right after
 *     the later of the parts they touch (touching nothing, it keeps its flow place). Its
 *     layout doesn't matter (an arrow over its label in a column stack is one too): a
 *     stack's lines are placed where the stack lays them (D0).
 *     Lines, outlines (a shape or vector drawn by its stroke alone) and callout groups
 *     fade: grown from small, a stroke is a hairline. A figure counts up; the rest play
 *     the drawing's entrance, all one feel (D6 judges the drawing as a whole). At `calm` a
 *     drawing fades in whole instead. A symbol right before or after the title in its
 *     frame (a quote's big "“") comes in with the title.
 * D4. **A connector** is a line (or a callout group, D3) between two units: a free one on a
 *     canvas whose end
 *     touches a unit that isn't in the picture (a callout to a paragraph), a line in a
 *     stack between two siblings of the same kind (an arrow in a row of steps), a symbol or
 *     joining word ("→", "+", "vs", "or") between two such siblings, or a short label
 *     between two of a canvas's units (D3). **A note** on a canvas is one too, with one end:
 *     a label beside one unit that isn't text (a card, a shape, a photo) within 80 px, the
 *     next nearest at least twice as far (plus 4 px), not reaching under a layer painted
 *     over it: label-styled (caption, small…) or 48 characters or less, never a heading or
 *     a lead; or a description of 100 characters or less set under a card or shape,
 *     within its width (an org chart box's two lines). Two or more sentences (body)
 *     beside one unit are its points, not its notes (a photo with three sentences beside
 *     it: four clicks), and a longer sentence beside a photo or card is a unit (D10). So a canvas of cards
 *     plays a card a click under `build`, each with its notes and the lines joining it to
 *     the one before in the same click: never a click for a note or a line. In a click, a
 *     unit's notes come before its lines (a line ending at a note waits for it). It enters
 *     right after the later of its ends, by when they actually enter (their click, then
 *     their place in it), and moves whenever one of its ends moves. Ends are found only
 *     where positions are real (free layers), never from a stack child's position, by
 *     estimated size (D0: a paragraph card's height counts). At each end both the nearest
 *     label and the nearest other layer count (an arrow with "yes" by its head waits for
 *     the box it points at too). **Lines joined to lines** (a tip within 8 px of another
 *     free line: an org chart's line down from the root, its bus, the stubs down to each
 *     box) are one network: a tip on a line names that line, not the box beyond it; each
 *     line waits for what its other tip touches, and a line touching nothing itself (the
 *     bus) for the network's first part (the root). So the root comes with its line and
 *     the bus, then a click per child with its stub and its description. A tip inside a
 *     part (arrows fanning out of one box, spokes from a hub's middle) is at that part,
 *     however many lines meet there: never a network.
 * D5. **Loops:** a line touching a layer at either end (a connector, or an arrow whose tip
 *     is on a dot and whose tail touches nothing), anything such a line touches (and every
 *     layer inside it: a shape in the group an arrow points at), and a picture never loop:
 *     drifting, the tip leaves what it points at. What a free line touches is read once
 *     for lint and choreography (`connectorsIn`, D128), on the root as on any canvas: at
 *     each end the part there (within 80 px), else the label there; the markers it passes
 *     through (a timeline's dots); never the ground or a backdrop under it (an end on one
 *     names nothing); a layer holding the line too drifts with it. Below
 *     `intense` only the hero loops: the biggest visual that is one thing (a layer or a
 *     drawing), not a diagram (a drawing with lines in it) and not on a canvas with lines.
 *     A drawing loops only as a whole, never a part of it.
 * D6. **Growing moves:** a layer grows from its box's middle, where its box sits (D0),
 *     and its grown box must stay inside the stage: a hugging title 1320 px wide at x = 96
 *     fits the stage's width grown 1.3×, but its middle is at 756, so grown it starts 102
 *     px off the left edge. Each move grows as the built-in effect plays it: `zoom-in`
 *     from 1 + 0.25 × the level's distance, `pop-in` past its size by its spring's
 *     overshoot (about 1.11× at `lively`, 1.4× at `absurd`), an emphasis's `pulse` to
 *     1 + 0.06 × distance. A move that would pass an edge grows only as far as fits,
 *     rounded down: a zoom starts from less (`params.scale`, at least 1.1×), a pop springs
 *     less (`params.bounce`, at least 0.1), a pulse swells less (`params.scale`, at least
 *     1.03×; else it flashes), and a note names them. Otherwise an entrance's atmosphere
 *     (a faint layer, or one running the stage's full width or height: a scrim, a band, a
 *     glow) fades in and anything else slides in. A text set left or
 *     right is judged by its box (its words reach the box's edge); a centered text by its
 *     estimated ink (D0), at most its box. Each part of a drawing is judged on its own, a
 *     list's items and alike siblings (D9) together: when one would overflow, none grows
 *     more than all can (one feel). Only a layer covering the stage may grow past it (the
 *     slide clips it): a backdrop smaller than
 *     the stage (a tank behind a diagram) is judged like any layer, and never loops
 *     (drifting, it slides out from under what's on it). Lint asks the same (effect-
 *     misfit, through `slideGeometry`), so choreography never writes what lint flags.
 *
 * ── Cards, figures, alike siblings, icons (D128 amendments: the heart and water retests) ─
 * D7. **A card** (a frame with a look that shows: a fill or stroke not transparent nor at
 *     alpha 0, a stroke wider than 0, a shadow) enters as itself, its contents riding with
 *     it: one unit, one point under `build`. Never a list (its texts one by one in an empty
 *     box), never a drawing whose frame stands empty (a framed picture is a card that is a
 *     visual at least). A list of cards still plays card by card. **A card's figures count
 *     up with it:** a card (or a badge, a list's card) whose strongest role is `number`
 *     enters as itself while each figure in it (D8, in a large style) counts up, at the
 *     same moment, at the levels where a figure alone counts up (`lively` and up; each
 *     layer plays one effect, within every cap). A list of such cards plays card by card,
 *     each with its count, not staggered as one. **A section isn't a
 *     card:** a frame with a look covering half the stage or more both ways, holding the
 *     slide's title, or holding two or more cards is a region of the slide, see-through
 *     (its bullets build one by one on its panel).
 * D8. **Only a figure counts up:** one well-formed number ("42", "4.2", "1,200") with at
 *     most three symbols before it and a short unit after: a symbol ("%", "×", "°C"), up
 *     to three letters ("k", "M", "kg") or a counting word ("million", "billion", "days");
 *     in the display style, any one word ("70 cherries"). The unit may be "and more" or
 *     squared ("50K+", "120 m²"; not "m2": its digit would count too), a star ("4.8★"),
 *     then per something ("$9/mo"); in the display style one word may follow it ("99.9%
 *     uptime", "1.5M users", "3× faster"). An all-caps abbreviation may
 *     lead it when the number has a decimal part or a unit ("COP 3.5", "USD 4.2M"; not
 *     "ISO 9001", "TOP 10"). Never a numbered label ("1. Fill", "#2"), a zero-padded one
 *     ("01": counting drops its zero), a year (a bare whole number from 1000 to 2199,
 *     "1856", "2026", or one before a word that is neither a unit nor a plural, "2026
 *     roadmap"; "2000 users", "1500 kg" are figures), a date with its era or "circa"
 *     ("312 BC", "AD 79", "c. 850", "1500 BCE": "312 BC" would read "63 BC" mid-count;
 *     the era in capitals, as written: "3 ad" is a count),
 *     a decade (four digits or an
 *     apostrophe: "1970s", "'90s"; "60s" is seconds), a range ("300–400%", "10% to 20%",
 *     "$10 to $20": both ends would count from 0 at once, so no figure lands), an ordinal
 *     ("1st"), a name of a number and capitals that aren't a magnitude or unit ("5G",
 *     "3D"; "4K", "10GB" count), a digit run ("1,2,3", "1.000.000"), or a heading (h1–h3)
 *     led by a number with no other number in it ("5 tips for choosing a heat pump"). A
 *     list counts up only when every item is a figure. Lint warns on count-up over any
 *     text with a number that isn't a figure in its style (effect-misfit), with the best
 *     reason: the cases above; a code or name with digits ("mRNA-1273", "COVID-19"); two
 *     or more numbers, which all count at once ("3 of 4 doses", "1 in 3": mid-count it
 *     reads "0 in 2"); a number a word before it names ("Phase 3", "Lv. 5"); a rank
 *     ("#1", "#1 in sales"); a lone digit (a step's number); a unit with a digit ("m2");
 *     a number joined to its word ("12-month"); words before the number ("Up to 40%");
 *     words after it ("99.9% uptime" outside the display style). Each message says which.
 * D9. **Alike siblings play alike:** frames in one frame built the same way (copies of one
 *     component: kinds, types, text styles, sizes, inner positions; words aside) are read
 *     as one: they play the first kind (icon, drawing, badge, card, captioned, list) any
 *     of them is (a 60-character caption doesn't split its copy from 30-character ones),
 *     take one role, the strongest among them (a title reads as body), and enter with the
 *     same effect; when one is the main point, they all are, and none is the hero (D5).
 * D10. **An icon enters whole:** a free-form frame with no look holding only vectors (what
 *     a multi-layer SVG import makes), at most 8 of them and no bigger than 60 % of the
 *     stage's height either way, is one layer; a bigger one is an illustration (a
 *     drawing, D2). **A picture and its words** are one unit: a stack with no look, any
 *     direction, of one picture (an image, a graphic that isn't a line, an icon or a
 *     drawing) and one to three short texts (48 characters or less, no heading but a
 *     figure): an icon over its name, an icon row, a legend's swatch and name, a bar
 *     chart's row (label, bar, value: its value counts up with it). An image's words are
 *     names (label-styled, h3, or a figure); beside an icon, a drawing or a graphic, a
 *     short body or lead line counts too. A photo beside a lead, or over a body sentence,
 *     is two units. **Two lists stacked as a table** (in one frame, as many items side by
 *     side each, item over item) build a column a click under `build`: a chevron with the
 *     card under it.
 * D11. **Emphasis punches what's named:** a text in a card or one card of a grid pulses
 *     itself, not the card or the whole grid. Where a layer plays one effect (`calm`,
 *     `subtle`), a layer inside the unit still gets its punch (the unit enters, the named
 *     layer pulses on the next click: "k2-n" in a grid of stat cards); only a unit named
 *     itself gives up its pulse and enters on its own click instead (a note says so).
 */
import { startPosition } from "./anchor.js";
import { DEFAULT_THEME } from "./default-theme.js";
import { springBounceWithin, springOvershoot } from "./easing.js";
import { createId } from "./ids.js";
import { MOTION_LEVEL_SCALES, slideMotionLevel } from "./motion-tokens.js";
import type { Op } from "./ops/schema.js";
import type { Animation } from "./schema/animation.js";
import type { Deck, Slide } from "./schema/deck.js";
import type { MotionLevel, Time } from "./schema/motion.js";
import { type ElementNode, type FrameNode, isFreeLayer, type Node } from "./schema/node.js";
import {
  type Paragraph,
  paragraphGroupCount,
  paragraphGroups,
  type TextContent,
  toParagraphs,
  toPlainText,
} from "./schema/rich-text.js";
import type { Theme } from "./schema/theme.js";
import { resolveToken } from "./tokens.js";
import { morphPartners } from "./transition.js";
import { walkNodes } from "./tree.js";
import { isGraphic } from "./vector/graphics.js";

type StaggerFrom = NonNullable<NonNullable<Animation["stagger"]>["from"]>;

// ── Intent ────────────────────────────────────────────────────────────────────────────

export const CHOREOGRAPHY_PACINGS = ["auto", "build", "focus"] as const;
export type ChoreographyPacing = (typeof CHOREOGRAPHY_PACINGS)[number];

export interface ChoreographyIntent {
  /** Default `auto`. */
  pacing?: ChoreographyPacing;
  /** Layers to punch (an emphasis after they enter, or their own click). */
  emphasize?: readonly string[];
}

export interface ChoreographyOptions {
  /** Whether an effect is installed; effects that aren't fall back to a plain fade. */
  hasEffect?: (name: string) => boolean;
  /** New animation IDs (default: `createId("an")`); tests pass a counter. */
  newId?: () => string;
}

export interface Choreography {
  /** The slide's new animations, in play order: they replace its current ones. */
  animations: Animation[];
  level: MotionLevel;
  /** How many layers move (a list counts its items). */
  moving: number;
  /** Plain notes for people and agents: what was left still, and why. */
  notes: string[];
}

// ── Roles and units ───────────────────────────────────────────────────────────────────

export type LayerRole = "title" | "number" | "body" | "visual" | "accent" | "backdrop";

/** Strongest first: a card or list takes the strongest role inside it. */
const ROLE_STRENGTH: readonly LayerRole[] = [
  "title",
  "number",
  "visual",
  "body",
  "accent",
  "backdrop",
];
const stronger = (a: LayerRole, b: LayerRole) =>
  ROLE_STRENGTH.indexOf(a) <= ROLE_STRENGTH.indexOf(b) ? a : b;

/** A line inside a drawing and the parts at its ends (D3). */
export interface DrawingLink {
  line: string;
  ends: string[];
}

/** Something the engine animates as one: a layer, a list played one by one, or a drawing. */
export interface ChoreographyUnit {
  /**
   * A kicker above the title (or the big number) or a subtitle under it: plays as part of
   * the heading, with it (D126).
   */
  companion?: boolean;
  /** A drawing (D2): its parts (`items`) enter one after another, as one moment. */
  drawing?: boolean;
  /**
   * A drawing with no frame of its own (D2): the parts loose on a canvas (`node`) beside
   * other things. Its parts animate; the canvas never does.
   */
  picture?: boolean;
  node: Node;
  role: LayerRole;
  /** A list's items in reading order, or a drawing's parts in the order they enter. */
  items?: Node[];
  /**
   * A timeline's events (D3): a drawing with three or more markers on one line (dots on a
   * spine): its ground first (the spine, a panel; maybe none), then each marker with the
   * parts nearest it along the line (its year, its caption). Under `build`, the ground
   * comes with the slide, then one event per click.
   */
  events?: Node[][];
  /** A connector (D4): the units at its ends. It enters right after the later of them. */
  ends?: ChoreographyUnit[];
  /** A connector's end layers (IDs): what it touches, inside those units. */
  touches?: string[];
  /** A drawing's own lines and the parts they join (D3). */
  links?: DrawingLink[];
}

const HEADINGS = new Set(["display", "h1"]);
const LARGE = new Set(["display", "h1", "h2", "h3", "lead"]);
/**
 * A figure (D8): one well-formed number ("42", "4.2", "1,200", "1,200.5") with at most three
 * symbols before it ("$", "~", "−") and a short unit after it: a symbol ("%", "×", "°C"), a
 * word of up to three letters ("k", "M", "kg", "mph") or a counting word ("million",
 * "billion", "days"…). An all-caps abbreviation may lead it when the number has a decimal
 * part or a unit ("COP 3.5", "USD 4.2M"); before a bare whole number it names a thing
 * ("ISO 9001", "TOP 10"). What's never a figure is `notFigure`'s list.
 */
const COUNTING_WORDS =
  "thousand|million|billion|trillion|percent|hours|days|weeks|months|years|minutes|seconds|times|people|users";
const NUMBER = String.raw`^[^\p{L}\d#№]{0,3}(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s?`;
/**
 * A figure's unit: a symbol ("%", "×", "★", "°C"), a short unit ("k", "kg", "mph"), maybe
 * "and more" ("50K+") or squared ("120 m²"), or a counting word; then maybe per something
 * ("$9/mo", "$9 / month"). Not "m2": count-up counts every digit, the unit's too.
 */
const UNIT = String.raw`(?:[%×x+★]|°\s?[CF]?|\p{L}{1,3}[+²³]?|(?:${COUNTING_WORDS}))`;
const PER = String.raw`(?:\s?\/\s?\p{L}{1,6})?`;
const FIGURE = new RegExp(`${NUMBER}(?:${UNIT}?${PER})?$`, "iu");
/**
 * In the display style (the big-number style), any one word, after a unit or not: "70
 * cherries", "99.9% uptime", "1.5M users", "3× faster".
 */
const DISPLAY_FIGURE = new RegExp(
  String.raw`${NUMBER}(?:${UNIT}?${PER}(?:\s\p{L}{1,12})?|\p{L}{1,12})?$`,
  "iu",
);
/** An all-caps abbreviation leading a figure: "COP 3.5", "USD 4.2M". */
const ABBREVIATION = /^\p{Lu}{2,4}\s(?=[^\s\p{L}]{0,3}\d)/u;
/** A number with a decimal part or anything after it (a unit). */
const MEASURED = /\d\.\d|\d\s?[^\d\s.,]/u;
/**
 * A year: a bare whole number from 1000 to 2199, alone or before a word that isn't what it
 * counts ("2026 roadmap"). Before a unit ("1500 kg") or a plural, the things counted ("1500
 * customers", "2000 users"), it's a quantity.
 */
const YEAR = /^(?:1\d|2[01])\d\d(?=$|\s+\p{L})/u;
const COUNTED = /^\d{4}\s+\p{L}+s\b/iu;
/**
 * A year with its era or "circa" ("312 BC", "1500 BCE", "AD 79", "c. 850", "ca. 1450s"): a
 * date, whatever its digits (D8, retest 7: "312 BC" counted up read "63 BC" mid-count).
 * The era is in capitals, as it's written: "3 ad" or "12 ce" are a count and a word.
 */
const ERA_YEAR =
  /^(?:(?:[cC]|[cC]a|[cC]irca)\.?\s?\d{1,4}s?(?:\s?(?:BC|BCE|AD|CE)\.?)?|\d{1,4}\s?(?:BC|BCE|AD|CE|B\.C\.|A\.D\.)|(?:AD|CE|A\.D\.)\s?\d{1,4})$/u;
/** A decade: four digits or an apostrophe before the s ("1970s", "1970's", "'90s"; "60s" is seconds). */
const DECADE = /^(?:(?:1\d|2[01])\d0['’]?s|['’]\d0s)\b/u;
/** A range: two numbers joined by a dash or "to" ("300–400%", "3-4×", "$10 to $20", "10% to 20%"). */
const RANGE =
  /^[^\p{L}\d]{0,3}\d[\d.,]*\s?(?:[%×°]|\p{L}{1,3})?\s?(?:[-–—]|to)\s?[^\p{L}\d\s]{0,3}\d/u;
/** A zero-padded number: a label ("01", "007"), and counting up would drop its zeros. */
const ZERO_PADDED = /^[^\p{L}\d]{0,3}0\d/u;
/** An ordinal: "1st", "22nd", "3rd", "4th". */
const ORDINAL = /^\d+(?:st|nd|rd|th)\b/iu;
/**
 * A name made of a number and capitals ("5G", "3D", "2FA", "A4" aside): capitals glued to a
 * number that aren't a magnitude or a unit of measure ("4K" is 4 thousand, "10GB" ten
 * gigabytes).
 */
const GLUED_CAPITALS = /^[^\p{L}\d]{0,3}[\d.,]*\d(\p{Lu}[\p{L}]*)$/u;
const CAPITAL_UNITS = new Set(
  "K M B T BN KB MB GB TB PB W KW MW GW V KV A MA HZ KHZ MHZ GHZ".split(" "),
);
/** A lead number count-up misreads: digits split by commas or dots that aren't a number's. */
const DIGIT_RUN = /^[^\p{L}\d]{0,3}(\d[\d.,]*\d)/u;
const WELL_FORMED = /^(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)$/;
const STEP_NUMBER = /^\s*\d[.)]?\s*$/;
/** A numbered label: a step's number before its words ("1. Fill", "2) Settle", "#3 Pick"). */
const NUMBERED_LABEL = /^\s*(?:[#№]\s?\d+[.):]?\s*|\d+[.):]\s*)\p{L}/u;
/**
 * A heading led by a number: a number, then a word that isn't its unit, and no other number
 * ("10 tips", "5 Ways"; "1 in 3 bites" is a ratio, which counts up fine).
 */
const LED_BY_NUMBER = /^[^\p{L}\d]{0,3}\d[\d.,]*\s+\p{L}\D*$/u;
/** A code or a name with digits in it: letters joined to digits ("mRNA-1273", "COVID-19", "A380"). */
const CODE = /\p{L}[\p{L}\d]*[-‐–]\d[\w-]*|\p{L}+\d[\w-]*/u;
/** Each number in a text: a well-formed number counts once ("1,200" is one). */
const NUMBERS = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g;
/** A number a word before it names ("Phase 3", "Step 2", "Chapter #4", "Lv. 5"). */
const NAMED_NUMBER = /^\p{L}+\.?\s+[#№]?\d+[.:)]?$/u;
/** A unit squared or cubed with a digit: "120 m2", "5 cm3". */
const UNIT_DIGIT = /\d\s?\p{L}{1,3}[23]$/u;
/** A rank: "#1", "№ 3". */
const RANK = /^[#№]\s?\d+$/u;
/** A number joined to the word it describes: "12-month", "30-day trial". */
const HYPHENATED = /\d[-‐–]\p{L}/u;
/** Words before the number: "Up to 40%", "Over 1M", "From $9". */
const LED_BY_WORDS = /^(\p{L}[^\d]*?)\s*[^\p{L}\d\s]{0,3}\d/u;
/** A figure (its sign, number and unit) and the words after it: "99.9% uptime". */
const WORDS_AFTER = new RegExp(String.raw`${NUMBER}(?:${UNIT}?${PER})?\s(\p{L}.*)$`, "iu");
/** Styles a heading led by a number is set in (display is the big-number style: any word). */
const HEADING_STYLES = new Set(["h1", "h2", "h3"]);

/**
 * Why a text is never a figure (D8), or nothing: what counting up from 0 would get wrong. A
 * step's number with its words, a year, a decade, a range and a run of digits; a heading led
 * by a number needs its style (`countUpMisfit`).
 */
function notFigure(t: string): string | undefined {
  if (NUMBERED_LABEL.test(t)) {
    return /^\s*[#№]/u.test(t)
      ? `a rank ("${t}"), not a quantity: it would count up from "#0"`
      : "a step's number with its words, not a figure";
  }
  if (ZERO_PADDED.test(t)) return `a zero-padded label ("${t}"): counting it up drops its zeros`;
  if (DECADE.test(t)) return "a decade: counting it up from 0 looks broken";
  if (ERA_YEAR.test(t)) return `a date ("${t}"): counting it up from 0 looks broken`;
  if (YEAR.test(t) && !COUNTED.test(t) && !(FIGURE.test(t) && !/^\d+$/.test(t))) {
    return "a year: counting it up from 0 looks broken";
  }
  if (ORDINAL.test(t)) return 'an ordinal: it would count "0th, 1st…"';
  const glued = GLUED_CAPITALS.exec(t)?.[1];
  if (glued && !CAPITAL_UNITS.has(glued.toUpperCase())) {
    return `a name ("${t}"), not a quantity: counting it up reads as nonsense`;
  }
  if (RANGE.test(t)) return "a range: both ends count up from 0 at once, so no figure lands";
  const run = DIGIT_RUN.exec(t)?.[1];
  if (run && !WELL_FORMED.test(run)) {
    return `a run of digits ("${run}") that count-up reads as several numbers`;
  }
  return undefined;
}

/**
 * A figure (D8), not a year or a step's lone digit. `display` reads it as the display style
 * does, where any one word may follow ("70 cherries").
 */
export const isFigure = (text: string, display = false): boolean => {
  const t = text.trim();
  if (notFigure(t) || STEP_NUMBER.test(t)) return false;
  const lead = ABBREVIATION.exec(t);
  if (lead) {
    const rest = t.slice(lead[0].length);
    return MEASURED.test(rest) && isFigure(rest, display);
  }
  return (display ? DISPLAY_FIGURE : FIGURE).test(t);
};

/**
 * Why counting this text up from 0 says nothing (D8), or nothing when it may count: what
 * `notFigure` lists, and a heading (h1–h3) led by a number with no other number in it ("5
 * tips for choosing a heat pump"). Other text with a number may count up when asked ("1 in
 * 3 bites"); lint warns on these (effect-misfit). A figure in its style never has a reason,
 * so lint never flags what choreography counts up.
 */
export function countUpMisfit(text: string, style?: string): string | undefined {
  const t = text.trim();
  if (!/\d/.test(t) || isFigure(t, style === "display")) return undefined;
  const why = notFigure(t);
  if (why) return why;
  if (UNIT_DIGIT.test(t)) {
    const unit = /\p{L}{1,3}[23]$/u.exec(t)?.[0] ?? "";
    return `a unit with a digit ("${unit}"): count-up counts every number, the unit's too ("${unit.slice(0, -1)}0"); write it with ² or ³`;
  }
  const code = CODE.exec(t)?.[0];
  if (code) return `a code or a name ("${code}"): its digits aren't a quantity`;
  const numbers = t.match(NUMBERS) ?? [];
  if (numbers.length > 1) {
    return `every number in it counts up at once (${numbers.join(" and ")}), so mid-count it reads as other numbers`;
  }
  if (NAMED_NUMBER.test(t)) return `a label ("${t}"): its number names it, not a quantity`;
  if (RANK.test(t)) return `a rank ("${t}"), not a quantity: it would count up from "#0"`;
  if (STEP_NUMBER.test(t)) return `a lone digit ("${t}") reads as a step's number, not a figure`;
  if (HYPHENATED.test(t)) {
    return `a number joined to its word ("${t}"): it describes something, it isn't a quantity`;
  }
  const lead = LED_BY_WORDS.exec(t)?.[1];
  if (lead) {
    return `words before the number ("${lead}"): a figure counts up when it leads its text; set "${lead}" in a text of its own`;
  }
  if (style !== undefined && HEADING_STYLES.has(style) && LED_BY_NUMBER.test(t)) {
    return 'a heading led by a number: it would read "0 …" while it counts';
  }
  const after = WORDS_AFTER.exec(t)?.[1];
  if (after) {
    return /\s/.test(after)
      ? `words after the figure ("${after}") make it a phrase: a figure is a number with a symbol or a short unit, and in the display style one word may follow it; set the words in a text of their own`
      : `a word after the figure ("${after}"): only the display style lets one follow it; use that style, or set "${after}" in a text of its own`;
  }
  return "not one figure: only one number with a symbol or a short unit counts up (in the display style, one word may follow it)";
}

const textStyle = (node: ElementNode): string | undefined => {
  const style = node.props.style;
  return typeof style === "string" && style.startsWith("$text.") ? style.slice(6) : undefined;
};

const textOf = (node: ElementNode): string => {
  try {
    return toPlainText(node.props.content as never).trim();
  } catch {
    return "";
  }
};

/** A text layer reading as a figure in its own style (the display style takes any word). */
const isFigureText = (node: Node): boolean =>
  node.kind === "element" &&
  node.type === "text" &&
  isFigure(textOf(node), textStyle(node) === "display");

/** A text set large that reads as a figure: what counts up (a `number`, or a drawing's). */
const isLargeFigure = (node: Node): boolean =>
  isFigureText(node) &&
  LARGE.has(textStyle(node as ElementNode) ?? "body") &&
  textOf(node as ElementNode).length <= 16;

const isLine = (node: Node): node is ElementNode => node.kind === "element" && node.type === "line";
const isText = (node: Node): node is ElementNode => node.kind === "element" && node.type === "text";

/** A layer's size in stage pixels, where the slide says it (unknown for `hug`). */
interface Box {
  width?: number;
  height?: number;
  /**
   * Both sizes are known exactly: numbers, `fill` as a free layer of a frame whose size is
   * exact (it fills it), or `fill` across a stack whose own size is exact (its content box).
   * Otherwise they're the most the layer can get.
   */
  exact: boolean;
  exactWidth: boolean;
  exactHeight: boolean;
}

/** A layer's estimated size (D0): its box where known, else estimated from what it holds. */
interface Extent {
  width: number;
  height: number;
  /** A text's ink starts this far into its box (centered or right-aligned text). */
  dx?: number;
}

/** Glyphs average about this share of the font size wide (a deterministic estimate, D0). */
const GLYPH_WIDTH = 0.55;

/**
 * A token's value, or undefined: a partial theme (a test's, a deck mid-migration) misses
 * whole groups, and an estimate must never throw.
 */
function tokenValue(theme: Theme, ref: unknown): unknown {
  if (typeof ref !== "string") return undefined;
  try {
    return resolveToken(theme, ref);
  } catch {
    return undefined;
  }
}

/** A space in pixels: a number, or a `$space` token. */
function pixels(theme: Theme, value: unknown): number {
  if (typeof value === "number") return value;
  const token = tokenValue(theme, value);
  return typeof token === "number" ? token : 0;
}

/** A frame's padding in pixels on each side; tokens read from the theme. */
function paddingEdges(
  frame: FrameNode,
  theme: Theme,
): { top: number; right: number; bottom: number; left: number } {
  const px = (v: unknown) => pixels(theme, v);
  const p = (frame.layout as { padding?: unknown }).padding;
  if (p === undefined) return { top: 0, right: 0, bottom: 0, left: 0 };
  if (typeof p !== "object" || p === null) {
    const all = px(p);
    return { top: all, right: all, bottom: all, left: all };
  }
  const o = p as Record<string, unknown>;
  if ("x" in o || "y" in o) {
    return { top: px(o.y), right: px(o.x), bottom: px(o.y), left: px(o.x) };
  }
  return { top: px(o.top), right: px(o.right), bottom: px(o.bottom), left: px(o.left) };
}

/** A frame's padding in pixels, each axis both sides together. */
function paddingOf(frame: FrameNode, theme: Theme): { x: number; y: number } {
  const p = paddingEdges(frame, theme);
  return { x: p.left + p.right, y: p.top + p.bottom };
}

/** A grid's column width: its width less padding and gaps, over its columns. */
function gridColumn(frame: FrameNode, width: number | undefined, theme: Theme) {
  if (width === undefined || frame.layout.mode !== "grid") return undefined;
  const columns = Math.max(1, frame.layout.columns);
  const gaps = gapOf(frame, theme) * (columns - 1);
  return Math.max(0, width - paddingOf(frame, theme).x - gaps) / columns;
}

/** A stack's gap in pixels. */
function gapOf(frame: FrameNode, theme: Theme): number {
  return pixels(theme, (frame.layout as { gap?: unknown }).gap);
}

/** A text's font size and line height, from its own overrides, else its theme style. */
function fontOf(node: ElementNode, theme: Theme): { size: number; lineHeight: number } {
  const style = tokenValue(theme, node.props.style ?? "$text.body") as
    | { size?: number; lineHeight?: number }
    | undefined;
  const size = typeof node.props.fontSize === "number" ? node.props.fontSize : (style?.size ?? 32);
  const lineHeight =
    typeof node.props.lineHeight === "number" ? node.props.lineHeight : (style?.lineHeight ?? 1.3);
  return { size, lineHeight };
}

/**
 * Every layer's size, with `fill` resolved against its frame (the root fills the stage).
 * **Why:** `fill` used to count as big everywhere, so a rect filling a small group (a
 * lighthouse's tower) read as the slide's backdrop and stayed still while the stripes on it
 * animated in.
 *
 * A free layer's `fill` is its frame's size, exactly (padding only spaces the flow). Across a
 * stack, `fill` is the frame's size less its padding, exactly when the frame's is (D0: a
 * full-width trace in a column is as wide as the column). Along a stack, `fill` shares what
 * fixed-size siblings, gaps and padding leave among the `fill` siblings; `hug` siblings
 * aren't known here, so that's an upper bound (`exact: false`). In a grid it's unknown (the
 * tracks decide). An upper bound is fine for "too small to be a backdrop" (an inner frame's
 * free layers); being the slide's visual or its hero needs an exact size, so a `fill` shape
 * along a row stays an accent.
 */
function layerBoxes(slide: Slide, stage: Deck["stage"], theme: Theme): Map<string, Box> {
  const boxes = new Map<string, Box>();
  const fixed = (size: unknown) => (typeof size === "number" ? size : undefined);
  // A text with no width fills its frame, as the renderer draws it (its default size).
  const sizing = (node: Node, axis: "width" | "height") =>
    node[axis] ?? (axis === "width" && isText(node) ? "fill" : undefined);
  // What a stack's fixed-size flow children leave, shared among its `fill` ones: once per
  // frame (a long row of fill children stays linear).
  const shares = new Map<string, number | undefined>();
  const visit = (node: Node, frame: FrameNode, parent: Box) => {
    let width = fixed(node.width);
    let height = fixed(node.height);
    // Each axis is exact when it's a number, or a fill the frame's size decides exactly.
    let exactWidth = width !== undefined;
    let exactHeight = height !== undefined;
    const layout = frame.layout;
    const w = sizing(node, "width");
    const h = sizing(node, "height");
    if (isFreeLayer(node, layout)) {
      // A free fill takes the frame less its inset from the anchored edge, as the renderer
      // draws it: its offset from a start or end edge, twice its offset when centered.
      const rest = (size: number | undefined, at: number | undefined, anchored: unknown) =>
        size === undefined
          ? undefined
          : Math.max(0, size - (anchored === "center" ? 2 * Math.abs(at ?? 0) : (at ?? 0)));
      if (w === "fill") {
        width = rest(parent.width, node.position?.x, node.anchor?.x);
        exactWidth = parent.exactWidth;
      }
      if (h === "fill") {
        height = rest(parent.height, node.position?.y, node.anchor?.y);
        exactHeight = parent.exactHeight;
      }
    } else if (layout.mode === "stack") {
      const row = (layout.direction ?? "column") === "row";
      const main = row ? "width" : "height";
      const pad = paddingOf(frame, theme);
      const inner = (size: number | undefined, padding: number) =>
        size === undefined ? undefined : Math.max(0, size - padding);
      const share = () => {
        if (!shares.has(frame.id)) {
          const flow = frame.children.filter((c) => !c.hidden && !isFreeLayer(c, layout));
          const taken = flow.reduce((sum, c) => sum + (fixed(c[main]) ?? 0), 0);
          const fills = flow.filter((c) => sizing(c, main) === "fill").length;
          const gaps = gapOf(frame, theme) * Math.max(0, flow.length - 1);
          const room = inner(parent[main], row ? pad.x : pad.y);
          shares.set(
            frame.id,
            room === undefined ? undefined : Math.max(0, room - taken - gaps) / Math.max(1, fills),
          );
        }
        return shares.get(frame.id);
      };
      // Along the stack, a fill's share is exact when every flow sibling's size there is a
      // number or a fill too (no hugging sibling to take an unknown part) and nothing wraps.
      const sharesExactly = () =>
        !layout.wrap &&
        frame.children
          .filter((c) => !c.hidden && !isFreeLayer(c, layout))
          .every((c) => typeof c[main] === "number" || sizing(c, main) === "fill");
      // Across it, a frame with no size there stretches to the room (CSS's default `align:
      // stretch`): a row of cards in a column is as wide as the column.
      const stretches = (axis: "width" | "height") =>
        (layout.align ?? "stretch") === "stretch" &&
        node.kind === "frame" &&
        node[axis] === undefined;
      if (w === "fill" || (!row && stretches("width"))) {
        width = row ? share() : inner(parent.width, pad.x);
        exactWidth = width !== undefined && parent.exactWidth && (!row || sharesExactly());
      }
      if (h === "fill" || (row && stretches("height"))) {
        height = row ? inner(parent.height, pad.y) : share();
        exactHeight = height !== undefined && parent.exactHeight && (row || sharesExactly());
      }
    } else if (layout.mode === "grid" && w === "fill") {
      // Equal columns: a cell is the frame's width less padding and gaps, shared.
      width = gridColumn(frame, parent.width, theme);
    }
    const exact = exactWidth && exactHeight && width !== undefined && height !== undefined;
    const box: Box = { width, height, exact, exactWidth, exactHeight };
    boxes.set(node.id, box);
    if (node.kind === "frame") for (const child of node.children) visit(child, node, box);
  };
  const stageBox: Box = {
    width: stage.width,
    height: stage.height,
    exact: true,
    exactWidth: true,
    exactHeight: true,
  };
  boxes.set(slide.root.id, stageBox);
  for (const child of slide.root.children) visit(child, slide.root, stageBox);
  return boxes;
}

/**
 * Every layer's estimated size (D0): its box where the slide says it, else what it holds.
 * A text wraps its characters (about `GLYPH_WIDTH` of its font size each) at its width; a
 * stack adds up its children, gaps and padding; a free-form frame reaches its farthest
 * child. Core has no fonts, so it's an estimate, the same on every machine; it's used for
 * nearness (D4) and growth (D6), never for roles. One walk, children first.
 */
function layerExtents(
  slide: Slide,
  stage: Deck["stage"],
  theme: Theme,
  boxes: Map<string, Box>,
): Map<string, Extent> {
  const extents = new Map<string, Extent>();
  const visit = (node: Node, room: number): Extent => {
    const box = boxes.get(node.id) ?? NO_BOX;
    let extent: Extent;
    if (node.kind === "element" && node.type === "text") {
      const { size, lineHeight } = fontOf(node, theme);
      const paragraphs = textOf(node).split("\n");
      const natural = Math.max(0, ...paragraphs.map((p) => p.length)) * size * GLYPH_WIDTH;
      // It wraps at its box's width; its ink is its longest line, where its alignment puts it.
      const wrap = box.width ?? Math.min(natural, room);
      const lines = paragraphs.reduce(
        (n, p) => n + Math.max(1, Math.ceil((p.length * size * GLYPH_WIDTH) / Math.max(1, wrap))),
        0,
      );
      const ink = Math.min(wrap, natural);
      const align = node.props.align;
      extent = {
        width: ink,
        height: box.height ?? lines * size * lineHeight,
        dx: align === "center" ? (wrap - ink) / 2 : align === "right" ? wrap - ink : 0,
      };
    } else if (node.kind === "frame") {
      const pad = paddingOf(node, theme);
      const inside = gridColumn(node, box.width ?? room, theme) ?? (box.width ?? room) - pad.x;
      const kids = node.children
        .filter((c) => !c.hidden)
        .map((c) => [c, visit(c, Math.max(0, inside))] as const);
      const flow = kids.filter(([c]) => !isFreeLayer(c, node.layout));
      const row = node.layout.mode === "stack" && (node.layout.direction ?? "column") === "row";
      const gaps = gapOf(node, theme) * Math.max(0, flow.length - 1);
      const sum = (axis: "width" | "height") => flow.reduce((s, [, e]) => s + e[axis], 0);
      const most = (axis: "width" | "height") => Math.max(0, ...flow.map(([, e]) => e[axis]));
      const reach = (axis: "width" | "height", at: "x" | "y") =>
        Math.max(
          0,
          ...kids
            .filter(([c]) => isFreeLayer(c, node.layout))
            .map(([c, e]) => (c.position?.[at] ?? 0) + e[axis]),
        );
      // A grid's cells line up in rows of its columns.
      const grid = node.layout.mode === "grid" ? node.layout.columns : 0;
      const rows = grid > 0 ? Math.ceil(flow.length / grid) : 0;
      const gridAlong = (axis: "width" | "height") =>
        axis === "width"
          ? most(axis) * Math.min(grid, flow.length) + gapOf(node, theme) * (grid - 1)
          : most(axis) * rows + gapOf(node, theme) * Math.max(0, rows - 1);
      const along = (axis: "width" | "height") =>
        node.layout.mode === "stack" && (axis === "width") === row
          ? sum(axis) + gaps
          : grid > 0
            ? gridAlong(axis)
            : most(axis);
      extent = {
        width: box.width ?? Math.max(along("width") + pad.x, reach("width", "x")),
        height: box.height ?? Math.max(along("height") + pad.y, reach("height", "y")),
      };
    } else {
      extent = { width: box.width ?? 0, height: box.height ?? 0 };
    }
    extents.set(node.id, extent);
    return extent;
  };
  visit(slide.root, stage.width);
  return extents;
}

/**
 * Where every layer's box sits on the stage (D0, D6): an estimate, from the sizes above, of
 * what the renderer's layout does. A free layer sits at its position from the edges its
 * anchor names; a stack lines its flow up along its direction from its padding, spread by
 * `justify` and placed across by `align` (a stretched or hugging child at the start); a grid
 * fills its equal columns row by row. Used to judge where a growing layer reaches (D6),
 * never for roles. One walk, parents first.
 */
function layerPlaces(
  slide: Slide,
  stage: Deck["stage"],
  theme: Theme,
  boxes: Map<string, Box>,
  extents: Map<string, Extent>,
): Map<string, Rect> {
  const places = new Map<string, Rect>();
  const sizeOf = (node: Node) => {
    const box = boxes.get(node.id);
    const extent = extents.get(node.id) ?? NO_EXTENT;
    return { width: box?.width ?? extent.width, height: box?.height ?? extent.height };
  };
  const visit = (frame: FrameNode, at: Rect) => {
    places.set(frame.id, at);
    const layout = frame.layout;
    const shown = shownOf(frame);
    const pad = paddingEdges(frame, theme);
    const inner = {
      x: at.x + pad.left,
      y: at.y + pad.top,
      width: Math.max(0, at.width - pad.left - pad.right),
      height: Math.max(0, at.height - pad.top - pad.bottom),
    };
    const put = (node: Node, rect: Rect) => {
      if (node.kind === "frame") visit(node, rect);
      else places.set(node.id, rect);
    };
    const flow: Node[] = [];
    for (const child of shown) {
      if (!isFreeLayer(child, layout)) {
        flow.push(child);
        continue;
      }
      const size = sizeOf(child);
      const start = startPosition(
        { x: child.position?.x ?? 0, y: child.position?.y ?? 0 },
        child.anchor,
        { w: size.width, h: size.height },
        { w: at.width, h: at.height },
      );
      put(child, { x: at.x + start.x, y: at.y + start.y, ...size });
    }
    // A flow child's size across its room: a number as given; `fill` the room; a frame with
    // no size there the room when the frame stretches (CSS's default); anything else no
    // wider than the room (its words wrap, flex items shrink).
    const across = (
      child: Node,
      axis: "width" | "height",
      size: number,
      room: number,
      stretch: boolean,
    ) => {
      const given = child[axis] ?? (axis === "width" && isText(child) ? "fill" : undefined);
      if (typeof given === "number") return given;
      if (given === "fill" || (stretch && given === undefined && child.kind === "frame")) {
        return room;
      }
      return Math.min(size, room);
    };
    // A flow child's sizing along a stack (a text with no width fills a column's width).
    const mainSizing = (child: Node, axis: "width" | "height") =>
      child[axis] ?? (axis === "width" && isText(child) ? "fill" : undefined);
    // Where a child of `size` sits in `room` (from `from`) by an alignment.
    const align = (how: string | undefined, from: number, room: number, size: number) =>
      how === "center" ? from + (room - size) / 2 : how === "end" ? from + room - size : from;
    if (layout.mode === "stack" && layout.wrap) {
      // Where a wrapping row breaks depends on sizes only estimated here: its children's
      // places stay unknown (judged as if centered: by size alone, D6), never guessed.
    } else if (layout.mode === "stack") {
      const row = (layout.direction ?? "column") === "row";
      const [main, cross] = row ? (["width", "height"] as const) : (["height", "width"] as const);
      const [mx, cx] = row ? (["x", "y"] as const) : (["y", "x"] as const);
      const sizes = flow.map(sizeOf);
      const gap = gapOf(frame, theme);
      // Along the stack, `fill` children share what the others (as estimated) and the gaps
      // leave, as flex does: a fill row under a hugging title takes the rest, not the room.
      const fills = flow.filter((c) => mainSizing(c, main) === "fill");
      if (fills.length > 0) {
        const others = flow.reduce(
          (sum, c, i) => sum + (mainSizing(c, main) === "fill" ? 0 : (sizes[i]?.[main] ?? 0)),
          0,
        );
        const left = Math.max(0, inner[main] - others - gap * Math.max(0, flow.length - 1));
        flow.forEach((c, i) => {
          const size = sizes[i];
          if (size && mainSizing(c, main) === "fill") size[main] = left / fills.length;
        });
      }
      const total = sizes.reduce((s, z) => s + z[main], 0) + gap * Math.max(0, flow.length - 1);
      const free = Math.max(0, inner[main] - total);
      const n = flow.length;
      const justify = layout.justify ?? "start";
      const spread =
        justify === "space-between"
          ? [0, n > 1 ? free / (n - 1) : 0]
          : justify === "space-around"
            ? [free / n / 2, free / n]
            : justify === "space-evenly"
              ? [free / (n + 1), free / (n + 1)]
              : [justify === "center" ? free / 2 : justify === "end" ? free : 0, 0];
      let cursor = inner[mx] + (spread[0] ?? 0);
      const how = layout.align ?? "stretch";
      flow.forEach((child, i) => {
        const size = { ...(sizes[i] ?? { width: 0, height: 0 }) };
        size[cross] = across(child, cross, size[cross], inner[cross], how === "stretch");
        const rect = { x: 0, y: 0, ...size };
        rect[mx] = cursor;
        rect[cx] = align(how, inner[cx], inner[cross], size[cross]);
        put(child, rect);
        cursor += size[main] + gap + (spread[1] ?? 0);
      });
    } else if (layout.mode === "grid") {
      const columns = Math.max(1, layout.columns);
      const column = gridColumn(frame, at.width, theme) ?? 0;
      const gap = gapOf(frame, theme);
      const rowGap = pixels(theme, layout.rowGap ?? layout.gap);
      let y = inner.y;
      for (let first = 0; first < flow.length; first += columns) {
        const cells = flow.slice(first, first + columns);
        const sizes = cells.map(sizeOf);
        const height = Math.max(0, ...sizes.map((z) => z.height));
        cells.forEach((child, i) => {
          const own = sizes[i] ?? { width: 0, height: 0 };
          const justify = layout.justify ?? "stretch";
          const how = layout.align ?? "stretch";
          const size = {
            width: across(child, "width", own.width, column, justify === "stretch"),
            height: across(child, "height", own.height, height, how === "stretch"),
          };
          put(child, {
            x: align(justify, inner.x + i * (column + gap), column, size.width),
            y: align(how, y, height, size.height),
            ...size,
          });
        });
        y += height + rowGap;
      }
    }
  };
  visit(slide.root, { x: 0, y: 0, width: stage.width, height: stage.height });
  return places;
}

/**
 * Each layer's frame, by ID: one walk, so lookups up the tree stay cheap on big slides. A
 * corrupt document may repeat an ID (a rect "d" inside a frame "d"): the first in reading
 * order wins and the root's own ID is never a child's, so walking up from any ID always
 * reaches the root (each step lands on a frame earlier in the walk) instead of looping.
 */
function parentMap(root: FrameNode): Map<string, FrameNode> {
  const parents = new Map<string, FrameNode>();
  const visit = (frame: FrameNode) => {
    for (const child of frame.children) {
      if (child.id !== root.id && !parents.has(child.id)) parents.set(child.id, frame);
      if (child.kind === "frame") visit(child);
    }
  };
  visit(root);
  return parents;
}

/** A free layer that covers at least half the stage both ways: it sets the scene. */
function isBackdrop(node: Node, parent: FrameNode, box: Box, stage: Deck["stage"]): boolean {
  if (!isFreeLayer(node, parent.layout)) return false;
  return (box.width ?? 0) >= stage.width / 2 && (box.height ?? 0) >= stage.height / 2;
}

/** A paint that shows: not transparent, "none" or at alpha 0 (`/0`, `#rrggbb00`). */
function shows(paint: unknown): boolean {
  if (paint === undefined || paint === null || paint === "none" || paint === "transparent") {
    return false;
  }
  if (typeof paint !== "string") return true; // a gradient, a token object
  return !/\/0+$/.test(paint) && !/^#(?:[0-9a-f]{3}0|[0-9a-f]{6}00)$/i.test(paint);
}

/**
 * A frame's look (D7): a fill, stroke or shadow that shows. A transparent fill, a stroke of
 * width 0 or an invisible color draw nothing, so they don't make a card.
 */
const hasLook = (frame: FrameNode): boolean => {
  const style = frame.style;
  if (!style) return false;
  const stroke = style.stroke as { width?: unknown; color?: unknown } | undefined;
  return (
    shows(style.fill) ||
    (stroke !== undefined && Number(stroke.width ?? 1) > 0 && shows(stroke.color ?? "#000")) ||
    style.shadow !== undefined
  );
};

/** Children alike enough to be a list: all text, all cards, all images… */
const kindOf = (node: Node): string =>
  node.kind === "frame" ? (hasLook(node) ? "card" : "frame") : node.type;

const shownOf = (frame: FrameNode): Node[] => frame.children.filter((c) => !c.hidden);

/** Laid out freely: an absolute frame, or one whose every child is a free layer. */
const freeForm = (frame: FrameNode, shown: readonly Node[] = shownOf(frame)): boolean =>
  frame.layout.mode === "absolute" || shown.every((c) => isFreeLayer(c, frame.layout));

/** Small text styles that label rather than say: kickers, captions on drawings. */
const LABELS = new Set(["caption", "small", "overline", "label", "eyebrow"]);
/** Styles a subtitle under a title is set in. */
const SUBTITLES = new Set(["h2", "h3", "lead"]);
/** Short enough, in a subtitle style, to mark a part on a drawing ("1969", "Step 1"). */
const MARK = 8;
/** Short enough to be a label on a shape, not something to read. */
const SHORT_LABEL = 24;

/**
 * A label (D1): a label style, a symbol in any style ("+", "→"), or a short text that isn't a
 * heading. Inside a group, a figure is one too ("72%" on a ring chart): it counts up as one
 * of the drawing's parts; so is a word or two in a subtitle style holding a number ("1969"
 * over a dot, "Step 1"). An h2 of words ("Overview") is a heading, never a part, even short:
 * it enters before the drawing under it.
 */
function isLabel(node: ElementNode, inGroup: boolean): boolean {
  const style = textStyle(node) ?? "body";
  const text = textOf(node);
  if (LABELS.has(style) || isSymbol(text)) return true;
  if (inGroup && text.length <= 16 && isFigureText(node)) return true;
  // On a drawing, a word or two in a subtitle style marks a part: "1969" over a dot.
  if (
    inGroup &&
    SUBTITLES.has(style) &&
    text.length <= MARK &&
    !/\s\S+\s/.test(text) &&
    (style !== "h2" || /\p{N}/u.test(text))
  ) {
    return true;
  }
  return !HEADINGS.has(style) && style !== "h2" && text.length <= SHORT_LABEL;
}

/** Splits text into what a reader sees as characters (an emoji with its modifiers is one). */
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * A symbol: at most two characters as seen (grapheme clusters: "👩‍💻" and "❤️" are one each)
 * and no letter or digit ("+", "→", "=", "×", "🚀"). Whatever its style, it's a label (D3):
 * never a heading, and the slide's title only when nothing else can be (a hero slide of one
 * big "?" and a lead). A big "+" between two boxes joins them; it doesn't head the slide.
 */
const isSymbol = (text: string): boolean => {
  const trimmed = text.trim();
  if (trimmed.length === 0 || /[\p{L}\p{N}]/u.test(trimmed)) return false;
  let count = 0;
  for (const _ of graphemes.segment(trimmed)) if (++count > 2) return false;
  return true;
};

/** Words that join two things rather than name one ("vs", "or"). */
const JOINING_WORD = /^(?:vs\.?|v\.|or|and|then)$/i;

/**
 * A text that joins the two layers either side of it (D3, D4): a symbol ("→", "+") or a
 * joining word ("vs"). Between two siblings in a stack, it's their connector.
 */
const joinsSiblings = (node: Node): boolean =>
  isText(node) && (isSymbol(textOf(node)) || JOINING_WORD.test(textOf(node).trim()));

/** Drawn, not text: what a drawing needs two of. */
const isDrawn = (node: Node): boolean => node.kind === "frame" || !isText(node);

/**
 * A callout group (D3, D4): a frame with no look whose only drawn parts are lines, with
 * their labels ("Heat in" over its arrow), laid out any way (free, or an arrow over its
 * label in a column). It points at something, like a line does, so it waits for what its
 * lines touch.
 */
function isCallout(frame: FrameNode): boolean {
  const shown = shownOf(frame);
  return (
    !hasLook(frame) &&
    shown.length > 0 &&
    shown.some(isLine) &&
    shown.every((c) => isLine(c) || (isText(c) && isLabel(c, true)))
  );
}

/** What joins parts: a line, or a callout group (D3, D4). */
const joins = (node: Node): boolean => isLine(node) || (node.kind === "frame" && isCallout(node));

/**
 * Reads a slide's parts and drawings (D1, D2), memoized per frame: whether a frame is a
 * group of parts is asked at every level of a deep drawing.
 */
function partReader(onShape: (text: Node) => boolean = () => false) {
  const groups = new Map<string, boolean>();
  /** A group of parts (D1): free-form, no look, every shown child a part. */
  const isGroup = (frame: FrameNode): boolean => {
    let known = groups.get(frame.id);
    if (known === undefined) {
      const shown = shownOf(frame);
      // A frame with a look is a card, unless what's on it is drawn, with at most captions
      // in a label style (a framed picture: a pixel-art block on its tile).
      const framed = shown.every((c) => !isText(c) || LABELS.has(textStyle(c) ?? "body"));
      known =
        (!hasLook(frame) || framed) &&
        shown.length > 0 &&
        freeForm(frame, shown) &&
        shown.every((c) => isPart(c, true));
      groups.set(frame.id, known);
    }
    return known;
  };
  /** A part (D1). Loose on a canvas (`inGroup` false), images and big figures aren't. */
  const isPart = (node: Node, inGroup: boolean): boolean => {
    if (node.kind === "frame") return isGroup(node);
    if (isGraphic(node)) return true;
    if (node.type === "image") return inGroup;
    if (node.type !== "text") return false;
    // A name in h2/h3 set on a box ("API", "Plan" on a diagram's box) labels that box.
    const style = textStyle(node) ?? "body";
    const named = (style === "h2" || style === "h3") && textOf(node).length <= SHORT_LABEL;
    return isLabel(node, inGroup) || (named && onShape(node));
  };
  /** A drawing with a frame of its own (D2). */
  const isDrawing = (frame: FrameNode, shown: readonly Node[]): boolean =>
    shown.length >= 2 && !hasLook(frame) && isGroup(frame) && shown.filter(isDrawn).length >= 2;
  return { isPart, isDrawing, isGroup };
}

/**
 * An icon (D10): a free-form frame with no look holding only vectors, at least two: what an
 * SVG import makes of a multi-layer file. It's one picture, so it enters whole.
 */
function isIcon(frame: FrameNode, shown: readonly Node[]): boolean {
  return (
    shown.length >= 2 &&
    !hasLook(frame) &&
    freeForm(frame, shown) &&
    shown.every((c) => c.kind === "element" && c.type === "vector")
  );
}

/** Most layers an icon has (D10); more is an illustration, a drawing. */
const ICON_LAYERS = 8;
/** Biggest an icon is, both ways, as a share of the stage's height (D10). */
const ICON_SIZE = 0.6;

/**
 * Longest description under a box that rides with it (D4): a line or two, set under a card
 * or shape (an org chart's "Dams, reservoirs, wells and the rights to the water").
 */
const NOTE = 100;

/** Longest caption that still rides with its picture (D10), in characters. */
const CAPTION = 48;

/**
 * An outline: a shape or vector drawn by its stroke alone (no fill). Like a line, it fades
 * (D3): grown from small, a stroke reads as a hairline.
 */
function outline(node: Node): boolean {
  if (node.kind !== "element" || (node.type !== "shape" && node.type !== "vector")) return false;
  const fill = node.props.fill;
  const clear =
    fill === "transparent" || fill === "none" || (typeof fill === "string" && /\/0+$/.test(fill));
  const stroke = node.props.stroke as { width?: unknown } | undefined;
  return clear && Number(stroke?.width ?? 0) > 0;
}

/** Lines, outlines and callout groups (an arrow with its label) fade in (D3). */
const fades = (node: Node): boolean =>
  isLine(node) || outline(node) || (node.kind === "frame" && isCallout(node));

/**
 * A badge: a label on its shape (a star with "22%" and a caption, a numbered circle, a
 * chevron step). At most two shapes and three texts, and no lines. It enters whole.
 */
function isBadge(frame: FrameNode, shown: readonly Node[]): boolean {
  if (!freeForm(frame, shown)) return false;
  const graphics = shown.filter(isGraphic);
  const texts = shown.filter(isText).length;
  return (
    !graphics.some(isLine) &&
    graphics.length > 0 &&
    graphics.length <= 2 &&
    texts > 0 &&
    texts <= 3 &&
    graphics.length + texts === shown.length
  );
}

/** Columns this close (stage pixels, by their middles) read as one. */
const FLOW_COLUMN = 40;
/** Share of its frame's width past which a graphic spans it: scenery, not a column. */
const SPANNING = 0.6;
/** How far (stage pixels) a line's end may stop short of the layer it touches. */
const CONNECTOR_REACH = 80;
/** Layers this much farther than the nearest from a line's end still count as at it. */
const END_SLACK = 24;

/**
 * A free-form canvas's layers in the order a diagram reads: row by row (`rowBands`, when its
 * drawn layers fall into rows apart), then left to right by their middles, then top to
 * bottom, so a box, its label and the arrow after it come in together rather than every
 * box, then every arrow, then every label (layer order is paint order, not flow). A text
 * far from every drawn layer (`loneTexts`) names none of them: above everything else it
 * comes first (a heading over cards), below everything last (a summary, a footnote);
 * otherwise it reads where it starts, by its left edge (a note at the top left of a
 * staircase, first).
 * Other frames keep their order: a stack already reads in it. A stack whose every layer is
 * free is a canvas too: its positions are real.
 *
 * A graphic spanning the canvas (an altitude curve under a timeline, an axis) isn't a
 * column: by its middle it landed between two milestones. Drawn behind the rest, it's the
 * ground the row is built on and comes first; drawn over them, it's the finishing stroke
 * and comes last.
 */
function flowOrder(
  frame: FrameNode,
  shown: readonly Node[],
  isWide: (node: Node) => boolean = () => false,
  extentOf?: (node: Node) => Extent,
): Node[] {
  if (!freeForm(frame, shown)) return [...shown];
  const middle = (n: Node) =>
    (n.position?.x ?? 0) + (typeof n.width === "number" ? n.width / 2 : 0);
  const paint = paintIndex(frame);
  const wide = shown.filter(isWide);
  const isWideNode = new Set(wide);
  const rest = shown.filter((n) => !isWideNode.has(n));
  const alone = extentOf ? loneTexts(rest, extentOf) : new Set<Node>();
  const column = (n: Node) =>
    Math.round((alone.has(n) ? (n.position?.x ?? 0) : middle(n)) / FLOW_COLUMN);
  const firstRest = rest.reduce((m, n) => Math.min(m, paint(n)), Number.POSITIVE_INFINITY);
  const back = extentOf ? behindRest(wide, rest, paint, extentOf) : undefined;
  const behind = (n: Node) => back?.has(n) ?? paint(n) < firstRest;
  const byColumn = (a: Node, b: Node) =>
    column(a) - column(b) || (a.position?.y ?? 0) - (b.position?.y ?? 0) || paint(a) - paint(b);
  const band = extentOf
    ? rowBands(rest, extentOf, () => new Set(markersOn(frame, extentOf).keys()))
    : undefined;
  const ring = extentOf && !band ? ringOrder(rest, extentOf) : undefined;
  const zone = extentOf ? textStrata(rest, alone, extentOf) : new Map<Node, number>();
  const flow = [...rest].sort(
    (a, b) =>
      (zone.get(a) ?? 0) - (zone.get(b) ?? 0) ||
      (band ? (band.get(a) ?? 0) - (band.get(b) ?? 0) : 0) ||
      (ring ? (ring.get(a) ?? 0) - (ring.get(b) ?? 0) : 0) ||
      byColumn(a, b),
  );
  return [...wide.filter(behind), ...flow, ...wide.filter((n) => !behind(n))];
}

/**
 * Texts that stand between rows (D3): a lone text, or one that isn't a label (a heading, a
 * sentence), whose middle is level with no drawn layer (no box, shape or image beside it;
 * lines aside). It reads where it stands, top to bottom: a heading over a row of cards
 * before the row, whatever the gap; a sentence between two rows of cards between them; a
 * footnote last. By middles, so an estimated second line reaching the row doesn't matter;
 * standing texts side by side share their place, left first.
 * Each layer's stratum: a standing text after the layers above it and before those below;
 * the rest keep their rows and columns inside a stratum.
 */
function textStrata(
  nodes: readonly Node[],
  alone: ReadonlySet<Node>,
  extentOf: (node: Node) => Extent,
): Map<Node, number> {
  const strata = new Map<Node, number>();
  const middleOf = (n: Node) => {
    const r = inkRect(n, extentOf(n));
    return r.y + r.height / 2;
  };
  const spanOf = (n: Node) => {
    const r = inkRect(n, extentOf(n));
    return { top: r.y, bottom: r.y + r.height };
  };
  const drawn = nodes
    .filter((n) => isDrawn(n) && !isLine(n) && !joins(n))
    .map((n) => inkRect(n, extentOf(n)));
  if (drawn.length === 0) return strata;
  const standing = nodes
    .filter((n) => isText(n) && (alone.has(n) || !isLabel(n, true)))
    .map((n) => ({ n, middle: middleOf(n), ...spanOf(n) }))
    .filter(({ middle }) => !drawn.some((q) => q.y <= middle && middle <= q.y + q.height));
  if (standing.length === 0) return strata;
  const own = new Set(standing.map(({ n }) => n));
  const above = (middle: number) => standing.filter((t) => t.middle < middle).length;
  for (const n of nodes) {
    if (!own.has(n)) strata.set(n, 2 * above(middleOf(n)));
  }
  // Standing texts side by side (a sentence and a source note on one line, captions under a
  // row of cards) share a stratum: one is above another only when it ends before the other
  // starts.
  for (const { n, top } of standing) {
    strata.set(n, 2 * standing.filter((t) => t.bottom <= top).length + 1);
  }
  return strata;
}

/**
 * Texts farther than `CONNECTOR_REACH` from every drawn layer (D3): notes that name no part.
 * Linear: the drawn layers near a text come from a spatial index.
 */
function loneTexts(nodes: readonly Node[], extentOf: (node: Node) => Extent): Set<Node> {
  const drawn = spatialIndex<Rect>(NEAR_CELL, CONNECTOR_REACH);
  for (const n of nodes)
    if (isDrawn(n) && !joins(n)) drawn.add(inkRect(n, extentOf(n)), inkRect(n, extentOf(n)));
  const alone = new Set<Node>();
  for (const n of nodes) {
    if (!isText(n)) continue;
    const r = inkRect(n, extentOf(n));
    // Too big to look around cheaply (past 8×8 cells): not a note.
    if ((r.width / NEAR_CELL + 2) * (r.height / NEAR_CELL + 2) > 64) continue;
    let near = false;
    for (const q of drawn.around(r)) {
      if (gapBetween(r, q) <= CONNECTOR_REACH) {
        near = true;
        break;
      }
    }
    if (!near) alone.add(n);
  }
  return alone;
}

/** Fewest steps a staircase has (D3): two offset boxes are two rows. */
const STAIR_STEPS = 3;

/** A line's tip this far (stage pixels) outside a layer starts or ends beyond it. */
const PAST = 8;

/** Whether `p` lies more than `PAST` outside `r` (squared: no square root per check). */
const beyond = (p: { x: number; y: number }, r: Rect) => {
  const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.width));
  const dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.height));
  return dx * dx + dy * dy > PAST * PAST;
};

/** Whether the segment from `a` to `b` crosses `r` (Liang-Barsky clipping). */
function crosses(a: { x: number; y: number }, b: { x: number; y: number }, r: Rect): boolean {
  let [t0, t1] = [0, 1];
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const sides: [number, number][] = [
    [-dx, a.x - r.x],
    [dx, r.x + r.width - a.x],
    [-dy, a.y - r.y],
    [dy, r.y + r.height - a.y],
  ];
  for (const [p, q] of sides) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

/**
 * The layers a free line passes through (D3, D5): it crosses them and both its tips lie
 * beyond them (a timeline's dots on its spine, stations on a route). They're on the line,
 * not at its ends: markers, which read with the line and move with it.
 */
function onALine(nodes: readonly Node[], extentOf: (node: Node) => Extent): Map<Node, Node> {
  const on = new Map<Node, Node>();
  const lines = nodes.filter(isLine);
  if (lines.length === 0) return on;
  // Linear: the layers near a line come from a spatial index, sampled along it a cell at a
  // time (a line longer than 64 cells, far past any stage, is no one's spine).
  const index = spatialIndex<{ node: Node; rect: Rect }>(NEAR_CELL, 0);
  for (const n of nodes) {
    if (isLine(n) || isText(n) || joins(n)) continue;
    index.add(inkRect(n, extentOf(n)), { node: n, rect: inkRect(n, extentOf(n)) });
  }
  for (const line of lines) {
    const [a, b] = lineTips(line as ElementNode, inkRect(line, extentOf(line)));
    if (!a || !b) continue;
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / NEAR_CELL);
    if (!Number.isFinite(steps) || steps > 64) continue;
    const seen = new Set<readonly unknown[]>();
    for (let i = 0; i <= steps; i++) {
      const t = steps === 0 ? 0 : i / steps;
      const cell = index.at({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
      if (seen.has(cell)) continue;
      seen.add(cell);
      for (const { node, rect } of cell) {
        if (on.has(node) || !beyond(a, rect) || !beyond(b, rect)) continue;
        if (crosses(a, b, rect)) on.set(node, line);
      }
    }
  }
  return on;
}

/**
 * `onALine` over a frame's free layers, read once per frame and reading: the frame's own
 * estimated extent (an object of that reading's sizes, D0) tells one reading from another.
 */
const passesRead = new WeakMap<FrameNode, { reading: Extent; on: Map<Node, Node> }>();
function linePasses(frame: FrameNode, extentOf: (node: Node) => Extent): Map<Node, Node> {
  const reading = extentOf(frame);
  const known = passesRead.get(frame);
  if (known && known.reading === reading && reading !== NO_EXTENT) return known.on;
  const on = onALine(
    shownOf(frame).filter((n) => isFreeLayer(n, frame.layout)),
    extentOf,
  );
  passesRead.set(frame, { reading, on });
  return on;
}

/** How far `p` is from the segment `a`–`b`. */
function toSegment(
  p: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number },
) {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const length = dx * dx + dy * dy;
  const t =
    length === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * A timeline's marker is at most this big (stage pixels): a dot, a tick or a numbered circle
 * ("1" in a 56 px disc), not a card or an icon tile.
 */
const MARKER_MAX = 64;

/**
 * A timeline's markers (D3): on a line with three or more, the layers it passes through
 * that are dots or ticks: a shape or vector (not a frame, image or text) at most
 * `MARKER_MAX` px either way and a third of the gap to its neighbour on the line. The line
 * only has to cross its box (a 12 px dot 5 px off the line, a dot hanging from it by its
 * top). Bars a gridline or an axis crosses, icons over a decorative line, cards on a route
 * aren't markers. Marker → line.
 */
function markersOn(frame: FrameNode, extentOf: (node: Node) => Extent): Map<Node, Node> {
  const byLine = new Map<Node, Node[]>();
  for (const [n, line] of linePasses(frame, extentOf)) {
    if (n.kind !== "element" || (n.type !== "shape" && n.type !== "vector")) continue;
    const r = inkRect(n, extentOf(n));
    if (Math.max(r.width, r.height) > MARKER_MAX) continue;
    byLine.set(line, [...(byLine.get(line) ?? []), n]);
  }
  const markers = new Map<Node, Node>();
  for (const [line, found] of byLine) {
    if (found.length < TIMELINE_EVENTS) continue;
    const [a, b] = lineTips(line as ElementNode, inkRect(line, extentOf(line)));
    const across = !a || !b || Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    const at = (n: Node) => {
      const r = inkRect(n, extentOf(n));
      return across ? r.x + r.width / 2 : r.y + r.height / 2;
    };
    const sorted = [...found].sort((p, q) => at(p) - at(q));
    const spaced = sorted.filter((n, i) => {
      const r = inkRect(n, extentOf(n));
      const gaps = [sorted[i - 1], sorted[i + 1]]
        .filter((m): m is Node => m !== undefined)
        .map((m) => Math.abs(at(m) - at(n)));
      return gaps.every((g) => Math.max(r.width, r.height) <= g / 3);
    });
    if (spaced.length < TIMELINE_EVENTS) continue;
    for (const n of spaced) markers.set(n, line);
  }
  return markers;
}

/** Where a layer is along a line (its middle) and how much of it it covers (D3). */
function alongLine(line: Node, n: Node, extentOf: (node: Node) => Extent) {
  const [a, b] = lineTips(line as ElementNode, inkRect(line, extentOf(line)));
  const across = !a || !b || Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
  const r = inkRect(n, extentOf(n));
  return across
    ? { mid: r.x + r.width / 2, size: r.width }
    : { mid: r.y + r.height / 2, size: r.height };
}

/** A timeline's widest gap between neighbouring markers along its line: one event's room. */
function timelineSpacing(frame: FrameNode, line: Node, extentOf: (node: Node) => Extent): number {
  const at = [...markersOn(frame, extentOf)]
    .filter(([, l]) => l === line)
    .map(([m]) => alongLine(line, m, extentOf).mid)
    .sort((a, b) => a - b);
  return at.slice(1).reduce((m, x, i) => Math.max(m, x - (at[i] ?? x)), 0);
}

/**
 * A timeline's events (D3), when three or more markers sit on one line (`markersOn`): each
 * marker with the layers nearest it along the line by their middle or leading edge (its
 * year, its caption, its card), in
 * drawing order; what spans half the line or more (the spine, a panel) is the ground, first.
 */
function timelineEvents(
  frame: FrameNode,
  items: readonly Node[],
  extentOf: (node: Node) => Extent,
): Node[][] | undefined {
  const mine = new Set(items);
  const on = new Map(
    [...markersOn(frame, extentOf)].filter(([n, line]) => mine.has(n) && mine.has(line)),
  );
  const count = new Map<Node, number>();
  for (const line of on.values()) count.set(line, (count.get(line) ?? 0) + 1);
  const [spine, most] = [...count].reduce<[Node | undefined, number]>(
    (best, [line, n]) => (n > best[1] ? [line, n] : best),
    [undefined, 0],
  );
  if (!spine || most < TIMELINE_EVENTS) return undefined;
  const along = (n: Node) => alongLine(spine, n, extentOf);
  const length = along(spine).size;
  const markers = items.filter((n) => on.get(n) === spine);
  const ground: Node[] = [];
  const events = new Map<Node, Node[]>(markers.map((m) => [m, []]));
  for (const n of items) {
    const at = along(n);
    if (n === spine || at.size >= length / 2) {
      ground.push(n);
      continue;
    }
    // By its middle or its leading edge (its top, its left), whichever is nearer a marker:
    // a two-line caption set below and right of its dot starts by it, though its middle
    // is nearer the next one.
    const lead = at.mid - at.size / 2;
    const away = (m: Node) => {
      const mid = along(m).mid;
      return Math.min(Math.abs(mid - at.mid), Math.abs(mid - lead));
    };
    let nearest = markers[0];
    for (const m of markers) if (away(m) < away(nearest ?? m)) nearest = m;
    if (nearest) events.get(nearest)?.push(n);
  }
  // In each event the marker first, then outward from the line: a year by the dot before
  // the caption farther off (in drawing order where they're as far); a label on a card in
  // it right after its card.
  const [a, b] = lineTips(spine as ElementNode, inkRect(spine, extentOf(spine)));
  const paint = paintIndex(frame);
  for (const [marker, list] of events) {
    const rank = new Map(list.map((n, i) => [n, i]));
    const fromLine = (n: Node) => {
      const r = inkRect(n, extentOf(n));
      return a && b ? toSegment({ x: r.x + r.width / 2, y: r.y + r.height / 2 }, a, b) : 0;
    };
    const host = (n: Node) => {
      const r = inkRect(n, extentOf(n));
      const mid = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      return list.find(
        (h) =>
          h !== n &&
          !isText(h) &&
          paint(h) < paint(n) &&
          distanceTo(mid, inkRect(h, extentOf(h))) === 0,
      );
    };
    const off = (n: Node): number => {
      const on = isText(n) ? host(n) : undefined;
      return on ? fromLine(on) + 0.5 : fromLine(n);
    };
    list.sort(
      (x, y) =>
        Number(y === marker) - Number(x === marker) ||
        off(x) - off(y) ||
        (rank.get(x) ?? 0) - (rank.get(y) ?? 0),
    );
  }
  return [ground, ...events.values()];
}

/** Parts on a ring at most this far off its mean radius (share of it) read round it. */
const RING_SPREAD = 0.2;

/**
 * A ring (D3): four or more drawn layers whose middles lie on a circle round their centre
 * (each within `RING_SPREAD` of the mean radius, no gap between neighbours over twice an
 * even share of the turn), none holding the centre. A cycle reads clockwise from the top,
 * not by columns (left node, top, bottom, right). Texts and other layers go with the
 * nearest part by angle; anything near the centre (a hub label) comes first. Only when the
 * canvas has no rows: a 2×2 grid's corners lie on a circle too.
 */
function ringOrder(
  nodes: readonly Node[],
  extentOf: (node: Node) => Extent,
): Map<Node, number> | undefined {
  const centreOf = (n: Node) => {
    const r = inkRect(n, extentOf(n));
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, r };
  };
  const parts = nodes.filter((n) => !isText(n) && !joins(n)).map((n) => ({ n, ...centreOf(n) }));
  if (parts.length < 4) return undefined;
  const cx = parts.reduce((s, p) => s + p.x, 0) / parts.length;
  const cy = parts.reduce((s, p) => s + p.y, 0) / parts.length;
  const radii = parts.map((p) => Math.hypot(p.x - cx, p.y - cy));
  const mean = radii.reduce((s, r) => s + r, 0) / radii.length;
  if (mean === 0 || radii.some((r) => Math.abs(r - mean) > RING_SPREAD * mean)) return undefined;
  if (parts.some((p) => distanceTo({ x: cx, y: cy }, p.r) === 0)) return undefined;
  // A grid's corners lie on a circle too: parts each sharing their middle's x with another
  // and their y with another are a grid, read as rows (a Z), never round.
  const aligned = (a: number, b: number) => Math.abs(a - b) <= FLOW_COLUMN / 2;
  const grid = parts.every(
    (p) =>
      parts.some((q) => q !== p && aligned(q.x, p.x)) &&
      parts.some((q) => q !== p && aligned(q.y, p.y)),
  );
  if (grid) return undefined;
  // Clockwise from the top: 0 at 12 o'clock, growing to the right (y grows down).
  const angle = (x: number, y: number) => {
    const a = Math.atan2(x - cx, cy - y);
    return a < 0 ? a + 2 * Math.PI : a;
  };
  const angles = parts.map((p) => angle(p.x, p.y)).sort((a, b) => a - b);
  const even = (2 * Math.PI) / parts.length;
  for (let i = 0; i < angles.length; i++) {
    const next = i + 1 < angles.length ? (angles[i + 1] ?? 0) : (angles[0] ?? 0) + 2 * Math.PI;
    if (next - (angles[i] ?? 0) > 2 * even) return undefined;
  }
  // Start at the part nearest 12 o'clock (a tad left of it still counts as the top).
  const turn = (a: number) => (a + even / 2) % (2 * Math.PI);
  const rank = new Map<Node, number>();
  for (const n of nodes) {
    const c = centreOf(n);
    const far = Math.hypot(c.x - cx, c.y - cy);
    rank.set(n, far < mean / 2 ? -1 : turn(angle(c.x, c.y)));
  }
  return rank;
}

/** Markers on one line that make a drawing a timeline, built event by event (D3). */
const TIMELINE_EVENTS = 3;

/**
 * Rows this far apart (stage pixels, edge to edge) read one after the other (D3): cards 24
 * px apart are two rows. Nearer, they're one object's stacked parts (a lighthouse's roof
 * 6 px over its lamp), read by columns.
 */
const ROW_GAP = 16;

/**
 * The rows a canvas's layers fall into (D3), when they fall into two or more: the bands its
 * drawn layers (not its texts, lines or callout groups) make top to bottom, each at least
 * `ROW_GAP` below the one above, no layer reaching across a gap, and each sharing a column
 * with the next (parallel rows). One part a band is a row too (an org chart's root, a
 * banner over cards, a button under them, a bar of a chart), unless every band holds one
 * part and they climb or fall as a staircase: each further along x than the one before
 * (always the same way), overlapping it by less than half. Texts, lines and callout
 * groups belong to the row their middle is in, else the nearest (a note under a box goes
 * with the box's row). Markers on a line (a timeline's dots on its spine) aren't a row:
 * they're the line's. Undefined when there's one band: the canvas reads by columns only.
 * **Why rows first:** a two-row diagram read by columns interleaved its rows ("Natural
 * infection" in the second row came between "Dendritic cell" and "T cell" in the first).
 */
function rowBands(
  nodes: readonly Node[],
  extentOf: (node: Node) => Extent,
  markersOf: () => ReadonlySet<Node> = () => new Set(),
): Map<Node, number> | undefined {
  const span = (n: Node) => {
    const top = n.position?.y ?? 0;
    const left = n.position?.x ?? 0;
    const { width, height } = extentOf(n);
    return { top, bottom: top + height, left, right: left + width };
  };
  type Former = { n: Node; top: number; bottom: number; left: number; right: number };
  const bandsOf = (formers: Former[]) => {
    const bands: { top: number; bottom: number; parts: Former[] }[] = [];
    for (const f of formers) {
      const last = bands.at(-1);
      if (last && f.top < last.bottom + ROW_GAP) {
        last.bottom = Math.max(last.bottom, f.bottom);
        last.parts.push(f);
      } else bands.push({ top: f.top, bottom: f.bottom, parts: [f] });
    }
    return bands;
  };
  const drawn = nodes
    .filter((n) => !isText(n) && !joins(n))
    .map((n) => ({ n, ...span(n) }))
    .sort((a, b) => a.top - b.top);
  // Markers only take bands away: with one band, there are no rows to look for.
  if (bandsOf(drawn).length < 2) return undefined;
  const markers = markersOf();
  const bands = bandsOf(drawn.filter((f) => !markers.has(f.n)));
  if (bands.length < 2) return undefined;
  // A staircase reads left to right: three or more steps, one part a band, each step's left
  // AND right edges shifted the same way along x, however much they overlap. Left-aligned
  // bars (lefts shared) or a centred funnel (lefts and rights moving apart) aren't stairs:
  // they're rows; so are two steps (a card top right over one bottom left reads top first).
  if (bands.length >= STAIR_STEPS && bands.every((b) => b.parts.length === 1)) {
    const steps = bands.map((b) => b.parts[0] as Former);
    const moves = (edge: (f: Former) => number) =>
      steps.slice(1).map((f, i) => edge(f) - edge(steps[i] as Former));
    const [lefts, rights] = [moves((f) => f.left), moves((f) => f.right)];
    const step = FLOW_COLUMN / 2;
    const climbs = [...lefts, ...rights].every((d) => d >= step);
    const falls = [...lefts, ...rights].every((d) => d <= -step);
    if (climbs || falls) return undefined;
  }
  // Rows are parallel: each row has a part above or below one of the next's (an alternating
  // timeline's cards above and below never share a column: it reads left to right).
  const stacked = (a: Former, b: Former) => a.left < b.right && b.left < a.right;
  for (let i = 1; i < bands.length; i++) {
    const up = bands[i - 1]?.parts ?? [];
    if (!(bands[i]?.parts ?? []).some((b) => up.some((a) => stacked(a, b)))) return undefined;
  }
  const rowOf = new Map<Node, number>();
  for (const n of nodes) {
    const { top, bottom } = span(n);
    const mid = (top + bottom) / 2;
    let best = 0;
    let gap = Number.POSITIVE_INFINITY;
    bands.forEach((b, i) => {
      const d = mid < b.top ? b.top - mid : mid > b.bottom ? mid - b.bottom : 0;
      if (d < gap) {
        gap = d;
        best = i;
      }
    });
    rowOf.set(n, best);
  }
  return rowOf;
}

/**
 * The ground of a free-form frame (D3): free graphics or images painted behind at least two
 * other drawn layers whose middles they hold, and bigger than them (a tank behind its layers
 * of water and sand, a panel behind a diagram). A shape holding only its label isn't one:
 * the label follows it anyway. Linear: candidates come from a spatial index.
 */
function groundsOf(
  frame: FrameNode,
  shown: readonly Node[],
  extentOf: (node: Node) => Extent,
): Set<Node> {
  const grounds = new Set<Node>();
  if (!freeForm(frame, shown)) return grounds;
  const paint = paintIndex(frame);
  const free = shown.filter((n) => isFreeLayer(n, frame.layout));
  const candidates = spatialIndex<{ node: Node; rect: Rect; area: number; paint: number }>(
    NEAR_CELL,
    0,
  );
  for (const n of free) {
    if (isText(n) || isLine(n) || n.kind === "frame") continue;
    const r = inkRect(n, extentOf(n));
    candidates.add(r, { node: n, rect: r, area: r.width * r.height, paint: paint(n) });
  }
  const held = new Map<Node, number>();
  for (const n of free) {
    if (isText(n) || isLine(n)) continue;
    const r = inkRect(n, extentOf(n));
    const middle = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    const area = r.width * r.height;
    for (const c of candidates.at(middle)) {
      if (c.node === n || c.paint > paint(n) || c.area <= area) continue;
      if (distanceTo(middle, c.rect) > 0) continue;
      const count = (held.get(c.node) ?? 0) + 1;
      held.set(c.node, count);
      if (count >= 2) grounds.add(c.node);
    }
  }
  return grounds;
}

/** A frame's children by paint order (index), in constant time per lookup. */
function paintIndex(frame: FrameNode): (node: Node) => number {
  const index = new Map(frame.children.map((c, i) => [c, i]));
  return (node) => index.get(node) ?? -1;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * At most this many layers are weighed in one cell (2 × `CONNECTOR_REACH` square): far
 * more than any slide puts there (a pile of a thousand layers on one spot stays linear),
 * so the nearest is never dropped on a real slide (70 dots beside a box and its label).
 */
const NEAR_CAP = 512;
/** The spatial index's cell: small enough that a cell holds what's near, not the slide. */
const NEAR_CELL = 2 * CONNECTOR_REACH;

/**
 * Rects in a grid of square cells, for "what's near this point" in constant time: each
 * entry sits in every cell its rect (grown by `margin`) overlaps, and a cell keeps at most
 * `NEAR_CAP` entries (the first painted), so thousands of layers piled on one spot cost
 * thousands of lookups of at most 512, not millions.
 */
function spatialIndex<T>(cell: number, margin: number) {
  const cells = new Map<string, T[]>();
  const key = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  return {
    add(rect: Rect, item: T) {
      if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return;
      const [x0, y0] = [Math.floor((rect.x - margin) / cell), Math.floor((rect.y - margin) / cell)];
      const [x1, y1] = [
        Math.floor((rect.x + rect.width + margin) / cell),
        Math.floor((rect.y + rect.height + margin) / cell),
      ];
      // A rect bigger than the stage many times over is no one's end: skip what can't matter.
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4096) return;
      for (let cx = x0; cx <= x1; cx++) {
        for (let cy = y0; cy <= y1; cy++) {
          const k = `${cx},${cy}`;
          const list = cells.get(k);
          if (!list) cells.set(k, [item]);
          else if (list.length < NEAR_CAP) list.push(item);
        }
      }
    },
    at(point: { x: number; y: number }): readonly T[] {
      return cells.get(key(point.x, point.y)) ?? [];
    },
    /** Every entry in the cells `rect` overlaps (an entry may come more than once). */
    *around(rect: Rect): Iterable<T> {
      const [x0, y0] = [Math.floor(rect.x / cell), Math.floor(rect.y / cell)];
      const [x1, y1] = [
        Math.floor((rect.x + rect.width) / cell),
        Math.floor((rect.y + rect.height) / cell),
      ];
      if (![x0, y0, x1, y1].every(Number.isFinite) || (x1 - x0 + 1) * (y1 - y0 + 1) > 64) return;
      for (let cx = x0; cx <= x1; cx++) {
        for (let cy = y0; cy <= y1; cy++) yield* cells.get(`${cx},${cy}`) ?? [];
      }
    },
  };
}

/** Where a free layer draws in its frame: its position and estimated size (D0). */
const inkRect = (node: Node, { width, height, dx = 0 }: Extent): Rect => ({
  x: (node.position?.x ?? 0) + dx,
  y: node.position?.y ?? 0,
  width,
  height,
});

const distanceTo = (p: { x: number; y: number }, r: Rect) =>
  Math.hypot(
    Math.max(r.x - p.x, 0, p.x - (r.x + r.width)),
    Math.max(r.y - p.y, 0, p.y - (r.y + r.height)),
  );

/** What one end of a line touches: the label there, and the part there (D3, D4). */
interface LineEnd {
  text?: Node;
  solid?: Node;
  /** How far the end stops from the label (stage pixels). */
  textGap?: number;
  /** How far the end stops from the part. */
  solidGap?: number;
}

/** Every layer a line's ends touch, labels first, each once. */
const endLayers = (ends: readonly LineEnd[]): Node[] => {
  const found: Node[] = [];
  for (const end of ends) {
    for (const n of [end.text, end.solid]) if (n && !found.includes(n)) found.push(n);
  }
  return found;
};

/** A line's two ends (`from`, `to`) in its frame: its box, offset by `dx`, `dy`. */
function lineTips(line: ElementNode, box: Rect, dx = 0, dy = 0): { x: number; y: number }[] {
  const point = (value: unknown, fallback: { x: number; y: number }) => {
    const p = (value ?? {}) as { x?: unknown; y?: unknown };
    return {
      x: dx + box.x + (typeof p.x === "number" ? p.x : fallback.x) * box.width,
      y: dy + box.y + (typeof p.y === "number" ? p.y : fallback.y) * box.height,
    };
  };
  return [point(line.props.from, { x: 0, y: 0.5 }), point(line.props.to, { x: 1, y: 0.5 })];
}

/** Whether a line draws a head at its start or end (`start`/`end` other than "none"). */
const headAt = (line: ElementNode, end: "start" | "end") => {
  const head = line.props[end];
  return typeof head === "string" && head !== "none";
};

/**
 * A diagram reads along its arrows (D3): what an arrow leaves comes before what it points
 * at, whatever their rows (three sources fanning into one target: the sources, then the
 * target; one source fanning out: the source first). An arrow is a free line with a head at
 * one end only and a part at each. Otherwise the flow order stands: in place, `order` is
 * re-sorted only where an arrow points back (the earliest layer free to go goes next; a loop
 * of arrows is broken at its earliest layer).
 */
function alongArrows(order: Node[], ends: ReadonlyMap<Node, LineEnd[]>): void {
  const after = new Map<Node, Node[]>();
  const waits = new Map<Node, number>();
  for (const [line, [from, to]] of ends) {
    if (!isLine(line)) continue;
    const [start, end] = [headAt(line, "start"), headAt(line, "end")];
    if (start === end || !from?.solid || !to?.solid || from.solid === to.solid) continue;
    const [tail, head] = end ? [from.solid, to.solid] : [to.solid, from.solid];
    const list = after.get(tail);
    if (list) list.push(head);
    else after.set(tail, [head]);
    waits.set(head, (waits.get(head) ?? 0) + 1);
  }
  if (waits.size === 0) return;
  // Kahn's sort by flow place: a heap of the layers free to go (nothing pointing at them
  // still to come), earliest first. Linear-ish: n log n.
  const heap: number[] = [];
  const push = (i: number) => {
    heap.push(i);
    for (let k = heap.length - 1; k > 0; ) {
      const up = (k - 1) >> 1;
      if ((heap[up] as number) <= (heap[k] as number)) break;
      [heap[up], heap[k]] = [heap[k] as number, heap[up] as number];
      k = up;
    }
  };
  const pop = (): number => {
    const top = heap[0] as number;
    const last = heap.pop() as number;
    if (heap.length > 0) {
      heap[0] = last;
      for (let k = 0; ; ) {
        const [l, r] = [2 * k + 1, 2 * k + 2];
        let m = k;
        if (l < heap.length && (heap[l] as number) < (heap[m] as number)) m = l;
        if (r < heap.length && (heap[r] as number) < (heap[m] as number)) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k] as number, heap[m] as number];
        k = m;
      }
    }
    return top;
  };
  const rank = new Map(order.map((n, i) => [n, i]));
  const done = new Set<number>();
  order.forEach((n, i) => {
    if (!waits.get(n)) push(i);
  });
  const sorted: Node[] = [];
  let loop = 0; // where to look for a loop's earliest layer
  while (sorted.length < order.length) {
    let i: number;
    if (heap.length > 0) i = pop();
    else {
      // A loop of arrows: its earliest layer goes first.
      while (done.has(loop)) loop++;
      i = loop;
    }
    if (done.has(i)) continue;
    done.add(i);
    const go = order[i] as Node;
    sorted.push(go);
    for (const head of after.get(go) ?? []) {
      const n = (waits.get(head) ?? 1) - 1;
      waits.set(head, n);
      const at = rank.get(head);
      if (n === 0 && at !== undefined && !done.has(at)) push(at);
    }
  }
  order.splice(0, order.length, ...sorted);
}

/**
 * Lines joined to lines (D4): a tree's root line down to its bus, the stubs hanging from the
 * bus. A tip within `PAST` of another free line (end to end, or at a T) is on that line, not
 * at whatever part is near it. Each line of such a network waits for the parts its own other
 * tip touches; a line touching none itself (the bus) hangs from the network's first part in
 * `order` (the root). So the root's line and the bus come right after the root, each stub
 * right after its child. A tip inside a part (arrows fanning out of one box, spokes from a
 * hub's middle) is at that part, wherever other lines meet there: a network is only a tip on
 * a line with no part around it (a T, or lines joined end to end). Only lines with a tip on
 * a line are in the map: line → its ends.
 */
function lineNetworks(
  frame: FrameNode,
  shown: readonly Node[],
  ends: ReadonlyMap<Node, LineEnd[]>,
  extentOf: (node: Node) => Extent,
  order: readonly Node[],
): Map<Node, Node[]> {
  const lines = shown.filter((c) => isLine(c) && isFreeLayer(c, frame.layout)) as ElementNode[];
  const result = new Map<Node, Node[]>();
  if (lines.length < 2) return result;
  const tipsOf = new Map(lines.map((l) => [l, lineTips(l, inkRect(l, extentOf(l)))]));
  const index = spatialIndex<ElementNode>(NEAR_CELL, PAST);
  for (const l of lines) index.add(inkRect(l, extentOf(l)), l);
  // Union-find over lines joined tip to line.
  const root = new Map<Node, Node>(lines.map((l) => [l, l]));
  const find = (n: Node): Node => {
    let r = n;
    while (root.get(r) !== r) r = root.get(r) as Node;
    root.set(n, r);
    return r;
  };
  // The parts a tip can be inside (not lines, texts, a ground or a backdrop: the caller
  // leaves those out).
  const parts = spatialIndex<Rect>(NEAR_CELL, PAST);
  for (const c of shown) {
    if (isLine(c) || isText(c) || joins(c) || !isFreeLayer(c, frame.layout)) continue;
    parts.add(inkRect(c, extentOf(c)), inkRect(c, extentOf(c)));
  }
  const inPart = (tip: { x: number; y: number }) => parts.at(tip).some((r) => !beyond(tip, r));
  const onLine = new Map<Node, [boolean, boolean]>();
  for (const l of lines) {
    const tips = tipsOf.get(l) ?? [];
    const flags = tips.map((tip) => {
      if (inPart(tip)) return false;
      for (const m of index.at(tip)) {
        if (m === l) continue;
        const [a, b] = tipsOf.get(m) ?? [];
        if (a && b && toSegment(tip, a, b) <= PAST) {
          root.set(find(l), find(m));
          return true;
        }
      }
      return false;
    });
    if (flags.some(Boolean)) onLine.set(l, [flags[0] ?? false, flags[1] ?? false]);
  }
  if (onLine.size === 0) return result;
  // Each line's own parts: its ends at the tips that aren't on a line.
  const own = new Map<Node, Node[]>();
  for (const l of lines) {
    const flags = onLine.get(l) ?? [false, false];
    const e = ends.get(l) ?? [];
    own.set(l, endLayers(e.filter((_, i) => !flags[i])));
  }
  const rank = new Map(order.map((n, i) => [n, i]));
  const first = new Map<Node, Node>();
  for (const l of lines) {
    for (const part of own.get(l) ?? []) {
      const net = find(l);
      const known = first.get(net);
      if (!known || (rank.get(part) ?? 0) < (rank.get(known) ?? 0)) first.set(net, part);
    }
  }
  for (const l of lines) {
    const net = find(l);
    const mine = own.get(l) ?? [];
    const lead = first.get(net);
    if (!onLine.has(l) && ![...onLine.keys()].some((m) => find(m) === net)) continue;
    result.set(l, mine.length > 0 ? mine : lead ? [lead] : []);
  }
  return result;
}

/**
 * Where each free line's ends touch (D3, D4), by estimated size (D0): at each end, the
 * nearest label within `CONNECTOR_REACH` and the nearest other layer (the smallest of those
 * about as near: a cog on a wheel, not the wheel's box around it), the topmost on a tie.
 * Both count: an arrow ending at a box with its "yes" beside the head waits for the box
 * too. A callout group ("Heat in" over its arrow) is read like a line: by its lines' ends,
 * never touching itself. Only free layers have real positions, so stack and grid children
 * are never candidates (a stack child's `position` is ignored by layout and read as 0,0,
 * which made a free line pair with a headline it nowhere near). Linear: candidates come from
 * a spatial index, scanned without allocating.
 */
function lineEnds(
  frame: FrameNode,
  shown: readonly Node[],
  extentOf: (node: Node) => Extent,
  placeOf?: (node: Node) => Rect | undefined,
): Map<Node, LineEnd[]> {
  // Read once per frame and reading (choreography and lint both ask), for the whole frame.
  const reading = extentOf(frame);
  const known = endsRead.get(frame);
  const whole = shown.length === shownOf(frame).length && reading !== NO_EXTENT;
  if (whole && known?.reading === reading && known.placed === Boolean(placeOf)) return known.ends;
  const ends = readLineEnds(frame, shown, extentOf, placeOf);
  if (whole) endsRead.set(frame, { reading, placed: Boolean(placeOf), ends });
  return ends;
}
const endsRead = new WeakMap<
  FrameNode,
  { reading: Extent; placed: boolean; ends: Map<Node, LineEnd[]> }
>();
function readLineEnds(
  frame: FrameNode,
  shown: readonly Node[],
  extentOf: (node: Node) => Extent,
  placeOf?: (node: Node) => Rect | undefined,
): Map<Node, LineEnd[]> {
  const ends = new Map<Node, LineEnd[]>();
  const free = shown.filter((c) => isFreeLayer(c, frame.layout));
  const joiners = free.filter(joins);
  if (joiners.length === 0) return ends;
  const rectOf = (node: Node): Rect => inkRect(node, extentOf(node));
  interface Entry {
    node: Node;
    rect: Rect;
    area: number;
    paint: number;
    text: boolean;
  }
  const index = spatialIndex<Entry>(NEAR_CELL, CONNECTOR_REACH);
  const paint = paintIndex(frame);
  for (const node of free) {
    if (isLine(node)) continue;
    const rect = rectOf(node);
    index.add(rect, {
      node,
      rect,
      area: rect.width * rect.height,
      paint: paint(node),
      text: isText(node),
    });
  }
  for (const joiner of joiners) {
    let tips: { x: number; y: number }[];
    if (isLine(joiner)) {
      const box = rectOf(joiner);
      if (box.width === 0 && box.height === 0) continue;
      tips = lineTips(joiner, box);
    } else {
      // A callout group's lines, placed in this frame: the group's position, then theirs
      // (laid out by the group's stack, where it has one: positions there are ignored).
      const group = joiner as FrameNode;
      const lines = shownOf(group).filter(isLine);
      const dx = joiner.position?.x ?? 0;
      const dy = joiner.position?.y ?? 0;
      const at = placeOf?.(group);
      tips = lines.flatMap((l) => {
        const placed = group.layout.mode !== "absolute" ? placeOf?.(l) : undefined;
        if (!at || !placed || isFreeLayer(l, group.layout)) return lineTips(l, rectOf(l), dx, dy);
        const box = { ...placed, x: placed.x - at.x, y: placed.y - at.y };
        return lineTips(l, box, dx, dy);
      });
    }
    const found: LineEnd[] = [];
    for (const at of tips) {
      const near = index.at(at);
      let text: Entry | undefined;
      let textDistance = Number.POSITIVE_INFINITY;
      let nearest = Number.POSITIVE_INFINITY;
      for (const c of near) {
        if (c.node === joiner) continue;
        const d = distanceTo(at, c.rect);
        if (d > CONNECTOR_REACH) continue;
        if (!c.text) nearest = Math.min(nearest, d);
        else if (d < textDistance || (d === textDistance && text && c.paint > text.paint)) {
          [text, textDistance] = [c, d];
        }
      }
      let solid: Entry | undefined;
      for (const c of near) {
        if (c.text || c.node === joiner) continue;
        const d = distanceTo(at, c.rect);
        if (d > CONNECTOR_REACH || d > nearest + END_SLACK) continue;
        if (!solid || c.area < solid.area || (c.area === solid.area && c.paint > solid.paint)) {
          solid = c;
        }
      }
      found.push({
        text: text?.node,
        solid: solid?.node,
        textGap: textDistance,
        solidGap: solid ? distanceTo(at, solid.rect) : undefined,
      });
    }
    if (found.some((e) => e.text || e.solid)) ends.set(joiner, found);
  }
  return ends;
}

/** The gap between two rects' edges (0 when they touch or overlap). */
const gapBetween = (a: Rect, b: Rect) =>
  Math.hypot(
    Math.max(0, b.x - (a.x + a.width), a.x - (b.x + b.width)),
    Math.max(0, b.y - (a.y + a.height), a.y - (b.y + b.height)),
  );

/** A text's whole box (where its words may sit), from its ink and how it's aligned. */
const textBox = (node: Node, extent: Extent): Rect => {
  const dx = extent.dx ?? 0;
  const centered = node.kind === "element" && node.props.align === "center";
  return {
    x: node.position?.x ?? 0,
    y: node.position?.y ?? 0,
    width: extent.width + (centered ? 2 * dx : dx),
    height: extent.height,
  };
};

/**
 * A label between two parts sits about as near each, by its ink (stage pixels, edge to
 * edge): the farther at most twice the nearer, give or take this much ("vs" 15 px from one
 * card and 27 from the other; "+" 35 px from each box). Nearer one than that, it's that
 * one's: a caption 8 px under its box and 24 px over the next, a label 12 px right of its
 * box and 60 px short of the next, a legend's text 10 px from its swatch; touching one and
 * not the other, too.
 */
const BETWEEN_SLACK = 4;

/**
 * The two parts a short label sits between (D3), if it does: its middle lies between them
 * along the axis that separates them (one ends before it, the other starts after), within
 * their span along the other axis and its ink level with each, and its box is within
 * `CONNECTOR_REACH` of each ("vs"
 * between two boxes). Only when it's nobody's own: not on a part (a badge on a tile), about
 * as near each of the two by its ink (`BETWEEN_SLACK`: a caption 8 px under its box is its
 * box's), the nearest part one of them, and no third part nearer than either (a value over
 * a short column sits between its neighbours, but its own column is nearer).
 */
function partsAround(
  label: Node,
  extent: Extent,
  candidates: readonly { node: Node; rect: Rect }[],
): [Node, Node] | undefined {
  const box = textBox(label, extent);
  const ink = inkRect(label, extent);
  const mid = { x: ink.x + ink.width / 2, y: ink.y + ink.height / 2 };
  const near = candidates
    .filter((c) => gapBetween(box, c.rect) <= CONNECTOR_REACH)
    .map((c) => ({ ...c, gap: gapBetween(ink, c.rect) }))
    .sort((a, b) => a.gap - b.gap);
  const nearest = near[0];
  if (!nearest) return undefined;
  if (near.some((c) => distanceTo(mid, c.rect) === 0)) return undefined;
  let best: { pair: [Node, Node]; gap: number } | undefined;
  for (const a of near) {
    for (const b of near) {
      if (a !== nearest && b !== nearest) continue;
      // It faces both: its ink level with each along the other axis (a legend's text by its
      // swatch isn't between the swatch and the bar below and to the right).
      const level = (r: Rect, axis: "x" | "y") =>
        axis === "y"
          ? ink.y < r.y + r.height && r.y < ink.y + ink.height
          : ink.x < r.x + r.width && r.x < ink.x + ink.width;
      const across =
        a.rect.x + a.rect.width <= mid.x &&
        mid.x <= b.rect.x &&
        mid.y >= Math.min(a.rect.y, b.rect.y) &&
        mid.y <= Math.max(a.rect.y + a.rect.height, b.rect.y + b.rect.height) &&
        level(a.rect, "y") &&
        level(b.rect, "y");
      const down =
        a.rect.y + a.rect.height <= mid.y &&
        mid.y <= b.rect.y &&
        mid.x >= Math.min(a.rect.x, b.rect.x) &&
        mid.x <= Math.max(a.rect.x + a.rect.width, b.rect.x + b.rect.width) &&
        level(a.rect, "x") &&
        level(b.rect, "x");
      if (!across && !down) continue;
      const farther = Math.max(a.gap, b.gap);
      if (farther > 2 * Math.min(a.gap, b.gap) + BETWEEN_SLACK) continue;
      if (near.some((c) => c !== a && c !== b && c.gap < farther)) continue;
      const gap = a.gap + b.gap;
      if (!best || gap < best.gap) best = { pair: [a.node, b.node], gap };
    }
  }
  return best?.pair;
}

/**
 * What spans a frame (an axis, a line touching nothing) and is behind the rest (D3): painted
 * before the first layer it overlaps, or before every layer when it overlaps none. An axis
 * painted after a legend but before the bars it runs along comes before the bars.
 */
function behindRest(
  spans: readonly Node[],
  rest: readonly Node[],
  paint: (node: Node) => number,
  extentOf: (node: Node) => Extent,
): Set<Node> {
  const first = rest.reduce((m, n) => Math.min(m, paint(n)), Number.POSITIVE_INFINITY);
  const rects = rest.map((n) => ({ n, r: inkRect(n, extentOf(n)) }));
  const back = new Set<Node>();
  for (const w of spans) {
    const r = inkRect(w, extentOf(w));
    let under = Number.POSITIVE_INFINITY;
    for (const { n, r: q } of rects) {
      const meets =
        r.x <= q.x + q.width &&
        q.x <= r.x + r.width &&
        r.y <= q.y + q.height &&
        q.y <= r.y + r.height;
      if (meets) under = Math.min(under, paint(n));
    }
    if (paint(w) < (under < Number.POSITIVE_INFINITY ? under : first)) back.add(w);
  }
  return back;
}

/**
 * The order a drawing's parts enter in (D3), and its lines (and callout groups) with the
 * parts they join. Flow order; a label right after the part it names; a line or a callout
 * group right after the later of the parts it touches; a line touching nothing, and anything
 * spanning the frame, first when painted behind the rest and last otherwise.
 */
function drawingOrder(
  frame: FrameNode,
  parts: readonly Node[],
  extentOf: (node: Node) => Extent,
  wide: (node: Node) => boolean,
  placeOf?: (node: Node) => Rect | undefined,
): { items: Node[]; links: DrawingLink[] } {
  // A line spanning the frame is an axis, ordered by paint, even when its ends touch parts.
  const ends = new Map(
    [...lineEnds(frame, parts, extentOf, placeOf)].filter(([line]) => !wide(line)),
  );
  // The ground (D3): a part painted behind two or more others, holding them (a tank behind
  // its layers of sand and water). It enters first, whatever its column.
  const grounds = groundsOf(frame, parts, extentOf);
  // A line touching nothing goes with the axes; a callout group touching nothing (a label
  // and its arrow, pointing at no part) keeps its place in the flow.
  const isWide = (n: Node) => !grounds.has(n) && (wide(n) || (isLine(n) && !ends.has(n)));
  const flow = flowOrder(frame, parts, (n) => isWide(n) || grounds.has(n), extentOf);
  const paint = paintIndex(frame);

  // A label follows the part it names (D3), the first of:
  // 1. the part it sits on: the smallest drawn part painted under it holding its middle, the
  //    ground aside (a panel under a whole diagram names nothing);
  // 2. the part a line joins it to (a callout);
  // 3. the nearest part beside it, by the gap between their edges, within
  //    `CONNECTOR_REACH` (a note under its box);
  // 4. the ground it sits on.
  // Else it keeps its place in the flow. **Why sitting first:** a flow arrow passing near
  // "Clean water" made the label follow the water at the arrow's other end, so it showed
  // long before the layer it names. **Why nearest before the ground:** notes beside their
  // boxes on a panel all followed the panel, so they floated on it before their boxes came.
  const rect = (n: Node): Rect => inkRect(n, extentOf(n));
  const hosts = parts.filter((n) => isDrawn(n) && !joins(n) && !isWide(n));
  const isHost = new Set(hosts);
  const hostOf = new Map<Node, Node>();
  interface Host {
    node: Node;
    rect: Rect;
    area: number;
    paint: number;
    ground: boolean;
  }
  const under = spatialIndex<Host>(NEAR_CELL, 0);
  const beside = spatialIndex<Host>(NEAR_CELL, CONNECTOR_REACH);
  for (const host of hosts) {
    if (!isFreeLayer(host, frame.layout)) continue;
    const r = rect(host);
    const entry = {
      node: host,
      rect: r,
      area: r.width * r.height,
      paint: paint(host),
      ground: grounds.has(host),
    };
    under.add(r, entry);
    if (!entry.ground) beside.add(r, entry);
  }
  const labels = flow.filter((n) => isText(n) && isFreeLayer(n, frame.layout));
  const onGround = new Map<Node, Node>();
  /** Labels following a part by their line (rule 2): only that line waits for them. */
  const callouts = new Set<Node>();
  for (const label of labels) {
    const r = rect(label);
    const anchor = { x: r.x + Math.max(1, r.width / 2), y: r.y + Math.max(1, r.height / 2) };
    const below = paint(label);
    let best: Host | undefined;
    let ground: Host | undefined;
    for (const h of under.at(anchor)) {
      if (h.node === label || h.paint > below || distanceTo(anchor, h.rect) > 0) continue;
      if (h.ground) {
        if (!ground || h.area < ground.area) ground = h;
      } else if (!best || h.area < best.area) best = h;
    }
    if (best) hostOf.set(label, best.node);
    else if (ground) onGround.set(label, ground.node);
  }
  for (const [, [a, b]] of ends) {
    for (const [here, there] of [
      [a, b],
      [b, a],
    ] as const) {
      // A callout starts at its label: the end is nearer the label than any part there (an
      // arrow ending at a box with a note above the box isn't a callout from the note).
      const label = here?.text;
      const host = there?.solid;
      const atLabel = (here?.textGap ?? Infinity) <= (here?.solidGap ?? Infinity);
      if (
        label &&
        host &&
        atLabel &&
        !hostOf.has(label) &&
        isHost.has(host) &&
        !grounds.has(host)
      ) {
        hostOf.set(label, host);
        callouts.add(label);
      }
    }
  }
  /** Labels as near two or more parts (rule 3): they wait for every one of them. */
  const between = new Map<Node, Node[]>();
  for (const label of labels) {
    if (hostOf.has(label)) continue;
    const r = rect(label);
    const near: { host: Host; gap: number }[] = [];
    const seen = new Set<Host>();
    // Around its whole box: a short centered label sits between parts farther than its words.
    for (const h of beside.around(textBox(label, extentOf(label)))) {
      if (seen.has(h)) continue;
      seen.add(h);
      near.push({ host: h, gap: gapBetween(r, h.rect) });
    }
    // Nearest first; at the same gap, the smaller part, then the one painted later.
    near.sort((x, y) => x.gap - y.gap || x.host.area - y.host.area || y.host.paint - x.host.paint);
    const best = near[0] && near[0].gap <= CONNECTOR_REACH ? near[0] : undefined;
    const host = best?.host.node ?? onGround.get(label);
    if (host) hostOf.set(label, host);
    // A short label between two parts ("vs" between two boxes) names them both.
    if (isLabel(label as ElementNode, true)) {
      const pair = partsAround(
        label,
        extentOf(label),
        near.map((c) => ({ node: c.host.node, rect: c.host.rect })),
      );
      if (pair) between.set(label, pair);
    }
  }

  const solid = flow.filter((n) => !isWide(n) && !grounds.has(n) && !(joins(n) && ends.has(n)));
  const order: Node[] = [];
  const after = new Map<Node, Node[]>();
  /** Every part a label waits for: its host, or each part it sits between. */
  const namedBy = (label: Node, host: Node): Node[] => between.get(label) ?? [host];
  for (const [label, host] of hostOf) {
    for (const part of namedBy(label, host)) {
      const list = after.get(part);
      if (list) list.push(label);
      else after.set(part, [label]);
    }
  }
  // A host's labels in flow order (the map was filled rule by rule).
  const rank = new Map(flow.map((n, i) => [n, i]));
  for (const list of after.values()) list.sort((x, y) => (rank.get(x) ?? 0) - (rank.get(y) ?? 0));
  const placed = new Set<Node>();
  const place = (n: Node) => {
    if (placed.has(n)) return;
    placed.add(n);
    order.push(n);
    for (const label of after.get(n) ?? []) {
      // A label between parts comes after the last of them.
      const waitsFor = namedBy(label, hostOf.get(label) ?? n);
      if (waitsFor.every((part) => placed.has(part))) place(label);
    }
  };
  // The ground first (in paint order), with the labels on it that name nothing else.
  for (const n of [...grounds].sort((x, y) => paint(x) - paint(y))) place(n);
  const groundEnd = order.length;
  for (const n of solid) if (!hostOf.has(n)) place(n);
  // A label whose part never came (it isn't placed in the flow) keeps its own place last.
  for (const n of solid) place(n);
  // Behind-the-rest and over-the-rest layers around the flow, after the ground.
  const spans = flow.filter(isWide);
  const back = behindRest(spans, solid, paint, extentOf);
  const behind = spans.filter((n) => back.has(n));
  const over = spans.filter((n) => !back.has(n));
  const seq = [...order.slice(0, groundEnd), ...behind, ...order.slice(groundEnd), ...over];
  // Lines and callout groups after the later of their ends (the labels on a part or beside
  // it count as it: an arrow to a shape waits for the name on it and the note beside it; a
  // callout's label only for its own line), in flow order among themselves.
  const position = new Map(seq.map((n, i) => [n, i]));
  for (const [label, host] of hostOf) {
    if (callouts.has(label)) continue;
    const at = position.get(label);
    for (const part of namedBy(label, host)) {
      if (at !== undefined && at > (position.get(part) ?? -1)) position.set(part, at);
    }
  }
  const joined = flow.filter((n) => joins(n) && ends.has(n));
  const slots = new Map<number, Node[]>();
  for (const line of joined) {
    const at = endLayers(ends.get(line) ?? []).reduce(
      (m, e) => Math.max(m, position.get(e) ?? -1),
      -1,
    );
    const list = slots.get(at);
    if (list) list.push(line);
    else slots.set(at, [line]);
  }
  const items: Node[] = [...(slots.get(-1) ?? [])];
  seq.forEach((n, i) => {
    items.push(n, ...(slots.get(i) ?? []));
  });
  const links = [...ends].map(([line, e]) => ({
    line: line.id,
    ends: endLayers(e).map((n) => n.id),
  }));
  return { items, links };
}

/**
 * A slide's units in reading order, each with its role. The footer and hidden layers never
 * animate.
 */
export function choreographyUnits(
  slide: Slide,
  stage: Deck["stage"],
  theme: Theme = DEFAULT_THEME,
): ChoreographyUnit[] {
  return readSlide(slide, stage, theme).units;
}

interface SlideReading {
  units: ChoreographyUnit[];
  /** Units built alike (D9), each with its whole group. */
  alike: Map<ChoreographyUnit, ChoreographyUnit[]>;
  boxes: Map<string, Box>;
  extents: Map<string, Extent>;
  /** Where each layer's box sits on the stage (D0, D6). */
  places: Map<string, Rect>;
  parents: Map<string, FrameNode>;
}

const NO_BOX: Box = { exact: false, exactWidth: false, exactHeight: false };
const NO_EXTENT: Extent = { width: 0, height: 0 };

function readSlide(slide: Slide, stage: Deck["stage"], theme: Theme): SlideReading {
  const units: ChoreographyUnit[] = [];
  const titleId = slideTitle(slide);
  const boxes = layerBoxes(slide, stage, theme);
  const extents = layerExtents(slide, stage, theme, boxes);
  const places = layerPlaces(slide, stage, theme, boxes, extents);
  const parents = parentMap(slide.root);
  const extentOf = (node: Node): Extent => extents.get(node.id) ?? NO_EXTENT;
  /** Drawn free layers by frame, for "which text sits on a shape" (built once a frame). */
  type Shapes = {
    at: (p: { x: number; y: number }) => readonly { rect: Rect; paint: number }[];
    paint: (n: Node) => number;
  };
  const shapesIn = new Map<FrameNode, Shapes>();
  const onShape = (text: Node): boolean => {
    const frame = parents.get(text.id);
    if (!frame || !isFreeLayer(text, frame.layout)) return false;
    let shapes = shapesIn.get(frame);
    if (!shapes) {
      const index = spatialIndex<{ rect: Rect; paint: number }>(NEAR_CELL, 0);
      frame.children.forEach((c, paint) => {
        if (c.hidden || isText(c) || joins(c) || !isFreeLayer(c, frame.layout)) return;
        const rect = inkRect(c, extentOf(c));
        index.add(rect, { rect, paint });
      });
      shapes = { at: (p) => index.at(p), paint: paintIndex(frame) };
      shapesIn.set(frame, shapes);
    }
    const r = inkRect(text, extentOf(text));
    const mid = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    const paint = shapes.paint(text);
    return shapes.at(mid).some((h) => h.paint < paint && distanceTo(mid, h.rect) === 0);
  };
  const parts = partReader(onShape);
  const structure = structureReader();
  const boxOf = (node: Node): Box => boxes.get(node.id) ?? NO_BOX;
  const placeOf = (node: Node): Rect | undefined => places.get(node.id);
  const backdrop = (node: Node, parent: FrameNode) => isBackdrop(node, parent, boxOf(node), stage);
  const sized = (node: Node, min: number) => {
    const { width, height, exact } = boxOf(node);
    return exact && width !== undefined && height !== undefined && Math.min(width, height) >= min;
  };
  /** A connector's end layers, until every unit is known (then they become units). */
  const connectorEnds = new Map<ChoreographyUnit, Node[]>();

  const elementRole = (node: ElementNode, parent: FrameNode): LayerRole => {
    if (backdrop(node, parent)) return "backdrop";
    // A shape or a drawing big enough to look at is the slide's visual (a planet, a logo);
    // small ones (dots, rules, badges, icons) decorate, and so do lines and arrows.
    // A faint one (a glow, a watermark) is atmosphere, not the thing to look at.
    if (node.type === "line") return "accent";
    if (isGraphic(node)) return sized(node, HERO_SHAPE) && !faint(node) ? "visual" : "accent";
    if (node.type !== "text") return "visual";
    const style = textStyle(node) ?? "body";
    const text = textOf(node);
    // A lone digit is a step's number ("1" in a circle), not a figure to count up to.
    if (LARGE.has(style) && text.length <= 16 && isFigure(text, style === "display")) {
      return "number";
    }
    return node.id === titleId ? "title" : "body";
  };

  /** The strongest role inside a frame (a card, or a list's items). */
  const roleInside = (frame: FrameNode): LayerRole => {
    let role: LayerRole = "backdrop";
    const visit = (node: Node, parent: FrameNode) => {
      if (node.hidden) return;
      if (node.kind === "frame") for (const child of node.children) visit(child, node);
      else role = stronger(role, elementRole(node, parent));
    };
    for (const child of frame.children) visit(child, frame);
    return role === "backdrop" ? "accent" : role;
  };

  /** A spanning layer of `frame` (D3): a curve or an axis under a row. */
  /**
   * What spans a frame (D3): a graphic or image 60 % of its width or more (an axis, an
   * altitude curve), but not one of a run of alike shapes (the longest bar of a bar chart:
   * three or more shapes of one kind and height); and a line passing through two or more
   * layers (an axis through a chart's bars, a timeline's spine). It's ordered by paint.
   */
  const spanning = (frame: FrameNode) => {
    const crossing = new Map<Node, number>();
    for (const line of linePasses(frame, extentOf).values()) {
      crossing.set(line, (crossing.get(line) ?? 0) + 1);
    }
    const height = (n: Node) => boxOf(n).height;
    const kind = (n: Node) => (n.kind === "element" ? `${n.type}:${String(n.props.shape)}` : "");
    return (node: Node) => {
      if ((crossing.get(node) ?? 0) >= 2) return true;
      const width = boxOf(node).width;
      const room = boxOf(frame).width ?? stage.width;
      if (
        node.kind !== "element" ||
        !(isGraphic(node) || node.type === "image") ||
        width === undefined ||
        width < room * SPANNING
      ) {
        return false;
      }
      const alike = frame.children.filter(
        (c) =>
          c !== node &&
          kind(c) === kind(node) &&
          height(c) !== undefined &&
          height(c) === height(node),
      );
      return node.type === "line" || alike.length < 2;
    };
  };

  /** A drawing unit (D2): a frame of parts, or a canvas's picture. */
  const drawing = (frame: FrameNode, shown: readonly Node[], picture: boolean) => {
    const { items, links } = drawingOrder(frame, shown, extentOf, spanning(frame), placeOf);
    // The strongest role inside: a group counts as a visual, a big figure as the number. A
    // frame of its own is a visual at least (D127 §13); a picture of small loose shapes is
    // still an accent, unless its parts are named (labelled shapes say something: D130).
    const named = shown.some((n) => isText(n) && !isSymbol(textOf(n)));
    let role: LayerRole = picture && !named ? "accent" : "visual";
    for (const part of shown) {
      if (part.kind === "frame") role = stronger(role, "visual");
      else if (!isText(part)) role = stronger(role, elementRole(part, frame));
    }
    const events = timelineEvents(frame, items, extentOf);
    // A timeline's numbers are dates: they never make it a number (D2).
    for (const { node } of events ? [] : shown.flatMap((p) => [...walkNodes(p)])) {
      if (isLargeFigure(node)) role = stronger(role, "number");
    }
    // A timeline plays event by event under every pacing: its ground, then each marker with
    // its year and caption.
    const unit: ChoreographyUnit = {
      node: frame,
      role,
      items: events ? events.flat() : items,
      drawing: true,
    };
    if (picture) unit.picture = true;
    if (links.length > 0) unit.links = links;
    if (events) unit.events = events;
    units.push(unit);
  };

  /** A line, or a callout group (D3), between two units (D4): it waits for them. */
  const connector = (line: Node, parent: FrameNode, ends: Node[]) => {
    const role = line.kind === "element" ? elementRole(line, parent) : "accent";
    const unit: ChoreographyUnit = { node: line, role };
    units.push(unit);
    connectorEnds.set(unit, ends);
  };

  /**
   * The notes on a canvas (D3, D4): a text that names one unit that isn't text (a card, a
   * shape, an image) beside it, within `CONNECTOR_REACH` and clearly nearer it than any
   * other (the second at least twice as far, give or take `BETWEEN_SLACK`), not reaching
   * under a layer painted over it. It's a label: label-styled (caption, small…) or at most
   * `CAPTION` characters, never a heading or a lead; or a description of at most `NOTE`
   * characters set under a card or shape, within its width. Two or more reading texts
   * (body) beside one unit are its points, not its notes: a photo with three sentences
   * beside it is a photo and three points. A note comes in with its unit, never on a click
   * of its own. Note → its unit.
   */
  const notesOf = (frame: FrameNode, shown: readonly Node[], pictured: ReadonlySet<Node>) => {
    const paint = paintIndex(frame);
    const hosts = spatialIndex<{ node: Node; rect: Rect }>(NEAR_CELL, CONNECTOR_REACH);
    for (const c of shown) {
      if (pictured.has(c) || isText(c) || joins(c) || backdrop(c, frame)) continue;
      if (!isFreeLayer(c, frame.layout)) continue;
      hosts.add(inkRect(c, extentOf(c)), { node: c, rect: inkRect(c, extentOf(c)) });
    }
    const found = new Map<Node, { host: Node; prose: boolean }>();
    for (const c of shown) {
      if (pictured.has(c) || !isText(c) || !isFreeLayer(c, frame.layout)) continue;
      const style = textStyle(c) ?? "body";
      if (HEADINGS.has(style) || style === "h2" || style === "lead" || isBulletText(c)) continue;
      const length = textOf(c).length;
      const ink = inkRect(c, extentOf(c));
      const near = [...new Set(hosts.around(ink))]
        .map((h) => ({ node: h.node, rect: h.rect, gap: gapBetween(ink, h.rect) }))
        .filter((h) => h.gap <= CONNECTOR_REACH)
        .sort((a, b) => a.gap - b.gap);
      // Under a layer painted over it (a wrapped caption reaching the next card): unsure.
      if (near.some((h) => h.gap === 0 && paint(h.node) > paint(c))) continue;
      const [first, second] = near;
      if (!first || (second && second.gap <= 2 * first.gap + BETWEEN_SLACK)) continue;
      const label = isSymbol(textOf(c)) || (LABELS.has(style) ? length <= NOTE : length <= CAPTION);
      const box = first.rect;
      const under =
        length <= NOTE &&
        !(first.node.kind === "element" && first.node.type === "image") &&
        ink.y >= box.y + box.height - PAST &&
        ink.x >= box.x - PAST &&
        ink.x + ink.width <= box.x + box.width + PAST;
      if (label || under) found.set(c, { host: first.node, prose: PROSE.has(style) && !under });
    }
    // Reading texts beside one unit, two or more: its points, not its notes.
    const prose = new Map<Node, number>();
    for (const { host, prose: p } of found.values())
      if (p) prose.set(host, (prose.get(host) ?? 0) + 1);
    const notes = new Map<Node, Node>();
    for (const [c, { host, prose: p }] of found) {
      if (!p || (prose.get(host) ?? 0) < 2) notes.set(c, host);
    }
    return notes;
  };

  /**
   * A free-form canvas that isn't a drawing (D2): its picture, its texts, its connectors. A
   * canvas reads in flow order; the slide's own root keeps its layer order, as it always has.
   */
  const canvas = (frame: FrameNode, shown: readonly Node[]) => {
    // The ground of a canvas (a backdrop panel behind a diagram) comes first (D3).
    const grounds = groundsOf(frame, shown, extentOf);
    const order =
      frame === slide.root
        ? [...shown]
        : [
            ...shown.filter((c) => grounds.has(c)),
            ...flowOrder(
              frame,
              shown,
              (c) => spanning(frame)(c) || grounds.has(c),
              extentOf,
            ).filter((c) => !grounds.has(c)),
          ];
    // A short label between two layers ("vs" between two cards) joins them: it enters
    // right after the later, as a connector does (D3, D4).
    const between = new Map<Node, Node[]>();
    if (frame !== slide.root) {
      const layers = shown
        .filter((c) => isDrawn(c) && !joins(c) && !grounds.has(c) && isFreeLayer(c, frame.layout))
        .map((c) => ({ node: c, rect: inkRect(c, extentOf(c)) }));
      for (const label of shown) {
        if (!isText(label) || !isFreeLayer(label, frame.layout) || !isLabel(label, true)) continue;
        const pair = partsAround(label, extentOf(label), layers);
        if (!pair) continue;
        between.set(label, pair);
        const last = Math.max(...pair.map((n) => order.indexOf(n)));
        const at = order.indexOf(label);
        if (at < last) {
          order.splice(at, 1);
          order.splice(last, 0, label);
        }
      }
    }
    // A timeline (D3): a line with three or more markers (dots on its spine). Its years and
    // captions are its events' whatever their style (a year in h1, a caption sentence), so
    // the whole canvas is one drawing, built event by event; what's as wide as two events
    // or more, short of being the ground, stays a unit of its own (a note under the line).
    if (frame !== slide.root) {
      const spines = new Set(markersOn(frame, extentOf).values());
      const spine = shown.find((c) => spines.has(c));
      if (spine) {
        const event = timelineSpacing(frame, spine, extentOf);
        const inEvent = (c: Node) => {
          const size = alongLine(spine, c, extentOf).size;
          return size < event * 1.5 || size >= alongLine(spine, spine, extentOf).size / 2;
        };
        const timeline = order.filter((c) => !backdrop(c, frame) && (c === spine || inEvent(c)));
        let placed = false;
        for (const child of order) {
          if (timeline.includes(child)) {
            if (!placed) drawing(frame, timeline, true);
            placed = true;
          } else visit(child, frame);
        }
        return;
      }
    }
    const ends = lineEnds(frame, shown, extentOf, placeOf);
    const networks =
      frame === slide.root
        ? new Map<Node, Node[]>()
        : lineNetworks(
            frame,
            shown.filter((c) => !grounds.has(c) && !backdrop(c, frame)),
            ends,
            extentOf,
            order,
          );
    if (frame !== slide.root) alongArrows(order, ends);
    const inPicture = new Set(shown.filter((c) => !backdrop(c, frame) && parts.isPart(c, false)));
    // A line touching anything outside the picture connects units, not parts.
    for (const [line, e] of ends) {
      if (endLayers(e).some((n) => !inPicture.has(n))) inPicture.delete(line);
    }
    const drawn = [...inPicture].filter(isDrawn).length;
    const picture = drawn >= 2 ? order.filter((c) => inPicture.has(c)) : [];
    const pictured = new Set(picture);
    const notes = frame === slide.root ? new Map<Node, Node>() : notesOf(frame, shown, pictured);
    let placed = false;
    for (const child of order) {
      if (pictured.has(child)) {
        if (!placed) drawing(frame, picture, true);
        placed = true;
      } else if (networks.has(child) && (networks.get(child) ?? []).length > 0) {
        connector(child, frame, networks.get(child) ?? []);
      } else if (joins(child) && ends.has(child)) {
        connector(child, frame, endLayers(ends.get(child) ?? []));
      } else if (between.has(child)) {
        connector(child, frame, between.get(child) ?? []);
      } else if (notes.has(child)) {
        // A note beside its unit (a caption under a card) rides that unit's click (D3).
        connector(child, frame, [notes.get(child) as Node]);
      } else {
        visit(child, frame);
      }
    }
  };

  /**
   * A stack's lines between two siblings of the same kind (an arrow in a row of steps), and
   * its texts joining them ("→" or "vs" between two cards).
   */
  const stackLinks = (frame: FrameNode, shown: readonly Node[]) => {
    const links = new Map<Node, Node[]>();
    if (frame.layout.mode !== "stack") return links;
    const link = (n: Node | undefined) => n && (isLine(n) || joinsSiblings(n));
    shown.forEach((child, i) => {
      if (!link(child) || isFreeLayer(child, frame.layout)) return;
      const before = shown[i - 1];
      const after = shown[i + 1];
      if (!before || !after || link(before) || link(after)) return;
      if (isFreeLayer(before, frame.layout) || isFreeLayer(after, frame.layout)) return;
      if (kindOf(before) === kindOf(after) && (!isLine(child) || alongStack(child, frame))) {
        links.set(child, [before, after]);
      }
    });
    return links;
  };

  /** A line running along its stack (an arrow to the next step), not across it (a rule). */
  const alongStack = (line: ElementNode, frame: FrameNode) => {
    const row = frame.layout.mode === "stack" && (frame.layout.direction ?? "column") === "row";
    const point = (value: unknown, fallback: number[]) => {
      const p = (value ?? {}) as { x?: unknown; y?: unknown };
      return [
        typeof p.x === "number" ? p.x : (fallback[0] ?? 0),
        typeof p.y === "number" ? p.y : (fallback[1] ?? 0),
      ];
    };
    const [fx = 0, fy = 0] = point(line.props.from, [0, 0.5]);
    const [tx = 1, ty = 0.5] = point(line.props.to, [1, 0.5]);
    const box = boxOf(line);
    const dx = Math.abs(tx - fx) * (box.width ?? 1);
    const dy = Math.abs(ty - fy) * (box.height ?? 1);
    return row ? dx >= dy : dy >= dx;
  };

  /**
   * A picture and its words (D10): a stack with no look, any direction, of one picture (an
   * image, a graphic that isn't a line, an icon or a drawing) and one to three short texts
   * (`CAPTION` characters at most, no heading but a figure): an icon over its name, a bar
   * chart's row (its label, its bar, its value), a legend's swatch and name, an icon row.
   * They enter as one: the bar never stands without its label. A photo's words are names
   * (a label style or h3, or a figure); a photo with a body sentence or a lead under it is a
   * picture and a point, two units. Beside a drawn picture a short body or lead line counts
   * too ("Open: blood flows through", "Inventory").
   */
  const captioned = (frame: FrameNode, shown: readonly Node[]): boolean => {
    if (frame.layout.mode !== "stack") return false;
    if (shown.length < 2 || shown.length > 4 || shown.some((c) => isFreeLayer(c, frame.layout))) {
      return false;
    }
    const words = shown.filter(isText);
    // Not `(c) => !isText(c)`: TypeScript would read it as "every picture is a frame".
    const pictures = shown.filter((c): boolean => !isText(c));
    const [picture] = pictures;
    if (!picture || pictures.length !== 1 || words.length === 0) return false;
    let drawn: boolean;
    if (picture.kind === "frame") {
      const inner = shownOf(picture);
      if (!(icon(picture, inner) || parts.isDrawing(picture, inner))) return false;
      drawn = true;
    } else if (picture.type === "image") drawn = false;
    else if (isGraphic(picture) && !isLine(picture)) drawn = true;
    else return false;
    return words.every((word) => {
      const style = textStyle(word) ?? "body";
      if (textOf(word).length > CAPTION || isBulletText(word)) return false;
      if (isFigureText(word) && style !== "display") return true;
      if (LABELS.has(style) || style === "h3") return true;
      return drawn && PROSE.has(style);
    });
  };

  /**
   * A section (D7): a frame with a look that is a region of the slide, not a card. It covers
   * half the stage or more both ways, holds the slide's title, or holds two or more cards.
   * It's see-through: what's in it builds as usual, on its panel.
   */
  const section = (frame: FrameNode): boolean => {
    const { width, height } = extentOf(frame);
    if (width >= stage.width / 2 && height >= stage.height / 2) return true;
    let cards = 0;
    for (const { node } of walkNodes(frame)) {
      if (node === frame || node.hidden) continue;
      if (node.id === titleId) return true;
      if (node.kind === "frame" && hasLook(node) && ++cards >= 2) return true;
    }
    return false;
  };

  /** An icon (D10): vectors only, at most `ICON_LAYERS` of them, in an icon-sized frame. */
  const icon = (frame: FrameNode, shown: readonly Node[]): boolean => {
    if (!isIcon(frame, shown) || shown.length > ICON_LAYERS) return false;
    const { width, height } = extentOf(frame);
    return Math.max(width, height) <= stage.height * ICON_SIZE;
  };

  /** How a frame plays (the first that fits): one decision, shared by alike siblings (D9). */
  type FrameKind = "icon" | "drawing" | "badge" | "card" | "captioned" | "list" | "see";
  const KIND_ORDER: readonly FrameKind[] = [
    "icon",
    "drawing",
    "badge",
    "card",
    "captioned",
    "list",
    "see",
  ];
  const kinds = new Map<FrameNode, FrameKind>();
  const classify = (node: FrameNode): FrameKind => {
    const known = kinds.get(node);
    if (known) return known;
    const shown = shownOf(node);
    let kind: FrameKind = "see";
    if (icon(node, shown)) kind = "icon";
    else if (parts.isDrawing(node, shown)) kind = "drawing";
    else if (isBadge(node, shown)) kind = "badge";
    else if (hasLook(node) && !section(node)) kind = "card";
    else if (captioned(node, shown)) kind = "captioned";
    else if (listOf(node, shown)) kind = "list";
    kinds.set(node, kind);
    return kind;
  };
  /** A stack or grid of alike children: bullets, a row of stats, cards. */
  const listOf = (node: FrameNode, shown: readonly Node[]): boolean => {
    const kinds = new Set(shown.map(kindOf));
    const flowing = shown.every((c) => !isFreeLayer(c, node.layout));
    if (node.layout.mode === "absolute" || shown.length < 2 || kinds.size !== 1 || !flowing) {
      return false;
    }
    // A list of headings isn't a list: the first is the title, the rest its subtitle.
    const [only] = kinds;
    return !(
      only === "text" && shown.some((c) => c.kind === "element" && HEADINGS.has(textStyle(c) ?? ""))
    );
  };
  /**
   * Alike siblings decide together (D9): copies of one component whose words differ (a
   * 60-character caption beside 30-character ones) play the way the first fitting kind
   * says for any of them, so one copy never splits from the rest.
   */
  const siblingGroups = new Map<FrameNode, Map<number, FrameNode[]>>();
  const groupKind = new Map<FrameNode[], FrameKind>();
  const kindFor = (node: FrameNode, parent: FrameNode): FrameKind => {
    let groups = siblingGroups.get(parent);
    if (!groups) {
      groups = new Map();
      for (const c of parent.children) {
        if (c.kind !== "frame" || c.hidden) continue;
        const list = groups.get(structure(c));
        if (list) list.push(c);
        else groups.set(structure(c), [c]);
      }
      siblingGroups.set(parent, groups);
    }
    const group = groups.get(structure(node)) ?? [node];
    let kind = groupKind.get(group);
    if (kind === undefined) {
      kind = group
        .map(classify)
        .reduce<FrameKind>(
          (a, b) => (KIND_ORDER.indexOf(b) < KIND_ORDER.indexOf(a) ? b : a),
          "see",
        );
      groupKind.set(group, kind);
    }
    return kind;
  };

  const visit = (node: Node, parent: FrameNode) => {
    if (node.hidden) return;
    if (node.kind === "element") {
      units.push({ node, role: elementRole(node, parent) });
      return;
    }
    const shown = shownOf(node);
    if (shown.length === 0) return;
    if (backdrop(node, parent)) {
      units.push({ node, role: "backdrop" });
      return;
    }
    switch (kindFor(node, parent)) {
      // An icon (D10): vectors only, what an SVG import makes. It enters whole, as one layer.
      case "icon":
        units.push({ node, role: "visual" });
        return;
      // A drawing (D2): one unit, its parts entering in turn.
      case "drawing":
        drawing(node, shown, false);
        return;
      // A badge: shapes with their label on them (a star with "22%", a numbered circle, a
      // chevron step). One unit, so the label never drifts off its shape.
      case "badge":
        units.push({ node, role: roleInside(node) });
        return;
      // A card (D7): anything with a look enters as itself, its contents riding with it.
      // Never a list (its texts one by one in an empty box) and never a drawing's frame left
      // standing. A framed picture (a tile with its art) is a visual at least, like a drawing.
      case "card": {
        const role = roleInside(node);
        units.push({ node, role: parts.isGroup(node) ? stronger(role, "visual") : role });
        return;
      }
      // A picture with its caption (D10): an icon and its short label enter as one.
      case "captioned": {
        const pictured = shown.some((c) => c.kind === "frame" || (!isText(c) && !isGraphic(c)));
        const role = roleInside(node);
        units.push({ node, role: pictured ? stronger(role, "visual") : role });
        return;
      }
      case "list": {
        const role = roleInside(node);
        units.push({ node, role: role === "title" ? "body" : role, items: shown });
        return;
      }
      default:
        see(node, shown);
    }
  };

  /** A see-through frame: a canvas, or its children in order (with a stack's connectors). */
  const see = (frame: FrameNode, shown: readonly Node[]) => {
    if (freeForm(frame, shown)) {
      canvas(frame, shown);
      return;
    }
    const links = stackLinks(frame, shown);
    for (const child of flowOrder(frame, shown, spanning(frame))) {
      const ends = links.get(child);
      if (ends) connector(child, frame, ends);
      else visit(child, frame);
    }
  };

  see(slide.root, shownOf(slide.root));
  markCompanions(units, parents);
  const alike = matchAlike(units, parents, structure);

  // A connector's ends, as units: the unit playing the layer (or holding it), else the
  // first unit inside it (a plain frame shows when its first layer does).
  if (connectorEnds.size > 0) {
    const ownerOf = owners(units.filter((u) => !connectorEnds.has(u)));
    for (const [unit, layers] of connectorEnds) {
      const found = new Set<ChoreographyUnit>();
      for (const layer of layers) {
        let owner = ownerOf.get(layer.id);
        if (!owner) {
          for (const { node } of walkNodes(layer)) {
            owner = ownerOf.get(node.id);
            if (owner) break;
          }
        }
        if (owner && owner !== unit) found.add(owner);
      }
      unit.ends = [...found];
      // What a line touches can't drift from under it (D5); a joining text ("vs") isn't
      // drawn onto them, so they're free to.
      if (joins(unit.node)) unit.touches = layers.map((l) => l.id);
    }
  }
  return { units, boxes, extents, places, parents, alike };
}

const LEADING_NUMBER = /^[^\p{L}\d]{0,3}\d/u;

/**
 * How far a layer reaches when it grows from its box middle (D6): its box where it sits
 * (`layerPlaces`), but a centered text only its ink, at most its box (a left-aligned title
 * grows from its box's middle, so its words swing out as far as the box is wide).
 */
function reachIn(node: Node, reading: Geometry): Extent {
  const extent = reading.extents.get(node.id) ?? NO_EXTENT;
  const place = reading.places.get(node.id);
  if (!place) return extent;
  if (isText(node) && node.props.align === "center") {
    return { width: Math.min(extent.width, place.width), height: place.height };
  }
  return { width: place.width, height: place.height };
}

/** Where a grown box passes the stage (D6): its grown size, and the side it passes most. */
export interface GrownPast {
  width: number;
  height: number;
  side: "left" | "right" | "top" | "bottom";
  /** Stage pixels past that edge. */
  by: number;
}

/** Stage pixels a grown box may pass an edge by: estimates aren't finer. */
const EDGE = 0.5;

/** What judging growth reads (D0, D6). */
interface Geometry {
  boxes: Map<string, Box>;
  extents: Map<string, Extent>;
  places: Map<string, Rect>;
}

/** A layer's reach and the middle it grows from (a layer whose place isn't known: centered). */
function growthFrame(node: Node, stage: Deck["stage"], reading: Geometry) {
  const reach = reachIn(node, reading);
  const box = reading.places.get(node.id) ?? {
    x: (stage.width - reach.width) / 2,
    y: (stage.height - reach.height) / 2,
    width: reach.width,
    height: reach.height,
  };
  return { reach, cx: box.x + box.width / 2, cy: box.y + box.height / 2 };
}

/**
 * The most a layer can grow from its middle and stay inside the stage (D6), at least 1 (a
 * layer already past an edge can't grow at all). Infinite for a layer with no size.
 */
function fitGrowth(node: Node, stage: Deck["stage"], reading: Geometry): number {
  const { reach, cx, cy } = growthFrame(node, stage, reading);
  let most = Number.POSITIVE_INFINITY;
  if (reach.width > 0) most = Math.min(most, (2 * Math.min(cx, stage.width - cx)) / reach.width);
  if (reach.height > 0) {
    most = Math.min(most, (2 * Math.min(cy, stage.height - cy)) / reach.height);
  }
  return Math.max(1, most);
}

/**
 * Whether a layer grown by `growth` passes the stage (D6): its reach (`reachIn`) scaled
 * around its box's middle, where its box sits (`layerPlaces`), must stay inside the stage.
 * **Why the box's place, not only its size:** a hugging title 1320 px wide at x = 96 fits
 * the stage grown 1.3×, but grown from its middle it starts 102 px past the left edge, so
 * its first letter is cut off as it lands.
 */
function growsPast(
  node: Node,
  growth: number,
  stage: Deck["stage"],
  reading: Geometry,
): GrownPast | undefined {
  if (growth <= 1) return undefined;
  const { reach, cx, cy } = growthFrame(node, stage, reading);
  const width = reach.width * growth;
  const height = reach.height * growth;
  const sides: [GrownPast["side"], number][] = [
    ["left", width / 2 - cx],
    ["right", cx + width / 2 - stage.width],
    ["top", height / 2 - cy],
    ["bottom", cy + height / 2 - stage.height],
  ];
  let worst: GrownPast | undefined;
  for (const [side, by] of sides) {
    if (by <= EDGE || (worst && worst.by >= by)) continue;
    worst = { width, height, side, by };
  }
  return worst;
}

/**
 * Lint's view of a slide, read the way choreography reads it (D128), so the two never
 * disagree: how far each layer reaches when it grows (`reach`, estimated from styles and
 * sizes, D0), whether its grown box passes the stage (`grownPast`, D6), and the connectors
 * (free lines and callout groups with a layer at each end) with the layers they join.
 */
export interface SlideGeometry {
  reach(id: string): { width: number; height: number } | undefined;
  /** Where the layer grown by `growth` from its box's middle passes the stage, if it does. */
  grownPast(id: string, growth: number): GrownPast | undefined;
  /**
   * Line or callout group ID → the IDs of the layers at its ends: every line touching a
   * layer at either end (a connector between two, or an arrow pointing at one).
   */
  connectors: Map<string, string[]>;
}

export function slideGeometry(
  slide: Slide,
  stage: Deck["stage"],
  theme: Theme = DEFAULT_THEME,
): SlideGeometry {
  const boxes = layerBoxes(slide, stage, theme);
  const extents = layerExtents(slide, stage, theme, boxes);
  const places = layerPlaces(slide, stage, theme, boxes, extents);
  const nodes = new Map<string, Node>();
  for (const { node } of walkNodes(slide.root)) nodes.set(node.id, node);
  const connectors = connectorsIn(slide, stage, boxes, extents, places);
  return {
    reach: (id) => {
      const node = nodes.get(id);
      return node && extents.has(id) ? reachIn(node, { boxes, extents, places }) : undefined;
    },
    grownPast: (id, growth) => {
      const node = nodes.get(id);
      return node && extents.has(id)
        ? growsPast(node, growth, stage, { boxes, extents, places })
        : undefined;
    },
    connectors,
  };
}

/**
 * What each free line (or callout group) is drawn onto (D5), for loops: lint's and
 * choreography's one reading (D128). At each end, the part it touches, within
 * `CONNECTOR_REACH`, else the label there; and the parts it passes through (a timeline's
 * dots on its spine), which then stand for its ends' labels. Never the ground or a backdrop
 * it lies on: they hold everything, so they'd tie the whole slide (an end on one names
 * nothing). Line ID → the IDs of those layers.
 */
function connectorsIn(
  slide: Slide,
  stage: Deck["stage"],
  boxes: ReadonlyMap<string, Box>,
  extents: ReadonlyMap<string, Extent>,
  places: ReadonlyMap<string, Rect>,
): Map<string, string[]> {
  const extentOf = (node: Node): Extent => extents.get(node.id) ?? NO_EXTENT;
  const placeOf = (node: Node): Rect | undefined => places.get(node.id);
  const connectors = new Map<string, string[]>();
  for (const { node } of walkNodes(slide.root)) {
    if (node.kind !== "frame" || node.hidden) continue;
    const shown = shownOf(node);
    if (!shown.some(joins)) continue;
    const grounds = groundsOf(node, shown, extentOf);
    const under = (n: Node | undefined) =>
      n !== undefined && (grounds.has(n) || isBackdrop(n, node, boxes.get(n.id) ?? NO_BOX, stage));
    const through = [...linePasses(node, extentOf)].filter(([n]) => !under(n));
    const markersOf = new Map<Node, Node[]>();
    for (const [marker, line] of through) {
      const list = markersOf.get(line);
      if (list) list.push(marker);
      else markersOf.set(line, [marker]);
    }
    const atEnds = lineEnds(node, shown, extentOf, placeOf);
    for (const line of new Set([...atEnds.keys(), ...markersOf.keys()])) {
      const ends = atEnds.get(line) ?? [];
      const markers = markersOf.get(line) ?? [];
      const joined = new Set<Node>();
      for (const end of ends) {
        // An end on a part names the part (the ground under it: nothing); on no part, the
        // label there; on a line passing through markers, the markers alone.
        if (end.solid) {
          if (!under(end.solid)) joined.add(end.solid);
        } else if (end.text && markers.length === 0) joined.add(end.text);
      }
      for (const marker of markers) joined.add(marker);
      if (joined.size > 0)
        connectors.set(
          line.id,
          [...joined].map((n) => n.id),
        );
    }
  }
  return connectors;
}

/**
 * The slide's title (D121): its first display or h1 text, else its first h2, in layer order,
 * shown, and not a figure (a big "42%" or "1–2%" is a number). A symbol ("+", "🚀") is the
 * title only when no other text can be (D130: a hero slide's big "?" over its lead). Read
 * once, before the units, so reading a card's role never decides it.
 */
function slideTitle(slide: Slide): string | undefined {
  const headings: { id: string; level: number }[] = [];
  const symbols: { id: string; level: number }[] = [];
  const visit = (node: Node) => {
    if (node.hidden) return;
    if (node.kind === "frame") {
      for (const child of node.children) visit(child);
      return;
    }
    if (node.type !== "text") return;
    const style = textStyle(node) ?? "body";
    const level = HEADINGS.has(style) ? 0 : style === "h2" ? 1 : -1;
    if (level < 0 || isFigure(textOf(node), style === "display")) return;
    // A display text led by a number is a big number ("1–2%"), not the slide's title.
    if (style === "display" && LEADING_NUMBER.test(textOf(node))) return;
    (isSymbol(textOf(node)) ? symbols : headings).push({ id: node.id, level });
  };
  visit(slide.root);
  const first = (list: typeof headings) => (list.find((h) => h.level === 0) ?? list[0])?.id;
  return first(headings) ?? first(symbols);
}

/** The unit playing each layer, by ID (a connector plays only itself). */
function owners(units: readonly ChoreographyUnit[]): Map<string, ChoreographyUnit> {
  const ownerOf = new Map<string, ChoreographyUnit>();
  for (const unit of units) {
    if (unit.ends) continue;
    for (const layer of unit.picture ? (unit.items ?? []) : [unit.node]) {
      for (const { node } of walkNodes(layer))
        if (!ownerOf.has(node.id)) ownerOf.set(node.id, unit);
    }
  }
  return ownerOf;
}

/** Whether a layer is, or holds at any depth, a layer that `test` picks. */
function holdsAny(node: Node, test: (node: Node) => boolean): boolean {
  for (const { node: inner } of walkNodes(node)) if (test(inner)) return true;
  return false;
}

/** Shapes at least this big both ways are visuals (stage pixels). */
const HERO_SHAPE = 160;

/** Drawn at under half strength: the layer's opacity, or its fill's ("$color.primary/30"). */
function faint(node: Node): boolean {
  if ((node.opacity ?? 1) < 0.5) return true;
  if (node.kind !== "element") return false;
  const fill = node.props.fill;
  const alpha = typeof fill === "string" ? /\/(\d+)$/.exec(fill) : null;
  return alpha !== null && Number(alpha[1]) < 50;
}

/**
 * A glow: a gradient fill whose every stop is under half strength (`$color.primary/40` to
 * `/0`, `#ff8c4255` to `#ff8c4200`). Atmosphere, like a faint layer (D6).
 */
function glow(node: ElementNode): boolean {
  const fill = node.props.fill as { stops?: unknown } | undefined;
  const stops = fill && typeof fill === "object" ? fill.stops : undefined;
  if (!Array.isArray(stops) || stops.length === 0) return false;
  return stops.every((stop) => {
    const color = (stop as { color?: unknown }).color;
    if (typeof color !== "string") return false;
    const token = /\/(\d+)$/.exec(color);
    if (token) return Number(token[1]) < 50;
    const hex = /^#(?:[0-9a-f]{3}([0-9a-f])|[0-9a-f]{6}([0-9a-f]{2}))$/i.exec(color);
    const alpha = hex?.[1] ? hex[1].repeat(2) : hex?.[2];
    return alpha !== undefined && Number.parseInt(alpha, 16) < 128;
  });
}

/**
 * Layers' structure, words aside (D9): kinds, types, text styles, sizes, looks and inner
 * positions, interned to small numbers bottom-up, so comparing two copies is constant time
 * and reading a slide stays linear.
 */
function structureReader(): (node: Node) => number {
  const interned = new Map<string, number>();
  const known = new Map<Node, number>();
  const shape = (node: Node): number => {
    const seen = known.get(node);
    if (seen !== undefined) return seen;
    const own =
      node.kind === "element"
        ? [node.type, node.type === "text" ? (textStyle(node) ?? "body") : ""]
        : [
            node.layout.mode,
            (node.layout as { direction?: string }).direction ?? "",
            hasLook(node) ? "look" : "",
            node.children
              .map(
                (c) => `${c.hidden ? "-" : shape(c)}@${c.position?.x ?? ""},${c.position?.y ?? ""}`,
              )
              .join(";"),
          ];
    const key = [node.kind, String(node.width), String(node.height), ...own].join("|");
    let id = interned.get(key);
    if (id === undefined) {
      id = interned.size;
      interned.set(key, id);
    }
    known.set(node, id);
    return id;
  };
  return shape;
}

/**
 * Alike siblings play alike (D9): frames in one frame built the same way (copies of one
 * component: the same kinds, types, text styles, sizes and inner positions, whatever their
 * words) take one role, the strongest among them (a title reads as body), so they enter
 * with the same effect. **Why:** a row of four step cards where two titles happened to read
 * as figures counted up in two and slid in the other two. Structure is interned to small
 * numbers bottom-up, so it's linear.
 */
function matchAlike(
  units: ChoreographyUnit[],
  parents: Map<string, FrameNode>,
  shape: (node: Node) => number,
): Map<ChoreographyUnit, ChoreographyUnit[]> {
  const alike = new Map<ChoreographyUnit, ChoreographyUnit[]>();
  const groups = new Map<string, ChoreographyUnit[]>();
  for (const unit of units) {
    if (unit.node.kind !== "frame" || unit.picture || unit.ends) continue;
    const key = `${parents.get(unit.node.id)?.id}|${shape(unit.node)}`;
    const group = groups.get(key);
    if (group) group.push(unit);
    else groups.set(key, [unit]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const role = group.reduce<LayerRole>((r, u) => stronger(r, u.role), "backdrop");
    for (const unit of group) {
      unit.role = role === "title" ? "body" : role;
      alike.set(unit, group);
    }
  }
  return alike;
}

/**
 * A kicker ("Stage 1 · Nebula") right before the title or the big number, a subtitle right
 * after the title, and a symbol beside the title (a quote's big "“"), in the same frame:
 * they come with the heading, not on a click.
 */
function markCompanions(units: ChoreographyUnit[], parents: Map<string, FrameNode>): void {
  const parent = (u: ChoreographyUnit | undefined) => u && parents.get(u.node.id);
  const style = (u: ChoreographyUnit) =>
    u.node.kind === "element" && u.node.type === "text" && !u.items
      ? (textStyle(u.node) ?? "body")
      : undefined;
  units.forEach((unit, i) => {
    const next = units[i + 1];
    const prev = units[i - 1];
    const s = style(unit);
    if (!s || unit.role === "title") return;
    const kicker =
      next &&
      LABELS.has(s) &&
      (next.role === "title" || next.role === "number") &&
      parent(next) === parent(unit);
    const subtitle =
      prev?.role === "title" &&
      !prev.companion &&
      SUBTITLES.has(s) &&
      parent(prev) === parent(unit) &&
      !isBulletText(unit.node) && // bullets under the title are the content (D130)
      paragraphCount(unit.node) <= 2; // a subtitle is a line or two, not a passage
    // A quote's big mark ("“") beside its quote, the title: one thing to read.
    const mark =
      isSymbol(textOf(unit.node as ElementNode)) &&
      ((next?.role === "title" && parent(next) === parent(unit)) ||
        (prev?.role === "title" && !prev.companion && parent(prev) === parent(unit)));
    if (kicker || subtitle || mark) {
      unit.role = "title";
      unit.companion = true;
    }
  });
}

// ── What each level plays ─────────────────────────────────────────────────────────────

interface Move {
  effect: string;
  params?: Record<string, unknown>;
  duration?: Time;
}

/** Entrances per level and role: calm fades, subtle rises, then bigger and wilder. */
const ENTRANCES: Record<MotionLevel, Record<LayerRole, Move>> = {
  calm: {
    title: { effect: "fade-in" },
    number: { effect: "fade-in" },
    body: { effect: "fade-in" },
    visual: { effect: "fade-in" },
    accent: { effect: "fade-in" },
    backdrop: { effect: "fade-in" },
  },
  subtle: {
    title: { effect: "slide-in" },
    number: { effect: "scale-in" },
    body: { effect: "slide-in" },
    visual: { effect: "scale-in" },
    accent: { effect: "fade-in" },
    backdrop: { effect: "fade-in" },
  },
  lively: {
    title: { effect: "slide-in" },
    number: { effect: "count-up" },
    body: { effect: "slide-in" },
    visual: { effect: "zoom-in" },
    accent: { effect: "scale-in" },
    backdrop: { effect: "fade-in", duration: "$motion.slow" },
  },
  intense: {
    title: { effect: "blur-in" },
    number: { effect: "count-up" },
    body: { effect: "slide-in" },
    visual: { effect: "zoom-in" },
    accent: { effect: "pop-in" },
    backdrop: { effect: "zoom-in", duration: "$motion.slow" },
  },
  absurd: {
    title: { effect: "flip-in" },
    number: { effect: "count-up" },
    body: { effect: "pop-in" },
    visual: { effect: "flip-in" },
    accent: { effect: "pop-in" },
    backdrop: { effect: "zoom-in", duration: "$motion.slow" },
  },
};

/** A card (a frame) can't count up: it enters like a visual. */
const CARD_NUMBER: Record<MotionLevel, Move> = {
  calm: { effect: "fade-in" },
  subtle: { effect: "scale-in" },
  lively: { effect: "pop-in" },
  intense: { effect: "pop-in" },
  absurd: { effect: "flip-in" },
};

const EMPHASIS: Record<MotionLevel, Move> = {
  calm: { effect: "pulse" },
  subtle: { effect: "pulse" },
  lively: { effect: "pulse" },
  intense: { effect: "pulse" },
  absurd: { effect: "bounce" },
};

const FADE: Move = { effect: "fade-in" };
/** An emphasis that doesn't grow: for a layer a pulse would swell past the stage (D6). */
const FLASH: Move = { effect: "flash" };

/**
 * How much bigger than its size a move makes its layer (D6), as the built-in effects play
 * it (plugins/effects): `zoom-in` starts from `1 + ZOOM_GROWTH × distance` (the level's
 * travel), `pop-in` springs up from `1 − POP_START × distance` (at least 0) with a bounce of
 * `POP_BOUNCE × the level's bounce` and swings past its size by the spring's overshoot
 * (about 1.11× at `lively`, 1.4× at `absurd`), `pulse` peaks at `1 + PULSE_GROWTH ×
 * distance`. A `scale` or `bounce` param overrides the level's.
 */
export const ZOOM_GROWTH = 0.25;
const POP_START = 0.5;
const POP_BOUNCE = 0.4;
const PULSE_GROWTH = 0.06;
/** The least a zoom may start from and still read as one (D6); below it, the layer slides. */
const MIN_ZOOM = 1.1;
/** The least a pop may spring with and still read as one (D6); below it, the layer slides. */
const MIN_POP_BOUNCE = 0.1;
/** The least a pulse may swell to and still be seen (D6); below it, the layer flashes. */
const MIN_PULSE = 1.03;

/** How much bigger than its size `move` makes its layer at `level` (D6). */
function growthOfMove(move: Move, level: MotionLevel): number {
  const scale = MOTION_LEVEL_SCALES[level];
  const params = (move.params ?? {}) as { scale?: number; bounce?: number };
  switch (move.effect) {
    case "zoom-in":
      return params.scale ?? 1 + ZOOM_GROWTH * scale.distance;
    case "pop-in": {
      const bounce = params.bounce ?? Math.min(1, POP_BOUNCE * scale.bounce);
      return 1 + (1 - Math.max(0, 1 - POP_START * scale.distance)) * springOvershoot(bounce);
    }
    case "pulse":
      return params.scale ?? 1 + PULSE_GROWTH * scale.distance;
    default:
      return 1;
  }
}

/**
 * The same move, grown no more than `fit` (D6): a zoom starts from less, a pop springs
 * less, a pulse swells less, each rounded down so it stays inside; undefined when what fits
 * no longer reads as that move (a zoom under 1.1×, a pop with less bounce than 0.1, a pulse
 * under 1.03×).
 */
function fitMove(move: Move, fit: number, level: MotionLevel): Move | undefined {
  const params = move.params ?? {};
  if (move.effect === "zoom-in") {
    const from = Math.floor(fit * 100) / 100;
    return from >= MIN_ZOOM ? { ...move, params: { ...params, scale: from } } : undefined;
  }
  if (move.effect === "pop-in") {
    const start = Math.max(0, 1 - POP_START * MOTION_LEVEL_SCALES[level].distance);
    const bounce = springBounceWithin((fit - 1) / (1 - start));
    return bounce >= MIN_POP_BOUNCE ? { ...move, params: { ...params, bounce } } : undefined;
  }
  if (move.effect === "pulse") {
    const peak = Math.floor(fit * 100) / 100;
    return peak >= MIN_PULSE ? { ...move, params: { ...params, scale: peak } } : undefined;
  }
  return undefined;
}
/** Share of the stage's width or height from which a layer runs edge to edge (D6). */
export const FULL_BLEED = 0.95;
/** What a layer too big to grow into place enters with (D6): no scale, the level's feel. */
const STEADY: Record<MotionLevel, Move> = {
  calm: FADE,
  subtle: FADE,
  lively: { effect: "slide-in" },
  intense: { effect: "slide-in" },
  absurd: { effect: "slide-in" },
};

/** Keeps moving once it's in: a slow drift, made to loop. */
const AMBIENT: Move = { effect: "float", duration: 3000 };

/** Roles each reach (and ambient reach) covers (D111 §7). */
const REACH: Record<string, ReadonlySet<LayerRole>> = {
  none: new Set(),
  content: new Set(["title", "number", "body", "visual"]),
  most: new Set(["title", "number", "body", "visual", "accent"]),
  all: new Set(ROLE_STRENGTH),
};
/** Loops only on things that carry the slide, never on reading text below absurd. */
const AMBIENT_CONTENT: ReadonlySet<LayerRole> = new Set(["number", "visual"]);

const STAGGER_FROM: Record<MotionLevel, StaggerFrom> = {
  calm: "start",
  subtle: "start",
  lively: "start",
  intense: "center",
  absurd: "random",
};

/** A unit that moves, and what it plays. */
interface Planned {
  unit: ChoreographyUnit;
  entrance: Move;
  emphasis: boolean;
  ambient: boolean;
}

/**
 * One entrance in a moment: a unit, one item of a list built item by item, or one paragraph
 * (1 the first) of a text built paragraph by paragraph (D130).
 */
interface Slot {
  p: Planned;
  item?: Node;
  paragraph?: number;
  /** One event of a timeline (D3): these of its parts. */
  parts?: Node[];
}

/** The text effect that brings a text's paragraphs in one by one (D130). */
const PARAGRAPH_IN = "paragraph-in";

/** Text styles plain paragraphs build in: reading prose (D130). */
const PROSE = new Set(["body", "lead"]);
/** A plain paragraph reads as a sentence at this many words ("Jane Doe" or an email don't). */
const SENTENCE_WORDS = 4;

/** A text's paragraphs, or none when its content isn't text content. */
function paragraphsIn(node: ElementNode): Paragraph[] {
  const content = node.props.content;
  if (typeof content !== "string" && !Array.isArray(content)) return [];
  return toParagraphs(content as TextContent);
}

const wordsIn = (p: Paragraph) =>
  p.runs
    .map((r) => r.text)
    .join("")
    .split(/\s+/)
    .filter(Boolean).length;

/** Paragraphs that show something (blank lines aside). */
function paragraphCount(node: Node): number {
  return isText(node) ? paragraphsIn(node).filter((p) => wordsIn(p) > 0).length : 0;
}

/**
 * How many points a text builds one per click (D130): its build groups (a paragraph with
 * its sub-bullets), when it has two or more and reads as points: list paragraphs in any
 * style but a label one, or plain `body`/`lead` paragraphs that are each a sentence. 0 for
 * anything else (a contact block, a two-line caption), which enters whole.
 */
function buildGroups(node: Node): number {
  if (!isText(node)) return 0;
  const paragraphs = paragraphsIn(node);
  const count = paragraphGroupCount(paragraphs);
  const style = textStyle(node) ?? "body";
  if (count < 2 || LABELS.has(style)) return 0;
  if (paragraphs.some((p) => p.list)) return count;
  const prose =
    PROSE.has(style) && paragraphs.every((p) => wordsIn(p) === 0 || wordsIn(p) >= SENTENCE_WORDS);
  return prose ? count : 0;
}

/**
 * A text's lead (D130 amendment): its build groups before the first list paragraph (an
 * intro sentence, a column's heading over its bullets). Under `build` they come with the
 * slide; the bullets follow, one per click. The groups themselves never change, so a saved
 * `paragraph-in` number keeps naming the same paragraph.
 */
function leadGroups(node: Node): number {
  if (!isText(node)) return 0;
  const content = node.props.content;
  if (!Array.isArray(content)) return 0;
  const first = toParagraphs(content as TextContent).findIndex((p) => p.list);
  if (first <= 0) return 0;
  return paragraphGroups(content as TextContent)[first] ?? 0;
}

/** A text of two or more points with bullets or numbers: a list, never a subtitle (D130). */
function isBulletText(node: Node): boolean {
  if (buildGroups(node) === 0 || node.kind !== "element") return false;
  const content = node.props.content;
  return Array.isArray(content) && content.some((p) => (p as { list?: unknown }).list);
}

/** What plays together: as the slide appears (the first), or on one click. */
interface Moment {
  enter: Slot[];
  punch: Planned[];
  loop: Planned[];
}

// ── The engine ────────────────────────────────────────────────────────────────────────

/**
 * Animate a slide from an intent: the animations that replace its current ones. Throws
 * nothing: names in `emphasize` that aren't on the slide are left out with a note.
 */
export function choreograph(
  deck: Pick<Deck, "motionLevel" | "stage"> & Partial<Pick<Deck, "slides" | "theme">>,
  slide: Slide,
  intent: ChoreographyIntent = {},
  options: ChoreographyOptions = {},
): Choreography {
  const level = slideMotionLevel(deck, slide);
  const scale = MOTION_LEVEL_SCALES[level];
  const pacing = intent.pacing ?? "auto";
  const newId = options.newId ?? (() => createId("an"));
  const installed = options.hasEffect ?? (() => true);
  const notes: string[] = [];

  const theme = deck.theme ?? DEFAULT_THEME;
  const { units, boxes, extents, places, parents, alike } = readSlide(slide, deck.stage, theme);
  /** The layers a unit plays: a picture's parts (it has no frame), else its node. */
  const layersOf = (u: ChoreographyUnit): readonly Node[] =>
    u.picture ? (u.items ?? []) : [u.node];
  /**
   * How many paragraphs a body text builds in one by one (D130): its build groups (a
   * paragraph with its sub-bullets) when it has two or more and `paragraph-in` is
   * installed; 0 for anything else, which enters as a whole.
   */
  const paragraphsOf = (u: ChoreographyUnit): number =>
    u.role !== "body" || u.items || u.companion || !installed(PARAGRAPH_IN)
      ? 0
      : buildGroups(u.node);
  /** The same for one item of a list (two columns of bullets): its points, or 0. */
  const itemParagraphs = (u: ChoreographyUnit, item: Node): number =>
    u.role !== "body" || u.drawing || !installed(PARAGRAPH_IN) ? 0 : buildGroups(item);
  const contains = (node: Node, id: string): boolean =>
    node.kind === "frame" && node.children.some((c) => c.id === id || contains(c, id));
  // The unit playing a layer: its own, a list or picture holding it, or a card around it.
  const owner = (id: string) =>
    units.find((u) => !u.picture && u.node.id === id) ??
    units.find((u) => u.items?.some((i) => i.id === id || contains(i, id))) ??
    units.find((u) => !u.picture && !u.ends && contains(u.node, id));

  // The main point: what calm still moves, and what focus punches by default.
  const main =
    units.find((u) => u.role === "number") ??
    units.find((u) => u.role === "visual") ??
    units.find((u) => u.role === "body") ??
    units.find((u) => u.role === "title");

  // Morph partners (D123): an arriving one comes in by the morph, so it gets no entrance; a
  // leaving one must be at rest at the cut, so it gets no loop. Either would turn its glide
  // into a fade (D126). A unit holds a partner when it is one, has one inside, or sits
  // inside one (a frame keyed for morph carries its children with it).
  const partners =
    deck.slides && deck.theme
      ? morphPartners(
          { slides: deck.slides, theme: deck.theme, motionLevel: deck.motionLevel },
          slide,
        )
      : { arriving: new Set<string>(), leaving: new Set<string>() };
  const marked = (ids: ReadonlySet<string>) => {
    const related = new Set<string>();
    for (const { node } of walkNodes(slide.root)) {
      if (!ids.has(node.id)) continue;
      for (const { node: inner } of walkNodes(node)) related.add(inner.id);
      for (let up = parents.get(node.id); up; up = parents.get(up.id)) related.add(up.id);
    }
    return related;
  };
  const markedBy = { arriving: marked(partners.arriving), leaving: marked(partners.leaving) };
  const holds = (unit: ChoreographyUnit, side: "arriving" | "leaving") =>
    layersOf(unit).some((n) => markedBy[side].has(n.id));
  const morphed = units.filter((u) => holds(u, "arriving"));
  if (morphed.length > 0) {
    notes.push(
      `${morphed.map((u) => `"${u.node.id}"`).join(", ")} ${morphed.length === 1 ? "comes" : "come"} in by the morph from the slide before, so ${morphed.length === 1 ? "it gets" : "they get"} no entrance.`,
    );
  }

  // Who to punch: the layers asked for, by the unit that plays them.
  // The emphasis plays on the layer named (a text in a card, one card of a grid), not on
  // everything its unit holds.
  const punched = new Set<ChoreographyUnit>();
  const punchTargets = new Map<ChoreographyUnit, string[]>();
  for (const id of intent.emphasize ?? []) {
    const unit = owner(id);
    if (!unit) {
      notes.push(`"${id}" isn't a layer on this slide that animates, so it's not emphasized.`);
      continue;
    }
    punched.add(unit);
    punchTargets.set(unit, [...(punchTargets.get(unit) ?? []), id]);
  }
  if (pacing === "focus" && punched.size === 0 && main) punched.add(main);

  // What moves: the level's reach, plus anything asked to be punched; never a morph partner.
  // A main point built alike with its siblings (D9) brings them: they're one point together.
  const mainGroup = new Set(main ? (alike.get(main) ?? [main]) : []);
  const reach =
    scale.reach === "key"
      ? new Set(units.filter((u) => u.role === "title" || mainGroup.has(u)))
      : new Set(units.filter((u) => REACH[scale.reach]?.has(u.role)));
  for (const unit of punched) reach.add(unit);
  for (const unit of morphed) reach.delete(unit);
  // A connector moves whenever one of its ends does (D4): a still line beside a label
  // sliding in would point at empty space until it lands.
  for (const unit of units) {
    if (unit.ends?.some((e) => reach.has(e)) && !morphed.includes(unit)) reach.add(unit);
  }
  notes.push(
    ...stillNotes(
      units.filter((u) => !reach.has(u) && !morphed.includes(u)),
      level,
    ),
  );

  // Big layers don't grow into place (D6).
  const grown = new Set<string>();
  const flattened = new Set<string>();
  /** Zooms, pops and pulses that grow less than the level's, to stay inside the stage (D6). */
  const shrunk = new Map<string, { effect: string; growth: number }>();
  const geometry: Geometry = { boxes, extents, places };
  const growsTooBig = (node: Node, move: Move): boolean =>
    growsPast(node, growthOfMove(move, level), deck.stage, geometry) !== undefined;
  const coversStage = (node: Node): boolean => {
    const { width, height } = reachOf(node);
    return width >= deck.stage.width * FULL_BLEED && height >= deck.stage.height * FULL_BLEED;
  };
  const reachOf = (node: Node): Extent => reachIn(node, { boxes, extents, places });
  const atmosphere = (node: Node): boolean => {
    if (node.kind === "frame" || (!isGraphic(node) && node.type !== "image")) return false;
    const box = boxes.get(node.id);
    return (
      faint(node) ||
      glow(node) ||
      (box?.width ?? 0) >= deck.stage.width * FULL_BLEED ||
      (box?.height ?? 0) >= deck.stage.height * FULL_BLEED
    );
  };
  /**
   * The move a layer (or a list's items) really plays: a flip with no perspective zooms (and
   * a note says how to flip), and a layer that would grow past the stage doesn't grow.
   */
  const settle = (
    move: Move,
    target: string,
    sized: readonly Node[],
    space: Node | undefined,
    backdrop: boolean,
    nameParts = false,
  ): { move: Move; steady: boolean } => {
    const flat = move.effect === "flip-in" && !(space?.kind === "frame" && space.perspective);
    const wanted: Move = flat ? { ...move, effect: "zoom-in" } : move;
    // A backdrop covering the stage may grow (the slide clips it); a smaller one, like any
    // layer, mustn't grow past the stage (a tank behind a diagram zoomed over the title).
    const judged = sized.filter((n) => !fades(n) && !(backdrop && coversStage(n)));
    const big = judged.filter((n) => growsTooBig(n, wanted));
    // A zoom or pop too big grows less: a zoom from the most that fits them all, a pop
    // springing only that far, while that still reads as the move. Atmosphere (a glow, a
    // scrim) fades instead.
    if (big.length > 0 && !sized.every(atmosphere)) {
      const fit = Math.min(...judged.map((n) => fitGrowth(n, deck.stage, geometry)));
      const fitted = fitMove(wanted, fit, level);
      if (fitted) {
        shrunk.set(target, { effect: wanted.effect, growth: growthOfMove(fitted, level) });
        if (flat) flattened.add(target);
        return { move: fitted, steady: false };
      }
    }
    if (big.length > 0) {
      // A drawing names its parts too big to grow: its frame isn't what grows.
      for (const id of nameParts ? big.map((n) => n.id) : [target]) {
        grown.add(id);
      }
      return { move: sized.every(atmosphere) ? FADE : STEADY[level], steady: true };
    }
    if (flat) flattened.add(target);
    return { move: wanted, steady: false };
  };

  // What grows together (D6, D9): a list's items and layers built alike are judged as one,
  // so when one would pass the stage none grows (alike things enter alike, wherever they sit).
  const together = new Map<string, readonly Node[]>();
  for (const unit of units) {
    if (unit.items && !unit.drawing)
      for (const item of unit.items) together.set(item.id, unit.items);
  }
  for (const [unit, group] of alike)
    together.set(
      unit.node.id,
      group.map((u) => u.node),
    );

  const cap = scale.effectsPerLayer ?? Number.POSITIVE_INFINITY;
  // Loops (D5). Tied: a connector, what one touches (all of it: every unit in a step it
  // points at), a picture (no frame to move as one), and what a free line is drawn onto,
  // read as lint reads it (`connectorsIn`, D128): a line, a layer holding or inside what a
  // line touches, unless it holds the line too (they drift together).
  const touched = new Set<ChoreographyUnit>();
  const nodes = new Map([...walkNodes(slide.root)].map(({ node }) => [node.id, node]));
  const ownerOf = owners(units);
  for (const unit of units) {
    for (const id of unit.touches ?? []) {
      const layer = nodes.get(id);
      for (const { node } of layer ? walkNodes(layer) : []) {
        const owner = ownerOf.get(node.id);
        if (owner) touched.add(owner);
      }
    }
  }
  const drawnOnto = new Set<string>();
  for (const [line, ends] of connectorsIn(slide, deck.stage, boxes, extents, places)) {
    drawnOnto.add(line);
    const carriers = new Set<string>();
    for (let id: string | undefined = line; id; id = parents.get(id)?.id) carriers.add(id);
    for (const id of ends) {
      for (let up: string | undefined = id; up; up = parents.get(up)?.id) {
        if (!carriers.has(up)) drawnOnto.add(up);
      }
      const end = nodes.get(id);
      for (const { node } of end ? walkNodes(end) : []) drawnOnto.add(node.id);
    }
  }
  const tied = (u: ChoreographyUnit) =>
    Boolean(u.ends) || touched.has(u) || drawnOnto.has(u.node.id) || u.picture === true;
  const size = (n: Node) => {
    const box = boxes.get(n.id);
    return box?.exact ? (box.width ?? 0) * (box.height ?? 0) : 0;
  };
  /** Up the frames it's placed freely in: a canvas with a line on it is a diagram. */
  const lineCount = new Map<FrameNode, number>();
  const linesIn = (frame: FrameNode) => {
    const known = lineCount.get(frame);
    if (known !== undefined) return known;
    const n = frame.children.filter(isLine).length;
    lineCount.set(frame, n);
    return n;
  };
  const onDiagram = (u: ChoreographyUnit) => {
    let node: Node = u.node;
    for (let frame = parents.get(node.id); frame; frame = parents.get(node.id)) {
      // In a stack a line is a divider; on a free-form canvas it's a connector.
      if (!isFreeLayer(node, frame.layout)) return false;
      if (linesIn(frame) > (isLine(node) ? 1 : 0)) return true;
      if (frame === slide.root) return false;
      node = frame;
    }
    return false;
  };
  // The hero (below intense, the one thing that loops): the biggest visual that is one
  // thing, a layer or a drawing, never a list (a row of steps floating forever reads as a
  // glitch), a diagram, or a layer on a canvas with lines (they'd detach as it drifts).
  const hero = units
    .filter(
      (u) =>
        u.role === "visual" &&
        (!u.items || u.drawing) &&
        !tied(u) &&
        !alike.has(u) &&
        !(u.items ?? []).some((n) => holdsAny(n, isLine)) &&
        !holds(u, "leaving") &&
        !onDiagram(u),
    )
    .reduce<ChoreographyUnit | undefined>(
      (best, u) => (!best || size(u.node) > size(best.node) ? u : best),
      undefined,
    );
  // A backdrop short of the stage frames what's on it (a tank behind its layers): drifting,
  // it would slide out from under them.
  const keepsMoving = (unit: ChoreographyUnit) =>
    !holds(unit, "leaving") &&
    !tied(unit) &&
    !(unit.role === "backdrop" && !coversStage(unit.node)) &&
    (scale.ambient === "all" ||
      (scale.ambient === "content" && AMBIENT_CONTENT.has(unit.role)) ||
      (scale.ambient === "key" && unit === hero));
  const planned: Planned[] = units
    .filter((u) => reach.has(u))
    .map((unit) => {
      const loops = keepsMoving(unit);
      // A picture has no frame to pulse: punched, it enters on its own click instead. A
      // layer named inside its unit (a stat card's figure in a grid, D11) is another layer
      // than the one entering: it pulses even where a layer gets one effect.
      const targets = punchTargets.get(unit) ?? [];
      const inside =
        targets.length > 0 &&
        targets.every((id) => id !== unit.node.id && !(unit.items ?? []).some((i) => i.id === id));
      const emphasis = punched.has(unit) && !unit.picture && (cap >= 2 || inside);
      return {
        unit,
        entrance: entranceFor(unit, level),
        emphasis,
        ambient: loops && cap >= (emphasis ? 3 : 2),
      };
    });
  if (planned.some((p) => punched.has(p.unit) && !p.emphasis) && cap < 2 && pacing !== "focus") {
    notes.push(
      `"${level}" gives each layer one effect, so the emphasized layers get no extra punch. Use pacing "focus" to give them their own click, or a livelier level.`,
    );
  }

  // ── Timing ──────────────────────────────────────────────────────────────────────
  const out: Animation[] = [];
  const play = (
    target: string,
    m0: Move,
    timing: Pick<Animation, "trigger" | "delay" | "stagger" | "repeat">,
  ): Animation => {
    // An effect that isn't installed: a plain fade in its place, so the result applies.
    const m: Move = installed(m0.effect) ? m0 : { effect: "", duration: m0.duration };
    const animation: Animation = {
      id: newId(),
      target,
      ...(timing.trigger !== "onClick" && { trigger: timing.trigger }),
      ...(timing.delay !== undefined && { delay: timing.delay }),
      ...(m.duration !== undefined && { duration: m.duration }),
      ...(timing.stagger && { stagger: timing.stagger }),
      ...(timing.repeat !== undefined && { repeat: timing.repeat }),
      ...(m.effect
        ? { effect: { name: m.effect, ...(m.params && { params: m.params }) } }
        : { tracks: { opacity: [{ at: 0, value: 0 }] } }),
    };
    out.push(animation);
    return animation;
  };
  /** One layer enters: settled against its frame (a flip's perspective) and its size. */
  const enterLayer = (
    node: Node,
    move: Move,
    timing: Pick<Animation, "trigger" | "delay">,
    backdrop = false,
  ) =>
    play(
      node.id,
      settle(move, node.id, together.get(node.id) ?? [node], parents.get(node.id), backdrop).move,
      timing,
    );

  /**
   * A frame entering whole (a card, a badge, a list's card) whose role is `number` counts its
   * figures up as it enters (D7, D8): at the levels where a figure counts up on its own, and
   * within the cap (the frame's entrance and the count-up are two effects).
   */
  const countsUp = ENTRANCES[level].number.effect === "count-up" && cap >= 2;
  const figuresIn = (node: Node): Node[] => {
    const found: Node[] = [];
    const walk = (n: Node) => {
      if (n.hidden) return;
      if (n.kind === "frame") n.children.forEach(walk);
      else if (isLargeFigure(n)) found.push(n);
    };
    if (node.kind === "frame") node.children.forEach(walk);
    return found;
  };
  const enterWhole = (
    node: Node,
    move: Move,
    timing: Pick<Animation, "trigger" | "delay">,
    role: LayerRole,
    backdrop = false,
  ) => {
    enterLayer(node, move, timing, backdrop);
    if (!countsUp || role !== "number") return;
    for (const figure of figuresIn(node)) {
      play(figure.id, ENTRANCES[level].number, { trigger: "withPrevious" });
    }
  };

  /** A drawing's part (D3): lines fade, figures count up, the rest play the drawing's move. */
  const partMove = (part: Node, unit: ChoreographyUnit): Move => {
    if (fades(part)) return FADE;
    const role = unit.role === "number" ? "visual" : unit.role;
    // A timeline's numbers are dates and labels: nothing in it counts up (D2).
    if (!unit.events && isLargeFigure(part) && ENTRANCES[level].number.effect === "count-up") {
      return ENTRANCES[level].number;
    }
    return ENTRANCES[level][role];
  };

  /**
   * A drawing's parts (all, or one event of a timeline), one after another, `$motion.stagger`
   * apart. One drawing, one feel: when a part would grow past the slide, none of them grows.
   */
  const enterParts = (
    p: Planned,
    parts: readonly Node[],
    first: Animation["trigger"],
    delay?: Time,
  ) => {
    const { unit } = p;
    const all = unit.items ?? parts;
    const space = unit.picture ? unit.node : parents.get(all[0]?.id ?? "");
    const shape = settle(partMove(unit.node, unit), unit.node.id, all, space, false, true);
    parts.forEach((part, i) => {
      const own = partMove(part, unit);
      const move =
        own.effect === "count-up" || fades(part)
          ? own
          : shape.steady && atmosphere(part)
            ? FADE
            : shape.move;
      play(
        part.id,
        move,
        i === 0 ? { trigger: first, delay } : { trigger: "withPrevious", delay: "$motion.stagger" },
      );
    });
  };
  /**
   * A unit's entrance: a drawing part by part, a list staggered by its frame (or one
   * animation per item when an item's effect can't play on the frame: count-up), else one.
   */
  const enter = (p: Planned, first: Animation["trigger"], delay?: Time) => {
    const { unit } = p;
    const backdrop = unit.role === "backdrop";
    if (unit.drawing && unit.items) {
      // Calm brings a drawing in whole: one fade (a picture's parts fade together).
      if (level === "calm") {
        if (!unit.picture) return enterLayer(unit.node, p.entrance, { trigger: first, delay });
        unit.items.forEach((part, i) => {
          enterLayer(
            part,
            p.entrance,
            i === 0 ? { trigger: first, delay } : { trigger: "withPrevious" },
          );
        });
        return;
      }
      return enterParts(p, unit.items, first, delay);
    }
    // A text of bullets cascades in, paragraph by paragraph (D130); calm, whole.
    if (paragraphsOf(unit) > 0 && level !== "calm") {
      return play(unit.node.id, { effect: PARAGRAPH_IN }, { trigger: first, delay });
    }
    // Calm brings a list in whole: one thing moving, not one per item.
    if (!unit.items || level === "calm") {
      return enterWhole(unit.node, p.entrance, { trigger: first, delay }, unit.role, backdrop);
    }
    // Items that are texts of points (two columns of bullets): one item after another, each
    // text's points cascading in (D130), so a column finishes before the next starts.
    if (unit.items.some((item) => itemParagraphs(unit, item) > 0)) {
      unit.items.forEach((item, i) => {
        const timing = i === 0 ? { trigger: first, delay } : { trigger: "afterPrevious" as const };
        if (itemParagraphs(unit, item) > 0) play(item.id, { effect: PARAGRAPH_IN }, timing);
        else enterWhole(item, p.entrance, timing, unit.role);
      });
      return;
    }
    // Items that count up (figures, or cards holding one): one animation each, in turn.
    const counting =
      p.entrance.effect === "count-up" ||
      (countsUp && unit.role === "number" && unit.items.some((i) => figuresIn(i).length > 0));
    if (counting) {
      unit.items.forEach((item, i) => {
        enterWhole(
          item,
          p.entrance,
          {
            trigger: i === 0 ? first : "withPrevious",
            delay: i === 0 ? delay : "$motion.stagger",
          },
          unit.role,
        );
      });
      return;
    }
    // A staggered list flips its items, which sit in the list's own frame.
    const from = STAGGER_FROM[level];
    const { move } = settle(p.entrance, unit.node.id, unit.items, unit.node, backdrop);
    return play(unit.node.id, move, {
      trigger: first,
      delay,
      stagger: from === "start" ? {} : { from },
    });
  };
  const enterSlot = (slot: Slot, first: Animation["trigger"], delay?: Time) =>
    slot.paragraph !== undefined
      ? play(
          (slot.item ?? slot.p.unit.node).id,
          { effect: PARAGRAPH_IN, params: { paragraph: slot.paragraph } },
          { trigger: first, delay },
        )
      : slot.parts
        ? enterParts(slot.p, slot.parts, first, delay)
        : slot.item
          ? enterWhole(slot.item, slot.p.entrance, { trigger: first }, slot.p.unit.role)
          : enter(slot.p, first, delay);
  // An emphasis grows like an entrance (D6): a pulse that would swell past the stage swells
  // only as far as fits, and flashes when that's too little to see.
  const punchOf = (id: string): Move => {
    const move = EMPHASIS[level];
    const node = nodes.get(id);
    if (!node || growsPast(node, growthOfMove(move, level), deck.stage, geometry) === undefined) {
      return move;
    }
    const fitted = fitMove(move, fitGrowth(node, deck.stage, geometry), level);
    if (fitted) shrunk.set(id, { effect: move.effect, growth: growthOfMove(fitted, level) });
    return fitted ?? FLASH;
  };
  const emphasize = (p: Planned, trigger: Animation["trigger"]) =>
    (punchTargets.get(p.unit) ?? [p.unit.node.id]).forEach((id, i) => {
      play(id, punchOf(id), { trigger: i === 0 ? trigger : "withPrevious" });
    });
  const loop = (p: Planned, trigger: Animation["trigger"]) =>
    play(p.unit.node.id, AMBIENT, { trigger, repeat: "forever" });

  // Connectors that wait for an end (D4) are placed after it below; the rest play in turn.
  const moves = new Set(planned.map((p) => p.unit));
  const waiting = planned.filter((p) => p.unit.ends?.some((e) => moves.has(e)));
  const waits = new Set(waiting);
  const inTurn = planned.filter((p) => !waits.has(p));

  /**
   * Tables (D3): two or more lists in one frame, one under the other, each built item by
   * item with as many items side by side, each item over the one below it (their boxes
   * overlapping by half the narrower's width or more). Planned → its table (the lists, top
   * first).
   */
  const tablesOf = (list: readonly Planned[]): Map<Planned, Planned[]> => {
    const found = new Map<Planned, Planned[]>();
    const itemsOf = (p: Planned) =>
      p.unit.items &&
      !p.unit.drawing &&
      !p.unit.events &&
      p.unit.items.length >= 2 &&
      p.unit.items.every((item) => itemParagraphs(p.unit, item) === 0)
        ? p.unit.items
        : undefined;
    // Items side by side, left to right: columns (a list read down a column is no row).
    const sideBySide = (items: readonly Node[]) =>
      items.every((item, i) => {
        const [r, q] = [
          places.get(item.id),
          i > 0 ? places.get((items[i - 1] as Node).id) : undefined,
        ];
        return r !== undefined && (i === 0 || (q !== undefined && r.x >= q.x + q.width - PAST));
      });
    const over = (a: Planned, b: Planned): boolean => {
      const [top, bottom] = [itemsOf(a), itemsOf(b)];
      if (!top || !bottom || top.length !== bottom.length) return false;
      if (parents.get(a.unit.node.id) !== parents.get(b.unit.node.id)) return false;
      if (!sideBySide(top) || !sideBySide(bottom)) return false;
      return top.every((item, i) => {
        const [r, q] = [places.get(item.id), places.get((bottom[i] as Node).id)];
        if (!r || !q || r.y + r.height / 2 >= q.y) return false;
        const shared = Math.min(r.x + r.width, q.x + q.width) - Math.max(r.x, q.x);
        return shared >= Math.min(r.width, q.width) / 2;
      });
    };
    for (let i = 0; i < list.length; i++) {
      const head = list[i] as Planned;
      if (found.has(head)) continue;
      const table = [head];
      while (i + table.length < list.length) {
        const next = list[i + table.length] as Planned;
        if (!over(table.at(-1) as Planned, next)) break;
        table.push(next);
      }
      if (table.length >= 2) for (const p of table) found.set(p, table);
    }
    return found;
  };

  const moments: Moment[] = [];
  const all = (list: Planned[]): Moment => ({
    enter: list.map((p) => ({ p })),
    punch: list.filter((p) => p.emphasis),
    loop: list.filter((p) => p.ambient),
  });
  if (pacing === "auto") {
    moments.push(all(inTurn));
  } else if (pacing === "build") {
    // The heading and the scenery come with the slide; then each point on its own click.
    // With no heading, the big number is the headline: it comes with the slide, its
    // caption with it, so the slide never opens empty (D126).
    const heading = units.some((u) => u.role === "title" && !u.companion);
    const headline = !heading && main?.role === "number" ? main : undefined;
    const reading = units.filter((u) => !u.ends);
    const after = headline ? reading[reading.indexOf(headline) + 1] : undefined;
    const caption =
      after && after.node.kind === "element" && after.node.type === "text" && !after.items
        ? after
        : undefined;
    // A visual with nothing else to say beside the heading (a title slide's art) is scenery;
    // a drawing with labels or lines on it is a diagram, something to explain: a point.
    const points = units.filter((u) => u.role === "body" || u.role === "number").length;
    const diagram = (u: ChoreographyUnit) =>
      u.drawing === true && (u.items ?? []).some((n) => holdsAny(n, (m) => isText(m) || isLine(m)));
    const timeline = (p: Planned) => p.unit.events !== undefined && level !== "calm";
    const scenery = (p: Planned) =>
      (["title", "accent", "backdrop"].includes(p.unit.role) && !timeline(p)) ||
      (p.unit.role === "visual" && points === 0 && !diagram(p.unit)) ||
      p.unit === headline ||
      p.unit === caption;
    moments.push(all(inTurn.filter(scenery)));
    // A timeline's ground (its spine) comes with the slide; its events follow, a click each.
    for (const p of inTurn.filter(timeline)) {
      const ground = p.unit.events?.[0] ?? [];
      if (ground.length > 0) moments[0]?.enter.push({ p, parts: ground });
    }
    // Lists stacked one over another, as many items each, item over item: a table, read
    // column by column (a chevron with the card under it, a click each).
    const said = inTurn.filter((q) => !scenery(q));
    const tables = tablesOf(said);
    for (const p of said) {
      const tail = { punch: p.emphasis ? [p] : [], loop: p.ambient ? [p] : [] };
      const table = tables.get(p);
      if (table) {
        if (table[0] !== p) continue;
        const items = table.map((q) => q.unit.items ?? []);
        const count = items[0]?.length ?? 0;
        for (let i = 0; i < count; i++) {
          const end = i === count - 1;
          moments.push({
            enter: table.map((q, k) => ({ p: q, item: items[k]?.[i] as Node })),
            punch: end ? table.filter((q) => q.emphasis) : [],
            loop: end ? table.filter((q) => q.ambient) : [],
          });
        }
        continue;
      }
      if (timeline(p)) {
        // A timeline, one event per click: a dot with its year and caption (D3).
        const events = (p.unit.events ?? []).slice(1);
        events.forEach((parts, i) => {
          const last = i === events.length - 1;
          moments.push({
            enter: [{ p, parts }],
            punch: last ? tail.punch : [],
            loop: last ? tail.loop : [],
          });
        });
      } else if (p.unit.items && !p.unit.drawing) {
        // One item per click; an item that's a text of points, one point per click (D130).
        // Its lead (a column's heading over its bullets) comes with the slide (D130).
        const slots = p.unit.items.flatMap((item): Slot[] => {
          const count = itemParagraphs(p.unit, item);
          if (count === 0) return [{ p, item }];
          const lead = leadGroups(item);
          for (let n = 1; n <= lead; n++) moments[0]?.enter.push({ p, item, paragraph: n });
          return Array.from({ length: count - lead }, (_, n) => ({
            p,
            item,
            paragraph: lead + n + 1,
          }));
        });
        slots.forEach((slot, i) => {
          const last = i === slots.length - 1;
          moments.push({
            enter: [slot],
            punch: last ? tail.punch : [],
            loop: last ? tail.loop : [],
          });
        });
      } else if (paragraphsOf(p.unit) > 0) {
        // A text of bullets: one paragraph per click, its sub-bullets with it (D130); its
        // lead (plain paragraphs before the first bullet) with the slide, so it can be said
        // before the first point.
        const count = paragraphsOf(p.unit);
        const lead = leadGroups(p.unit.node);
        for (let paragraph = 1; paragraph <= lead; paragraph++) {
          moments[0]?.enter.push({ p, paragraph });
        }
        for (let paragraph = lead + 1; paragraph <= count; paragraph++) {
          const last = paragraph === count;
          moments.push({
            enter: [{ p, paragraph }],
            punch: last ? tail.punch : [],
            loop: last ? tail.loop : [],
          });
        }
      } else {
        moments.push({ enter: [{ p }], ...tail });
      }
    }
  } else {
    // Focus: everything in as the slide appears; then a click punches the main point.
    // One effect per layer (calm, subtle), or a picture: the punched layer enters on that
    // click instead, and the connectors to it with it; a layer named inside a card still
    // pulses itself (D11).
    const late = (p: Planned) => punched.has(p.unit) && !p.emphasis;
    // A layer named inside a bigger unit that enters on its own click: say what comes.
    for (const p of inTurn.filter(late)) {
      const inside = (punchTargets.get(p.unit) ?? []).filter((id) => id !== p.unit.node.id);
      if (inside.length > 0) {
        notes.push(
          `${inside.map((id) => `"${id}"`).join(", ")} ${inside.length === 1 ? "is" : "are"} part of "${p.unit.node.id}", which enters on its own click as a whole.`,
        );
      }
    }
    const now = inTurn.filter((p) => !late(p));
    moments.push({ enter: now.map((p) => ({ p })), punch: [], loop: now.filter((p) => p.ambient) });
    const punches = inTurn.filter((p) => punched.has(p.unit));
    if (punches.length > 0) {
      moments.push({
        enter: punches.filter(late).map((p) => ({ p })),
        punch: punches.filter((p) => !late(p) && p.emphasis),
        loop: [],
      });
    }
  }

  // Each waiting connector right after the later of its ends to enter: by moment, then by
  // its place in the moment (for a list built item by item, its last item).
  const where = new Map<ChoreographyUnit, [number, number]>();
  moments.forEach((m, mi) => {
    m.enter.forEach((slot, si) => {
      where.set(slot.p.unit, [mi, si]);
    });
  });
  const followers = new Map<Slot, Planned[]>();
  for (const c of waiting) {
    let later: [number, number] | undefined;
    for (const e of c.unit.ends ?? []) {
      const at = where.get(e);
      if (at && (!later || at[0] > later[0] || (at[0] === later[0] && at[1] > later[1]))) {
        later = at;
      }
    }
    const slot = later && moments[later[0]]?.enter[later[1]];
    if (slot) followers.set(slot, [...(followers.get(slot) ?? []), c]);
    else moments.at(-1)?.enter.push({ p: c });
  }
  // A slot's notes (a caption riding its card) before its lines: a line ending at a note
  // waits for it (D3, D130).
  for (const list of followers.values()) {
    list.sort((a, b) => Number(isText(b.unit.node)) - Number(isText(a.unit.node)));
  }

  moments.forEach((m, mi) => {
    const start: Animation["trigger"] = mi === 0 ? "withPrevious" : "onClick";
    let opened = false;
    const next = (): [Animation["trigger"], Time | undefined] => {
      if (opened) return ["withPrevious", "$motion.fast"];
      opened = true;
      return [start, undefined];
    };
    for (const slot of m.enter) {
      enterSlot(slot, ...next());
      for (const c of followers.get(slot) ?? []) enter(c, ...next());
    }
    m.punch.forEach((p, i) => {
      emphasize(p, !opened ? start : i === 0 ? "afterPrevious" : "withPrevious");
      opened = true;
    });
    m.loop.forEach((p, i) => {
      loop(p, !opened ? start : i === 0 ? "afterPrevious" : "withPrevious");
      opened = true;
    });
  });

  const oneByOne = pacing === "build" || level !== "calm";
  const moving = planned.reduce(
    (n, p) =>
      n +
      (!oneByOne
        ? 1
        : p.unit.items && !p.unit.drawing
          ? p.unit.items.reduce((m, item) => m + (itemParagraphs(p.unit, item) || 1), 0)
          : (p.unit.items?.length ?? (paragraphsOf(p.unit) || 1))),
    0,
  );
  if (planned.length === 0) notes.push("Nothing on this slide animates at this level.");
  if (grown.size > 0) {
    const ids = [...grown].map((id) => `"${id}"`).join(", ");
    const one = grown.size === 1;
    notes.push(
      `${ids} ${one ? "enters" : "enter"} without growing into place: grown from ${one ? "its" : "their"} middle, ${one ? "it" : "they"} (or a layer built alike) would pass the slide's edge. A layer running its full width or height (a scrim, a band, a glow) fades in; anything else slides in.`,
    );
  }
  // Moves that grow less than the level's, to stay inside the stage (D6): one note a kind.
  const lessening: [string, string, string][] = [
    ["zoom-in", "zooms in from", "zoom in from"],
    ["pop-in", "pops in springing", "pop in springing"],
    ["pulse", "pulses", "pulse"],
  ];
  for (const [effect, verb, verbs] of lessening) {
    const these = [...shrunk].filter(([, s]) => s.effect === effect);
    if (these.length === 0) continue;
    const ids = these.map(([id, s]) => `"${id}" (${Math.round(s.growth * 100) / 100}×)`);
    const one = these.length === 1;
    const full = growthOfMove({ effect }, level).toFixed(2);
    notes.push(
      `${ids.join(", ")} ${one ? verb : verbs} less than "${level}" does (${full}×): grown more from ${one ? "its" : "their"} middle, ${one ? "it" : "they"} would pass the slide's edge.`,
    );
  }
  if (flattened.size > 0) {
    notes.push(
      `${[...flattened].map((id) => `"${id}"`).join(", ")} zoom in instead of flipping: a flip turns in 3D, which needs a perspective on its frame. Give the slide (or that frame) "perspective": 1200 and animate again to flip.`,
    );
  }
  return { animations: out, level, moving, notes };
}

/** Why a role stays still at a level whose reach leaves it out. */
const STILL_ROLE: Record<LayerRole, string> = {
  title: "a title",
  number: "a figure",
  body: "text",
  visual: "a visual",
  accent: "an accent (a small shape, a line or an icon)",
  backdrop: "a backdrop (a free layer covering half the slide or more)",
};

/**
 * Notes naming the layers that stay still, and why: one per reason, with how to move them
 * anyway. **Why by name:** "1 layer stays still" left the agent to guess which, and the one
 * it was (a tower's rect, read as a backdrop) was the bug.
 */
function stillNotes(still: readonly ChoreographyUnit[], level: MotionLevel): string[] {
  if (still.length === 0) return [];
  const names = (list: readonly ChoreographyUnit[]) => {
    const ids = list.map((u) => `"${u.node.id}"`);
    const shown = ids.length > 6 ? [...ids.slice(0, 5), `and ${ids.length - 5} more`] : ids;
    return `${shown.join(", ")} ${list.length === 1 ? "stays" : "stay"} still at "${level}"`;
  };
  const anyway = `Name ${still.length === 1 ? "it" : "them"} in "emphasize" to move ${still.length === 1 ? "it" : "them"} anyway, or pick a livelier level.`;
  if (MOTION_LEVEL_SCALES[level].reach === "key") {
    return [`${names(still)}: "${level}" moves only the title and the main point. ${anyway}`];
  }
  const byRole = new Map<LayerRole, ChoreographyUnit[]>();
  for (const unit of still) byRole.set(unit.role, [...(byRole.get(unit.role) ?? []), unit]);
  return [...byRole].map(
    ([role, list]) =>
      `${names(list)}: ${list.length === 1 ? "it's" : "each is"} ${STILL_ROLE[role]}, which "${level}" doesn't move. ${anyway}`,
  );
}

/** The entrance a unit plays at a level: a card or list can't count up, its items can. */
function entranceFor(unit: ChoreographyUnit, level: MotionLevel): Move {
  // Lines, arrows and outlines fade in: growing from their middle, or popping, reads as a
  // glitch, and a stroke grown from small is a hairline (D3).
  const lines = unit.items ?? [unit.node];
  if (lines.every(fades)) return FADE;
  const move = ENTRANCES[level][unit.role];
  if (move.effect !== "count-up") return move;
  // Only a figure counts up (D8): a list only when every item is one.
  const figures = unit.items ? unit.items.every(isFigureText) : isFigureText(unit.node);
  return figures ? move : CARD_NUMBER[level];
}

/**
 * The ops that give a slide `animations` in place of its own: one transaction, so
 * "Animate this slide" is one undo step and every animation it wrote stays editable.
 */
export function replaceAnimationsOps(slide: Slide, animations: readonly Animation[]): Op[] {
  return [
    ...(slide.animations ?? []).map((a): Op => ({ op: "animation.remove", id: a.id })),
    ...animations.map(
      (animation): Op => ({ op: "animation.insert", slideId: slide.id, animation }),
    ),
  ];
}

/** One slide's share of a whole deck animated at once. */
export interface SlideChoreography {
  slideId: string;
  /** Left as it was: it already had animations and `keepAnimated` was on. */
  kept: boolean;
  moving: number;
  notes: string[];
}

/**
 * "Animate whole deck": every slide choreographed with the same pacing, each at its own
 * level, as one transaction (one undo step). `keepAnimated` leaves slides that already have
 * animations as they are, so hand-tuned slides survive. Nothing is punched by name: each
 * slide's main point is its own.
 */
export function choreographDeck(
  deck: Deck,
  intent: Pick<ChoreographyIntent, "pacing"> & { keepAnimated?: boolean } = {},
  options: ChoreographyOptions = {},
): { ops: Op[]; slides: SlideChoreography[] } {
  const ops: Op[] = [];
  const slides = deck.slides.map((slide): SlideChoreography => {
    if (intent.keepAnimated && (slide.animations?.length ?? 0) > 0) {
      return { slideId: slide.id, kept: true, moving: 0, notes: [] };
    }
    const result = choreograph(deck, slide, { pacing: intent.pacing }, options);
    ops.push(...replaceAnimationsOps(slide, result.animations));
    return { slideId: slide.id, kept: false, moving: result.moving, notes: result.notes };
  });
  return { ops, slides };
}
