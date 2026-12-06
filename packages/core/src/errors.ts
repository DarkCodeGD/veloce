/**
 * Errors that are meant to be read and acted on, by a human or by an AI agent.
 *
 * Every error carries a machine-readable `code`, a plain-language `message`, and
 * where possible a `hint` that says how to fix the call (valid IDs, nearest matches…).
 */
import type { z } from "zod";

export type ErrorCode =
  /** Input doesn't match the schema. */
  | "INVALID"
  /** A referenced slide/node/asset doesn't exist. */
  | "NOT_FOUND"
  /** Something with that ID already exists. */
  | "CONFLICT"
  /** Valid input, but the operation isn't allowed (remove root, move into own child…). */
  | "FORBIDDEN";

export interface ErrorInfo {
  code: ErrorCode;
  message: string;
  hint?: string;
  /** Dotted path to the offending value, e.g. `ops[2].node.width`. */
  path?: string;
}

export class VeloceError extends Error {
  readonly code: ErrorCode;
  readonly hint?: string;
  readonly path?: string;

  constructor(code: ErrorCode, message: string, options: { hint?: string; path?: string } = {}) {
    super(message);
    this.name = "VeloceError";
    this.code = code;
    if (options.hint !== undefined) this.hint = options.hint;
    if (options.path !== undefined) this.path = options.path;
  }

  toJSON(): ErrorInfo {
    return {
      code: this.code,
      message: this.message,
      ...(this.hint !== undefined && { hint: this.hint }),
      ...(this.path !== undefined && { path: this.path }),
    };
  }
}

/** `["ops", 2, "node", "width"]` → `"ops[2].node.width"`. */
export function formatPath(path: readonly PropertyKey[]): string {
  let out = "";
  for (const key of path) {
    if (typeof key === "number") out += `[${key}]`;
    else out += out ? `.${String(key)}` : String(key);
  }
  return out;
}

type Issue = z.core.$ZodIssue;

/**
 * Zod reports a failed union as one vague "Invalid input" issue holding each branch's
 * issues. If one branch got further into the value (its issues have longer paths), that
 * branch is what the caller meant, so we report its issues instead.
 */
function bestIssues(issue: Issue): Issue[] {
  if (issue.code !== "invalid_union" || issue.errors.length === 0) return [issue];
  const depth = (issues: Issue[]) => Math.max(...issues.map((i) => i.path.length));
  const ranked = issue.errors
    .filter((branch) => branch.length > 0)
    .map((branch) => ({ branch, depth: depth(branch) }))
    .sort((a, b) => b.depth - a.depth || a.branch.length - b.branch.length);
  const best = ranked[0];
  // No branch got past the top-level type check → the union's own message is the clearest.
  if (!best || best.depth === 0) return [issue];
  return best.branch
    .flatMap(bestIssues)
    .map((inner) => ({ ...inner, path: [...issue.path, ...inner.path] }));
}

const KIND_WORDS: Record<string, string> = {
  string: "text (a string)",
  number: "a number",
  boolean: "true or false",
  array: "a list",
  object: "an object",
};

/**
 * A union that failed on its first check says only "Invalid input". Name what its branches
 * expected (a number or "forever", text or a number), but only when every branch failed on
 * the value's type or its exact value: a branch that failed on anything else (a range, a
 * pattern) isn't described, and listing the others alone would hide it, so the message
 * stays as it was. Text content (a string or a list of paragraphs) is said plainly.
 */
function unionMessage(issue: Issue, path: readonly PropertyKey[]): string {
  if (issue.code !== "invalid_union" || issue.message !== "Invalid input") return issue.message;
  const kinds = new Set<string>();
  const literals: string[] = [];
  for (const branch of issue.errors) {
    const top = branch.filter((inner) => inner.path.length === 0);
    if (top.length === 0) return issue.message;
    for (const inner of top) {
      if (inner.code === "invalid_type") kinds.add(inner.expected);
      else if (inner.code === "invalid_value") {
        for (const v of inner.values) literals.push(JSON.stringify(v) ?? String(v));
      } else return issue.message;
    }
  }
  // A text layer's content: the string-or-paragraphs union, by its shape, not only its name.
  const richText = kinds.size === 2 && kinds.has("string") && kinds.has("array");
  if (richText && literals.length === 0 && path.at(-1) === "content") {
    return "expected text (a string) or rich text paragraphs (an array of paragraph objects)";
  }
  const expected = [...[...kinds].map((k) => KIND_WORDS[k] ?? k), ...new Set(literals)];
  if (expected.length === 0) return issue.message;
  return `${issue.message}: expected ${expected.join(" or ")}`;
}

/** Readable one-line summary of Zod issues, capped so an agent's context isn't flooded. */
export function formatIssues(
  issues: readonly Issue[],
  basePath: readonly PropertyKey[] = [],
  max = 5,
): string {
  const flat = issues.flatMap(bestIssues);
  const lines = flat.slice(0, max).map((issue) => {
    const where = formatPath([...basePath, ...issue.path]);
    const message = unionMessage(issue, [...basePath, ...issue.path]);
    return where ? `${where}: ${message}` : message;
  });
  if (flat.length > max) lines.push(`(+${flat.length - max} more)`);
  return lines.join("; ");
}

/** Parse with a schema or throw an INVALID VeloceError with a readable message. */
export function parseOrThrow<S extends z.ZodType>(
  schema: S,
  value: unknown,
  basePath: readonly PropertyKey[] = [],
): z.output<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const path = formatPath([...basePath, ...(result.error.issues[0]?.path ?? [])]);
  throw new VeloceError("INVALID", formatIssues(result.error.issues, basePath), {
    ...(path && { path }),
  });
}
