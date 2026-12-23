/**
 * Mutable list state shared with virtualized renderers.
 */
import { ListBuffer } from "./list-buffer";
import {
  isObjectIdentityCandidate,
  normalizeDeleteAnimation,
  normalizeInsertAnimation,
  normalizeScrollToOptions,
  normalizeUpdateAnimation,
} from "./list-state-normalize";
export interface UpdateListItemAnimationOptions {
  /** Animation duration in milliseconds. */
  duration?: number;
}

export interface DeleteListItemAnimationOptions {
  /** Animation duration in milliseconds. */
  duration?: number;
}

export interface InsertListItemsAnimationOptions {
  /** Animation duration in milliseconds. */
  duration?: number;
  /** Auto-follow the insertion edge when the viewport was already pinned there. */
  autoFollow?: boolean;
}

export type PushListItemsAnimationOptions = InsertListItemsAnimationOptions;

export type UnshiftListItemsAnimationOptions = InsertListItemsAnimationOptions;

export interface ScrollToOptions {
  /** Whether to animate the jump. Defaults to `true`. */
  animated?: boolean;
  /** Which edge of the item should align with the viewport. */
  block?: "start" | "center" | "end";
  /** Animation duration in milliseconds. */
  duration?: number;
  /** Called after the scroll completes or finishes animating. */
  onComplete?: () => void;
}

type ListUpdateChange<T extends {}> = {
  type: "update";
  prevItem: T;
  nextItem: T;
  animation: UpdateListItemAnimationOptions | undefined;
};

type ListDeleteChange<T extends {}> = {
  type: "delete";
  item: T;
  animation: DeleteListItemAnimationOptions | undefined;
};

export type ListDeleteFinalizeChange<T extends {}> = {
  type: "delete-finalize";
  index: number;
  item: T;
};

type ListUnshiftChange = {
  type: "unshift";
  count: number;
  animation: UnshiftListItemsAnimationOptions | undefined;
};

type ListPushChange = {
  type: "push";
  count: number;
  animation: PushListItemsAnimationOptions | undefined;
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

type InternalListChange<T extends {}> =
  | {
      type: "push";
      items: readonly T[];
      animation: PushListItemsAnimationOptions | undefined;
      time: number;
    }
  | {
      type: "unshift";
      items: readonly T[];
      animation: UnshiftListItemsAnimationOptions | undefined;
      time: number;
    }
  | { type: "set"; items: readonly T[]; time: number }
  | { type: "reset"; items: readonly T[]; time: number }
  | {
      type: "update";
      prevItem: T;
      nextItem: T;
      animation: UpdateListItemAnimationOptions | undefined;
      time: number;
    }
  | {
      type: "delete";
      item: T;
      animation: DeleteListItemAnimationOptions | undefined;
      time: number;
    };

type ListScrollToIndexCommand = {
  type: "index";
  index: number;
  options: ScrollToOptions;
};

type ListScrollToBoundaryCommand = {
  type: "boundary";
  boundary: "top" | "bottom";
  options: ScrollToOptions;
};

export type ListScrollCommand =
  ListScrollToIndexCommand | ListScrollToBoundaryCommand;

export type ListScrollMutationSource = "external" | "internal";

const listScrollCommandQueues = new WeakMap<
  ListState<{}>,
  ListScrollCommand[]
>();

const externalScrollVersions = new WeakMap<object, number>();

type ListScrollStatePatch = {
  position?: number | undefined;
  offset?: number;
};

const WRITE_LIST_SCROLL_STATE = Symbol("writeListScrollState");
const FINALIZE_LIST_DELETE = Symbol("finalizeListDelete");
const CONSUME_LIST_CHANGES = Symbol("consumeListChanges");
const BEGIN_LIST_FRAME = Symbol("beginListFrame");
const END_LIST_FRAME = Symbol("endListFrame");
const HAS_LIST_CHANGES = Symbol("hasListChanges");
const LIST_SCROLL_COMMAND_TIME = Symbol("listScrollCommandTime");

type InternalListStateWriter = {
  [WRITE_LIST_SCROLL_STATE]: (
    patch: ListScrollStatePatch,
    source: ListScrollMutationSource,
  ) => void;
};

type InternalListStateDeleteFinalizer<T extends {}> = {
  [FINALIZE_LIST_DELETE]: (item: T) => ListDeleteFinalizeChange<T> | undefined;
};

type InternalListChangeConsumer<T extends {}> = {
  [CONSUME_LIST_CHANGES]: (
    visit: (change: ListStateChange<T>, time: number) => void,
  ) => void;
};

type InternalListFrameController = {
  [BEGIN_LIST_FRAME]: () => void;
  [END_LIST_FRAME]: () => void;
  [HAS_LIST_CHANGES]: () => boolean;
};

type TimestampedListScrollCommand = ListScrollCommand & {
  [LIST_SCROLL_COMMAND_TIME]?: number;
};

function normalizePosition(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.trunc(value)
    : undefined;
}

function normalizeOffset(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

export function readExternalScrollVersion<T extends {}>(
  list: ListState<T>,
): number {
  return externalScrollVersions.get(list) ?? 0;
}

export function writeInternalListScrollState<T extends {}>(
  list: ListState<T>,
  state: {
    position: number | undefined;
    offset: number;
  },
): void {
  (list as unknown as InternalListStateWriter)[WRITE_LIST_SCROLL_STATE](
    state,
    "internal",
  );
}

export function finalizeInternalListDelete<T extends {}>(
  list: ListState<T>,
  item: T,
): ListDeleteFinalizeChange<T> | undefined {
  return (list as unknown as InternalListStateDeleteFinalizer<T>)[
    FINALIZE_LIST_DELETE
  ](item);
}

export function consumeInternalListChanges<T extends {}>(
  list: ListState<T>,
  visit: (change: ListStateChange<T>, time: number) => void,
): void {
  (list as unknown as InternalListChangeConsumer<T>)[CONSUME_LIST_CHANGES](
    visit,
  );
}

export function beginInternalListFrame<T extends {}>(list: ListState<T>): void {
  (list as unknown as InternalListFrameController)[BEGIN_LIST_FRAME]();
}

export function endInternalListFrame<T extends {}>(list: ListState<T>): void {
  (list as unknown as InternalListFrameController)[END_LIST_FRAME]();
}

export function hasInternalListChanges<T extends {}>(
  list: ListState<T>,
): boolean {
  return (list as unknown as InternalListFrameController)[HAS_LIST_CHANGES]();
}

function enqueueListScrollCommand<T extends {}>(
  list: ListState<T>,
  command: ListScrollCommand,
): void {
  const key = list as unknown as ListState<{}>;
  let queue = listScrollCommandQueues.get(key);
  if (queue == null) {
    queue = [];
    listScrollCommandQueues.set(key, queue);
  }
  const timestampedCommand = command as TimestampedListScrollCommand;
  Object.defineProperty(timestampedCommand, LIST_SCROLL_COMMAND_TIME, {
    value: performance.now(),
    configurable: true,
  });
  queue.push(timestampedCommand);
}

export function drainInternalListScrollCommands<T extends {}>(
  list: ListState<T>,
): ListScrollCommand[] {
  const key = list as unknown as ListState<{}>;
  const queue = listScrollCommandQueues.get(key);
  if (queue == null || queue.length === 0) {
    return [];
  }
  listScrollCommandQueues.delete(key);
  return queue;
}

export function readInternalListScrollCommandTime(
  command: ListScrollCommand,
): number | undefined {
  return (command as TimestampedListScrollCommand)[LIST_SCROLL_COMMAND_TIME];
}

export class ListState<T extends {}> {
  #buffer: ListBuffer<T>;
  #changes: InternalListChange<T>[] = [];
  #pendingDeletes = new Set<T>();
  #frameActive = false;
  #offset = 0;
  #position: number | undefined;

  /** Pixel offset from the anchored item edge. */
  get offset(): number {
    return this.#offset;
  }

  /** Anchor item index, or `undefined` to use the renderer default. */
  get position(): number | undefined {
    return this.#position;
  }

  /** Number of committed items. */
  get length(): number {
    return this.#buffer.length;
  }

  /** Returns the committed item at `index`, or `undefined` when out of range. */
  at(index: number): T | undefined {
    return this.#buffer.at(index);
  }

  /** Returns the committed index of `item`, or `-1` when absent. */
  indexOf(item: T): number {
    return this.#buffer.indexOf(item);
  }

  /** Iterates committed items in logical order without copying. */
  [Symbol.iterator](): IterableIterator<T> {
    return this.#buffer[Symbol.iterator]();
  }

  /**
   * @param items Initial list items.
   */
  constructor(items: readonly T[] = []) {
    this.#buffer = new ListBuffer(items);
  }

  /** Prepends one or more items. */
  unshift(...items: T[]): void {
    this.unshiftAll(items);
  }

  /** Prepends an array of items. */
  unshiftAll(
    items: readonly T[],
    animation?: UnshiftListItemsAnimationOptions,
  ): void {
    if (items.length === 0) {
      return;
    }
    this.#changes.push({
      type: "unshift",
      items,
      animation: normalizeInsertAnimation(animation),
      time: performance.now(),
    });
  }

  /** Appends one or more items. */
  push(...items: T[]): void {
    this.pushAll(items);
  }

  /** Appends an array of items. */
  pushAll(
    items: readonly T[],
    animation?: PushListItemsAnimationOptions,
  ): void {
    if (items.length === 0) {
      return;
    }
    this.#changes.push({
      type: "push",
      items,
      animation: normalizeInsertAnimation(animation),
      time: performance.now(),
    });
  }

  /**
   * Updates an existing item by object identity.
   */
  update(
    targetItem: T,
    nextItem: T,
    animation?: UpdateListItemAnimationOptions,
  ): void {
    if (
      !isObjectIdentityCandidate(targetItem) ||
      !isObjectIdentityCandidate(nextItem)
    ) {
      throw new TypeError("update() only supports object items.");
    }
    if (targetItem === nextItem) {
      throw new Error(
        "update() requires nextItem to be a new object reference.",
      );
    }
    this.#changes.push({
      type: "update",
      prevItem: targetItem,
      nextItem,
      animation: normalizeUpdateAnimation(animation),
      time: performance.now(),
    });
  }

  /**
   * Starts deleting an existing item by object identity.
   */
  delete(item: T, animation?: DeleteListItemAnimationOptions): void {
    if (!isObjectIdentityCandidate(item)) {
      throw new TypeError("delete() only supports object items.");
    }
    this.#changes.push({
      type: "delete",
      item,
      animation: normalizeDeleteAnimation(animation),
      time: performance.now(),
    });
  }

  /** Replaces the full item collection while preserving scroll state. */
  replaceAll(items: readonly T[]): void {
    this.#changes.push({
      type: "set",
      items,
      time: performance.now(),
    });
  }

  /**
   * Replaces all items and clears scroll state.
   */
  reset(items: readonly T[] = []): void {
    this.#changes.push({
      type: "reset",
      items,
      time: performance.now(),
    });
  }

  /** Applies a relative pixel scroll delta. */
  applyScroll(delta: number): void {
    this.#writeScrollState(
      {
        offset: this.#offset + delta,
      },
      "external",
    );
  }

  /** Scrolls the viewport to the requested item index. */
  scrollTo(index: number, options: ScrollToOptions = {}): void {
    enqueueListScrollCommand(this, {
      type: "index",
      index,
      options: normalizeScrollToOptions(options),
    });
  }

  /**
   * Scrolls the viewport to the visual top edge and arms top auto-follow immediately.
   */
  scrollToTop(options: ScrollToOptions = {}): void {
    enqueueListScrollCommand(this, {
      type: "boundary",
      boundary: "top",
      options: normalizeScrollToOptions(options),
    });
  }

  /**
   * Scrolls the viewport to the visual bottom edge and arms bottom auto-follow immediately.
   */
  scrollToBottom(options: ScrollToOptions = {}): void {
    enqueueListScrollCommand(this, {
      type: "boundary",
      boundary: "bottom",
      options: normalizeScrollToOptions(options),
    });
  }

  [WRITE_LIST_SCROLL_STATE](
    patch: ListScrollStatePatch,
    source: ListScrollMutationSource,
  ): void {
    this.#writeScrollState(patch, source);
  }

  [FINALIZE_LIST_DELETE](item: T): ListDeleteFinalizeChange<T> | undefined {
    return this.#finalizeDelete(item);
  }

  [CONSUME_LIST_CHANGES](
    visit: (change: ListStateChange<T>, time: number) => void,
  ): void {
    if (this.#changes.length === 0) {
      return;
    }
    const batch = this.#changes;
    this.#changes = [];
    for (let i = 0; i < batch.length; i++) {
      this.#applyChange(batch[i]!, visit);
    }
  }

  [BEGIN_LIST_FRAME](): void {
    if (this.#frameActive) {
      throw new Error("ListState is already being rendered.");
    }
    this.#frameActive = true;
  }

  [END_LIST_FRAME](): void {
    this.#frameActive = false;
  }

  [HAS_LIST_CHANGES](): boolean {
    return this.#changes.length > 0;
  }

  #applyChange(
    command: InternalListChange<T>,
    visit: (change: ListStateChange<T>, time: number) => void,
  ): void {
    switch (command.type) {
      case "push": {
        this.#buffer.insert("push", command.items);
        visit(
          {
            type: "push",
            count: command.items.length,
            animation: command.animation,
          },
          command.time,
        );
        break;
      }
      case "unshift": {
        this.#buffer.insert("unshift", command.items);
        if (this.#position != null) {
          this.#writeScrollState(
            {
              position: this.#position + command.items.length,
            },
            "internal",
          );
        }
        visit(
          {
            type: "unshift",
            count: command.items.length,
            animation: command.animation,
          },
          command.time,
        );
        break;
      }
      case "set": {
        const replacement = new ListBuffer(command.items);
        this.#buffer = replacement;
        this.#pendingDeletes.clear();
        visit({ type: "set" }, command.time);
        break;
      }
      case "reset": {
        const replacement = new ListBuffer(command.items);
        this.#buffer = replacement;
        this.#pendingDeletes.clear();
        this.#writeScrollState(
          {
            position: undefined,
            offset: 0,
          },
          "internal",
        );
        visit({ type: "reset" }, command.time);
        break;
      }
      case "update": {
        const { prevItem, nextItem } = command;
        const index = this.#buffer.indexOf(prevItem);
        if (index < 0) {
          throw new Error("update() targetItem is not present in the list.");
        }
        if (this.#pendingDeletes.has(prevItem)) {
          throw new Error("update() targetItem is pending deletion.");
        }
        if (this.#buffer.indexOf(nextItem) >= 0) {
          throw new Error("update() nextItem is already present in the list.");
        }
        const committedPrevItem = this.#buffer.at(index)!;
        this.#buffer.set(index, nextItem);
        visit(
          {
            type: "update",
            prevItem: committedPrevItem,
            nextItem,
            animation: command.animation,
          },
          command.time,
        );
        break;
      }
      case "delete": {
        const { item } = command;
        const index = this.#buffer.indexOf(item);
        if (index < 0) {
          throw new Error("delete() item is not present in the list.");
        }
        if (this.#pendingDeletes.has(item)) {
          break;
        }
        if ((command.animation?.duration ?? 0) > 0) {
          this.#pendingDeletes.add(item);
          visit(
            {
              type: "delete",
              item,
              animation: command.animation,
            },
            command.time,
          );
        } else {
          this.#pendingDeletes.add(item);
          const event = this.#finalizeDelete(item);
          if (event != null) {
            visit(event, command.time);
          }
        }
        break;
      }
    }
  }

  #finalizeDelete(item: T): ListDeleteFinalizeChange<T> | undefined {
    if (!this.#pendingDeletes.has(item)) {
      return undefined;
    }
    const index = this.#buffer.indexOf(item);
    this.#pendingDeletes.delete(item);
    if (index < 0) {
      return undefined;
    }
    this.#buffer.remove(index);
    const length = this.#buffer.length;
    if (length === 0) {
      this.#writeScrollState(
        {
          position: undefined,
          offset: 0,
        },
        "internal",
      );
    } else if (this.#position != null) {
      if (this.#position > index) {
        this.#writeScrollState(
          {
            position: this.#position - 1,
          },
          "internal",
        );
      } else if (this.#position === index) {
        this.#writeScrollState(
          {
            position: Math.min(index, length - 1),
          },
          "internal",
        );
      }
    }
    return {
      type: "delete-finalize",
      index,
      item,
    };
  }

  #writeScrollState(
    patch: ListScrollStatePatch,
    source: ListScrollMutationSource,
  ): void {
    let changed = false;

    if ("position" in patch) {
      const nextPosition = normalizePosition(patch.position);
      if (!Object.is(this.#position, nextPosition)) {
        this.#position = nextPosition;
        changed = true;
      }
    }

    if ("offset" in patch) {
      const nextOffset = normalizeOffset(patch.offset ?? 0);
      if (!Object.is(this.#offset, nextOffset)) {
        this.#offset = nextOffset;
        changed = true;
      }
    }

    if (changed && source === "external") {
      externalScrollVersions.set(this, readExternalScrollVersion(this) + 1);
    }
  }
}
