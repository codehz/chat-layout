import type { Context, Node } from "../types";
import { type ComponentState, subscribeComponentHost } from "./component-state";
import { invalidateNodePath } from "./node-registry";

export class ComponentRuntime<C extends CanvasRenderingContext2D> {
  #now = 0;
  #pending = new Set<Node<C>>();
  #visible = new Map<ComponentState<any>, () => void>();
  #drawing = new Set<ComponentState<any>>();

  constructor(readonly request: () => void) {}
  get now() {
    return this.#now;
  }

  beginPass(now: number) {
    this.#now = now;
    // No callbacks during invalidation: drain before any ancestor cache lookup.
    for (const node of this.#pending) invalidateNodePath(node);
    this.#pending.clear();
  }
  deferLayout(node: Node<C>) {
    this.#pending.add(node);
  }

  beginDraw() {
    this.#drawing.clear();
  }
  observe<S>(state: ComponentState<S>) {
    this.#drawing.add(state);
  }
  isObserved<S>(state: ComponentState<S>) {
    return this.#visible.has(state);
  }
  endDraw(success: boolean) {
    if (success) {
      for (const [state, unsubscribe] of this.#visible) {
        if (!this.#drawing.has(state)) {
          unsubscribe();
          this.#visible.delete(state);
        }
      }
      for (const state of this.#drawing) {
        if (!this.#visible.has(state)) {
          this.#visible.set(state, subscribeComponentHost(state, this));
        }
      }
    }
    this.#drawing.clear();
  }
}

export function componentRuntime<C extends CanvasRenderingContext2D>(
  ctx: Context<C>,
): ComponentRuntime<C> {
  const { components } = ctx as Context<C> & {
    components?: ComponentRuntime<C>;
  };
  if (!components)
    throw new Error("Components require a chat-layout renderer.");
  return components;
}
