export function readLruValue<K, V>(cache: Map<K, V>, key: K): V | undefined {
  const cached = cache.get(key);
  if (cached == null) {
    return undefined;
  }
  cache.delete(key);
  cache.set(key, cached);
  return cached;
}

export function writeLruValue<K, V>(
  cache: Map<K, V>,
  key: K,
  value: V,
  maxEntries: number,
): V {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (Number.isFinite(maxEntries) && cache.size >= maxEntries) {
    const oldest = cache.keys().next();
    if (!oldest.done) {
      cache.delete(oldest.value);
    }
  }
  if (maxEntries > 0) {
    cache.set(key, value);
  }
  return value;
}
