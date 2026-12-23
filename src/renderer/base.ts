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
import { shallow } from "../utils";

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

type TextLayoutCacheAccess<C extends CanvasRenderingContext2D> = {
  getTextLayout<T>(node: Node<C>, key: string): T | undefined;
  setTextLayout<T>(node: Node<C>, key: string, layout: T): void;
};

// The common single constraint needs only one entry. Additional variants form
// a short newest-first chain, capped at MAX_CONSTRAINT_VARIANTS per node.
type Variant<T> = {
  revision: number;
  key: string;
  value: T;
  older: Variant<T> | undefined;
};

class NodeCache<C extends CanvasRenderingContext2D, T> {
  #entries = new WeakMap<Node<C>, Variant<T>>();
  // Avoid retaining a separate concatenated key and its parts on every node.
  #keys = new Map<string, string>();

  get(node: Node<C>, key: string): T | undefined {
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

  set(node: Node<C>, key: string, value: T): void {
    const revision = getNodeRevision(node);
    const shared = this.#keys.get(key);
    if (shared !== undefined) {
      key = shared;
    } else {
      if (this.#keys.size >= 512) this.#keys.clear();
      this.#keys.set(key, key);
    }
    const head = this.#entries.get(node);
    if (!head || head.revision !== revision) {
      this.#entries.set(node, { revision, key, value, older: undefined });
      return;
    }
    let previous: Variant<T> | undefined;
    let count = 0;
    for (let entry: Variant<T> | undefined = head; entry; entry = entry.older) {
      if (entry.key === key) {
        entry.value = value;
        return;
      }
      if (++count === MAX_CONSTRAINT_VARIANTS) {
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

type RendererContext<C extends CanvasRenderingContext2D> = Context<C> &
  LayoutCacheAccess<C> &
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
  #lastWidth: number;
  #cache = new NodeCache<C, Box>();
  #layoutCache = new NodeCache<C, FlexLayoutResult<C>>();
  #textLayoutCache = new NodeCache<C, unknown>();

  protected get context(): Context<C> {
    return shallow(this.#ctx);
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
      graphics: this.graphics,
      measureNode(node: Node<C>, constraints?: LayoutConstraints) {
        return self.measureNode(node, constraints);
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
      getTextLayout<T>(node: Node<C>, key: string) {
        return self.getTextLayout<T>(node, key);
      },
      setTextLayout<T>(node: Node<C>, key: string, layout: T) {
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

  #clearAllCaches(): void {
    this.#cache = new NodeCache<C, Box>();
    this.#layoutCache = new NodeCache<C, FlexLayoutResult<C>>();
    this.#textLayoutCache = new NodeCache<C, unknown>();
  }

  #syncCachesToViewportWidth(): void {
    const width = this.graphics.canvas.clientWidth;
    if (this.#lastWidth === width) {
      return;
    }
    this.#clearAllCaches();
    this.#lastWidth = width;
  }

  protected getRootConstraints(): LayoutConstraints {
    return {
      maxWidth: this.graphics.canvas.clientWidth,
    };
  }

  protected getRootContext(): Context<C> {
    const ctx = this.context;
    ctx.constraints = this.getRootConstraints();
    return ctx;
  }

  protected measureRootNode(node: Node<C>): Box {
    return this.measureNode(node, this.getRootConstraints());
  }

  protected drawRootNode(node: Node<C>, x = 0, y = 0): boolean {
    this.measureRootNode(node);
    return node.draw(this.getRootContext(), x, y);
  }

  protected hittestRootNode(node: Node<C>, test: HitTest): boolean {
    this.measureRootNode(node);
    return node.hittest(this.getRootContext(), test);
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

  protected getTextLayout<T>(node: Node<C>, key: string): T | undefined {
    this.#syncCachesToViewportWidth();
    return this.#textLayoutCache.get(node, key) as T | undefined;
  }

  protected setTextLayout<T>(node: Node<C>, key: string, layout: T): void {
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
    const ctx = this.context;
    if (constraints != null) {
      ctx.constraints = constraints;
    }
    const result = node.measure(ctx);
    this.#cache.set(node, key, result);
    return result;
  }
}

/**
 * Immediate-mode renderer for a single root node.
 */
export class DebugRenderer<
  C extends CanvasRenderingContext2D,
> extends BaseRenderer<C> {
  /**
   * Clears the viewport and draws the provided root node.
   */
  draw(node: Node<C>): boolean {
    const { clientWidth: viewportWidth, clientHeight: viewportHeight } =
      this.graphics.canvas;
    this.graphics.clearRect(0, 0, viewportWidth, viewportHeight);
    return this.drawRootNode(node);
  }

  /**
   * Hit-tests the provided root node using viewport-relative coordinates.
   */
  hittest(node: Node<C>, test: HitTest): boolean {
    return this.hittestRootNode(node, test);
  }
}
