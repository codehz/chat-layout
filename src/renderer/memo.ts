import { readLruValue, writeLruValue } from "../internal/lru";
import type { Node } from "../types";

const DEFAULT_MEMO_RENDER_ITEM_BY_MAX_ENTRIES = 512;

function isWeakMapKey(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

function normalizeMaxEntries(maxEntries: number | undefined): number {
  if (maxEntries === Number.POSITIVE_INFINITY) {
    return Number.POSITIVE_INFINITY;
  }
  if (maxEntries == null || !Number.isFinite(maxEntries)) {
    return DEFAULT_MEMO_RENDER_ITEM_BY_MAX_ENTRIES;
  }
  return Math.max(0, Math.trunc(maxEntries));
}

function assertObjectItem(item: unknown): void {
  if (!isWeakMapKey(item)) {
    throw new TypeError(
      "memoRenderItem() only supports object items. Use memoRenderItemBy() for primitive keys.",
    );
  }
}

export interface MemoizedItemFactory<C extends CanvasRenderingContext2D, T> {
  (item: T): Node<C>;
  reset(item: T): boolean;
}

/**
 * Memoizes `renderItem` by object identity.
 * By default keys are weak. A finite maxEntries retains only recent items
 * strongly, allowing offscreen nodes to expire even while items stay live.
 */
export function memoRenderItem<
  C extends CanvasRenderingContext2D,
  T extends object,
>(
  renderItem: (item: T) => Node<C>,
  options?: { maxEntries?: number },
): MemoizedItemFactory<C, T> {
  if (options?.maxEntries != null && options.maxEntries !== Infinity) {
    return memoRenderItemBy<C, T, T>(
      (item) => {
        assertObjectItem(item);
        return item;
      },
      renderItem,
      options,
    );
  }
  const cache = new WeakMap<object, Node<C>>();

  function fn(item: T): Node<C> {
    assertObjectItem(item);
    const cached = cache.get(item);
    if (cached != null) {
      return cached;
    }
    const result = renderItem(item);
    cache.set(item, result);
    return result;
  }

  return Object.assign(fn, {
    reset: (key: T) => cache.delete(key),
  });
}

/**
 * Memoizes `renderItem` by a caller-provided cache key.
 */
export function memoRenderItemBy<C extends CanvasRenderingContext2D, T, K>(
  keyOf: (item: T) => K,
  renderItem: (item: T) => Node<C>,
  options: {
    maxEntries?: number;
  } = {},
): MemoizedItemFactory<C, T> & {
  resetKey: (key: K) => boolean;
} {
  const cache = new Map<K, Node<C>>();
  const maxEntries = normalizeMaxEntries(options.maxEntries);

  function fn(item: T): Node<C> {
    const key = keyOf(item);
    const cached = readLruValue(cache, key);
    if (cached != null) {
      return cached;
    }
    const result = renderItem(item);
    return writeLruValue(cache, key, result, maxEntries);
  }

  return Object.assign(fn, {
    reset: (item: T) => cache.delete(keyOf(item)),
    resetKey: (key: K) => cache.delete(key),
  });
}
