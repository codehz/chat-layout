import { initRenderFeedback } from "../../types";
import type { HitTest, Node } from "../../types";
import {
  type InsertOptions,
  type ListKey,
  ListState,
  type Motion,
  type ScrollOptions,
  type ScrollTarget,
} from "../list-state";
import {
  applyAnchorToState,
  getTargetAnchorForItem,
  type JumpBlock,
  readAnchorFromState,
} from "./anchor-model";
import { VirtualizedRenderer } from "./base";
import {
  type ListLayoutOptions,
  type ListPadding,
  type NormalizedListState,
  normalizeListPadding,
  normalizeVisibleState,
  type ResolvedListLayoutOptions,
  resolveListLayoutOptions,
  resolveListViewport,
  resolveVisibleWindow,
  type VisibleListState,
} from "./solver";
import { getNow } from "./virtualized-animation";

export type ListConfig<
  T extends {},
  C extends CanvasRenderingContext2D = CanvasRenderingContext2D,
> = ListLayoutOptions & { renderItem?: (item: T) => Node<C> };
export type ListOptions<
  T extends {},
  K extends ListKey,
  C extends CanvasRenderingContext2D = CanvasRenderingContext2D,
> = ListLayoutOptions & {
  items?: readonly T[];
  key: (item: T) => K;
  renderItem: (item: T) => Node<C>;
  cacheSize?: number;
  requestRender?: () => void;
};
/** Reused on the next successful render. Copy to retain history. */
export type ListFrame = Readonly<{
  needsRender: boolean;
  first: number | undefined;
  last: number | undefined;
  start: number | undefined;
  end: number | undefined;
  canFollowTop: boolean;
  canFollowBottom: boolean;
  offset: number;
}>;
export interface ListView<
  T extends {},
  K extends ListKey,
  C extends CanvasRenderingContext2D = CanvasRenderingContext2D,
> extends Iterable<T> {
  readonly length: number;
  at(index: number): T | undefined;
  get(key: K): T | undefined;
  indexOfKey(key: K): number;
  append(items: readonly T[], options?: InsertOptions): void;
  prepend(items: readonly T[], options?: InsertOptions): void;
  update(key: K, next: T, options?: Motion): boolean;
  remove(key: K, options?: Motion): boolean;
  replace(items: readonly T[], options?: { preserveScroll?: boolean }): void;
  scrollBy(delta: number): void;
  scrollTo(target: ScrollTarget<K>, options?: ScrollOptions): boolean;
  configure(patch: ListConfig<T, C>): void;
  render(): ListFrame;
  hitTest(test: HitTest): boolean;
}
export function createList<
  T extends {},
  K extends ListKey,
  C extends CanvasRenderingContext2D = CanvasRenderingContext2D,
>(graphics: C, options: ListOptions<T, K, C>): ListView<T, K, C> {
  return new ListController(graphics, options);
}

class ListRenderer<
  C extends CanvasRenderingContext2D,
  T extends {},
  K extends ListKey,
> extends VirtualizedRenderer<C, T, K> {
  #layout: ResolvedListLayoutOptions;
  readonly #requestRender: () => void;
  protected override requestComponentRender() {
    this.#requestRender();
  }

  constructor(
    graphics: C,
    options: ListLayoutOptions & {
      list: ListState<T, K>;
      renderItem: (item: T) => Node<C>;
      cacheSize?: number;
      requestRender: () => void;
    },
  ) {
    super(graphics, options);
    this.#requestRender = options.requestRender;
    this.#layout = resolveListLayoutOptions(options);
  }

  configure(
    patch: ListConfig<T, C>,
    first: K | undefined,
    last: K | undefined,
    now: number,
  ) {
    const old = this.#layout;
    const anchorMode = patch.anchorMode ?? old.anchorMode;
    const underflowAlign = patch.underflowAlign ?? old.underflowAlign;
    const padding =
      patch.padding === undefined
        ? old.padding
        : normalizeListPadding(patch.padding);
    const factory = patch.renderItem ?? this._factory;
    const changed = factory !== this._factory;
    if (
      !changed &&
      anchorMode === old.anchorMode &&
      underflowAlign === old.underflowAlign
    ) {
      if (
        padding.top === old.padding.top &&
        padding.bottom === old.padding.bottom
      )
        return false;
      this.padding = padding;
      return true;
    }
    const key = anchorMode === "top" ? first : last;
    const index = key === undefined ? -1 : this.list.live.indexOfKey(key);
    const position = index >= 0 ? index : this.list.logicalPosition;
    this._factory = factory;
    this._resetAnimations(now, changed);
    this.#layout = { anchorMode, underflowAlign, padding };
    // An aligned anchor is represented directly in the new coordinate system.
    this.list.writeScroll({ position, offset: 0 }, "internal");
    return true;
  }

  get padding(): ListPadding {
    return { ...this.#layout.padding };
  }

  set padding(value: ListPadding) {
    const nextPadding = normalizeListPadding(value);
    if (
      nextPadding.top === this.#layout.padding.top &&
      nextPadding.bottom === this.#layout.padding.bottom
    ) {
      return;
    }

    const anchor = this._readAnchorAt(this._now);
    this.#layout = {
      ...this.#layout,
      padding: nextPadding,
    };
    if (anchor != null) {
      this._restoreAnchor(anchor);
    }
  }

  protected _getLayoutOptions(): ResolvedListLayoutOptions {
    return this.#layout;
  }

  protected _resolveVisibleWindowForState(
    state: VisibleListState,
    now: number,
  ) {
    return resolveVisibleWindow(
      this.list,
      state,
      resolveListViewport(
        this.graphics.canvas.clientHeight,
        this.#layout.padding,
      ),
      (item, idx) => this._resolveItem(item, idx, now),
      this.#layout,
    );
  }

  protected _getDefaultJumpBlock(): JumpBlock {
    return this.#layout.anchorMode === "top" ? "start" : "end";
  }

  protected _normalizeListState(state: VisibleListState): NormalizedListState {
    return normalizeVisibleState(this.list.length, state, this.#layout);
  }

  protected _readAnchor(
    state: NormalizedListState,
    readItemHeight: (index: number) => number,
  ): number {
    return readAnchorFromState(
      this.list.length,
      state,
      this.#layout.anchorMode,
      readItemHeight,
    );
  }

  protected _applyAnchor(anchor: number): void {
    const state = applyAnchorToState(
      this.list.length,
      anchor,
      this.#layout.anchorMode,
      this._readHeight,
    );
    if (state == null) {
      return;
    }
    this._commitListState(state);
  }

  protected _getTargetAnchor(index: number, block: JumpBlock): number {
    return getTargetAnchorForItem(
      this.list.length,
      index,
      block,
      this.#layout.anchorMode,
      resolveListViewport(
        this.graphics.canvas.clientHeight,
        this.#layout.padding,
      ).contentHeight,
      (itemIndex) => this._getTargetItemHeight(itemIndex),
    );
  }
}

function defined(value: number) {
  return Number.isNaN(value) ? undefined : value;
}

type Phase = "idle" | "write" | "frame" | "hit" | "complete";

export class ListController<
  T extends {},
  K extends ListKey,
  C extends CanvasRenderingContext2D = CanvasRenderingContext2D,
> implements ListView<T, K, C> {
  readonly model: ListState<T, K>;
  readonly renderer: ListRenderer<C, T, K>;
  readonly #requestRender?: () => void;
  #first?: K;
  #last?: K;
  #phase: Phase = "idle";
  #dirty = false;
  #completion?: () => void;
  readonly #feedback = initRenderFeedback();
  readonly #frame: { -readonly [P in keyof ListFrame]: ListFrame[P] } = {
    needsRender: false,
    first: undefined,
    last: undefined,
    start: undefined,
    end: undefined,
    canFollowTop: false,
    canFollowBottom: false,
    offset: 0,
  };

  constructor(graphics: C, options: ListOptions<T, K, C>) {
    this.model = new ListState(options.key, options.items);
    this.#requestRender = options.requestRender;
    this.renderer = new ListRenderer(graphics, {
      list: this.model,
      requestRender: () => this.#markDirty(),
      renderItem: options.renderItem,
      cacheSize: options.cacheSize,
      anchorMode: options.anchorMode,
      underflowAlign: options.underflowAlign,
      padding: options.padding,
    });
    this.renderer.dispatchHit = (item, test, y) => {
      const previous = this.#phase;
      this.#phase = "hit";
      try {
        return item.hittest(test, y);
      } finally {
        this.#phase = previous;
      }
    };
  }
  get length() {
    return this.model.live.length;
  }
  at(index: number) {
    return this.model.live.at(index);
  }
  indexOfKey(key: K) {
    return this.model.live.indexOfKey(key);
  }
  get(key: K) {
    return this.at(this.indexOfKey(key));
  }
  [Symbol.iterator]() {
    return this.model.live[Symbol.iterator]();
  }
  append(items: readonly T[], options?: InsertOptions) {
    this.#insert("push", items, options);
  }
  prepend(items: readonly T[], options?: InsertOptions) {
    this.#insert("unshift", items, options);
  }
  #insert(
    side: "push" | "unshift",
    items: readonly T[],
    options?: InsertOptions,
  ) {
    this.#write(() => {
      if (!items.length) return false;
      if (options?.follow) {
        try {
          this.renderer.prepareFollowInsert(side);
        } catch (error) {
          this.#recover();
          throw error;
        }
      }
      this.model.insert(side, items, options, this.renderer.cancelExit);
      return true;
    });
  }
  update(key: K, next: T, options?: Motion) {
    return this.#write(() => {
      const index = this.indexOfKey(key);
      if (index < 0 || Object.is(this.at(index), next)) return false;
      this.model.update(index, next, options);
      return true;
    });
  }
  remove(key: K, options?: Motion) {
    return this.#write(() => {
      const index = this.indexOfKey(key);
      if (index < 0) return false;
      this.model.remove(index, options);
      return true;
    });
  }
  replace(items: readonly T[], options?: { preserveScroll?: boolean }) {
    this.#write(() => {
      this.model.replace(items, options?.preserveScroll);
      this.#first = this.#last = undefined;
      return true;
    });
  }
  scrollBy(delta: number) {
    this.#write(() => {
      if (!Number.isFinite(delta) || !delta) return false;
      const version = this.model.externalScrollVersion;
      this.model.writeScroll({ offset: this.model.offset + delta }, "external");
      return version !== this.model.externalScrollVersion;
    });
  }
  scrollTo(target: ScrollTarget<K>, options: ScrollOptions = {}) {
    return this.#write(() => {
      if (
        !this.length ||
        (target.key !== undefined && this.indexOfKey(target.key) < 0)
      )
        return false;
      const { duration, onComplete } = options;
      this.model.pending = {
        type: "scroll",
        target,
        options: {
          duration,
          onComplete:
            onComplete &&
            (() => {
              this.#completion = onComplete;
            }),
        },
      };
      return true;
    });
  }
  configure(patch: ListConfig<T, C>) {
    this.#write(() => {
      try {
        return this.renderer.configure(
          patch,
          this.#first,
          this.#last,
          this.renderer._now,
        );
      } catch (error) {
        this.#recover();
        throw error;
      }
    });
  }
  #recover() {
    this.#completion = undefined;
    this.renderer.recover();
  }
  #write(mutate: () => boolean) {
    const previous = this.#phase;
    if (previous === "write" || previous === "frame")
      throw new Error("Cannot mutate list during layout or paint.");
    this.#phase = "write";
    try {
      const now = getNow();
      this.renderer.beginMutation(now);
      // Validation errors leave both live state and in-flight animations intact.
      if (!mutate()) return false;
      if (this.model.pending) {
        try {
          this.renderer.consumePending(now);
        } catch (error) {
          this.#recover();
          throw error;
        }
      }
      this.#markDirty();
      this.#complete();
      return true;
    } finally {
      this.#phase = previous;
    }
  }
  #markDirty() {
    if (!this.#dirty) {
      this.#dirty = true;
      try {
        this.#requestRender?.();
      } catch (error) {
        this.#dirty = false;
        this.#completion = undefined;
        throw error;
      }
    }
  }
  #complete() {
    const callback = this.#completion;
    if (!callback) return;
    this.#completion = undefined;
    this.#phase = "complete";
    callback();
  }
  #beginFrame() {
    if (this.#phase !== "idle")
      throw new Error("List frame is already active.");
    this.#phase = "frame";
  }
  render(): ListFrame {
    this.#beginFrame();
    this.#dirty = false;
    const frame = this.#frame;
    try {
      const feedback = this.#feedback;
      try {
        const needsRender = this.renderer.render(feedback);
        const first = defined(feedback.minIdx),
          last = defined(feedback.maxIdx);
        const firstKey =
          first === undefined ? undefined : this.model.key(this.at(first)!);
        const lastKey =
          last === undefined ? undefined : this.model.key(this.at(last)!);
        this.#first = firstKey;
        this.#last = lastKey;
        frame.first = first;
        frame.last = last;
        frame.start = defined(feedback.min);
        frame.end = defined(feedback.max);
        frame.canFollowTop = feedback.canAutoFollowTop;
        frame.canFollowBottom = feedback.canAutoFollowBottom;
        frame.needsRender = needsRender;
        frame.offset = this.model.offset;
      } catch (error) {
        this.#recover();
        throw error;
      }
      this.#complete();
      frame.needsRender ||= this.#dirty;
      return frame;
    } finally {
      this.#phase = "idle";
    }
  }
  hitTest(test: HitTest) {
    this.#beginFrame();
    try {
      return this.renderer.hittest(test);
    } catch (error) {
      this.#recover();
      throw error;
    } finally {
      this.#phase = "idle";
    }
  }
}
