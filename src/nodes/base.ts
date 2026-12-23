import {
  attachNodeToParent,
  replaceNodeParent,
  replaceNodesParent,
} from "../internal/node-registry";
import type { Box, Context, HitTest, LayoutConstraints, Node } from "../types";

export function measureNodeMinContent<C extends CanvasRenderingContext2D>(
  ctx: Context<C>,
  node: Node<C>,
  constraints: LayoutConstraints | undefined = ctx.constraints,
): Box {
  return ctx.measureMinContentNode(node, constraints);
}

/**
 * A node that owns an ordered list of child nodes.
 */
export abstract class Group<
  C extends CanvasRenderingContext2D,
> implements Node<C> {
  #children: Node<C>[];

  /**
   * @param children Initial child nodes, in layout order.
   */
  constructor(children: readonly Node<C>[]) {
    this.#children = [...children];
    replaceNodesParent([], this.#children, this);
  }

  /** Child nodes managed by this group. */
  get children(): readonly Node<C>[] {
    return this.#children;
  }

  /**
   * Replaces the full child list while updating parent links.
   */
  replaceChildren(nextChildren: Node<C>[]): void {
    const nextSnapshot = [...nextChildren];
    replaceNodesParent(this.#children, nextSnapshot, this);
    this.#children = nextSnapshot;
  }

  abstract measure(ctx: Context<C>): Box;
  abstract draw(ctx: Context<C>, x: number, y: number): boolean;
  abstract hittest(ctx: Context<C>, test: HitTest): boolean;
}

/**
 * A node that forwards layout and drawing to a single inner node.
 */
export class Wrapper<C extends CanvasRenderingContext2D> implements Node<C> {
  #inner: Node<C>;

  /**
   * @param inner Wrapped child node.
   */
  constructor(inner: Node<C>) {
    this.#inner = inner;
    attachNodeToParent(this.#inner, this);
  }

  /** The wrapped child node. */
  get inner(): Node<C> {
    return this.#inner;
  }

  /** Replaces the wrapped child node. */
  set inner(newNode: Node<C>) {
    if (newNode === this.#inner) {
      return;
    }
    replaceNodeParent(this.#inner, newNode, this);
    this.#inner = newNode;
  }

  measure(ctx: Context<C>): Box {
    return ctx.measureNode(this.inner, ctx.constraints);
  }

  measureMinContent(ctx: Context<C>): Box {
    return measureNodeMinContent(ctx, this.inner);
  }

  draw(ctx: Context<C>, x: number, y: number): boolean {
    return ctx.drawNode(this.inner, x, y, ctx.constraints);
  }

  hittest(ctx: Context<C>, test: HitTest): boolean {
    return ctx.hittestNode(this.inner, test, ctx.constraints);
  }
}

import type { NodeSpec } from "../types";
class CustomNode<C extends CanvasRenderingContext2D> implements Node<C> {
  constructor(private readonly spec: NodeSpec<C>) {
    if (spec.children?.length) replaceNodesParent([], spec.children, this);
  }
  measure(ctx: Context<C>) {
    return this.spec.measure(ctx);
  }
  measureMinContent(ctx: Context<C>) {
    return (
      this.spec.minContent?.(ctx) ?? ctx.measureNode(this, ctx.constraints)
    );
  }
  draw(ctx: Context<C>, x: number, y: number) {
    return (
      this.spec.paint?.(ctx, x, y, ctx.measureNode(this, ctx.constraints)) ===
      true
    );
  }
  hittest(ctx: Context<C>, test: HitTest) {
    return (
      this.spec.hit?.(ctx, test, ctx.measureNode(this, ctx.constraints)) ===
      true
    );
  }
}
export function custom<
  C extends CanvasRenderingContext2D = CanvasRenderingContext2D,
>(spec: NodeSpec<C>): Node<C> {
  return new CustomNode(spec);
}
