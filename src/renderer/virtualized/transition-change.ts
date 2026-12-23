import type { ListStateChange } from "../list-state";
import {
  planBoundaryInsertTransition,
  planExistingItemTransition,
} from "./transition-planner";
import type {
  ActiveItemTransition,
  TransitionLifecycleAdapter,
  TransitionPlanningAdapter,
} from "./transition-runtime";
import type { VisibilitySnapshot } from "./transition-snapshot";
import type { TransitionStore } from "./transition-store";
import type { AutoFollowBoundary } from "./virtualized-types";

function resolveAutoFollowBoundaryRisk<
  C extends CanvasRenderingContext2D,
  T extends {},
>(
  index: number,
  ctx: TransitionPlanningAdapter<C, T>,
  snapshot: VisibilitySnapshot<T>,
): AutoFollowBoundary | undefined {
  const drawnRange = snapshot.readDrawnIndexRange();
  if (
    index < 0 ||
    !snapshot.hasSnapshot ||
    drawnRange == null ||
    !Number.isFinite(drawnRange.minIndex) ||
    !Number.isFinite(drawnRange.maxIndex)
  ) {
    return undefined;
  }
  if (ctx.anchorMode === "bottom") {
    return index <= drawnRange.minIndex ? "top" : undefined;
  }
  return index >= drawnRange.maxIndex ? "bottom" : undefined;
}

function endTransitionAutoFollowObservation<
  C extends CanvasRenderingContext2D,
  T extends {},
>(
  transition: ActiveItemTransition<C> | undefined,
  lifecycle: TransitionLifecycleAdapter<T>,
): void {
  if (transition?.observedAutoFollowBoundary == null) {
    return;
  }
  lifecycle.endAutoFollowBoundaryObservation(
    transition.observedAutoFollowBoundary,
  );
}

export function handleTransitionStateChange<
  C extends CanvasRenderingContext2D,
  T extends {},
>(
  store: TransitionStore<C, T>,
  snapshot: VisibilitySnapshot<T>,
  change: ListStateChange<T>,
  ctx: TransitionPlanningAdapter<C, T>,
  lifecycle: TransitionLifecycleAdapter<T>,
  now: number,
): void {
  switch (change.type) {
    case "update":
    case "delete": {
      const item = change.type === "update" ? change.prevItem : change.item;
      const index = ctx.items.indexOf(
        change.type === "update" ? change.nextItem : item,
      );
      const boundary = resolveAutoFollowBoundaryRisk(index, ctx, snapshot);
      const transition = planExistingItemTransition(
        item,
        index,
        change,
        change.animation?.duration,
        now,
        ctx,
        snapshot,
        store,
      );
      if (transition == null) {
        endTransitionAutoFollowObservation(store.delete(item), lifecycle);
        // Without a reliable drawn range both boundaries may need refreshing.
        if (
          boundary != null ||
          index < 0 ||
          !snapshot.hasSnapshot ||
          snapshot.readDrawnIndexRange() == null
        )
          lifecycle.invalidateAutoFollowBoundary(boundary);
        if (change.type === "delete") lifecycle.onDeleteComplete(item);
        return;
      }
      transition.observedAutoFollowBoundary = boundary;
      const previous =
        change.type === "update"
          ? store.replace(item, change.nextItem, transition)
          : store.set(item, transition);
      endTransitionAutoFollowObservation(previous, lifecycle);
      if (boundary != null)
        lifecycle.beginAutoFollowBoundaryObservation(boundary);
      return;
    }
    case "delete-finalize":
      endTransitionAutoFollowObservation(store.delete(change.item), lifecycle);
      lifecycle.invalidateAutoFollowBoundary(undefined);
      return;
    case "unshift":
    case "push": {
      const plan = planBoundaryInsertTransition(
        change.type,
        change.count,
        change.animation?.duration,
        now,
        ctx,
        snapshot,
      );
      if (plan == null) {
        return;
      }
      for (const entry of plan) {
        if (!change.animation?.follow) {
          const edge = change.type === "push" ? "bottom" : "top";
          entry.transition.observedAutoFollowBoundary = edge;
          lifecycle.beginAutoFollowBoundaryObservation(edge);
        }
        endTransitionAutoFollowObservation(
          store.set(entry.item, entry.transition),
          lifecycle,
        );
      }
      if (
        ctx.position == null &&
        snapshot.coversShortList &&
        ((change.type === "push" && ctx.anchorMode === "bottom") ||
          (change.type === "unshift" && ctx.anchorMode === "top"))
      ) {
        const boundary = change.type === "push" ? "bottom" : "top";
        const boundaryItem = snapshot.readBoundaryItem(boundary);
        if (boundaryItem != null) {
          lifecycle.snapItemToViewportBoundary(boundaryItem, boundary);
        }
      }
      return;
    }
    case "reset":
    case "set":
      for (const entry of store.entries()) {
        endTransitionAutoFollowObservation(entry.transition, lifecycle);
      }
      store.reset();
      snapshot.reset();
      return;
  }
}
