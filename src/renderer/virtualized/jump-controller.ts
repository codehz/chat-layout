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
  getTargetAnchor: (index: number, block: JumpBlock) => number;
  clampItemIndex: (index: number) => number;
  getItemHeight: (index: number) => number;
  getBoundaryIndex: (edge: AutoFollowBoundary) => number | undefined;
}

export class JumpController<T extends {}> {
  static readonly TRANSITION_SETTLE_SNAP_DURATION = 120;

  readonly #follow = new AutoFollowState();
  #lastViewportWidth: number | undefined;
  #lastHandledScrollMutationVersion: number;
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

  noteViewportWidth(width: number): void {
    if (!Number.isFinite(width)) {
      return;
    }
    if (this.#lastViewportWidth == null) {
      this.#lastViewportWidth = width;
      return;
    }
    if (Object.is(this.#lastViewportWidth, width)) {
      return;
    }
    this.#lastViewportWidth = width;
    this.#follow.requestRecompute();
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

    this.#options.applyAnchor(sampleAnchor(animation, now));
    if (!animation.needsMoreFrames) {
      this.#settleCompletedJump();
    }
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
    void state;
    this.#syncScrollMutationVersion();
  }

  jumpTo(index: number, options: JumpOptions = {}, now = getNow()): void {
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
    this.#follow.reconcileAfterSettle = false;
    this.#staleFollowAfterExternalScroll = false;
    this.#pendingPostJumpBoundary = undefined;
    this.#follow.arm(boundary);
    if (this.#options.getItemCount() === 0) {
      this.#cancelJumpAnimation();
      return;
    }
    const targetIndex = this.#options.getBoundaryIndex(boundary);
    if (targetIndex == null) {
      this.#cancelJumpAnimation();
      return;
    }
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
    const protectedBoundary =
      this.#jumpAnimation != null ? this.#jumpBoundaryTarget : undefined;
    const snap = this.#follow.update(capabilities, {
      protectedBoundary,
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
        this.#follow.resetObservations();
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
    const targetAnchor = this.#options.getTargetAnchor(
      targetIndex,
      targetBlock,
    );

    const finishImmediately = () => {
      this.#cancelJumpAnimation();
      this.#options.applyAnchor(targetAnchor);
      if (settleBoundary != null) this.#follow.arm(settleBoundary);
      options.onComplete?.();
    };
    const duration = Math.min(
      normalizeDuration(options.duration),
      MAX_JUMP_DURATION,
    );
    if (duration <= 0) return finishImmediately();
    const startAnchor = this.#options.readAnchor(currentState);
    if (!Number.isFinite(startAnchor)) return finishImmediately();

    const path = buildJumpPath(
      this.#options.getItemCount(),
      this.#options.getItemHeight,
      startAnchor,
      targetAnchor,
      this.#options.getViewportHeight(),
    );

    if (path.totalDistance <= Number.EPSILON) {
      return finishImmediately();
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

    this.#cancelJumpAnimation();
    this.#follow.requestRecompute();
    this.#staleFollowAfterExternalScroll = true;
    return true;
  }
}
