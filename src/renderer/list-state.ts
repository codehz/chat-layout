import { ListBuffer } from "./list-buffer";
import { normalizeDuration } from "./list-state-normalize";
import type { JumpBlock } from "./virtualized/anchor-model";
import type { ListReader } from "./virtualized/solver";
export type ListKey = string | number;
export type Motion = { duration?: number };
export type InsertOptions = Motion & { follow?: boolean };
export type ScrollTarget<K extends ListKey> =
  | { key: K; index?: never; edge?: never; block?: JumpBlock }
  | { index: number; key?: never; edge?: never; block?: JumpBlock }
  | { edge: "top" | "bottom"; key?: never; index?: never; block?: never };
export type ScrollOptions = Motion & { onComplete?: () => void };
type ListUpdateChange<T extends {}> = {
  type: "update";
  prevItem: T;
  nextItem: T;
  animation: Motion | undefined;
};

type ListDeleteChange<T extends {}> = {
  type: "delete";
  index: number;
  item: T;
  animation: Motion | undefined;
};

export type ListDeleteFinalizeChange<T extends {}> = {
  type: "delete-finalize";
  index: number;
  item: T;
};

type ListUnshiftChange = {
  type: "unshift";
  count: number;
  animation: InsertOptions | undefined;
};

type ListPushChange = {
  type: "push";
  count: number;
  animation: InsertOptions | undefined;
};

type ListResetChange = {
  type: "reset";
};

type ListSetChange = {
  type: "set";
};

export type ListStateChange<T extends {}> =
  | ListUpdateChange<T>
  | ListDeleteChange<T>
  | ListDeleteFinalizeChange<T>
  | ListUnshiftChange
  | ListPushChange
  | ListResetChange
  | ListSetChange;

function normalizePosition(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.trunc(value)
    : undefined;
}

function normalizeOffset(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

/** Only the solver and animation pipeline see the sparse, visual sequence. */
export class ListState<
  T extends {},
  K extends ListKey,
> implements ListReader<T> {
  live: ListBuffer<T, K>;
  readonly exits: { index: number; item: T }[] = [];
  position?: number;
  offset = 0;
  externalScrollVersion = 0;
  pending?:
    | ListStateChange<T>
    | { type: "scroll"; target: ScrollTarget<K>; options: ScrollOptions };
  constructor(
    readonly key: (item: T) => K,
    items?: readonly T[],
  ) {
    this.live = new ListBuffer(key, items);
  }
  get length() {
    return this.live.length + this.exits.length;
  }

  // Exit j has index-j live predecessors. Equal ranks belong before i.
  toVisual(i: number) {
    let lo = 0,
      hi = this.exits.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.exits[mid]!.index - mid <= i) lo = mid + 1;
      else hi = mid;
    }
    return i + lo;
  }
  #before(p: number) {
    let lo = 0,
      hi = this.exits.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.exits[mid]!.index < p) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  toLive(p: number) {
    if (!this.exits.length) return p;
    const j = this.#before(p);
    return this.exits[j]?.index === p ? undefined : p - j;
  }
  get logicalPosition() {
    if (this.position === undefined || !this.live.length) return undefined;
    if (!this.exits.length) return this.position;
    return Math.min(
      this.live.length - 1,
      this.position - this.#before(this.position),
    );
  }
  boundary(edge: "top" | "bottom") {
    if (!this.live.length) return undefined;
    return this.toVisual(edge === "top" ? 0 : this.live.length - 1);
  }
  at(p: number) {
    if (!this.exits.length) return this.live.at(p);
    const j = this.#before(p),
      exit = this.exits[j];
    return exit?.index === p ? exit.item : this.live.at(p - j);
  }
  indexOf(item: T) {
    const i = this.live.indexOfKey(this.key(item));
    if (i >= 0 && Object.is(item, this.live.at(i))) return this.toVisual(i);
    return this.exits.find((e) => Object.is(e.item, item))?.index ?? -1;
  }
  insert(
    side: "push" | "unshift",
    items: readonly T[],
    animation: InsertOptions | undefined,
    cancel: (item: T) => void,
  ) {
    if (this.exits.length) {
      const keys = new Set<K>();
      // Validate even late array getters before disturbing an existing exit.
      const batch: T[] = [];
      for (const item of items) {
        const key = this.live.keyOf(item);
        if (keys.has(key) || this.live.indexOfKey(key) >= 0)
          throw new Error("Duplicate list key.");
        keys.add(key);
        batch.push(item);
      }
      for (let j = this.exits.length - 1; j >= 0; j--) {
        const item = this.exits[j]!.item;
        if (keys.has(this.key(item))) cancel(item);
      }
      items = batch;
    }
    const count = items.length;
    this.live.insert(side, items);
    if (side === "unshift") {
      if (this.position !== undefined) this.position += count;
      for (const e of this.exits) e.index += count;
    }
    this.pending = { type: side, count, animation };
  }
  update(i: number, nextItem: T, animation?: Motion) {
    const prevItem = this.live.at(i);
    if (prevItem === undefined) throw new Error("List item is not present.");
    this.live.set(i, nextItem);
    this.pending = { type: "update", prevItem, nextItem, animation };
  }
  remove(i: number, animation?: Motion) {
    const item = this.live.at(i);
    if (item === undefined) throw new Error("List item is not present.");
    const index = this.toVisual(i);
    this.live.remove(i);
    if (normalizeDuration(animation?.duration)) {
      this.exits.splice(this.#before(index), 0, { index, item });
      this.pending = { type: "delete", index, item, animation };
    } else this.pending = this.#finalizeDelete(index, item);
  }
  finalizeExit(item: T) {
    const j = this.exits.findIndex((e) => Object.is(e.item, item));
    if (j < 0) return;
    const { index } = this.exits[j]!;
    this.exits.splice(j, 1);
    return this.#finalizeDelete(index, item);
  }
  #finalizeDelete(index: number, item: T): ListDeleteFinalizeChange<T> {
    for (const e of this.exits) if (e.index > index) e.index--;
    if (!this.length)
      this.writeScroll({ position: undefined, offset: 0 }, "internal");
    else if (this.position !== undefined) {
      if (this.position > index) this.position--;
      else if (this.position === index)
        this.position = Math.min(index, this.length - 1);
    }
    return { type: "delete-finalize", index, item };
  }
  clearExits() {
    this.position = this.logicalPosition;
    this.exits.length = 0;
    if (!this.length) this.offset = 0;
  }
  replace(items: readonly T[], preserve = false) {
    const next = new ListBuffer(this.key, items);
    const position = preserve && next.length ? this.logicalPosition : undefined;
    this.live = next;
    this.exits.length = 0;
    this.writeScroll(
      { position, offset: preserve && next.length ? this.offset : 0 },
      "internal",
    );
    this.pending = { type: preserve ? "set" : "reset" };
  }
  writeScroll(
    patch: { position?: number; offset?: number },
    source: "external" | "internal",
  ): void {
    let changed = false;

    if ("position" in patch) {
      const nextPosition = normalizePosition(patch.position);
      if (!Object.is(this.position, nextPosition)) {
        this.position = nextPosition;
        changed = true;
      }
    }

    if ("offset" in patch) {
      const nextOffset = normalizeOffset(patch.offset ?? 0);
      if (!Object.is(this.offset, nextOffset)) {
        this.offset = nextOffset;
        changed = true;
      }
    }

    if (changed && source === "external") {
      this.externalScrollVersion++;
    }
  }
}
