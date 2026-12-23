import type {
  DeleteListItemAnimationOptions,
  InsertListItemsAnimationOptions,
  ScrollToOptions,
  UpdateListItemAnimationOptions,
} from "./list-state";

export function normalizeScrollToOptions(
  options: ScrollToOptions | undefined,
): ScrollToOptions {
  const normalized: ScrollToOptions = {};
  if (typeof options?.animated === "boolean")
    normalized.animated = options.animated;
  if (
    options?.block === "start" ||
    options?.block === "center" ||
    options?.block === "end"
  ) {
    normalized.block = options.block;
  }
  if (options?.duration != null && Number.isFinite(options.duration)) {
    normalized.duration = options.duration;
  }
  if (typeof options?.onComplete === "function")
    normalized.onComplete = options.onComplete;
  return normalized;
}

export function isObjectIdentityCandidate(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}
export function assertUniqueItemReferences<T extends {}>(
  items: readonly T[],
  existingItems?: readonly T[],
): void {
  if (items.length <= 1) {
    const item = items[0];
    if (isObjectIdentityCandidate(item) && existingItems?.includes(item)) {
      throw new Error("ListState items must use unique object references.");
    }
    return;
  }
  const seen = new Set<T>();
  for (const item of items) {
    if (!isObjectIdentityCandidate(item)) continue;
    if (seen.has(item))
      throw new Error("ListState items must use unique object references.");
    seen.add(item);
  }
  if (existingItems == null || seen.size === 0) return;
  for (const item of existingItems) {
    if (seen.has(item))
      throw new Error("ListState items must use unique object references.");
  }
}

function normalizeAnimationDuration(
  duration: number | undefined,
): { duration?: number } | undefined {
  if (duration == null) return undefined;
  return Number.isFinite(duration) ? { duration } : {};
}

export function normalizeUpdateAnimation(
  animation: UpdateListItemAnimationOptions | undefined,
): UpdateListItemAnimationOptions | undefined {
  return normalizeAnimationDuration(animation?.duration);
}

export function normalizeDeleteAnimation(
  animation: DeleteListItemAnimationOptions | undefined,
): DeleteListItemAnimationOptions | undefined {
  return normalizeAnimationDuration(animation?.duration);
}

const DEFAULT_INSERT_ALL_ANIMATION_DURATION = 220;

export function normalizeInsertAnimation(
  animation: InsertListItemsAnimationOptions | undefined,
): InsertListItemsAnimationOptions | undefined {
  const hasAnimationOptions = animation != null;
  const resolvedDuration =
    animation?.duration ?? DEFAULT_INSERT_ALL_ANIMATION_DURATION;
  if (
    !hasAnimationOptions ||
    !Number.isFinite(resolvedDuration) ||
    resolvedDuration <= 0
  ) {
    return undefined;
  }
  const normalizedAnimation: InsertListItemsAnimationOptions = {
    duration: resolvedDuration,
  };
  if (animation.autoFollow === true) normalizedAnimation.autoFollow = true;
  return normalizedAnimation;
}
