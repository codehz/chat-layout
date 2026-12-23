import { readLruValue, writeLruValue } from "../internal/lru";
import type { Node } from "../types";

export interface MemoizedItemFactory<C extends CanvasRenderingContext2D, T> {
  (item: T): Node<C>;
  reset(item: T): boolean;
}

/**
 * Memoizes `renderItem` by a caller-provided cache key.
 */
export function memoRenderItemBy<C extends CanvasRenderingContext2D, T, K>(
  keyOf: (item: T) => K,
  renderItem: (item: T) => Node<C>,
  options: { maxEntries: number },
): MemoizedItemFactory<C, T> {
  const cache = new Map<K, Node<C>>();
  const maxEntries = options.maxEntries;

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
  });
}
