/**
 * Errors that are meant to be read and acted on, by a human or by an AI agent.
 *
 * Every error carries a machine-readable `code`, a plain-language `message`, and
 * where possible a `hint` that says how to fix the call (valid IDs, nearest matches…).
 */
import type { z } from "zod";
import { suggest } from "./suggest.js";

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

/** What the zod internals we read look like (`_zod.def`, stable across v4 minors). */
interface ZodLike {
  _zod?: {
    def?: {
      type?: string;
      shape?: Record<string, ZodLike>;
      innerType?: ZodLike;
      options?: ZodLike[];
      element?: ZodLike;
      values?: unknown[];
    };
  };
}

/** The zod schemas `schema` has at `path` (a union can have several, a wrapper is seen through). */
function schemasAt(schema: ZodLike, path: readonly PropertyKey[], value?: unknown): ZodLike[] {
  const def = schema._zod?.def;
  if (!def) return [];
  if (def.innerType) return schemasAt(def.innerType, path, value);
  if (def.type === "union" && def.options) {
    // With the input at hand, a union's options whose literal keys (`op`, `type`) disagree
    // with it are the wrong shape: another op's keys must not be suggested.
    const fits = def.options.filter((o) => !contradicts(o, value));
    return (fits.length > 0 ? fits : def.options).flatMap((o) => schemasAt(o, path, value));
  }
  const [head, ...rest] = path;
  if (head === undefined) return [schema];
  const at = (key: PropertyKey): unknown =>
    value && typeof value === "object" ? (value as Record<PropertyKey, unknown>)[key] : undefined;
  if (def.type === "array" && def.element) return schemasAt(def.element, rest, at(head));
  const child = typeof head === "string" ? def.shape?.[head] : undefined;
  return child ? schemasAt(child, rest, at(head)) : [];
}

/** True when `value` is an object whose literal-typed field (a discriminator) differs from `option`'s. */
function contradicts(option: ZodLike, value: unknown): boolean {
  const shape = option._zod?.def?.shape;
  if (!shape || !value || typeof value !== "object") return false;
  return Object.entries(shape).some(([key, field]) => {
    const def = field._zod?.def;
    const given = (value as Record<string, unknown>)[key];
    return (
      def?.type === "literal" && def.values && given !== undefined && !def.values.includes(given)
    );
  });
}

/**
 * The keys a schema accepts at `path`, for "did you mean" on an unrecognized key: the object
 * there (or the objects of a union there). Undefined when `path` isn't an object in it.
 */
export function schemaKeysAt(
  schema: unknown,
  path: readonly PropertyKey[],
  /** The input being checked: narrows unions (an op's own keys) by their literal fields. */
  value?: unknown,
): string[] | undefined {
  const keys = schemasAt(schema as ZodLike, path, value).flatMap((s) =>
    Object.keys(s._zod?.def?.shape ?? {}),
  );
  return keys.length > 0 ? [...new Set(keys)] : undefined;
}

/** `Unrecognized key: "colour"` → the same with ` (did you mean "color"?)`. */
function withKeyHints(
  message: string,
  keys: readonly string[],
  valid: readonly string[] | undefined,
  op?: unknown,
): string {
  if (!valid) return message;
  // animation.update finds the animation by its own ID: a slide is never part of it.
  if (op === "animation.update" && keys.some((k) => k === "slide" || k === "slideId")) {
    return `${message} (animation.update takes only the animation's ID: { "op": "animation.update", "id": "<animation id>", "set": { … } }, no slide; animation.insert is the one that takes slideId)`;
  }
  // A third coordinate on a point: nearness is the layer's `depth` (2.5D, D112).
  if (keys.includes("z") && valid.includes("x") && valid.includes("y") && !valid.includes("z")) {
    return `${message} (positions are 2D, { "x", "y" }: a layer's nearness to the viewer is its own "depth" field, shown inside a frame with a "perspective")`;
  }
  const hints = keys.flatMap((key) => {
    const close = suggest(
      key,
      valid.filter((k) => !keys.includes(k) && k !== key),
    );
    return close.length ? [`"${key}" → ${close.map((c) => `"${c}"`).join(" or ")}`] : [];
  });
  if (hints.length) return `${message} (did you mean ${hints.join(", ")}?)`;
  // A short, known key list is worth showing whole when nothing is close.
  const accepted = valid.filter((k) => !keys.includes(k));
  return accepted.length > 0 && accepted.length <= 8
    ? `${message} (accepted here: ${accepted.join(", ")})`
    : message;
}

/**
 * Readable one-line summary of Zod issues, capped so an agent's context isn't flooded.
 * `validKeys` (the keys a schema accepts at an issue's path, see `schemaKeysAt`) lets an
 * unrecognized key say what it was probably meant to be.
 */
export function formatIssues(
  issues: readonly Issue[],
  basePath: readonly PropertyKey[] = [],
  max = 5,
  validKeys?: (path: readonly PropertyKey[]) => readonly string[] | undefined,
  /** The input the issues are about: lets key hints know which op the object is. */
  input?: unknown,
): string {
  const flat = issues.flatMap(bestIssues);
  const lines = flat.slice(0, max).map((issue) => {
    const where = formatPath([...basePath, ...issue.path]);
    let message = unionMessage(issue, [...basePath, ...issue.path]);
    if (issue.code === "unrecognized_keys" && validKeys) {
      message = withKeyHints(
        message,
        issue.keys,
        validKeys(issue.path),
        valueAt(input, issue.path)?.op,
      );
    }
    return where ? `${where}: ${message}` : message;
  });
  if (flat.length > max) lines.push(`(+${flat.length - max} more)`);
  return lines.join("; ");
}

function valueAt(root: unknown, path: readonly PropertyKey[]): { op?: unknown } | undefined {
  let cur = root;
  for (const key of path) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = (cur as Record<PropertyKey, unknown>)[key];
  }
  return cur && typeof cur === "object" ? (cur as { op?: unknown }) : undefined;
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
  throw new VeloceError(
    "INVALID",
    formatIssues(result.error.issues, basePath, 5, (at) => schemaKeysAt(schema, at, value), value),
    { ...(path && { path }) },
  );
}
