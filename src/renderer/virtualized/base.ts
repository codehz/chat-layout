import {
  type HitTest,
  initRenderFeedback,
  type Node,
  type RenderFeedback,
} from "../../types";
import { BaseRenderer } from "../base";
import type { ListKey, ListState, ListStateChange } from "../list-state";
import { type MemoizedItemFactory, memoRenderItemBy } from "../memo";
import { boundaryState, clampItemIndex, type JumpBlock } from "./anchor-model";
import { prepareFrameSession } from "./frame-session";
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
  K extends ListKey,
> extends BaseRenderer<C> {
  readonly list: ListState<T, K>;
  protected _factory: (item: T) => Node<C>;
  protected readonly _readHeight = this._getItemHeight.bind(this);
  readonly #lifecycle = this.#createLifecycleAdapter();
  readonly #visibleRange = this._readVisibleRange.bind(this);
  readonly #outerRange = this._readOuterVisibleRange.bind(this);
  #jumpController: JumpController<T>;
  #transitionController = new TransitionController<C, T>();
  readonly #adapter: TransitionRenderAdapter<C, T>;
  readonly #capacity: number;
  #memo?: MemoizedItemFactory<C, T>;
  constructor(
    graphics: C,
    options: {
      renderItem: (item: T) => Node<C>;
      cacheSize?: number;
      list: ListState<T, K>;
    },
  ) {
    super(graphics, {});
    this.list = options.list;
    this._factory = options.renderItem;
    this.#capacity = Number.isFinite(options.cacheSize)
      ? Math.max(0, Math.trunc(options.cacheSize!))
      : 256;
    this.#resetCache();
    this.#adapter = {
      renderItem: (item) => (this.#memo ?? this._factory)(item),
      measureNode: this.measureRootNode.bind(this),
      drawNode: this.drawRootNode.bind(this),
      hittestNode: this.hittestRootNode.bind(this),
      graphics,
    };
    this.#jumpController = new JumpController<T>({
      getBoundaryIndex: (edge) => this.list.boundary(edge),
      getItemCount: () => this.list.length,
      readListState: this._readListState.bind(this),
      readExternalScrollVersion: () => this.list.externalScrollVersion,
      normalizeListState: this._normalizeListState.bind(this),
      readAnchor: (state) => this._readAnchor(state, this._readHeight),
      applyAnchor: this._applyAnchor.bind(this),
      applyBoundary: (index, edge) =>
        this._commitListState(
          boundaryState(
            this.list.length,
            index,
            edge,
            this._getLayoutOptions().anchorMode,
            this._getViewportMetrics().contentHeight,
            this._readHeight,
          ),
        ),
      getDefaultJumpBlock: this._getDefaultJumpBlock.bind(this),
      getViewportHeight: () => this._getViewportMetrics().contentHeight,
      getTargetAnchor: this._getTargetAnchor.bind(this),
      clampItemIndex: this._clampItemIndex.bind(this),
      getItemHeight: this._readHeight,
    });
  }

  /** Current anchor item index. */
  get position(): number | undefined {
    return this.list.position;
  }

  /** Pixel offset from the anchored item edge. */
  get offset(): number {
    return this.list.offset;
  }

  #noteViewport() {
    const { contentTop, contentBottom } = this._getViewportMetrics();
    this.#jumpController.noteViewport(
      this.graphics.canvas.clientWidth,
      contentTop,
      contentBottom,
    );
  }

  prepareFollowInsert(side: "push" | "unshift") {
    this.#noteViewport();
    if (
      !this.#jumpController.needsPreInsertSync(
        side === "push" ? "bottom" : "top",
      )
    )
      return;
    const { window } = this._resolveVisibleWindow(this.#now);
    this.#jumpController.recomputeAutoFollowCapabilities(
      this._readAutoFollowCapabilities(window),
    );
  }

  #prepareVisibleFrame(now: number) {
    return prepareFrameSession<VirtualizedResolvedItem>({
      now,
      resolveVisibleWindow: (frameNow) => this._resolveVisibleWindow(frameNow),
      captureVisibleItemSnapshot: (solution) =>
        this._captureVisibleItemSnapshot(solution),
      pruneTransitionAnimations: (window, frameNow) =>
        this._pruneTransitionAnimations(window, frameNow),
    });
  }
  /** Renders the current visible window. */
  render(feedback?: RenderFeedback): boolean {
    const now = getNow();
    this.beginMutation(now);
    this.components.beginDraw();
    let success = false;
    try {
      const result = this.#renderFrame(now, feedback);
      success = true;
      return result;
    } finally {
      this.components.endDraw(success);
    }
  }

  #renderFrame(now: number, feedback?: RenderFeedback): boolean {
    this.#noteViewport();
    this.#jumpController.beforeFrame();
    const keepAnimating = this._prepareRender(now);
    const { clientWidth: viewportWidth, clientHeight: viewportHeight } =
      this.graphics.canvas;
    this.graphics.clearRect(0, 0, viewportWidth, viewportHeight);

    const frame = this.#prepareVisibleFrame(now);
    const autoFollowCapabilities =
      this.#jumpController.recomputeAutoFollowCapabilities(
        this._readAutoFollowCapabilities(frame.solution.window),
      );
    const requestRedraw = this._renderVisibleWindow(
      frame.solution.window,
      feedback,
    );
    if (feedback != null) {
      feedback.canAutoFollowTop =
        this.list.live.length > 0 && autoFollowCapabilities.top;
      feedback.canAutoFollowBottom =
        this.list.live.length > 0 && autoFollowCapabilities.bottom;
    }
    this._commitListState(frame.solution.normalizedState);

    return this._finishRender(
      keepAnimating || requestRedraw || frame.requestSettleRedraw,
    );
  }

  /** Hit-tests the current visible window. */
  hittest(test: HitTest): boolean {
    const now = getNow();
    this.beginMutation(now);
    this.#jumpController.beforeFrame();
    this.#transitionController.settle(now, this.#lifecycle);
    const frame = this.#prepareVisibleFrame(now);
    return this._hittestVisibleWindow(frame.solution.window, test);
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
    this.list.writeScroll(
      this.list.length ? state : { position: undefined, offset: 0 },
      "internal",
    );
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
        const liveIndex = this.list.toLive(index);
        if (liveIndex !== undefined)
          this._accumulateRenderFeedback(feedback, liveIndex, y, height);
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
    const topIndex = this.list.boundary("top"),
      bottomIndex = this.list.boundary("bottom");
    let top = false,
      bottom = false;
    const viewport = this._getViewportMetrics();
    if (viewport.contentHeight <= 0) return { top, bottom };
    for (const { index, offset, height } of window.drawList) {
      const y = offset + window.shift + viewport.contentTop;
      if (index === topIndex)
        top = y >= viewport.contentTop - VIEWPORT_BOUNDARY_EPSILON;
      if (index === bottomIndex)
        bottom =
          y + height <= viewport.contentBottom + VIEWPORT_BOUNDARY_EPSILON;
    }
    return { top, bottom };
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
      this.#lifecycle,
    );
  }

  dispatchHit?(
    item: VirtualizedResolvedItem,
    test: HitTest,
    y: number,
  ): boolean;

  protected _hittestVisibleWindow(
    window: VisibleWindow<VirtualizedResolvedItem>,
    test: HitTest,
  ): boolean {
    const viewport = this._getViewportMetrics();
    for (const { index, value: item, offset, height } of window.drawList) {
      const y = offset + window.shift + viewport.contentTop;
      if (test.y < y || test.y >= y + height) {
        continue;
      }
      if (this.list.toLive(index) === undefined) continue;
      return this.dispatchHit
        ? this.dispatchHit(item, test, y)
        : item.hittest(test, y);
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
      this.#visibleRange,
      this.#outerRange,
    );
  }

  protected _prepareRender(now: number): boolean {
    const keepTransitioning = this.#transitionController.prepare(
      now,
      this.#lifecycle,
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
    return this._getItemHeightAt(index, this._now);
  }

  protected _getItemHeightAt(index: number, now: number): number {
    const item = this.list.at(index)!;
    return this.#transitionController.getItemHeight(item, now, this.#adapter);
  }

  protected _getTargetItemHeight(index: number): number {
    const item = this.list.at(index)!;
    return this.#transitionController.getTargetItemHeight(
      item,
      this._now,
      this.#adapter,
    );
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
  protected abstract _getDefaultJumpBlock(): JumpBlock;
  protected abstract _getTargetAnchor(index: number, block: JumpBlock): number;

  protected _getViewportMetrics(): ListViewportMetrics {
    return resolveListViewport(
      this.graphics.canvas.clientHeight,
      this._getLayoutOptions().padding,
    );
  }

  #handleDeleteComplete(item: T): void {
    const event = this.list.finalizeExit(item);
    if (event !== undefined) {
      this.#jumpController.handleListStateChange(event, this.#now);
      this.#memo?.reset(item);
    }
  }

  #createLifecycleAdapter(): TransitionLifecycleAdapter<T> {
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

  #planning?: TransitionPlanningAdapter<C, T>;
  #getTransitionPlanningAdapter(): TransitionPlanningAdapter<C, T> {
    // This adapter is live. Snapshots copy coordinates before settlement.
    const owner = this;
    return (this.#planning ??= {
      items: this.list,
      get position() {
        return owner.position;
      },
      get offset() {
        return owner.offset;
      },
      get anchorMode() {
        return owner._getLayoutOptions().anchorMode;
      },
      renderItem: this.#adapter.renderItem,
      measureNode: this.#adapter.measureNode,
      get viewport() {
        return owner._getViewportMetrics();
      },
      readVisibleRange: this.#visibleRange,
      readOuterVisibleRange: this.#outerRange,
      resolveVisibleWindow: () => this._resolveVisibleWindow(this.#now),
      resolveVisibleWindowForState: (state, now) =>
        this._resolveVisibleWindowForState(state, now),
    });
  }

  #resetCache(): void {
    if (!this.#capacity) return;
    this.#memo = memoRenderItemBy<C, T, T>((item) => item, this._factory, {
      maxEntries: this.#capacity,
    });
  }

  #handleListStateChange(change: ListStateChange<T>, now: number): void {
    if (change.type === "set" || change.type === "reset") {
      this._resetAnimations(now, true);
      return;
    }
    const nextChange = this.#jumpController.handleListStateChange(change, now);
    this.#transitionController.handleListStateChange(
      nextChange,
      this.#getTransitionPlanningAdapter(),
      this.#lifecycle,
      now,
    );
    if (change.type === "update") this.#memo?.reset(change.prevItem);
    if (change.type === "delete" || change.type === "delete-finalize")
      this.#memo?.reset(change.item);
  }

  #now = 0;
  get _now() {
    return this.#now;
  }
  beginMutation(now: number) {
    this.#now = now;
    this.components.beginPass(now);
  }
  readonly cancelExit = (item: T) => {
    try {
      this.#transitionController.cancelExit(item, this.#lifecycle);
    } catch (error) {
      // Rebuilding a jump path can invoke user code even during key reuse.
      this.recover();
      throw error;
    }
  };

  protected _resetAnimations(now: number, clearCache: boolean) {
    this.#jumpController.handleListStateChange({ type: "reset" }, now);
    this.#transitionController.reset();
    this.list.clearExits();
    if (clearCache) this.#resetCache();
  }

  recover() {
    this.list.pending = undefined;
    this._resetAnimations(this.#now, true);
    this._clearAllCaches();
  }

  consumePending(now: number) {
    this.#now = now;
    const change = this.list.pending!;
    this.list.pending = undefined;
    if (change.type !== "scroll")
      return this.#handleListStateChange(change, now);
    const { target, options } = change;
    if (target.edge !== undefined)
      return this.#jumpController.jumpToBoundary(target.edge, options, now);
    const index =
      target.key !== undefined
        ? this.list.live.indexOfKey(target.key)
        : clampItemIndex(target.index!, this.list.live.length);
    this.#jumpController.jumpTo(
      this.list.toVisual(index),
      { ...options, block: target.block },
      now,
    );
  }
}
