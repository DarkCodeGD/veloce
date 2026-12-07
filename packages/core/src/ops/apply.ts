/**
 * Applying a single op: validate → produce the next deck immutably → return the exact inverse.
 *
 * `applyOp` expects a schema-valid op (use `applyTransaction`, which validates input from the
 * outside world). It throws `VeloceError`s with hints written for whoever made the call,
 * human or agent, e.g. "Node "titel" not found. Did you mean "title"?".
 */
import { assetUsage } from "../assets.js";
import {
  type ApplyContext,
  assertAssetsExist,
  assertDepth,
  assertElementsValid,
  assertNewIds,
  subtreeIds,
} from "../checks.js";
import {
  caseClash,
  componentNotFound,
  componentProblem,
  componentTargetProblem,
  getComponent,
} from "../components.js";
import {
  constrainResized,
  frameResize,
  LAYER_BOX_FIELDS,
  type LayerBox,
  type LayerPlacement,
} from "../constraints.js";
import { parseOrThrow, VeloceError } from "../errors.js";
import { deepEqual, diffPatch, type JsonObject, mergePatch } from "../json.js";
import {
  getPreset,
  inlinePatch,
  presetNotFoundHint,
  presetProblem,
  presetUses,
} from "../presets.js";
import { type Animation, AnimationSchema } from "../schema/animation.js";
import { MAX_COMPONENTS } from "../schema/component.js";
import { type Deck, DeckMetaSchema, type Slide, SlideFieldsSchema } from "../schema/deck.js";
import { ElementNodeSchema, FrameFieldsSchema, type FrameNode, type Node } from "../schema/node.js";
import { MAX_PRESETS } from "../schema/preset.js";
import { notFoundHint, suggest } from "../suggest.js";
import {
  type AnimationLocation,
  animationIds,
  animationProblem,
  animationsTargeting,
  findAnimation,
} from "../timeline.js";
import {
  collectIds,
  containsNode,
  findNode,
  findSlide,
  type NodeLocation,
  replaceSlide,
  type SlideLocation,
  subtreeHeight,
  updateAtPath,
  walkNodes,
} from "../tree.js";
import type { Op } from "./schema.js";

export interface OpResult {
  deck: Deck;
  /** Applying this to `deck` restores the deck the op was applied to. */
  inverse: Op;
}

type OpOf<T extends Op["op"]> = Extract<Op, { op: T }>;

export function applyOp(deck: Deck, op: Op, ctx: ApplyContext = {}): OpResult {
  switch (op.op) {
    case "slide.insert":
      return slideInsert(deck, op, ctx);
    case "slide.remove":
      return slideRemove(deck, op);
    case "slide.move":
      return slideMove(deck, op);
    case "slide.update":
      return slideUpdate(deck, op);
    case "node.insert":
      return nodeInsert(deck, op, ctx);
    case "node.remove":
      return nodeRemove(deck, op);
    case "node.move":
      return nodeMove(deck, op);
    case "node.update":
      return nodeUpdate(deck, op, ctx);
    case "animation.insert":
      return animationInsert(deck, op, ctx);
    case "animation.remove":
      return animationRemove(deck, op);
    case "animation.move":
      return animationMove(deck, op);
    case "animation.update":
      return animationUpdate(deck, op, ctx);
    case "deck.updateMeta":
      return deckUpdateMeta(deck, op);
    case "deck.setTheme":
      return {
        deck: { ...deck, theme: op.theme },
        inverse: { op: "deck.setTheme", theme: deck.theme },
      };
    case "deck.setFooter":
      return deckSetFooter(deck, op);
    case "deck.setMotionLevel": {
      const { motionLevel: before, ...rest } = deck;
      return {
        deck: op.level ? { ...rest, motionLevel: op.level } : rest,
        inverse: { op: "deck.setMotionLevel", level: before ?? null },
      };
    }
    case "asset.add":
      return assetAdd(deck, op);
    case "asset.remove":
      return assetRemove(deck, op);
    case "component.save":
      return componentSave(deck, op, ctx);
    case "component.remove":
      return componentRemove(deck, op);
    case "preset.save":
      return presetSave(deck, op, ctx);
    case "preset.remove":
      return presetRemove(deck, op);
  }
}

// ── Slides ───────────────────────────────────────────────────────────────────────────

function slideInsert(deck: Deck, op: OpOf<"slide.insert">, ctx: ApplyContext): OpResult {
  const { slide } = op;
  const index = resolveIndex(op.index, deck.slides.length, "the deck's slides");
  assertNewIds(collectIds(deck), [
    slide.id,
    ...subtreeIds(slide.root),
    ...(slide.animations ?? []).map((a) => a.id),
  ]);
  assertDepth(0, subtreeHeight(slide.root));
  assertAssetsExist(deck, slide, slide.id);
  assertElementsValid(slide.root, ctx, "slide.root");
  for (const [i, animation] of (slide.animations ?? []).entries()) {
    assertAnimationFits(deck, slide, animation, ctx, `slide.animations[${i}]`);
  }
  return {
    deck: { ...deck, slides: deck.slides.toSpliced(index, 0, slide) },
    inverse: { op: "slide.remove", id: slide.id },
  };
}

function slideRemove(deck: Deck, op: OpOf<"slide.remove">): OpResult {
  const { slide, index } = requireSlide(deck, op.id);
  return {
    deck: { ...deck, slides: deck.slides.toSpliced(index, 1) },
    inverse: { op: "slide.insert", slide, index },
  };
}

function slideMove(deck: Deck, op: OpOf<"slide.move">): OpResult {
  const { slide, index } = requireSlide(deck, op.id);
  const target = resolveIndex(op.index, deck.slides.length - 1, "the deck's slides", true);
  const slides = deck.slides.toSpliced(index, 1).toSpliced(target, 0, slide);
  return { deck: { ...deck, slides }, inverse: { op: "slide.move", id: op.id, index } };
}

function slideUpdate(deck: Deck, op: OpOf<"slide.update">): OpResult {
  const { slide, index } = requireSlide(deck, op.id);
  const { root, animations, ...fields } = slide;
  forbidKeys(op.set, {
    id: "IDs can't change. Insert a new slide and remove this one instead.",
    root: `Edit the slide's content with node ops on its root frame "${root.id}".`,
    ...Object.fromEntries(
      ["layout", "padding", "style", "perspective"].map((key) => [
        key,
        `A slide's ${key} belongs to its root frame: { "op": "node.update", "id": "${root.id}", "set": { "${key}": … } }.${
          key === "layout" && typeof op.set.layout === "string"
            ? ` A named slide layout (like "Title and content") can only start a new slide: upsert_slide { "slide": { "use": "<name>", "with": { … } } }; an existing slide keeps its structure, so rebuild it that way (upsert_slide with its ID) or change its root frame's layout object ({ "mode": "stack", … }).`
            : ""
        }`,
      ]),
    ),
    animations:
      "Edit animations one at a time with animation.insert, animation.update, animation.move and animation.remove.",
  });
  const next = parseOrThrow(SlideFieldsSchema, mergePatch(fields, op.set), ["set"]);
  assertAssetsExist(deck, next.background, slide.id);
  return {
    deck: replaceSlide(deck, index, withAnimations({ ...next, root }, animations ?? [])),
    inverse: { op: "slide.update", id: op.id, set: inversePatch(next, fields) },
  };
}

// ── Nodes ────────────────────────────────────────────────────────────────────────────

function nodeInsert(deck: Deck, op: OpOf<"node.insert">, ctx: ApplyContext): OpResult {
  const parent = requireFrame(deck, op.parentId);
  const index = resolveIndex(op.index, parent.node.children.length, `"${op.parentId}"'s children`);
  assertNewIds(collectIds(deck), subtreeIds(op.node));
  assertDepth(parent.path.length + 1, subtreeHeight(op.node));
  assertAssetsExist(deck, op.node, op.node.id);
  assertElementsValid(op.node, ctx, "node");
  let next = insertChild(deck, parent, index, op.node);
  if (op.animations?.length) {
    // Put back the animations that removing this node took with it, where they were.
    assertNewIds(
      collectIds(deck),
      op.animations.map((p) => p.animation.id),
    );
    const slide = next.slides[parent.slideIndex] as Slide;
    const list = [...(slide.animations ?? [])];
    for (const [i, { index: at, animation }] of op.animations.entries()) {
      assertAnimationFits(deck, slide, animation, ctx, `animations[${i}].animation`);
      list.splice(resolveIndex(at, list.length, `slide "${slide.id}"'s animations`), 0, animation);
    }
    next = replaceSlide(next, parent.slideIndex, withAnimations(slide, list));
  }
  return { deck: next, inverse: { op: "node.remove", id: op.node.id } };
}

function nodeRemove(deck: Deck, op: OpOf<"node.remove">): OpResult {
  const loc = requireNode(deck, op.id);
  const parent = requireNonRoot(
    loc,
    "removed",
    "Remove the slide with slide.remove, or remove the root's children.",
  );
  // Its animations (and its children's) go with it, in the same op (D101 §2.3).
  const removed = animationsTargeting(loc.slide, new Set(subtreeIds(loc.node)));
  let next = removeChild(deck, loc);
  if (removed.length > 0) {
    const gone = new Set(removed.map((r) => r.animation));
    const slide = next.slides[loc.slideIndex] as Slide;
    const rest = (slide.animations ?? []).filter((a) => !gone.has(a));
    next = replaceSlide(next, loc.slideIndex, withAnimations(slide, rest));
  }
  return {
    deck: next,
    inverse: {
      op: "node.insert",
      parentId: parent.id,
      node: loc.node,
      index: loc.index,
      ...(removed.length > 0 && { animations: removed }),
    },
  };
}

function nodeMove(deck: Deck, op: OpOf<"node.move">): OpResult {
  const loc = requireNode(deck, op.id);
  const oldParent = requireNonRoot(loc, "moved", "Move its children instead.");
  requireFrame(deck, op.parentId);
  if (containsNode(loc.node, op.parentId)) {
    throw new VeloceError(
      "FORBIDDEN",
      `Can't move "${op.id}" into itself or one of its own children`,
    );
  }
  const destination = findNode(deck, op.parentId);
  if (destination && destination.slide.id !== loc.slide.id) {
    const animated = animationsTargeting(loc.slide, new Set(subtreeIds(loc.node)));
    if (animated.length > 0) {
      throw new VeloceError(
        "FORBIDDEN",
        `Can't move "${op.id}" to another slide: ${quoteList(animated.map((a) => a.animation.id))} on slide "${loc.slide.id}" animate it`,
        {
          hint: "Animations stay on their slide. Remove them first (animation.remove), or insert a copy of the layer on the other slide.",
        },
      );
    }
  }
  const without = removeChild(deck, loc);
  // Paths may have shifted after the removal, so look the target up again.
  const target = findNode(without, op.parentId) as NodeLocation & { node: FrameNode };
  const index = resolveIndex(op.index, target.node.children.length, `"${op.parentId}"'s children`);
  assertDepth(target.path.length + 1, subtreeHeight(loc.node));
  return {
    deck: insertChild(without, target, index, loc.node),
    inverse: { op: "node.move", id: op.id, parentId: oldParent.id, index: loc.index },
  };
}

function nodeUpdate(deck: Deck, op: OpOf<"node.update">, ctx: ApplyContext): OpResult {
  const loc = requireNode(deck, op.id);
  forbidKeys(op.set, {
    id: "IDs can't change. Insert a new node and remove this one instead.",
    kind: "A node can't switch between frame and element. Insert a new node instead.",
    type: "An element's type can't change. Remove it and insert a new element of the other type.",
    children: "Change children with node.insert, node.move and node.remove.",
  });

  let next: Node;
  let before: JsonObject;
  let after: JsonObject;
  /** The inverse's `layers`: every layer this op re-placed, as it was (frames only). */
  let layers: LayerBoxPatch[] | undefined;
  if (loc.node.kind === "frame") {
    if (op.set.props !== undefined) {
      const first = loc.node.children[0]?.id;
      throw new VeloceError(
        "INVALID",
        `"${op.id}" is a frame: frames have no props (their look is "style", their content is their children).`,
        {
          path: "set.props",
          hint: first
            ? `To change what's inside, node.update its layers, like "${first}" (get_slide lists them; an imported SVG's are "${op.id}-1", "${op.id}-2"…). A frame's fill and border go in "style".`
            : 'A frame\'s fill and border go in "style": { "fill": "$color.surface" }.',
        },
      );
    }
    const { children, ...fields } = loc.node;
    const patched = withSizeHint(loc.node, op.set, () =>
      parseOrThrow(FrameFieldsSchema, mergePatch(fields, op.set), ["set"]),
    );
    assertAssetsExist(deck, patched.style, op.id);
    next = { ...patched, children };
    before = fields;
    after = patched;
    // Its layers follow the resize by their constraints (D132), or, with `layers`, take
    // exactly the boxes given (how undo and redo put them back).
    const resized = frameResize(fields, patched) !== null;
    if (op.layers !== undefined) {
      const result = setLayerBoxes(next as FrameNode, op.layers, ctx);
      next = result.frame;
      layers = result.inverse;
    } else if (resized) {
      const placed: LayerPlacement[] = [];
      next = constrainResized(loc.node, next, placed);
      layers = placed.map((p) => ({ id: p.id, set: boxPatch(p.before), from: boxPatch(p.after) }));
    }
  } else {
    if (op.layers !== undefined) {
      throw new VeloceError(
        "INVALID",
        `"${op.id}" is a ${loc.node.type} element: only a frame has layers to place`,
        { path: "layers", hint: 'Leave out "layers": an element resizes on its own.' },
      );
    }
    const patched = withSizeHint(loc.node, op.set, () =>
      parseOrThrow(ElementNodeSchema, mergePatch(loc.node, op.set), ["set"]),
    );
    assertAssetsExist(deck, patched.props, op.id);
    assertElementsValid(patched, ctx, "set");
    next = patched;
    before = loc.node;
    after = patched;
  }

  const root = updateAtPath(loc.slide.root, loc.path, () => next);
  return {
    deck: replaceSlide(deck, loc.slideIndex, { ...loc.slide, root }),
    inverse: {
      op: "node.update",
      id: op.id,
      set: inversePatch(after, before),
      // Always given when the layers were placed (even none), so undo never re-derives.
      ...(layers !== undefined && { layers }),
    },
  };
}

/** A bad `width` / `height` in a node.update, said about the node it's on, with the fix. */
function withSizeHint<T>(node: Node, set: JsonObject, parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    const key = error instanceof VeloceError && error.path?.match(/^set\.(width|height)$/)?.[1];
    if (!key || error.hint) throw error;
    const what = `${node.kind === "frame" ? "frame" : node.type} "${node.id}"`;
    throw new VeloceError(error.code, error.message, {
      path: error.path as string,
      hint: `${what} can't have ${key} ${JSON.stringify(set[key])}: sizes are pixels above 0, or "hug" (fit its content) or "fill" (take the free space). Give it a ${key} like ${node.kind === "element" && node.type === "line" ? 24 : 200}, or null for its default.`,
    });
  }
}

type LayerBoxPatch = { id: string; set: JsonObject; from?: JsonObject };

/** A box as a merge patch: fields it doesn't have are removed (`null`). */
function boxPatch(box: LayerBox): JsonObject {
  const patch: JsonObject = {};
  for (const key of LAYER_BOX_FIELDS) {
    if (Object.hasOwn(box, key)) patch[key] = (box[key] ?? null) as JsonObject[string];
  }
  return patch;
}

const sameValue = (a: unknown, b: unknown) => deepEqual(a ?? null, b ?? null);

/**
 * Set the boxes of layers inside `frame` (`node.update`'s `layers`, D132): box fields only,
 * layers of this frame (at any depth) only. An entry with `from` (what undo and redo write)
 * is a replay: a layer that's gone or left the frame is skipped, and a field another origin
 * changed since (its value isn't `from`'s any more) is left alone, so undoing a resize never
 * fails and never takes back someone else's edit. Without `from`, an unknown layer is an
 * error. Returns the frame and the entries that undo exactly what was applied (with `from`).
 */
function setLayerBoxes(
  frame: FrameNode,
  patches: readonly LayerBoxPatch[],
  ctx: ApplyContext,
): { frame: FrameNode; inverse: LayerBoxPatch[] } {
  const byId = new Map<string, JsonObject[]>();
  const inside = new Map<string, Node>();
  for (const { node } of walkNodes(frame)) if (node !== frame) inside.set(node.id, node);
  for (const [i, { id, set, from }] of patches.entries()) {
    for (const key of Object.keys(set)) {
      if (!(LAYER_BOX_FIELDS as readonly string[]).includes(key)) {
        throw new VeloceError("FORBIDDEN", `"layers" only sets a layer's box, not "${key}"`, {
          path: `layers[${i}].set.${key}`,
          hint: `Use position, width and height here; change "${key}" with its own node.update { "id": "${id}" }.`,
        });
      }
    }
    const node = inside.get(id);
    if (!node) {
      if (from) continue; // a replay: the layer was removed or moved out since
      throw new VeloceError("NOT_FOUND", `"${id}" isn't a layer inside frame "${frame.id}"`, {
        path: `layers[${i}].id`,
        hint: `"layers" places layers of the frame being updated. ${notFoundHint(id, [...inside.keys()], "layer")}`,
      });
    }
    let effective = set;
    if (from) {
      const current = node as unknown as JsonObject;
      effective = Object.fromEntries(
        Object.entries(set).filter(
          ([key]) => !Object.hasOwn(from, key) || sameValue(current[key], from[key]),
        ),
      ) as JsonObject;
      if (Object.keys(effective).length === 0) continue;
    }
    byId.set(id, [...(byId.get(id) ?? []), effective]);
  }
  const inverse: LayerBoxPatch[] = [];
  /** The entry that puts `before` back, expecting what was applied (`after`). */
  const undo = (id: string, after: JsonObject, before: JsonObject) => {
    const set = inversePatch(after, before);
    const from: JsonObject = {};
    for (const key of Object.keys(set)) from[key] = (after[key] ?? null) as JsonObject[string];
    if (Object.keys(set).length > 0) inverse.push({ id, set, from });
  };
  const visit = (node: Node): Node => {
    let next = node;
    const sets = byId.get(node.id);
    if (sets && node !== frame) {
      if (node.kind === "frame") {
        const { children, ...fields } = node;
        let patched: JsonObject = fields;
        for (const set of sets) patched = mergePatch(patched, set) as JsonObject;
        const parsed = parseOrThrow(FrameFieldsSchema, patched, ["layers"]);
        undo(node.id, parsed, fields);
        next = { ...parsed, children };
      } else {
        let patched = node as unknown as JsonObject;
        for (const set of sets) patched = mergePatch(patched, set) as JsonObject;
        const parsed = parseOrThrow(ElementNodeSchema, patched, ["layers"]);
        assertElementsValid(parsed, ctx, "layers");
        undo(node.id, parsed as unknown as JsonObject, node as unknown as JsonObject);
        next = parsed;
      }
    }
    if (next.kind !== "frame") return next;
    let changed = next !== node;
    const children = next.children.map((child) => {
      const visited = visit(child);
      if (visited !== child) changed = true;
      return visited;
    });
    return changed ? { ...next, children } : next;
  };
  return { frame: visit(frame) as FrameNode, inverse };
}

// ── Animations (D110) ─────────────────────────────────────────────────────────────────

function animationInsert(deck: Deck, op: OpOf<"animation.insert">, ctx: ApplyContext): OpResult {
  const { slide, index: slideIndex } = requireSlide(deck, op.slideId);
  const list = slide.animations ?? [];
  const index = resolveIndex(op.index, list.length, `slide "${slide.id}"'s animations`);
  assertNewIds(collectIds(deck), [op.animation.id]);
  assertAnimationFits(deck, slide, op.animation, ctx, "animation");
  return {
    deck: replaceSlide(
      deck,
      slideIndex,
      withAnimations(slide, list.toSpliced(index, 0, op.animation)),
    ),
    inverse: { op: "animation.remove", id: op.animation.id },
  };
}

function animationRemove(deck: Deck, op: OpOf<"animation.remove">): OpResult {
  const { slide, slideIndex, index, animation } = requireAnimation(deck, op.id);
  const list = (slide.animations ?? []).toSpliced(index, 1);
  return {
    deck: replaceSlide(deck, slideIndex, withAnimations(slide, list)),
    inverse: { op: "animation.insert", slideId: slide.id, animation, index },
  };
}

function animationMove(deck: Deck, op: OpOf<"animation.move">): OpResult {
  const { slide, slideIndex, index, animation } = requireAnimation(deck, op.id);
  const list = slide.animations ?? [];
  const target = resolveIndex(op.index, list.length - 1, `slide "${slide.id}"'s animations`, true);
  const moved = list.toSpliced(index, 1).toSpliced(target, 0, animation);
  return {
    deck: replaceSlide(deck, slideIndex, withAnimations(slide, moved)),
    inverse: { op: "animation.move", id: op.id, index },
  };
}

function animationUpdate(deck: Deck, op: OpOf<"animation.update">, ctx: ApplyContext): OpResult {
  const { slide, slideIndex, index, animation } = requireAnimation(deck, op.id);
  forbidKeys(op.set, {
    id: "IDs can't change. Insert a new animation and remove this one instead.",
  });
  const next = parseOrThrow(AnimationSchema, mergePatch(animation, op.set), ["set"]);
  // An effect from a plugin this install lacks may stay while other fields change.
  const keepsEffect = next.effect?.name === animation.effect?.name;
  assertAnimationFits(deck, slide, next, ctx, "set", keepsEffect);
  const list = (slide.animations ?? []).toSpliced(index, 1, next);
  return {
    deck: replaceSlide(deck, slideIndex, withAnimations(slide, list)),
    inverse: { op: "animation.update", id: op.id, set: inversePatch(next, animation) },
  };
}

/** The slide with this animation list; no list at all when it's empty (fields are omitted). */
function withAnimations(slide: Slide, animations: readonly Animation[]): Slide {
  const { animations: _old, ...rest } = slide;
  return animations.length > 0 ? { ...rest, animations: [...animations] } : rest;
}

function assertAnimationFits(
  deck: Deck,
  slide: Slide,
  animation: Animation,
  ctx: ApplyContext,
  at: string,
  allowMissing = false,
) {
  const problem = animationProblem(slide, animation, ctx, deck.presets, deck);
  if (problem && !(allowMissing && problem.missing)) {
    throw new VeloceError(problem.code, problem.message, {
      path: `${at}.${problem.path}`,
      ...(problem.hint && { hint: problem.hint }),
    });
  }
}

function requireAnimation(deck: Deck, id: string): AnimationLocation {
  const found = findAnimation(deck, id);
  if (found) return found;
  const node = findNode(deck, id);
  throw new VeloceError("NOT_FOUND", `Animation "${id}" not found`, {
    hint: node
      ? `"${id}" is a node on slide "${node.slide.id}". Its animations are the ones whose target is "${id}".`
      : notFoundHint(id, animationIds(deck), "animation"),
  });
}

// ── Deck & assets ─────────────────────────────────────────────────────────────────────

function deckUpdateMeta(deck: Deck, op: OpOf<"deck.updateMeta">): OpResult {
  const meta = parseOrThrow(DeckMetaSchema, mergePatch(deck.meta, op.set), ["set"]);
  return {
    deck: { ...deck, meta },
    inverse: { op: "deck.updateMeta", set: inversePatch(meta, deck.meta) },
  };
}

function deckSetFooter(deck: Deck, op: OpOf<"deck.setFooter">): OpResult {
  const { footer: before, ...rest } = deck;
  return {
    deck: op.footer ? { ...rest, footer: op.footer } : rest,
    inverse: { op: "deck.setFooter", footer: before ?? null },
  };
}

function assetAdd(deck: Deck, op: OpOf<"asset.add">): OpResult {
  // Same bytes → same ID → nothing to do. The inverse is the same no-op, so undo keeps the asset.
  if (Object.hasOwn(deck.assets, op.id)) return { deck, inverse: op };
  return {
    deck: { ...deck, assets: { ...deck.assets, [op.id]: op.asset } },
    inverse: { op: "asset.remove", id: op.id },
  };
}

function assetRemove(deck: Deck, op: OpOf<"asset.remove">): OpResult {
  const asset = deck.assets[op.id];
  if (!asset) {
    throw new VeloceError("NOT_FOUND", `Asset ${op.id} isn't in the deck`, {
      hint: notFoundHint(op.id, Object.keys(deck.assets), "asset"),
    });
  }
  const users = assetUsage(deck).get(op.id);
  if (users?.length) {
    throw new VeloceError("FORBIDDEN", `Asset ${op.id} is still used by ${quoteList(users)}`, {
      hint: "Remove or change those slides, nodes or components first.",
    });
  }
  const { [op.id]: _removed, ...assets } = deck.assets;
  return { deck: { ...deck, assets }, inverse: { op: "asset.add", id: op.id, asset } };
}

// ── Components (D94) ──────────────────────────────────────────────────────────────────

function componentSave(deck: Deck, op: OpOf<"component.save">, ctx: ApplyContext): OpResult {
  const { name, component } = op;
  const clash = caseClash(deck, name);
  if (clash) {
    throw new VeloceError("CONFLICT", `A component named "${clash}" already exists`, {
      hint: `Names differ by more than case. Save as "${clash}" to replace it, or pick another name.`,
      path: "name",
    });
  }
  const old = getComponent(deck, name);
  const all = deck.components ?? {};
  if (!old && Object.keys(all).length >= MAX_COMPONENTS) {
    throw new VeloceError("FORBIDDEN", `This deck already has ${MAX_COMPONENTS} components`, {
      hint: "Remove components nobody uses (component.remove) before saving another.",
    });
  }
  const problem = componentProblem(component, ctx.propKeys);
  if (problem) throw problem;
  // A save-time check only (decks loading from disk aren't held to it): a param aimed at a
  // field its node doesn't have fails now, not when a copy is inserted.
  const fieldProblem = componentTargetProblem(
    component,
    ctx.propKeys ?? (() => undefined),
    ctx.propObjectFields,
  );
  if (fieldProblem) throw fieldProblem;
  assertAssetsExist(deck, component, `component "${name}"`);
  assertElementsValid(component.node, ctx, "component.node");
  return {
    deck: { ...deck, components: { ...all, [name]: component } },
    inverse: old
      ? { op: "component.save", name, component: old }
      : { op: "component.remove", name },
  };
}

function componentRemove(deck: Deck, op: OpOf<"component.remove">): OpResult {
  const component = getComponent(deck, op.name);
  if (!component) throw componentNotFound(deck, op.name);
  const { [op.name]: _removed, ...rest } = deck.components ?? {};
  // No components left: the field goes too (optional fields are omitted, not empty).
  const { components: _all, ...without } = deck;
  return {
    deck: Object.keys(rest).length > 0 ? { ...deck, components: rest } : without,
    inverse: { op: "component.save", name: op.name, component },
  };
}

// ── Presets (D119) ────────────────────────────────────────────────────────────────────

function presetSave(deck: Deck, op: OpOf<"preset.save">, ctx: ApplyContext): OpResult {
  const { name, preset } = op;
  const old = getPreset(deck, name);
  // A preset shadows an installed effect of the same name in its deck, so a new one can't
  // take one's name (an old one keeps it: the file means what it meant when it was saved).
  if (!old && ctx.hasEffect?.(name)) {
    throw new VeloceError("CONFLICT", `"${name}" is already an installed effect`, {
      hint: `Pick another name, e.g. "my-${name}". Built-in and plugin effects keep theirs.`,
      path: "name",
    });
  }
  const all = deck.presets ?? {};
  if (!old && Object.keys(all).length >= MAX_PRESETS) {
    throw new VeloceError("FORBIDDEN", `This deck already has ${MAX_PRESETS} presets`, {
      hint: "Remove presets nobody uses (preset.remove) before saving another.",
    });
  }
  const problem = presetProblem(preset, ctx, all);
  // An effect from a plugin this install lacks may stay while the rest changes (like D117 §3).
  const keepsEffect = problem?.missing && old?.effect?.name === preset.effect?.name;
  if (problem && !keepsEffect) {
    throw new VeloceError(problem.code, `Preset "${name}": ${problem.message}`, {
      path: `preset.${problem.path}`,
      ...(problem.hint && { hint: problem.hint }),
    });
  }
  // Every animation that plays it must still suit its layer (a typewriter only on text).
  const presets = { ...all, [name]: preset };
  for (const { slide, animation } of presetUses(deck, name)) {
    const misfit = animationProblem(slide, animation, ctx, presets);
    if (misfit && !misfit.missing) {
      throw new VeloceError(misfit.code, misfit.message, {
        path: "preset",
        hint: `Animation "${animation.id}" on slide "${slide.id}" plays "${name}". Save the change under a new name instead, or change that animation first.`,
      });
    }
  }
  return {
    deck: { ...deck, presets },
    inverse: old ? { op: "preset.save", name, preset: old } : { op: "preset.remove", name },
  };
}

function presetRemove(deck: Deck, op: OpOf<"preset.remove">): OpResult {
  const preset = getPreset(deck, op.name);
  if (!preset) {
    throw new VeloceError("NOT_FOUND", `No preset "${op.name}" in this deck`, {
      hint: presetNotFoundHint(deck, op.name),
      path: "name",
    });
  }
  const uses = presetUses(deck, op.name);
  if (uses.length > 0) {
    const first = uses[0]?.animation as Animation;
    throw new VeloceError(
      "FORBIDDEN",
      `Preset "${op.name}" is still played by ${quoteList(uses.map((u) => u.animation.id))}`,
      {
        hint: `Give each its own copy first, in the same transaction: e.g. { "op": "animation.update", "id": "${first.id}", "set": ${JSON.stringify(inlinePatch(first, deck.presets))} }. Or remove those animations.`,
      },
    );
  }
  const { [op.name]: _removed, ...rest } = deck.presets ?? {};
  // No presets left: the field goes too (optional fields are omitted, not empty).
  const { presets: _all, ...without } = deck;
  return {
    deck: Object.keys(rest).length > 0 ? { ...deck, presets: rest } : without,
    inverse: { op: "preset.save", name: op.name, preset },
  };
}

// ── Helpers ───────────────────────────────────────────────────────────────────────────

function requireSlide(deck: Deck, id: string): SlideLocation {
  const found = findSlide(deck, id);
  if (found) return found;
  const node = findNode(deck, id);
  throw new VeloceError("NOT_FOUND", `Slide "${id}" not found`, {
    hint: node
      ? `"${id}" is a node on slide "${node.slide.id}", not a slide.`
      : notFoundHint(
          id,
          deck.slides.map((s) => s.id),
          "slide",
        ),
  });
}

function requireNode(deck: Deck, id: string): NodeLocation {
  const found = findNode(deck, id);
  if (found) return found;
  const slide = findSlide(deck, id);
  const animation = slide ? null : findAnimation(deck, id);
  throw new VeloceError("NOT_FOUND", `Node "${id}" not found`, {
    hint: slide
      ? `"${id}" is a slide. Its root frame is "${slide.slide.root.id}".`
      : animation
        ? `"${id}" is an animation on slide "${animation.slide.id}" (of "${animation.animation.target}"). Edit it with animation.update.`
        : notFoundHint(id, nodeIds(deck), "node"),
  });
}

/** The IDs that can be a parent: every frame of every slide. */
function frameIds(deck: Deck): string[] {
  return deck.slides.flatMap((s) =>
    [...walkNodes(s.root)].flatMap(({ node }) => (node.kind === "frame" ? [node.id] : [])),
  );
}

/** "s1…s6" for a long run of slide IDs, the list when it's short. */
function slideIdRange(deck: Deck): string {
  const ids = deck.slides.map((s) => s.id);
  return ids.length > 3 ? `${ids[0]}…${ids[ids.length - 1]}` : ids.join(", ");
}

function requireFrame(deck: Deck, id: string): NodeLocation & { node: FrameNode } {
  // A parent is a frame or a slide: when the ID is nothing at all, suggest those (and say
  // what the slide IDs are if it looks like one), not every node in the deck.
  if (!findNode(deck, id) && !findSlide(deck, id) && !findAnimation(deck, id)) {
    const slideIds = deck.slides.map((s) => s.id);
    const looksLikeSlide = /^(?:s|sl|slide)[-_]?\d+$/i.test(id) || suggest(id, slideIds).length > 0;
    throw new VeloceError("NOT_FOUND", `Node "${id}" not found`, {
      // A slide ID is a valid parentId through the agent tools (it means the slide's root frame).
      hint: `${notFoundHint(id, [...slideIds, ...frameIds(deck)], "parent")}${
        looksLikeSlide && slideIds.length
          ? ` "${id}" looks like a slide ID, but the slide IDs are ${slideIdRange(deck)}.`
          : ""
      }`,
    });
  }
  const loc = requireNode(deck, id);
  if (loc.node.kind !== "frame") {
    throw new VeloceError(
      "FORBIDDEN",
      `"${id}" is a ${loc.node.type} element and can't contain children`,
      {
        hint: `Only frames have children. Use its parent frame "${loc.parent?.id}" instead.`,
      },
    );
  }
  return loc as NodeLocation & { node: FrameNode };
}

function requireNonRoot(loc: NodeLocation, verb: string, hint: string): FrameNode {
  if (loc.parent) return loc.parent;
  throw new VeloceError(
    "FORBIDDEN",
    `"${loc.node.id}" is the root frame of slide "${loc.slide.id}" and can't be ${verb}`,
    { hint },
  );
}

function insertChild(deck: Deck, parent: NodeLocation, index: number, node: Node): Deck {
  const root = updateAtPath(parent.slide.root, parent.path, (frame) => {
    const f = frame as FrameNode;
    return { ...f, children: f.children.toSpliced(index, 0, node) };
  });
  return replaceSlide(deck, parent.slideIndex, { ...parent.slide, root });
}

function removeChild(deck: Deck, loc: NodeLocation): Deck {
  const root = updateAtPath(loc.slide.root, loc.path.slice(0, -1), (frame) => {
    const f = frame as FrameNode;
    return { ...f, children: f.children.toSpliced(loc.index, 1) };
  });
  return replaceSlide(deck, loc.slideIndex, { ...loc.slide, root });
}

/**
 * `undefined` → append. Otherwise must be within 0…max. A move needs its index (there's no
 * "append" to omit it for), so its hint names the last place instead.
 */
function resolveIndex(index: number | undefined, max: number, what: string, move = false): number {
  if (index === undefined) return max;
  if (index > max) {
    throw new VeloceError("INVALID", `Index ${index} is out of range for ${what} (0–${max})`, {
      hint: move ? `Use ${max} to move it to the end.` : "Omit the index to append at the end.",
    });
  }
  return index;
}

function forbidKeys(patch: JsonObject, rules: Record<string, string>): void {
  for (const [key, hint] of Object.entries(rules)) {
    if (Object.hasOwn(patch, key)) {
      throw new VeloceError("FORBIDDEN", `"${key}" can't be changed with an update`, {
        hint,
        path: `set.${key}`,
      });
    }
  }
}

/** Merge patch that turns `after` back into `before`. */
function inversePatch(after: JsonObject, before: JsonObject): JsonObject {
  return (diffPatch(after, before) as JsonObject | undefined) ?? {};
}

function nodeIds(deck: Deck): string[] {
  return deck.slides.flatMap((s) => [...walkNodes(s.root)].map(({ node }) => node.id));
}

function quoteList(items: readonly string[], max = 10): string {
  const shown = items
    .slice(0, max)
    .map((i) => `"${i}"`)
    .join(", ");
  return items.length > max ? `${shown} (+${items.length - max} more)` : shown;
}
