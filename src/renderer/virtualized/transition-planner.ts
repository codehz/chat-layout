import type { Node } from "../../types";
import type { VisibleWindowResult } from "./solver";
import { readCurrentVisualState } from "./transition-render";
import type {
  ActiveItemTransition,
  BoundaryInsertDirection,
  LayerAnimation,
  ScalarAnimation,
  TransitionPlanningAdapter,
  VisibleRange,
} from "./transition-runtime";
import type { VisibilitySnapshot } from "./transition-snapshot";
import type {
  StoredTransitionEntry,
  TransitionStore,
} from "./transition-store";
import { ALPHA_EPSILON } from "./virtualized-types";

function normalizeDuration(duration: number | undefined): number {
  return Math.max(
    0,
    typeof duration === "number" && Number.isFinite(duration) ? duration : 0,
  );
}

function createScalarAnimation(
  from: number,
  to: number,
  startTime: number,
  duration: number,
): ScalarAnimation {
  return {
    from,
    to,
    startTime,
    duration,
  };
}

function createLayerAnimation<C extends CanvasRenderingContext2D>(
  node: Node<C>,
  fromAlpha: number,
  toAlpha: number,
  startTime: number,
  duration: number,
  fromTranslateY: number,
  toTranslateY: number,
): LayerAnimation<C> {
  return {
    node,
    alpha: createScalarAnimation(fromAlpha, toAlpha, startTime, duration),
    translateY: createScalarAnimation(
      fromTranslateY,
      toTranslateY,
      startTime,
      duration,
    ),
  };
}

// The snapshot uses the pre-change identity; the live window uses the new index.
export function canAnimateExistingItem<T extends {}>(params: {
  index: number;
  item: T;
  position: number | undefined;
  offset: number;
  snapshot: VisibilitySnapshot<T>;
  resolveVisibleWindow: () => VisibleWindowResult<unknown>;
  readOuterVisibleRange: (
    top: number,
    height: number,
  ) => VisibleRange | undefined;
}): boolean {
  if (params.index < 0) {
    return false;
  }
  if (params.snapshot.matchesCurrentState(params.position, params.offset)) {
    return params.snapshot.tracks(params.item, "drawn");
  }
  const { window } = params.resolveVisibleWindow();
  return window.drawList.some(
    (entry) =>
      entry.index === params.index &&
      params.readOuterVisibleRange(entry.offset + window.shift, entry.height) !=
        null,
  );
}

export function planExistingItemTransition<
  C extends CanvasRenderingContext2D,
  T extends {},
>(
  item: T,
  index: number,
  change: { type: "update"; nextItem: T } | { type: "delete" },
  duration: number | undefined,
  now: number,
  ctx: TransitionPlanningAdapter<C, T>,
  snapshot: VisibilitySnapshot<T>,
  store: TransitionStore<C, T>,
): ActiveItemTransition<C> | undefined {
  const ms = normalizeDuration(duration);
  if (
    ms <= 0 ||
    !canAnimateExistingItem({
      index,
      item,
      position: ctx.position,
      offset: ctx.offset,
      snapshot,
      resolveVisibleWindow: ctx.resolveVisibleWindow,
      readOuterVisibleRange: ctx.readOuterVisibleRange,
    })
  )
    return undefined;
  const current = readCurrentVisualState(item, now, store, ctx);
  const layers: LayerAnimation<C>[] = [];
  if (current.alpha > ALPHA_EPSILON)
    layers.push(
      createLayerAnimation(
        current.node,
        current.alpha,
        0,
        now,
        ms,
        current.translateY,
        0,
      ),
    );
  let height = 0;
  if (change.type === "update") {
    const node = ctx.renderItem(change.nextItem);
    height = ctx.measureNode(node).height;
    if (!Number.isFinite(height)) return undefined;
    layers.push(
      createLayerAnimation(node, 0, 1, now, ms, current.translateY, 0),
    );
  }
  return {
    kind: change.type,
    layers,
    height: createScalarAnimation(current.height, height, now, ms),
    retention: "drawn",
  };
}

export function planBoundaryInsertTransition<
  C extends CanvasRenderingContext2D,
  T extends {},
>(
  direction: BoundaryInsertDirection,
  count: number,
  duration: number | undefined,
  now: number,
  ctx: TransitionPlanningAdapter<C, T>,
  snapshot: VisibilitySnapshot<T>,
): StoredTransitionEntry<C, T>[] | undefined {
  const normalizedDuration = normalizeDuration(duration);
  if (count <= 0 || normalizedDuration <= 0) {
    return undefined;
  }
  const start = direction === "push" ? ctx.items.length - count : 0;
  const end =
    direction === "push" ? ctx.items.length : Math.min(count, ctx.items.length);
  if (start < 0 || end <= start) return undefined;
  const matchesBoundaryState = snapshot.matchesBoundaryInsertState(
    direction,
    count,
    ctx.position,
    ctx.offset,
  );
  const matchesFollowState = snapshot.matchesFollowBoundaryInsertState(
    direction,
    count,
    ctx.position,
    ctx.offset,
  );
  const matchesEmptyState = snapshot.matchesEmptyBoundaryInsertState(
    direction,
    count,
    ctx.position,
    ctx.offset,
  );
  if (!matchesBoundaryState && !matchesFollowState && !matchesEmptyState) {
    if (!snapshot.hasSnapshot) return undefined;
    const { window } = ctx.resolveVisibleWindow();
    if (
      !window.drawList.some(
        (entry) =>
          entry.index >= start &&
          entry.index < end &&
          ctx.readOuterVisibleRange(
            entry.offset + window.shift,
            entry.height,
          ) != null,
      )
    )
      return undefined;
  }
  const animateHeight = !(
    direction === "unshift" &&
    matchesFollowState &&
    !matchesBoundaryState &&
    !matchesEmptyState
  );
  const entries: StoredTransitionEntry<C, T>[] = [];
  for (let index = start; index < end; index += 1) {
    const item = ctx.items.at(index);
    if (item == null) {
      continue;
    }
    const node = ctx.renderItem(item);
    const height = ctx.measureNode(node).height;
    if (!Number.isFinite(height) || height < 0) {
      return undefined;
    }
    entries.push({
      item,
      transition: {
        kind: "insert",
        layers: [
          createLayerAnimation(node, 0, 1, now, normalizedDuration, 0, 0),
        ],
        height: createScalarAnimation(
          animateHeight ? 0 : height,
          height,
          now,
          normalizedDuration,
        ),
        retention: "drawn",
      },
    });
  }
  return entries.length === 0 ? undefined : entries;
}
