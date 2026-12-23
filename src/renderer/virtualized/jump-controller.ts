import type { ListStateChange, ScrollOptions } from "../list-state";
import { normalizeDuration } from "../list-state-normalize";
import type { JumpBlock } from "./anchor-model";
import { AutoFollowState } from "./auto-follow-state";
import type { NormalizedListState } from "./solver";
import {
  buildJumpPath,
  getAnchorAtDistance,
  getNow,
  getProgress,
  smoothstep,
} from "./virtualized-animation";
import { VIEWPORT_BOUNDARY_EPSILON } from "./virtualized-types";
import type {
  AutoFollowBoundary,
  AutoFollowCapabilities,
  JumpAnimation,
  ListScrollStateSnapshot,
} from "./virtualized-types";

type JumpOptions = ScrollOptions & { block?: JumpBlock };

const MAX_JUMP_DURATION = 420;

function sampleAnchor(animation: JumpAnimation, now: number): number {
  const progress = getProgress(animation.startTime, animation.duration, now);
  animation.needsMoreFrames = progress < 1;
  const eased = progress >= 1 ? 1 : smoothstep(progress);
  return (
    animation.prepended +
    getAnchorAtDistance(animation.path, animation.path.totalDistance * eased)
  );
}

export interface JumpControllerOptions<T extends {}> {
  getItemCount: () => number;
  readListState: () => ListScrollStateSnapshot;
  readExternalScrollVersion: () => number;
  normalizeListState: (state: ListScrollStateSnapshot) => NormalizedListState;
  readAnchor: (state: NormalizedListState) => number;
  applyAnchor: (anchor: number) => void;
  getDefaultJumpBlock: () => JumpBlock;
  getViewportHeight: () => number;
  applyBoundary: (index: number, edge: AutoFollowBoundary) => void;
  getTargetAnchor: (index: number, block: JumpBlock) => number;
  clampItemIndex: (index: number) => number;
  getItemHeight: (index: number) => number;
  getBoundaryIndex: (edge: AutoFollowBoundary) => number | undefined;
}

export class JumpController<T extends {}> {
  static readonly TRANSITION_SETTLE_SNAP_DURATION = 120;

  readonly #follow = new AutoFollowState();
  #lastViewportWidth: number | undefined;
  #lastContentTop = 0;
  #lastContentBottom = 0;
  #lastHandledScrollMutationVersion: number;
  #lastCommitted: ListScrollStateSnapshot | undefined;
  #jumpAnimation: JumpAnimation | undefined;
  #jumpBoundaryTarget: AutoFollowBoundary | undefined;
  #pendingPostJumpBoundary: AutoFollowBoundary | undefined;
  #staleFollowAfterExternalScroll = false;
  readonly #options: JumpControllerOptions<T>;

  constructor(options: JumpControllerOptions<T>) {
    this.#options = options;
    this.#lastHandledScrollMutationVersion =
      this.#options.readExternalScrollVersion();
  }

  beforeFrame(): void {
    this.#handlePendingExternalScrollMutation();
  }

  noteViewport(width: number, top: number, bottom: number): void {
    if (
      width === this.#lastViewportWidth &&
      top === this.#lastContentTop &&
      bottom === this.#lastContentBottom
    )
      return;
    if (this.#lastViewportWidth != null) this.#follow.requestRecompute();
    this.#lastViewportWidth = width;
    this.#lastContentTop = top;
    this.#lastContentBottom = bottom;
  }

  /** Resolve dirty intent against the old list, never the newly inserted row. */
  needsPreInsertSync(boundary: AutoFollowBoundary): boolean {
    this.#handlePendingExternalScrollMutation();
    return (
      boundary !== this.#pendingPostJumpBoundary &&
      this.#follow.needsSync(boundary)
    );
  }

  prepare(now: number): boolean {
    if (this.#handlePendingExternalScrollMutation()) {
      return false;
    }
    const animation = this.#jumpAnimation;
    if (animation == null) {
      return false;
    }
    if (this.#options.getItemCount() === 0) {
      this.#cancelJumpAnimation();
      return false;
    }

    const anchor = sampleAnchor(animation, now);
    const edge = this.#pendingPostJumpBoundary;
    if (!animation.needsMoreFrames && edge != null) {
      // The path is a visual interpolation, not the final geometry.
      this.#options.applyBoundary(animation.targetIndex, edge);
    } else {
      this.#options.applyAnchor(anchor);
    }
    if (!animation.needsMoreFrames) this.#settleCompletedJump();
    return animation.needsMoreFrames;
  }

  finishFrame(requestRedraw: boolean): boolean {
    const animation = this.#jumpAnimation;
    if (animation == null) {
      return requestRedraw;
    }

    if (animation.needsMoreFrames) {
      return true;
    }

    this.#settleCompletedJump();
    const onComplete = animation.onComplete;
    this.#cancelJumpAnimation();
    onComplete?.();
    return requestRedraw || this.#jumpAnimation != null;
  }

  commit(state: ListScrollStateSnapshot): void {
    this.#lastCommitted = state;
    this.#syncScrollMutationVersion();
  }

  jumpTo(index: number, options: JumpOptions = {}, now = getNow()): void {
    this.#handlePendingExternalScrollMutation();
    this.#follow.reconcileAfterSettle = false;
    this.#staleFollowAfterExternalScroll = false;
    this.#pendingPostJumpBoundary = undefined;
    if (this.#options.getItemCount() === 0) {
      this.#cancelJumpAnimation();
      return;
    }
    this.#startJumpToIndex(index, options, now);
  }

  jumpToBoundary(
    boundary: AutoFollowBoundary,
    options: ScrollOptions = {},
    now = getNow(),
  ): void {
    this.#handlePendingExternalScrollMutation();
    this.#follow.reconcileAfterSettle = false;
    this.#staleFollowAfterExternalScroll = false;
    this.#pendingPostJumpBoundary = undefined;
    if (this.#options.getItemCount() === 0) {
      this.#cancelJumpAnimation();
      return;
    }
    const targetIndex = this.#options.getBoundaryIndex(boundary);
    if (targetIndex == null) {
      this.#cancelJumpAnimation();
      return;
    }
    this.#follow.arm(boundary);
    this.#startJumpToIndex(
      targetIndex,
      {
        ...options,
        block: boundary === "bottom" ? "end" : "start",
      },
      now,
    );
  }

  beginAutoFollowBoundaryObservation(boundary: AutoFollowBoundary): void {
    this.#follow.beginObservation(boundary);
  }

  endAutoFollowBoundaryObservation(boundary: AutoFollowBoundary): void {
    this.#follow.endObservation(boundary);
  }

  invalidateAutoFollowBoundary(boundary: AutoFollowBoundary | undefined): void {
    this.#follow.invalidate(boundary);
  }

  recomputeAutoFollowCapabilities(
    capabilities: AutoFollowCapabilities,
  ): AutoFollowCapabilities {
    const snap = this.#follow.update(capabilities, {
      protectedBoundary: this.#pendingPostJumpBoundary,
      allowReconcile: this.#jumpAnimation == null,
    });
    this.#staleFollowAfterExternalScroll = false;
    if (snap != null) this.#startTransitionSettleSnap(snap);
    return this.getAutoFollowCapabilities();
  }

  getAutoFollowCapabilities(): AutoFollowCapabilities {
    return this.#follow.capabilities();
  }

  reconcileAutoFollowAfterTransitionSettle(): void {
    this.#follow.reconcileAfterSettle = true;
  }

  handleListStateChange(
    change: ListStateChange<T>,
    now = getNow(),
  ): ListStateChange<T> {
    switch (change.type) {
      case "reset":
      case "set":
        this.#cancelJumpAnimation();
        this.#follow.reset();
        this.#lastCommitted = undefined;
        this.#staleFollowAfterExternalScroll = false;
        this.#syncScrollMutationVersion();
        return change;
      case "delete": {
        const animation = this.#jumpAnimation;
        if (animation && change.index === animation.targetIndex) {
          this.#cancelJumpAnimation();
          this.#follow.requestRecompute();
        }
        return change;
      }
      case "delete-finalize": {
        const animation = this.#jumpAnimation;
        if (!animation || this.#handlePendingExternalScrollMutation())
          return change;
        if (change.index === animation.targetIndex) {
          this.#cancelJumpAnimation();
          this.#follow.requestRecompute();
          return change;
        }
        const anchor = sampleAnchor(animation, now);
        const start =
          anchor <= change.index ? anchor : Math.max(change.index, anchor - 1);
        if (change.index < animation.targetIndex) animation.targetIndex--;
        animation.path = buildJumpPath(
          this.#options.getItemCount(),
          this.#options.getItemHeight,
          start,
          this.#options.getTargetAnchor(animation.targetIndex, animation.block),
          this.#options.getViewportHeight(),
        );
        animation.prepended = 0;
        animation.duration =
          animation.path.totalDistance > 0
            ? Math.max(0, animation.startTime + animation.duration - now)
            : 0;
        animation.startTime = now;
        return change;
      }
      case "push":
      case "unshift":
        return this.#handleBoundaryInsert(change, now);
      default:
        return change;
    }
  }

  #handleBoundaryInsert(
    change: Extract<ListStateChange<T>, { type: "push" } | { type: "unshift" }>,
    now: number,
  ): ListStateChange<T> {
    if (this.#handlePendingExternalScrollMutation()) {
      return change;
    }
    const boundary = change.type === "push" ? "bottom" : "top";
    if (this.#staleFollowAfterExternalScroll) {
      if (this.#pendingPostJumpBoundary === boundary) {
        this.#pendingPostJumpBoundary = undefined;
      }
      return change;
    }
    if (change.type === "unshift" && this.#jumpAnimation) {
      // Keep the original distance curve; every row moved by the same count.
      this.#jumpAnimation.prepended += change.count;
      this.#jumpAnimation.targetIndex += change.count;
    }
    if (this.#pendingPostJumpBoundary === boundary) {
      // The old target is no longer the boundary, even for a non-follow insert.
      this.#pendingPostJumpBoundary = undefined;
    }
    if (!change.animation?.follow || !this.#follow.followInsert(boundary)) {
      this.#follow.invalidate(boundary);
      return change;
    }
    this.#follow.reconcileAfterSettle = false;
    this.#materializeAnimatedAnchor(now);
    const targetIndex = this.#options.getBoundaryIndex(boundary);
    if (targetIndex == null) {
      return change;
    }
    this.#startJumpToIndex(
      targetIndex,
      {
        block: boundary === "bottom" ? "end" : "start",
        duration: change.animation.duration,
      },
      now,
    );
    return change;
  }

  #cancelJumpAnimation(): void {
    this.#jumpAnimation = undefined;
    this.#jumpBoundaryTarget = undefined;
    this.#pendingPostJumpBoundary = undefined;
  }

  #settleCompletedJump(): void {
    const boundary = this.#pendingPostJumpBoundary;
    const target = this.#jumpBoundaryTarget;
    this.#pendingPostJumpBoundary = undefined;
    this.#jumpBoundaryTarget = undefined;
    if (boundary != null) {
      this.#follow.arm(boundary);
      // Reconcile the armed edge with the window actually reached. Normally
      // it is still visible; if a resize/insert invalidated the target, this
      // prevents a stale latch from surviving the completed jump.
      this.#follow.invalidate(boundary);
    } else if (target != null) {
      this.#follow.disarm(target);
    }
  }

  #startJumpToIndex(index: number, options: JumpOptions, now = getNow()): void {
    const targetIndex = this.#options.clampItemIndex(index);
    const targetBlock = options.block ?? this.#options.getDefaultJumpBlock();
    const settleBoundary = this.#resolveBoundaryLatchTarget(
      targetIndex,
      targetBlock,
    );

    this.#materializeAnimatedAnchor(now);
    this.#pendingPostJumpBoundary = undefined;
    this.#jumpBoundaryTarget = undefined;

    const currentState = this.#options.normalizeListState(
      this.#options.readListState(),
    );
    const duration = Math.min(
      normalizeDuration(options.duration),
      MAX_JUMP_DURATION,
    );

    const finishImmediately = (anchor?: number) => {
      this.#cancelJumpAnimation();
      if (settleBoundary != null) {
        this.#options.applyBoundary(targetIndex, settleBoundary);
        this.#follow.arm(settleBoundary);
      } else {
        this.#options.applyAnchor(
          anchor ?? this.#options.getTargetAnchor(targetIndex, targetBlock),
        );
      }
      options.onComplete?.();
    };
    if (duration <= 0) return finishImmediately();
    const targetAnchor = this.#options.getTargetAnchor(
      targetIndex,
      targetBlock,
    );
    const startAnchor = this.#options.readAnchor(currentState);
    if (!Number.isFinite(startAnchor)) return finishImmediately();

    const path = buildJumpPath(
      this.#options.getItemCount(),
      this.#options.getItemHeight,
      startAnchor,
      targetAnchor,
      this.#options.getViewportHeight(),
    );

    if (path.totalDistance <= VIEWPORT_BOUNDARY_EPSILON) {
      return finishImmediately(targetAnchor);
    }

    this.#pendingPostJumpBoundary = settleBoundary;
    this.#jumpBoundaryTarget = settleBoundary;
    this.#jumpAnimation = {
      path,
      prepended: 0,
      targetIndex,
      block: targetBlock,
      startTime: now,
      duration,
      needsMoreFrames: true,
      onComplete: options.onComplete,
    };
  }

  #resolveBoundaryLatchTarget(
    index: number,
    block: JumpBlock,
  ): AutoFollowBoundary | undefined {
    if (this.#options.getItemCount() <= 0) {
      return undefined;
    }
    const topIndex = this.#options.getBoundaryIndex("top");
    if (topIndex != null && index === topIndex && block === "start") {
      return "top";
    }
    const bottomIndex = this.#options.getBoundaryIndex("bottom");
    if (bottomIndex != null && index === bottomIndex && block === "end") {
      return "bottom";
    }
    return undefined;
  }

  #materializeAnimatedAnchor(now: number): void {
    const animation = this.#jumpAnimation;
    if (animation == null) {
      return;
    }
    const anchor = sampleAnchor(animation, now);
    this.#cancelJumpAnimation();
    this.#options.applyAnchor(anchor);
  }

  #startTransitionSettleSnap(boundary: AutoFollowBoundary): void {
    if (this.#options.getItemCount() <= 0) {
      return;
    }
    const targetIndex = this.#options.getBoundaryIndex(boundary);
    if (targetIndex == null) {
      return;
    }
    this.#startJumpToIndex(targetIndex, {
      block: boundary === "bottom" ? "end" : "start",
      duration: JumpController.TRANSITION_SETTLE_SNAP_DURATION,
    });
  }

  #syncScrollMutationVersion(): void {
    this.#lastHandledScrollMutationVersion =
      this.#options.readExternalScrollVersion();
  }

  #handlePendingExternalScrollMutation(): boolean {
    const version = this.#options.readExternalScrollVersion();
    if (version === this.#lastHandledScrollMutationVersion) {
      return false;
    }

    this.#lastHandledScrollMutationVersion = version;

    // Compare the net input since the last commit, not individual wheel deltas.
    if (this.#jumpAnimation && this.#lastCommitted) {
      const current = this.#options.readListState();
      if (
        current.position === this.#lastCommitted.position &&
        Math.abs(current.offset - this.#lastCommitted.offset) <=
          VIEWPORT_BOUNDARY_EPSILON
      )
        return false;
    }
    this.#cancelJumpAnimation();
    this.#follow.requestRecompute();
    this.#staleFollowAfterExternalScroll = true;
    return true;
  }
}
