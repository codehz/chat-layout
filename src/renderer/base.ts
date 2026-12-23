import { ComponentRuntime } from "../internal/component-runtime";
import {
  enterComponentGuard,
  leaveComponentGuard,
} from "../internal/component-state";
import {
  forEachNodeAncestor,
  getNodeRevision,
} from "../internal/node-registry";
import type {
  Box,
  Context,
  DynValue,
  FlexLayoutResult,
  HitTest,
  LayoutConstraints,
  Node,
  RendererOptions,
} from "../types";
import { getNow } from "./virtualized/virtualized-animation";

const MAX_CONSTRAINT_VARIANTS = 8;

type LayoutCacheAccess<C extends CanvasRenderingContext2D> = {
  getLayoutResult(
    node: Node<C>,
    constraints?: LayoutConstraints,
  ): FlexLayoutResult<C> | undefined;
  setLayoutResult(
    node: Node<C>,
    result: FlexLayoutResult<C>,
    constraints?: LayoutConstraints,
  ): void;
};

type TextLayoutCacheKey = number | "intrinsic" | "min-content";

type TextLayoutCacheAccess<C extends CanvasRenderingContext2D> = {
  getTextLayout<T>(node: Node<C>, key: TextLayoutCacheKey): T | undefined;
  setTextLayout<T>(node: Node<C>, key: TextLayoutCacheKey, layout: T): void;
};

// The common single constraint needs only one entry. Additional variants form
// a short newest-first chain, capped at the cache capacity per node.
type Variant<T, K> = {
  revision: number;
  key: K;
  value: T;
  older: Variant<T, K> | undefined;
};

class NodeCache<
  C extends CanvasRenderingContext2D,
  T,
  K extends string | number = string,
> {
  #entries = new WeakMap<Node<C>, Variant<T, K>>();
  // Avoid retaining a separate concatenated key and its parts on every node.
  #keys = new Map<string, string>();
  #capacity: number;

  constructor(capacity = MAX_CONSTRAINT_VARIANTS) {
    this.#capacity = capacity;
  }

  get(node: Node<C>, key: K): T | undefined {
    let entry = this.#entries.get(node);
    if (!entry) return undefined;
    if (entry.revision !== getNodeRevision(node)) {
      this.#entries.delete(node);
      return undefined;
    }
    while (entry) {
      if (entry.key === key) return entry.value;
      entry = entry.older;
    }
    return undefined;
  }

  set(node: Node<C>, key: K, value: T): void {
    const revision = getNodeRevision(node);
    if (typeof key === "string") {
      const shared = this.#keys.get(key);
      if (shared !== undefined) {
        key = shared as K;
      } else {
        if (this.#keys.size >= 512) this.#keys.clear();
        this.#keys.set(key, key);
      }
    }
    const head = this.#entries.get(node);
    if (!head || head.revision !== revision || this.#capacity <= 1) {
      this.#entries.set(node, { revision, key, value, older: undefined });
      return;
    }
    let previous: Variant<T, K> | undefined;
    let count = 0;
    for (
      let entry: Variant<T, K> | undefined = head;
      entry;
      entry = entry.older
    ) {
      if (entry.key === key) {
        entry.value = value;
        return;
      }
      if (++count === this.#capacity) {
        previous!.older = undefined;
        break;
      }
      previous = entry;
    }
    this.#entries.set(node, { revision, key, value, older: head });
  }

  delete(node: Node<C>): void {
    this.#entries.delete(node);
  }
}

type RendererContext<C extends CanvasRenderingContext2D> = Context<C> & {
  components: ComponentRuntime<C>;
} & LayoutCacheAccess<C> &
  TextLayoutCacheAccess<C>;

function constraintKey(constraints: LayoutConstraints | undefined): string {
  if (constraints == null) return "";
  return `${constraints.minWidth ?? ""},${constraints.maxWidth ?? ""},${constraints.minHeight ?? ""},${constraints.maxHeight ?? ""}`;
}

/**
 * Base renderer that provides measurement, layout caching, and drawing helpers.
 */
export class BaseRenderer<
  C extends CanvasRenderingContext2D,
  O extends {} = {},
> {
  /** Canvas rendering context used by this renderer. */
  graphics: C;
  #ctx: RendererContext<C>;
  protected readonly components = new ComponentRuntime<C>(() =>
    this.requestComponentRender(),
  );
  protected requestComponentRender(): void {}
  #constraints: LayoutConstraints | undefined;
  #rootConstraints: Readonly<LayoutConstraints> | undefined;
  #rootConstraintsWidth: number | undefined;
  #lastWidth: number;
  #cache = new NodeCache<C, Box>();
  #layoutCache = new NodeCache<C, FlexLayoutResult<C>>();
  #textLayoutCache = new NodeCache<C, unknown, TextLayoutCacheKey>(2);

  protected get context(): Context<C> {
    return this.#ctx;
  }

  /**
   * @param graphics Canvas rendering context used for all layout and drawing.
   * @param options Renderer-specific options.
   */
  constructor(
    graphics: C,
    readonly options: RendererOptions & O,
  ) {
    this.graphics = graphics;
    this.graphics.textRendering = "optimizeLegibility";
    const self = this;
    this.#ctx = {
      components: this.components,
      graphics: this.graphics,
      get constraints() {
        return self.#constraints;
      },
      measureNode(node: Node<C>, constraints?: LayoutConstraints) {
        return self.measureNode(node, constraints);
      },
      measureMinContentNode(node: Node<C>, constraints?: LayoutConstraints) {
        return self.#measureMinContentNode(node, constraints);
      },
      drawNode(
        node: Node<C>,
        x: number,
        y: number,
        constraints?: LayoutConstraints,
      ) {
        return self.#drawNode(node, x, y, constraints);
      },
      hittestNode(
        node: Node<C>,
        test: HitTest,
        constraints?: LayoutConstraints,
      ) {
        return self.#hittestNode(node, test, constraints);
      },
      getLayoutResult(node: Node<C>, constraints?: LayoutConstraints) {
        return self.getLayoutResult(node, constraints);
      },
      setLayoutResult(
        node: Node<C>,
        result: FlexLayoutResult<C>,
        constraints?: LayoutConstraints,
      ) {
        self.setLayoutResult(node, result, constraints);
      },
      getTextLayout<T>(node: Node<C>, key: TextLayoutCacheKey) {
        return self.getTextLayout<T>(node, key);
      },
      setTextLayout<T>(node: Node<C>, key: TextLayoutCacheKey, layout: T) {
        self.setTextLayout(node, key, layout);
      },
      invalidateNode: this.invalidateNode.bind(this),
      resolveDynValue<T>(value: DynValue<C, T>): T {
        if (typeof value === "function") {
          return value(this.graphics);
        }
        return value as T;
      },
      with<T>(cb: (g: C) => T): T {
        this.graphics.save();
        try {
          return cb(this.graphics);
        } finally {
          this.graphics.restore();
        }
      },
    };
    this.#lastWidth = this.graphics.canvas.clientWidth;
  }

  protected _clearAllCaches(): void {
    this.#cache = new NodeCache<C, Box>();
    this.#layoutCache = new NodeCache<C, FlexLayoutResult<C>>();
    this.#textLayoutCache = new NodeCache<C, unknown, TextLayoutCacheKey>(2);
  }

  #syncCachesToViewportWidth(): void {
    const width = this.graphics.canvas.clientWidth;
    if (this.#lastWidth === width) {
      return;
    }
    this._clearAllCaches();
    this.#lastWidth = width;
  }

  protected getRootConstraints(): Readonly<LayoutConstraints> {
    const width = this.graphics.canvas.clientWidth;
    if (
      this.#rootConstraints === undefined ||
      this.#rootConstraintsWidth !== width
    ) {
      this.#rootConstraints = { maxWidth: width };
      this.#rootConstraintsWidth = width;
    }
    return this.#rootConstraints;
  }

  protected measureRootNode(node: Node<C>): Box {
    return this.measureNode(node, this.getRootConstraints());
  }

  protected drawRootNode(node: Node<C>, x = 0, y = 0): boolean {
    const constraints = this.getRootConstraints();
    this.measureNode(node, constraints);
    return this.#drawNode(node, x, y, constraints);
  }

  protected hittestRootNode(node: Node<C>, test: HitTest): boolean {
    const constraints = this.getRootConstraints();
    this.measureNode(node, constraints);
    return this.#hittestNode(node, test, constraints);
  }

  /**
   * Drops cached measurements for a node and every ancestor that depends on it.
   */
  invalidateNode(node: Node<C>): void {
    this.#syncCachesToViewportWidth();
    this.#cache.delete(node);
    this.#layoutCache.delete(node);
    this.#textLayoutCache.delete(node);
    forEachNodeAncestor(node, (ancestor) => {
      this.#cache.delete(ancestor);
      this.#layoutCache.delete(ancestor);
      this.#textLayoutCache.delete(ancestor);
    });
  }

  /**
   * Returns the cached layout result for a node under the given constraints, if available.
   */
  getLayoutResult(
    node: Node<C>,
    constraints?: LayoutConstraints,
  ): FlexLayoutResult<C> | undefined {
    this.#syncCachesToViewportWidth();
    return this.#layoutCache.get(node, constraintKey(constraints));
  }

  /**
   * Stores a layout result for later draw and hit-test passes.
   */
  setLayoutResult(
    node: Node<C>,
    result: FlexLayoutResult<C>,
    constraints?: LayoutConstraints,
  ): void {
    this.#syncCachesToViewportWidth();
    this.#layoutCache.set(node, constraintKey(constraints), result);
  }

  protected getTextLayout<T>(
    node: Node<C>,
    key: TextLayoutCacheKey,
  ): T | undefined {
    this.#syncCachesToViewportWidth();
    return this.#textLayoutCache.get(node, key) as T | undefined;
  }

  protected setTextLayout<T>(
    node: Node<C>,
    key: TextLayoutCacheKey,
    layout: T,
  ): void {
    this.#syncCachesToViewportWidth();
    this.#textLayoutCache.set(node, key, layout);
  }

  /**
   * Measures a node under optional constraints, using cached results when possible.
   */
  measureNode(node: Node<C>, constraints?: LayoutConstraints): Box {
    this.#syncCachesToViewportWidth();
    const key = constraintKey(constraints);
    const cached = this.#cache.get(node, key);
    if (cached != null) return cached;
    const previous = this.#constraints;
    this.#constraints = constraints;
    enterComponentGuard();
    try {
      const result = node.measure(this.#ctx);
      this.#cache.set(node, key, result);
      return result;
    } finally {
      leaveComponentGuard();
      this.#constraints = previous;
    }
  }

  /**
   * Measures the min-content size of a node, preferring its dedicated implementation.
   */
  #measureMinContentNode(node: Node<C>, constraints?: LayoutConstraints): Box {
    if (node.measureMinContent === undefined) {
      return this.measureNode(node, constraints);
    }
    const previous = this.#constraints;
    this.#constraints = constraints;
    enterComponentGuard();
    try {
      return node.measureMinContent(this.#ctx);
    } finally {
      leaveComponentGuard();
      this.#constraints = previous;
    }
  }

  /**
   * Draws a node under optional constraints without measuring it first.
   */
  #drawNode(
    node: Node<C>,
    x: number,
    y: number,
    constraints?: LayoutConstraints,
  ): boolean {
    const previous = this.#constraints;
    this.#constraints = constraints;
    enterComponentGuard();
    try {
      return node.draw(this.#ctx, x, y);
    } finally {
      leaveComponentGuard();
      this.#constraints = previous;
    }
  }

  /**
   * Hit-tests a node under optional constraints without measuring it first.
   */
  #hittestNode(
    node: Node<C>,
    test: HitTest,
    constraints?: LayoutConstraints,
  ): boolean {
    const previous = this.#constraints;
    this.#constraints = constraints;
    try {
      return node.hittest(this.#ctx, test);
    } finally {
      this.#constraints = previous;
    }
  }
}

/**
 * Immediate-mode renderer for a single root node.
 */
export class DebugRenderer<
  C extends CanvasRenderingContext2D,
> extends BaseRenderer<C, SurfaceOptions> {
  #dirty = false;
  protected override requestComponentRender() {
    if (this.#dirty) return;
    this.#dirty = true;
    try {
      this.options.requestRender?.();
    } catch (error) {
      this.#dirty = false;
      throw error;
    }
  }
  /**
   * Clears the viewport and draws the provided root node.
   */
  measure(
    node: Node<C>,
    constraints: LayoutConstraints = this.getRootConstraints(),
  ) {
    this.components.beginPass(getNow());
    return this.measureNode(node, constraints);
  }
  invalidate(node: Node<C>) {
    this.invalidateNode(node);
  }
  render(node: Node<C>): boolean {
    this.#dirty = false;
    this.components.beginPass(getNow());
    this.components.beginDraw();
    let success = false;
    try {
      const { clientWidth: viewportWidth, clientHeight: viewportHeight } =
        this.graphics.canvas;
      this.graphics.clearRect(0, 0, viewportWidth, viewportHeight);
      const result = this.drawRootNode(node);
      success = true;
      return result;
    } finally {
      this.components.endDraw(success);
    }
  }

  /**
   * Hit-tests the provided root node using viewport-relative coordinates.
   */
  hitTest(node: Node<C>, test: HitTest): boolean {
    this.components.beginPass(getNow());
    return this.hittestRootNode(node, test);
  }
}

export interface SurfaceOptions {
  requestRender?: () => void;
}

export interface Surface<
  C extends CanvasRenderingContext2D = CanvasRenderingContext2D,
> {
  measure(node: Node<C>, constraints?: LayoutConstraints): Box;
  render(node: Node<C>): boolean;
  hitTest(node: Node<C>, test: HitTest): boolean;
  invalidate(node: Node<C>): void;
}
export function createSurface<
  C extends CanvasRenderingContext2D = CanvasRenderingContext2D,
>(graphics: C, options: SurfaceOptions = {}): Surface<C> {
  return new DebugRenderer(graphics, options);
}
