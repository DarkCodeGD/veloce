/**
 * "Did you mean…?" helpers, so a typo'd ID turns into a one-shot fix instead of a guessing game.
 */

/** Classic edit distance (insert/delete/substitute), O(a·b) time, O(b) memory. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min((prev[j] ?? 0) + 1, (curr[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    prev = curr;
  }
  return prev[b.length] ?? 0;
}

/**
 * The closest candidates to `input` (only those tied for the best distance, up to `max`).
 * Listing a clearly-worse runner-up ("card-1-title" for "card-2-titel") only adds noise.
 */
export function suggest(input: string, candidates: Iterable<string>, max = 3): string[] {
  const threshold = Math.max(2, Math.floor(input.length / 3));
  const close = [...new Set(candidates)]
    .map((candidate) => ({ candidate, distance: levenshtein(input, candidate) }))
    // Every letter replaced isn't a near miss ("z" for "x"): something must be shared.
    .filter(
      ({ candidate, distance }) =>
        distance <= threshold && distance < Math.max(input.length, candidate.length),
    );
  const best = Math.min(...close.map((c) => c.distance));
  return close
    .filter(({ distance }) => distance === best)
    .sort((a, b) => a.candidate.localeCompare(b.candidate))
    .slice(0, max)
    .map(({ candidate }) => candidate);
}

/** Where an agent can list every ID of a kind, for the "too many to show" message. */
const LISTED_BY: Record<string, string> = {
  node: "get_deck_summary",
  slide: "get_deck_summary",
  animation: "get_slide",
  deck: "list_decks",
};

/** Past this many candidates a list of them is noise: show the nearest few instead. */
const MANY = 12;

/**
 * The `max` candidates nearest to `input`, best first: by edit distance, with a candidate
 * that contains the input (or is contained in it) or shares its start counted as closer.
 * Always returns something, unlike `suggest`, which only returns real near misses.
 */
export function nearest(input: string, candidates: Iterable<string>, max = 5): string[] {
  const needle = input.toLowerCase().slice(0, 80);
  const scored = [...new Set(candidates)].map((candidate) => {
    const hay = candidate.toLowerCase();
    let score = levenshtein(needle, hay.slice(0, 80));
    const shorter = Math.min(needle.length, hay.length);
    if (shorter >= 3 && (hay.includes(needle) || needle.includes(hay))) {
      score = Math.min(score, 0.5 + Math.abs(hay.length - needle.length) / 100);
    }
    let prefix = 0;
    while (prefix < shorter && needle[prefix] === hay[prefix]) prefix++;
    if (prefix >= 3) score -= prefix / 2;
    return { candidate, score };
  });
  return scored
    .sort((a, b) => a.score - b.score || a.candidate.localeCompare(b.candidate))
    .slice(0, max)
    .map(({ candidate }) => candidate);
}

/** `"Did you mean "title"?"`, or a short list of valid values when nothing is close. */
export function notFoundHint(input: string, candidates: readonly string[], what: string): string {
  const close = suggest(input, candidates);
  if (close.length) {
    const guess = `Did you mean ${close.map((c) => `"${c}"`).join(" or ")}?`;
    // Several equally close ("s8" → s1, s2, s3): show them all when there are few.
    const all =
      close.length > 1 && candidates.length <= 15
        ? ` All ${what} IDs: ${candidates.map((c) => `"${c}"`).join(", ")}.`
        : "";
    return `${guess}${all}`;
  }
  if (!candidates.length) return `There are no ${what}s yet.`;
  if (candidates.length > MANY) {
    const near = nearest(input, candidates).map((c) => `"${c}"`);
    const lister = LISTED_BY[what];
    return `Nearest of ${candidates.length} ${what} IDs: ${near.join(", ")}.${lister ? ` ${lister} lists every ID.` : ""}`;
  }
  const shown = candidates.slice(0, 15).map((c) => `"${c}"`);
  const more =
    candidates.length > shown.length ? ` (+${candidates.length - shown.length} more)` : "";
  return `Valid ${what} IDs: ${shown.join(", ")}${more}.`;
}
