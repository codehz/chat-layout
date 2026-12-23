import {
  type HitTest,
  initRenderFeedback,
  type Node,
  type RenderFeedback,
} from "../../types";
import { BaseRenderer } from "../base";
import {
  beginInternalListFrame,
  consumeInternalListChanges,
  drainInternalListScrollCommands,
  endInternalListFrame,
  finalizeInternalListDelete,
  hasInternalListChanges,
  type ListScrollCommand,
  ListState,
  type ListStateChange,
  readExternalScrollVersion,
  readInternalListScrollCommandTime,
  type ScrollToOptions,
  writeInternalListScrollState,
} from "../list-state";
import { type MemoizedItemFactory, memoRenderItemBy } from "../memo";
import {
  type PreparedFrameSession,
  prepareFrameSession,
} from "./frame-session";
import { JumpController } from "./jump-controller";
import type {
  ListViewportMetrics,
  NormalizedListState,
  ResolvedItem,
  ResolvedListLayoutOptions,
  VisibleListState,
  VisibleWindow,
  VisibleWindowResult,
} from "./solver";
import { resolveListViewport } from "./solver";
import {
  TransitionController,
  type TransitionLifecycleAdapter,
  type TransitionPlanningAdapter,
  type TransitionRenderAdapter,
  type VirtualizedRuntime,
} from "./transition-controller";
import { clamp, getNow } from "./virtualized-animation";
import type {
  AutoFollowCapabilities,
  VirtualizedResolvedItem,
} from "./virtualized-types";
import { VIEWPORT_BOUNDARY_EPSILON } from "./virtualized-types";

/**
 * Shared base class for virtualized list renderers.
 */
export abstract class VirtualizedRenderer<
  C extends CanvasRenderingContext2D,
  T extends {},
> extends BaseRenderer<
  C,
  {
    renderItem: (item: T) => Node<C>;
    itemCacheSize?: number;
    list: ListState<T>;
  }
> {
  static readonly MIN_JUMP_DURATION = 160;
  static readonly MAX_JUMP_DURATION = 420;
  static readonly JUMP_DURATION_PER_PIXEL = 0.7;

  #jumpController: JumpController<T>;
  #transitionController = new TransitionController<C, T>();
  readonly #adapter: TransitionRenderAdapter<C, T>;
  readonly #capacity: number;
  #memo?: MemoizedItemFactory<C, T>;
  readonly #handleListStateChangeVisit: (
    change: ListStateChange<T>,
    now: number,
  ) => void;

  constructor(
    graphics: C,
    options: {
      renderItem: (item: T) => Node<C>;
      itemCacheSize?: number;
      list: ListState<T>;
    },
  ) {
    super(graphics, options);
    this.#capacity = Number.isFinite(options.itemCacheSize)
      ? Math.max(0, Math.trunc(options.itemCacheSize!))
      : 256;
    this.#resetCache();
    this.#adapter = {
      renderItem: (item) => (this.#memo ?? options.renderItem)(item),
      measureNode: this.measureRootNode.bind(this),
      drawNode: this.drawRootNode.bind(this),
      hittestNode: this.hittestRootNode.bind(this),
      graphics,
    };
    this.#handleListStateChangeVisit = this.#handleListStateChange.bind(this);
    this.#jumpController = new JumpController<T>({
      minJumpDuration: VirtualizedRenderer.MIN_JUMP_DURATION,
      maxJumpDuration: VirtualizedRenderer.MAX_JUMP_DURATION,
      jumpDurationPerPixel: VirtualizedRenderer.JUMP_DURATION_PER_PIXEL,
      getItemCount: () => this.list.length,
      readListState: this._readListState.bind(this),
      readExternalScrollVersion: () => readExternalScrollVersion(this.list),
      normalizeListState: this._normalizeListState.bind(this),
      readAnchor: (state) =>
        this._readAnchor(state, this._getItemHeight.bind(this)),
      applyAnchor: this._applyAnchor.bind(this),
      getDefaultJumpBlock: this._getDefaultJumpBlock.bind(this),
      getTargetAnchor: this._getTargetAnchor.bind(this),
      clampItemIndex: this._clampItemIndex.bind(this),
      getItemHeight: this._getItemHeight.bind(this),
    });
  }

  /** Committed list state backing this renderer. */
  get list(): ListState<T> {
    return this.options.list;
  }

  /** Current anchor item index. */
  get position(): number | undefined {
    return this.list.position;
  }

  /** Pixel offset from the anchored item edge. */
  get offset(): number {
    return this.list.offset;
  }

  #prepareVisibleFrame(now: number): {
    frame: PreparedFrameSession<VirtualizedResolvedItem>;
    autoFollowCapabilities: AutoFollowCapabilities;
  } {
    const frame = prepareFrameSession<VirtualizedResolvedItem>({
      now,
      resolveVisibleWindow: (frameNow) => this._resolveVisibleWindow(frameNow),
      captureVisibleItemSnapshot: (solution) =>
        this._captureVisibleItemSnapshot(solution),
      pruneTransitionAnimations: (window, frameNow) =>
        this._pruneTransitionAnimations(window, frameNow),
    });
    const autoFollowCapabilities =
      this.#jumpController.recomputeAutoFollowCapabilities(
        this._readAutoFollowCapabilities(frame.solution.window),
      );
    return { frame, autoFollowCapabilities };
  }
  /** Renders the current visible window. */
  render(feedback?: RenderFeedback): boolean {
    beginInternalListFrame(this.list);
    try {
      consumeInternalListChanges(this.list, this.#handleListStateChangeVisit);
      this.#jumpController.noteViewportWidth(this.graphics.canvas.clientWidth);
      this.#drainPendingListScrollCommands();
      this.#jumpController.beforeFrame();
      const now = getNow();
      const keepAnimating = this._prepareRender(now);
      const { clientWidth: viewportWidth, clientHeight: viewportHeight } =
        this.graphics.canvas;
      this.graphics.clearRect(0, 0, viewportWidth, viewportHeight);

      const { frame, autoFollowCapabilities } = this.#prepareVisibleFrame(now);
      const requestRedraw = this._renderVisibleWindow(
        frame.solution.window,
        feedback,
      );
      if (feedback != null) {
        feedback.canAutoFollowTop = autoFollowCapabilities.top;
        feedback.canAutoFollowBottom = autoFollowCapabilities.bottom;
      }
      this._commitListState(frame.solution.normalizedState);

      const finish = this._finishRender(
        keepAnimating || requestRedraw || frame.requestSettleRedraw,
      );
      return finish || hasInternalListChanges(this.list);
    } finally {
      endInternalListFrame(this.list);
    }
  }

  /** Hit-tests the current visible window. */
  hittest(test: {
    x: number;
    y: number;
    type: "click" | "auxclick" | "hover";
  }): boolean {
    beginInternalListFrame(this.list);
    try {
      consumeInternalListChanges(this.list, this.#handleListStateChangeVisit);
      this.#jumpController.noteViewportWidth(this.graphics.canvas.clientWidth);
      this.#drainPendingListScrollCommands();
      this.#jumpController.beforeFrame();
      const now = getNow();
      this.#transitionController.settle(
        now,
        this.#getTransitionLifecycleAdapter(),
      );
      const { frame } = this.#prepareVisibleFrame(now);
      return this._hittestVisibleWindow(frame.solution.window, test);
    } finally {
      endInternalListFrame(this.list);
    }
  }

  protected _readListState(): VisibleListState {
    return {
      position: this.position,
      offset: this.offset,
    };
  }

  protected _resolveVisibleWindow(now: number) {
    return this._resolveVisibleWindowForState(this._readListState(), now);
  }

  protected _commitListState(state: NormalizedListState): void {
    writeInternalListScrollState(this.options.list, state);
    this.#jumpController.commit(state);
  }

  protected _resetRenderFeedback(feedback?: RenderFeedback): void {
    if (feedback == null) {
      return;
    }
    initRenderFeedback(feedback);
  }

  protected _accumulateRenderFeedback(
    feedback: RenderFeedback,
    idx: number,
    top: number,
    height: number,
  ): void {
    const visibleRange = this._readVisibleRange(top, height);
    if (visibleRange == null) {
      return;
    }

    const itemMin = idx + visibleRange.top / height;
    const itemMax = idx + visibleRange.bottom / height;
    feedback.minIdx = Number.isNaN(feedback.minIdx)
      ? idx
      : Math.min(idx, feedback.minIdx);
    feedback.maxIdx = Number.isNaN(feedback.maxIdx)
      ? idx
      : Math.max(idx, feedback.maxIdx);
    feedback.min = Number.isNaN(feedback.min)
      ? itemMin
      : Math.min(itemMin, feedback.min);
    feedback.max = Number.isNaN(feedback.max)
      ? itemMax
      : Math.max(itemMax, feedback.max);
  }

  protected _renderDrawList(
    list: VisibleWindow<VirtualizedResolvedItem>["drawList"],
    shift: number,
    feedback?: RenderFeedback,
  ): boolean {
    let result = false;
    const viewport = this._getViewportMetrics();

    for (const { index, value: item, offset, height } of list) {
      const y = offset + shift + viewport.contentTop;
      if (feedback != null) {
        this._accumulateRenderFeedback(feedback, index, y, height);
      }
      if (y + height < 0 || y > viewport.outerHeight) {
        continue;
      }
      if (item.draw(y)) {
        result = true;
      }
    }

    return result;
  }

  protected _renderVisibleWindow(
    window: VisibleWindow<VirtualizedResolvedItem>,
    feedback?: RenderFeedback,
  ): boolean {
    this._resetRenderFeedback(feedback);
    return this._renderDrawList(window.drawList, window.shift, feedback);
  }

  protected _readAutoFollowCapabilities(
    window: VisibleWindow<VirtualizedResolvedItem>,
  ): AutoFollowCapabilities {
    if (window.drawList.length === 0 || this.list.length === 0) {
      return {
        top: false,
        bottom: false,
      };
    }

    let minIndex = Number.POSITIVE_INFINITY;
    let maxIndex = Number.NEGATIVE_INFINITY;
    let topMostY = Number.POSITIVE_INFINITY;
    let bottomMostY = Number.NEGATIVE_INFINITY;
    const viewport = this._getViewportMetrics();

    for (const { index, offset, height } of window.drawList) {
      minIndex = Math.min(minIndex, index);
      maxIndex = Math.max(maxIndex, index);
      const y = offset + window.shift + viewport.contentTop;
      topMostY = Math.min(topMostY, y);
      bottomMostY = Math.max(bottomMostY, y + height);
    }

    return {
      top:
        minIndex === 0 &&
        topMostY >= viewport.contentTop - VIEWPORT_BOUNDARY_EPSILON,
      bottom:
        maxIndex === this.list.length - 1 &&
        bottomMostY <= viewport.contentBottom + VIEWPORT_BOUNDARY_EPSILON,
    };
  }

  protected _readVisibleRange(
    top: number,
    height: number,
  ): { top: number; bottom: number } | undefined {
    if (!Number.isFinite(top) || !Number.isFinite(height) || height <= 0) {
      return undefined;
    }

    const viewport = this._getViewportMetrics();
    const visibleTop = clamp(viewport.contentTop - top, 0, height);
    const visibleBottom = clamp(viewport.contentBottom - top, 0, height);
    if (visibleBottom <= visibleTop) {
      return undefined;
    }

    return {
      top: visibleTop,
      bottom: visibleBottom,
    };
  }

  protected _readOuterVisibleRange(
    top: number,
    height: number,
  ): { top: number; bottom: number } | undefined {
    if (!Number.isFinite(top) || !Number.isFinite(height) || height <= 0) {
      return undefined;
    }

    const viewportHeight = this.graphics.canvas.clientHeight;
    const visibleTop = clamp(-top, 0, height);
    const visibleBottom = clamp(viewportHeight - top, 0, height);
    if (visibleBottom <= visibleTop) {
      return undefined;
    }

    return {
      top: visibleTop,
      bottom: visibleBottom,
    };
  }

  protected _pruneTransitionAnimations(
    _window: VisibleWindow<unknown>,
    now: number,
  ): boolean {
    return this.#transitionController.pruneInvisibleAt(
      now,
      this.#getTransitionPlanningAdapter(),
      this.#getTransitionLifecycleAdapter(),
    );
  }

  protected _hittestVisibleWindow(
    window: VisibleWindow<VirtualizedResolvedItem>,
    test: HitTest,
  ): boolean {
    const viewport = this._getViewportMetrics();
    for (const { value: item, offset, height } of window.drawList) {
      const y = offset + window.shift + viewport.contentTop;
      if (test.y < y || test.y >= y + height) {
        continue;
      }
      return item.hittest(test, y);
    }
    return false;
  }

  protected _captureVisibleItemSnapshot(
    solution: VisibleWindowResult<unknown>,
  ): void {
    const normalizedState = this._normalizeListState(this._readListState());
    const viewport = this._getViewportMetrics();
    this.#transitionController.captureVisibilitySnapshot(
      solution.window,
      solution.resolutionPath,
      this.list,
      viewport,
      normalizedState,
      this._readVisibleRange.bind(this),
      this._readOuterVisibleRange.bind(this),
    );
  }

  protected _prepareRender(now: number): boolean {
    const keepTransitioning = this.#transitionController.prepare(
      now,
      this.#getTransitionLifecycleAdapter(),
    );
    const keepJumping = this.#jumpController.prepare(now);
    return keepTransitioning || keepJumping;
  }

  protected _finishRender(requestRedraw: boolean): boolean {
    return this.#jumpController.finishFrame(requestRedraw);
  }

  protected _clampItemIndex(index: number): number {
    return clamp(
      Number.isFinite(index) ? Math.trunc(index) : 0,
      0,
      this.list.length - 1,
    );
  }

  protected _getItemHeight(index: number): number {
    return this._getItemHeightAt(index, getNow());
  }

  protected _getItemHeightAt(index: number, now: number): number {
    const item = this.list.at(index)!;
    return this.#transitionController.getItemHeight(item, now, this.#adapter);
  }

  protected _readAnchorAt(now: number): number | undefined {
    if (this.list.length <= 0) {
      return undefined;
    }
    const state = this._normalizeListState(this._readListState());
    return this._readAnchor(state, (index) =>
      this._getItemHeightAt(index, now),
    );
  }

  protected _restoreAnchor(anchor: number): void {
    if (!Number.isFinite(anchor) || this.list.length <= 0) {
      return;
    }
    this._applyAnchor(anchor);
  }

  #snapItemToViewportBoundary(item: T, boundary: "top" | "bottom"): void {
    const index = this.list.indexOf(item);
    if (index < 0) {
      return;
    }
    this._applyAnchor(
      this._getTargetAnchor(index, boundary === "top" ? "start" : "end"),
    );
  }

  protected _resolveItem(
    item: T,
    _index: number,
    now: number,
  ): ResolvedItem<VirtualizedResolvedItem> {
    return this.#transitionController.resolveItem(item, now, this.#adapter);
  }

  protected abstract _normalizeListState(
    state: VisibleListState,
  ): NormalizedListState;
  protected abstract _getLayoutOptions(): ResolvedListLayoutOptions;
  protected abstract _resolveVisibleWindowForState(
    state: VisibleListState,
    now: number,
  ): VisibleWindowResult<VirtualizedResolvedItem>;
  protected abstract _readAnchor(
    state: NormalizedListState,
    readItemHeight: (index: number) => number,
  ): number;
  protected abstract _applyAnchor(anchor: number): void;
  protected abstract _getDefaultJumpBlock(): NonNullable<
    ScrollToOptions["block"]
  >;
  protected abstract _getTargetAnchor(
    index: number,
    block: NonNullable<ScrollToOptions["block"]>,
  ): number;

  protected _getViewportMetrics(): ListViewportMetrics {
    return resolveListViewport(
      this.graphics.canvas.clientHeight,
      this._getLayoutOptions().padding,
    );
  }

  #handleDeleteComplete(item: T): void {
    const event = finalizeInternalListDelete(this.list, item);
    if (event !== undefined) {
      this.#handleListStateChange(event, getNow());
    }
  }

  #getTransitionLifecycleAdapter(): TransitionLifecycleAdapter<T> {
    return {
      onDeleteComplete: this.#handleDeleteComplete.bind(this),
      captureVisualAnchor: this._readAnchorAt.bind(this),
      restoreVisualAnchor: this._restoreAnchor.bind(this),
      readScrollState: this._readListState.bind(this),
      readItemIndex: (item) => this.list.indexOf(item),
      snapItemToViewportBoundary: this.#snapItemToViewportBoundary.bind(this),
      onTransitionSettleScrollAdjusted: () =>
        this.#jumpController.reconcileAutoFollowAfterTransitionSettle(),
      beginAutoFollowBoundaryObservation: (boundary) =>
        this.#jumpController.beginAutoFollowBoundaryObservation(boundary),
      endAutoFollowBoundaryObservation: (boundary) =>
        this.#jumpController.endAutoFollowBoundaryObservation(boundary),
      invalidateAutoFollowBoundary: (boundary) =>
        this.#jumpController.invalidateAutoFollowBoundary(boundary),
    };
  }

  #getVirtualizedRuntime(): VirtualizedRuntime<C, T> {
    const viewport = this._getViewportMetrics();
    return {
      items: this.list,
      position: this.position,
      offset: this.offset,
      renderItem: this.#adapter.renderItem,
      measureNode: this.#adapter.measureNode,
      viewport,
      readVisibleRange: this._readVisibleRange.bind(this),
      readOuterVisibleRange: this._readOuterVisibleRange.bind(this),
      resolveVisibleWindow: () => this._resolveVisibleWindow(getNow()),
      resolveVisibleWindowForState: (state, now) =>
        this._resolveVisibleWindowForState(state, now),
    };
  }

  #resetCache(): void {
    if (!this.#capacity) return;
    this.#memo = memoRenderItemBy<C, T, T>(
      (item) => item,
      this.options.renderItem,
      { maxEntries: this.#capacity },
    );
  }

  #getTransitionPlanningAdapter(): TransitionPlanningAdapter<C, T> {
    return {
      ...this.#getVirtualizedRuntime(),
      anchorMode: this._getLayoutOptions().anchorMode,
    };
  }

  #handleListStateChange(change: ListStateChange<T>, now: number): void {
    if (change.type === "set" || change.type === "reset") this.#resetCache();
    const nextChange = this.#jumpController.handleListStateChange(change, now);
    this.#transitionController.handleListStateChange(
      nextChange,
      this.#getTransitionPlanningAdapter(),
      this.#getTransitionLifecycleAdapter(),
      now,
    );
    if (change.type === "update") this.#memo?.reset(change.prevItem);
    if (change.type === "delete-finalize") this.#memo?.reset(change.item);
  }

  #handleListScrollCommand(
    command: ListScrollCommand,
    now: number | undefined,
  ): void {
    if (command.type === "boundary") {
      this.#jumpController.jumpToBoundary(
        command.boundary,
        command.options,
        now,
      );
      return;
    }
    this.#jumpController.jumpTo(command.index, command.options, now);
  }

  #drainPendingListScrollCommands(): void {
    const commands = drainInternalListScrollCommands(this.list);
    for (const command of commands) {
      this.#handleListScrollCommand(
        command,
        readInternalListScrollCommandTime(command),
      );
    }
  }
}
