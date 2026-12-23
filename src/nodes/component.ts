import {
  type ComponentRuntime,
  componentRuntime,
} from "../internal/component-runtime";
import {
  type ComponentState,
  enterComponentGuard,
  leaveComponentGuard,
  readComponentState,
  trackComponent,
} from "../internal/component-state";
import {
  attachNodeToParent,
  getNodeParent,
  invalidateNodePath,
  replaceNodeParent,
} from "../internal/node-registry";
import type { Motion } from "../renderer/list-state";
import type { Context, HitTest, Node } from "../types";
import { measureNodeMinContent } from "./base";

export interface ComponentScope<S> {
  readonly value: S;
  readonly sample: number;
  set(next: S, motion?: Motion): void;
}
export interface ComponentOptions<
  S,
  C extends CanvasRenderingContext2D = CanvasRenderingContext2D,
> {
  state: ComponentState<S>;
  /** Paint updates dynamic values only; layout rebuilds at each new sample. */
  animation?: "paint" | "layout";
  build(scope: ComponentScope<S>): Node<C>;
}

class ComponentNode<S, C extends CanvasRenderingContext2D> implements Node<C> {
  #child?: Node<C>;
  #version = -1;
  #sample = 0;
  #scope: ComponentScope<S>;

  constructor(private readonly options: ComponentOptions<S, C>) {
    const { state } = options;
    const node = this;
    this.#scope = {
      get value() {
        return state.value;
      },
      get sample() {
        return node.#sample;
      },
      set: state.set.bind(state),
    };
  }

  #sync(runtime: ComponentRuntime<C>, measuring = false) {
    const { state, animation } = this.options;
    const frame = readComponentState(state, runtime.now);
    const layout = animation === "layout";
    const previous = this.#sample;
    this.#sample = frame.sample;
    if (
      this.#version !== frame.version ||
      (layout && previous !== frame.sample)
    ) {
      enterComponentGuard();
      try {
        const child = this.options.build(this.#scope);
        if (child !== this.#child) {
          for (
            let ancestor: Node<C> | undefined = this;
            ancestor;
            ancestor = getNodeParent(ancestor)
          ) {
            if (ancestor === child)
              throw new Error("Component cannot build itself or an ancestor.");
          }
          if (this.#child) replaceNodeParent(this.#child, child, this);
          else {
            attachNodeToParent(child, this);
            trackComponent(state, this);
          }
          this.#child = child;
        }
        invalidateNodePath(child);
        this.#version = frame.version;
      } catch (error) {
        this.#sample = previous;
        throw error;
      } finally {
        leaveComponentGuard();
      }
    }
    if (measuring && layout && frame.active) runtime.deferLayout(this);
    return frame;
  }

  measure(ctx: Context<C>) {
    this.#sync(componentRuntime(ctx), true);
    return ctx.measureNode(this.#child!, ctx.constraints);
  }
  measureMinContent(ctx: Context<C>) {
    this.#sync(componentRuntime(ctx), true);
    return measureNodeMinContent(ctx, this.#child!);
  }
  draw(ctx: Context<C>, x: number, y: number) {
    const runtime = componentRuntime(ctx);
    runtime.observe(this.options.state);
    const frame = this.#sync(runtime);
    return ctx.drawNode(this.#child!, x, y, ctx.constraints) || frame.active;
  }
  hittest(ctx: Context<C>, test: HitTest) {
    const runtime = componentRuntime(ctx);
    const { state } = this.options;
    const { version } = this.#sync(runtime);
    try {
      return ctx.hittestNode(this.#child!, test, ctx.constraints);
    } finally {
      if (
        !runtime.isObserved(state) &&
        readComponentState(state, runtime.now).version !== version
      )
        runtime.request();
    }
  }
}

export function component<
  S,
  C extends CanvasRenderingContext2D = CanvasRenderingContext2D,
>(options: ComponentOptions<S, C>): Node<C> {
  return new ComponentNode(options);
}
