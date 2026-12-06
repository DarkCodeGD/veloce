/**
 * A tiny, safe `<style>` reader for SVG import (D127 §14). Illustrator and Figma color shapes
 * with classes (`<style>.a{fill:hotpink}</style> … <rect class="a"/>`), so a sheet that only
 * says that is worth reading. This is deliberately not CSS:
 *
 * - **Selectors:** one class (`.a`), one tag (`rect`), or a comma list of those. Anything
 *   else (descendants, ids, attributes, pseudo-classes, `*`) is skipped and listed.
 * - **Declarations:** the paint properties the importer already reads from attributes, plus display and visibility.
 *   The values go through the same color reading as attributes, so nothing here ever
 *   becomes CSS in the document.
 * - **Never read:** at-rules (`@import`, `@font-face`, `@media`), every other property,
 *   a `url()` that isn't a `#gradient` link. `!important` is accepted and ignored.
 * - **Limits:** 20 000 characters, 500 rules. Scanned by index, one pass, no backtracking
 *   regexes: a hostile sheet costs time proportional to its length.
 */

export const MAX_STYLE_LENGTH = 20_000;
export const MAX_STYLE_RULES = 500;
/** Class names read per element (a hostile `class` attribute can't multiply the work). */
const MAX_CLASSES = 32;

/** The properties a rule may set. */
const READ = new Set([
  "fill",
  "stroke",
  "stroke-width",
  "opacity",
  "fill-opacity",
  "stroke-opacity",
  "fill-rule",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "stop-color",
  "stop-opacity",
  "display",
  "visibility",
]);
/** Exported sheets always carry these; the importer doesn't use them, so no note. */
const QUIET = new Set(["stroke-miterlimit", "stroke-dashoffset", "enable-background", "isolation"]);

/** A property's winning value for a selector: the later rule wins, so one entry per property. */
type Decls = Map<string, { order: number; value: string }>;

export interface StyleSheet {
  /** What each class and each tag sets, already merged: matching costs a few lookups. */
  byClass: Map<string, Decls>;
  byTag: Map<string, Decls>;
}

const CLASS_SELECTOR = /^\.[A-Za-z_][\w-]*$/;
const TAG_SELECTOR = /^[A-Za-z][\w-]*$/;
const MAX_SELECTOR_LENGTH = 100;

/** Drop CSS comments by index (an unclosed one takes the rest). */
function stripComments(css: string): string {
  if (!css.includes("/*")) return css;
  const parts: string[] = [];
  let i = 0;
  for (;;) {
    const open = css.indexOf("/*", i);
    if (open < 0) {
      parts.push(css.slice(i));
      break;
    }
    parts.push(css.slice(i, open), " ");
    const close = css.indexOf("*/", open + 2);
    if (close < 0) break;
    i = close + 2;
  }
  return parts.join("");
}

/**
 * Read the text of every `<style>` element. `skipped` collects what wasn't read, as short
 * phrases for the import's "left out" list.
 */
export function parseStyleSheet(texts: string[], skipped: Set<string>): StyleSheet | null {
  const sheet: StyleSheet = { byClass: new Map(), byTag: new Map() };
  let total = 0;
  let rules = 0;
  let any = false;
  const skip = (what: string) => {
    if (skipped.size < 8) skipped.add(what);
    else skipped.add("…");
  };
  const push = (map: Map<string, Decls>, key: string, order: number, decls: [string, string][]) => {
    const merged: Decls = map.get(key) ?? new Map();
    map.set(key, merged);
    for (const [prop, value] of decls) merged.set(prop, { order, value });
  };

  for (const raw of texts) {
    total += raw.length;
    if (total > MAX_STYLE_LENGTH) {
      skip(`a style sheet over ${MAX_STYLE_LENGTH} characters`);
      break;
    }
    const css = stripComments(raw.split("<![CDATA[").join(" ").split("]]>").join(" "));
    let i = 0;
    while (i < css.length) {
      while (i < css.length && css.charCodeAt(i) <= 32) i++;
      if (i >= css.length) break;
      if (css[i] === "@") {
        // An at-rule: `@import …;` or `@media … { … }` (nested blocks balanced). Never read.
        let end = i;
        let depth = 0;
        for (; end < css.length; end++) {
          const c = css[end];
          if (c === "{") depth++;
          else if (c === "}") {
            depth--;
            if (depth <= 0) break;
          } else if (c === ";" && depth === 0) break;
        }
        const name = css.slice(i, end).split(/[\s{;]/, 1)[0] ?? "@";
        skip(name.slice(0, 20));
        i = end + 1;
        any = true;
        continue;
      }
      const open = css.indexOf("{", i);
      if (open < 0) break;
      const close = css.indexOf("}", open + 1);
      const selectorText = css.slice(i, open);
      const body = css.slice(open + 1, close < 0 ? css.length : close);
      i = close < 0 ? css.length : close + 1;
      any = true;
      if (++rules > MAX_STYLE_RULES) {
        skip(`rules past the first ${MAX_STYLE_RULES}`);
        break;
      }

      const classes: string[] = [];
      const tags: string[] = [];
      for (const part of selectorText.split(",")) {
        const s = part.trim();
        if (s.length > MAX_SELECTOR_LENGTH) skip("a very long selector");
        else if (CLASS_SELECTOR.test(s)) classes.push(s.slice(1));
        else if (TAG_SELECTOR.test(s)) tags.push(s);
        else skip(`the selector "${s.slice(0, 30)}"`);
      }
      if (classes.length === 0 && tags.length === 0) continue;

      const decls: [string, string][] = [];
      for (const decl of body.split(";")) {
        const colon = decl.indexOf(":");
        if (colon < 0) continue;
        const key = decl.slice(0, colon).trim().toLowerCase();
        let value = decl.slice(colon + 1).trim();
        if (value.toLowerCase().endsWith("!important")) value = value.slice(0, -10).trimEnd();
        if (!key || !value) continue;
        if (QUIET.has(key)) continue;
        if (!READ.has(key)) {
          skip(`the property "${key.slice(0, 30)}"`);
          continue;
        }
        // Only a #gradient link is a link we follow (same as an attribute); the paint reader
        // refuses the rest. Other `url(` in a number or color position is nonsense.
        const lower = value.toLowerCase();
        if (
          lower.includes("url(") &&
          !((key === "fill" || key === "stroke") && /^url\(\s*['"]?#/.test(lower))
        ) {
          skip(`a url() in "${key}"`);
          continue;
        }
        decls.push([key, value]);
      }
      for (const c of classes) push(sheet.byClass, c, rules, decls);
      for (const t of tags) push(sheet.byTag, t, rules, decls);
    }
  }
  return any ? sheet : null;
}

/**
 * The declarations that apply to an element, in precedence order (later wins): tag rules,
 * then class rules (a class beats a tag; between classes, the later rule wins). The caller
 * lays the inline `style` over them.
 */
export function matchStyleSheet(
  sheet: StyleSheet,
  tag: string,
  classAttr: string | undefined,
): [string, string][] {
  const out = new Map<string, string>();
  for (const [prop, { value }] of sheet.byTag.get(tag) ?? []) out.set(prop, value);
  if (classAttr && sheet.byClass.size > 0) {
    const won = new Map<string, { order: number; value: string }>();
    const seen = new Set<string>();
    for (const name of classAttr.split(/\s+/, MAX_CLASSES)) {
      if (!name || seen.has(name)) continue;
      seen.add(name);
      for (const [prop, d] of sheet.byClass.get(name) ?? []) {
        const old = won.get(prop);
        if (!old || d.order > old.order) won.set(prop, d);
      }
    }
    for (const [prop, { value }] of won) out.set(prop, value);
  }
  return [...out];
}
