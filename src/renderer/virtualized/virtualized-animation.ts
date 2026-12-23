import type {
  JumpPath,
  JumpPathSegment,
  ListScrollStateSnapshot,
} from "./virtualized-types";

const CONTROLLED_STATE_OFFSET_EPSILON = 1e-9;
const MAX_JUMP_ROWS_PER_SIDE = 512;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function sameState(
  state: ListScrollStateSnapshot,
  position: number | undefined,
  offset: number,
): boolean {
  if (!Object.is(state.position, position)) {
    return false;
  }
  if (Object.is(state.offset, offset)) {
    return true;
  }
  if (!Number.isFinite(state.offset) || !Number.isFinite(offset)) {
    return false;
  }
  return Math.abs(state.offset - offset) <= CONTROLLED_STATE_OFFSET_EPSILON;
}

function resolveJumpSegmentIndex(
  anchor: number,
  direction: -1 | 1,
  itemCount: number,
): number | undefined {
  if (itemCount <= 0) {
    return undefined;
  }

  if (direction > 0) {
    if (anchor >= itemCount) {
      return undefined;
    }
    return clamp(Math.floor(anchor), 0, itemCount - 1);
  }

  if (anchor <= 0) {
    return undefined;
  }
  return clamp(Math.ceil(anchor) - 1, 0, itemCount - 1);
}

export function buildJumpPath(
  itemCount: number,
  readItemHeight: (index: number) => number,
  startAnchor: number,
  targetAnchor: number,
  viewportHeight: number,
): JumpPath {
  const clampedStartAnchor = clamp(startAnchor, 0, itemCount);
  const clampedTargetAnchor = clamp(targetAnchor, 0, itemCount);
  const budget = 2 * viewportHeight;
  if (
    itemCount <= 0 ||
    !(budget > 0) ||
    !Number.isFinite(budget) ||
    !Number.isFinite(clampedStartAnchor) ||
    !Number.isFinite(clampedTargetAnchor) ||
    Math.abs(clampedTargetAnchor - clampedStartAnchor) <= Number.EPSILON
  ) {
    return {
      startAnchor: clampedStartAnchor,
      targetAnchor: clampedTargetAnchor,
      totalDistance: 0,
      segments: [],
    };
  }

  const direction: -1 | 1 = clampedTargetAnchor > clampedStartAnchor ? 1 : -1;
  const segments: JumpPathSegment[] = [];
  // Only the row split by the first cut can be visited from both ends.
  let cutIndex = -1;
  let cutHeight = 0;

  function appendLeg(
    from: number,
    limit: number,
    step: -1 | 1,
  ): { cursor: number; distance: number } {
    let cursor = from;
    let distance = 0;
    for (
      let rows = 0;
      rows < MAX_JUMP_ROWS_PER_SIDE && cursor !== limit && distance < budget;
      rows++
    ) {
      const index = resolveJumpSegmentIndex(cursor, step, itemCount);
      if (index == null) break;
      const next =
        step > 0 ? Math.min(limit, index + 1) : Math.max(limit, index);
      const height = index === cutIndex ? cutHeight : readItemHeight(index);
      if (step === direction) {
        cutIndex = index;
        cutHeight = height;
      }
      if (!(height > 0) || !Number.isFinite(height)) {
        cursor = next;
        continue;
      }

      const pixels = Math.abs(next - cursor) * height;
      const remaining = budget - distance;
      const anchorEnd =
        pixels > remaining
          ? clamp(
              cursor + step * (remaining / height),
              Math.min(cursor, next),
              Math.max(cursor, next),
            )
          : next;
      const distanceEnd = pixels >= remaining ? budget : distance + pixels;
      if (distanceEnd > distance) {
        segments.push({
          anchorStart: cursor,
          anchorEnd,
          distanceStart: distance,
          distanceEnd,
        });
      }
      cursor = anchorEnd;
      distance = distanceEnd;
    }
    return { cursor, distance };
  }

  const head = appendLeg(clampedStartAnchor, clampedTargetAnchor, direction);
  let totalDistance = head.distance;
  if (head.cursor !== clampedTargetAnchor) {
    const split = segments.length;
    const tail = appendLeg(
      clampedTargetAnchor,
      head.cursor,
      direction === 1 ? -1 : 1,
    );
    totalDistance += tail.distance;

    // Reverse only the tail. Both legs share a pixel boundary, not necessarily an anchor.
    for (
      let left = split, right = segments.length - 1;
      left < right;
      left++, right--
    ) {
      const segment = segments[left]!;
      segments[left] = segments[right]!;
      segments[right] = segment;
    }
    let write = split;
    for (let i = split; i < segments.length; i++) {
      const segment = segments[i]!;
      const start = head.distance + (tail.distance - segment.distanceEnd);
      const end = head.distance + (tail.distance - segment.distanceStart);
      if (end <= start) continue;
      const anchor = segment.anchorStart;
      segment.anchorStart = segment.anchorEnd;
      segment.anchorEnd = anchor;
      segment.distanceStart = start;
      segment.distanceEnd = end;
      segments[write++] = segment;
    }
    segments.length = write;
  }

  return {
    startAnchor: clampedStartAnchor,
    targetAnchor: clampedTargetAnchor,
    totalDistance,
    segments,
  };
}

export function smoothstep(value: number): number {
  return value * value * (3 - 2 * value);
}

export function getProgress(
  startTime: number,
  duration: number,
  now: number,
): number {
  if (!(duration > 0)) {
    return 1;
  }
  return clamp((now - startTime) / duration, 0, 1);
}

export function interpolate(
  from: number,
  to: number,
  startTime: number,
  duration: number,
  now: number,
): number {
  const progress = getProgress(startTime, duration, now);
  const eased = progress >= 1 ? 1 : smoothstep(progress);
  return from + (to - from) * eased;
}

export function getAnchorAtDistance(path: JumpPath, distance: number): number {
  if (!(path.totalDistance > 0) || path.segments.length === 0) {
    return path.targetAnchor;
  }

  const clampedDistance = clamp(distance, 0, path.totalDistance);
  if (clampedDistance <= 0) {
    return path.startAnchor;
  }
  if (clampedDistance >= path.totalDistance) {
    return path.targetAnchor;
  }

  // Select the first segment ending strictly after the sample, skipping
  // any collapsed rows at a shared distance boundary in either direction.
  let low = 0;
  let high = path.segments.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (path.segments[mid]!.distanceEnd <= clampedDistance) low = mid + 1;
    else high = mid;
  }
  const segment = path.segments[low]!;
  const ratio =
    (clampedDistance - segment.distanceStart) /
    (segment.distanceEnd - segment.distanceStart);
  return (
    segment.anchorStart + (segment.anchorEnd - segment.anchorStart) * ratio
  );
}

export function getNow(): number {
  return globalThis.performance?.now() ?? Date.now();
}
