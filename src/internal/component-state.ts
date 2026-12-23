import type { Motion } from "../renderer/list-state";
import { normalizeDuration } from "../renderer/list-state-normalize";
import {
  getNow,
  getProgress,
  interpolate,
} from "../renderer/virtualized/virtualized-animation";
import {
  emitWeakListeners,
  pruneWeakListenerMap,
  type WeakListenerRecord,
} from "../renderer/weak-listeners";
import type { Node } from "../types";
import { invalidateNodePath } from "./node-registry";

const internal = Symbol();
export interface ComponentState<S> {
  readonly [internal]: State<S>;
  readonly value: S;
  set(next: S, motion?: Motion): void;
}

let depth = 0;
export function enterComponentGuard() {
  depth++;
}
export function leaveComponentGuard() {
  depth--;
}

type Sample = { version: number; sample: number; active: boolean };
type Transition = {
  from: number;
  to: number;
  startTime: number;
  duration: number;
};

type Host = { request(): void };
type Dispatch = { error?: unknown };

function requestHost(host: Host, event: Dispatch) {
  try {
    host.request();
  } catch (error) {
    if (!("error" in event)) event.error = error;
  }
}

class State<S> implements ComponentState<S> {
  get [internal]() {
    return this;
  }
  nodes?: Map<symbol, WeakListenerRecord<Node<any>, void>>;
  hosts?: Map<symbol, WeakListenerRecord<Host, Dispatch>>;
  #steady: Sample;
  #last?: Sample;
  #time = 0;
  #transition?: Transition;
  #value: S;
  get value() {
    return this.#value;
  }

  constructor(
    initial: S,
    private readonly target?: (value: S) => number,
  ) {
    this.#value = initial;
    this.#steady = {
      version: 0,
      sample: this.#project(initial),
      active: false,
    };
  }

  #project(value: S) {
    if (!this.target) return 0;
    enterComponentGuard();
    try {
      const n = this.target(value);
      if (!Number.isFinite(n))
        throw new RangeError("Component target must be finite.");
      return n;
    } finally {
      leaveComponentGuard();
    }
  }

  read(now: number): Sample {
    if (!this.#transition) return this.#steady;
    if (this.#last && this.#time === now) return this.#last;
    const { from, to, startTime, duration } = this.#transition;
    if (getProgress(startTime, duration, now) >= 1) {
      this.#transition = undefined;
      this.#last = undefined;
      return this.#steady;
    }
    this.#time = now;
    return (this.#last = {
      version: this.#steady.version,
      sample: interpolate(from, to, startTime, duration, now),
      active: true,
    });
  }

  set(next: S, motion?: Motion) {
    if (depth)
      throw new Error(
        "Cannot change component state during build, layout, paint or notification.",
      );
    if (Object.is(next, this.#value)) return;
    enterComponentGuard();
    try {
      const to = this.#project(next);
      if (to !== this.#steady.sample) {
        const duration = normalizeDuration(motion?.duration);
        const startTime = getNow();
        const from = this.read(startTime).sample;
        this.#transition =
          duration && from !== to
            ? { from, to, startTime, duration }
            : undefined;
      }
      this.#value = next;
      this.#steady = {
        version: this.#steady.version + 1,
        sample: to,
        active: false,
      };
      this.#last = undefined;
      if (this.nodes) emitWeakListeners(this.nodes, undefined);
      if (this.hosts?.size) {
        const event: Dispatch = {};
        emitWeakListeners(this.hosts, event);
        if ("error" in event) throw event.error;
      }
    } finally {
      leaveComponentGuard();
    }
  }
}

export function createComponentState<S>(
  initial: S,
  target?: (value: NoInfer<S>) => number,
): ComponentState<S> {
  return new State(initial, target);
}

export function readComponentState<S>(
  state: ComponentState<S>,
  now: number,
): Sample {
  return state[internal].read(now);
}

export function trackComponent<S, C extends CanvasRenderingContext2D>(
  state: ComponentState<S>,
  node: Node<C>,
) {
  const nodes = (state[internal].nodes ??= new Map());
  pruneWeakListenerMap(nodes);
  nodes.set(Symbol(), {
    ownerRef: new WeakRef(node),
    notify: invalidateNodePath,
  });
}

export function subscribeComponentHost<S>(
  state: ComponentState<S>,
  host: Host,
): () => void {
  const hosts = (state[internal].hosts ??= new Map());
  pruneWeakListenerMap(hosts);
  const token = Symbol();
  hosts.set(token, { ownerRef: new WeakRef(host), notify: requestHost });
  return () => hosts.delete(token);
}
