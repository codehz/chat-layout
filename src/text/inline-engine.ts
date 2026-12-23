import { readLruValue, writeLruValue } from "../internal/lru";
import type { TextOverflowWrapMode } from "../types";
import type {
  PreparedInlineCursor,
  PreparedInlineLayout,
  PreparedInlineLineRange,
  PreparedInlineStats,
  PreparedInlineUnit,
} from "./inline-model";

const LINE_FIT_EPSILON = 0.005;
const PREPARED_LINE_STATS_CACHE_CAPACITY = 16;

function cloneCursor(cursor: PreparedInlineCursor): PreparedInlineCursor {
  return {
    chunkIndex: cursor.chunkIndex,
    unitIndex: cursor.unitIndex,
    atomIndex: cursor.atomIndex,
  };
}

function cursorEquals(
  a: PreparedInlineCursor,
  b: PreparedInlineCursor,
): boolean {
  return (
    a.chunkIndex === b.chunkIndex &&
    a.unitIndex === b.unitIndex &&
    a.atomIndex === b.atomIndex
  );
}

function fits(width: number, maxWidth: number): boolean {
  return width <= maxWidth + LINE_FIT_EPSILON;
}

function getVisibleEndAfterBreak(
  chunkIndex: number,
  unitIndex: number,
  unit: PreparedInlineUnit,
): PreparedInlineCursor {
  if (
    unit.kind === "space" ||
    (unit.kind === "preserved-space" && unit.width === 0)
  ) {
    return { chunkIndex, unitIndex, atomIndex: 0 };
  }
  return { chunkIndex, unitIndex: unitIndex + 1, atomIndex: 0 };
}

function fitPartialUnit(
  prepared: PreparedInlineLayout,
  unit: PreparedInlineUnit,
  startAtomIndex: number,
  lineWidth: number,
  maxWidth: number,
): { count: number; width: number } {
  let width = 0;
  let count = 0;
  for (
    let index = unit.startAtom + startAtomIndex;
    index < unit.endAtom;
    index++
  ) {
    const atom = prepared.atoms[index]!;
    const atomWidth = atom.width + atom.extraWidthAfter;
    if (count > 0 && !fits(lineWidth + width + atomWidth, maxWidth)) {
      break;
    }
    if (count === 0 || fits(lineWidth + width + atomWidth, maxWidth)) {
      width += atomWidth;
      count += 1;
      continue;
    }
    break;
  }
  return { count, width };
}

function stepChunkLine(
  prepared: PreparedInlineLayout,
  chunkIndex: number,
  startUnitIndex: number,
  startAtomIndex: number,
  maxWidth: number,
): PreparedInlineLineRange | null {
  const chunk = prepared.chunks[chunkIndex];
  if (chunk == null || startUnitIndex >= chunk.endUnit) {
    return null;
  }

  const start: PreparedInlineCursor = {
    chunkIndex,
    unitIndex: startUnitIndex,
    atomIndex: startAtomIndex,
  };
  let unitIndex = startUnitIndex;
  let atomIndex = startAtomIndex;
  let lineWidth = 0;
  let hasContent = false;
  let pendingBreak: {
    end: PreparedInlineCursor;
    next: PreparedInlineCursor;
    width: number;
  } | null = null;

  while (unitIndex < chunk.endUnit) {
    const unit = prepared.units[unitIndex]!;
    if (atomIndex > 0) {
      const fitted = fitPartialUnit(
        prepared,
        unit,
        atomIndex,
        lineWidth,
        maxWidth,
      );
      if (fitted.count === 0) {
        if (hasContent) {
          return {
            width: lineWidth,
            start,
            end: { chunkIndex, unitIndex, atomIndex },
            next: { chunkIndex, unitIndex, atomIndex },
          };
        }
        const atom = prepared.atoms[unit.startAtom + atomIndex]!;
        const width = atom.width + atom.extraWidthAfter;
        return {
          width,
          start,
          end: { chunkIndex, unitIndex, atomIndex: atomIndex + 1 },
          next: { chunkIndex, unitIndex, atomIndex: atomIndex + 1 },
        };
      }

      if (unit.startAtom + atomIndex + fitted.count >= unit.endAtom) {
        lineWidth += fitted.width;
        hasContent = true;
        atomIndex = 0;
        unitIndex += 1;
        pendingBreak = {
          end: { chunkIndex, unitIndex, atomIndex: 0 },
          next: { chunkIndex, unitIndex, atomIndex: 0 },
          width: lineWidth,
        };
        continue;
      }

      return {
        width: lineWidth + fitted.width,
        start,
        end: { chunkIndex, unitIndex, atomIndex: atomIndex + fitted.count },
        next: { chunkIndex, unitIndex, atomIndex: atomIndex + fitted.count },
      };
    }

    if (!hasContent) {
      if (fits(unit.width, maxWidth) || !unit.breakable) {
        lineWidth = unit.width;
        hasContent = true;
        const next = { chunkIndex, unitIndex: unitIndex + 1, atomIndex: 0 };
        pendingBreak = {
          end: getVisibleEndAfterBreak(chunkIndex, unitIndex, unit),
          next,
          width: unit.kind === "space" ? 0 : unit.width,
        };
        unitIndex += 1;
        continue;
      }

      const fitted = fitPartialUnit(prepared, unit, 0, 0, maxWidth);
      if (unit.startAtom + fitted.count >= unit.endAtom) {
        lineWidth = fitted.width;
        hasContent = true;
        const next = { chunkIndex, unitIndex: unitIndex + 1, atomIndex: 0 };
        pendingBreak = {
          end: next,
          next,
          width: lineWidth,
        };
        unitIndex += 1;
        continue;
      }
      return {
        width: fitted.width,
        start,
        end: { chunkIndex, unitIndex, atomIndex: fitted.count },
        next: { chunkIndex, unitIndex, atomIndex: fitted.count },
      };
    }

    if (fits(lineWidth + unit.width, maxWidth)) {
      const previousWidth = lineWidth;
      lineWidth += unit.width;
      const next = { chunkIndex, unitIndex: unitIndex + 1, atomIndex: 0 };
      pendingBreak = {
        end: getVisibleEndAfterBreak(chunkIndex, unitIndex, unit),
        next,
        width: unit.kind === "space" ? previousWidth : lineWidth,
      };
      unitIndex += 1;
      continue;
    }

    if (unit.kind !== "text" && fits(lineWidth, maxWidth)) {
      const next = { chunkIndex, unitIndex: unitIndex + 1, atomIndex: 0 };
      return {
        width: unit.kind === "space" ? lineWidth : lineWidth + unit.width,
        start,
        end: getVisibleEndAfterBreak(chunkIndex, unitIndex, unit),
        next,
      };
    }

    if (pendingBreak != null) {
      return {
        width: pendingBreak.width,
        start,
        end: pendingBreak.end,
        next: pendingBreak.next,
      };
    }

    return {
      width: lineWidth,
      start,
      end: { chunkIndex, unitIndex, atomIndex: 0 },
      next: { chunkIndex, unitIndex, atomIndex: 0 },
    };
  }

  if (!hasContent) {
    return null;
  }

  if (
    pendingBreak != null &&
    pendingBreak.next.unitIndex === chunk.endUnit &&
    pendingBreak.next.atomIndex === 0
  ) {
    return {
      width: pendingBreak.width,
      start,
      end: pendingBreak.end,
      next: pendingBreak.next,
    };
  }

  return {
    width: lineWidth,
    start,
    end: { chunkIndex, unitIndex, atomIndex: 0 },
    next: { chunkIndex, unitIndex, atomIndex: 0 },
  };
}

export function getPreparedLineStart(
  prepared: PreparedInlineLayout,
): PreparedInlineCursor | undefined {
  for (
    let chunkIndex = 0;
    chunkIndex < prepared.chunks.length;
    chunkIndex += 1
  ) {
    const chunk = prepared.chunks[chunkIndex]!;
    if (chunk.startUnit === chunk.endUnit) {
      return { chunkIndex, unitIndex: chunk.startUnit, atomIndex: 0 };
    }
    return { chunkIndex, unitIndex: chunk.startUnit, atomIndex: 0 };
  }
  return undefined;
}

export function layoutNextPreparedLine(
  prepared: PreparedInlineLayout,
  start: PreparedInlineCursor,
  maxWidth: number,
): PreparedInlineLineRange | null {
  const chunk = prepared.chunks[start.chunkIndex];
  if (chunk == null) {
    return null;
  }
  if (chunk.startUnit === chunk.endUnit) {
    return cursorEquals(start, {
      chunkIndex: start.chunkIndex,
      unitIndex: chunk.endUnit,
      atomIndex: 0,
    })
      ? null
      : {
          width: 0,
          start: cloneCursor(start),
          end: {
            chunkIndex: start.chunkIndex,
            unitIndex: chunk.endUnit,
            atomIndex: 0,
          },
          next: {
            chunkIndex: start.chunkIndex,
            unitIndex: chunk.endUnit,
            atomIndex: 0,
          },
        };
  }
  return stepChunkLine(
    prepared,
    start.chunkIndex,
    start.unitIndex,
    start.atomIndex,
    maxWidth,
  );
}

export function walkPreparedLineRanges(
  prepared: PreparedInlineLayout,
  maxWidth: number,
  onLine: (line: PreparedInlineLineRange) => boolean | void,
): number {
  let lineCount = 0;
  for (
    let chunkIndex = 0;
    chunkIndex < prepared.chunks.length;
    chunkIndex += 1
  ) {
    const chunk = prepared.chunks[chunkIndex]!;
    if (chunk.startUnit === chunk.endUnit) {
      const cursor = { chunkIndex, unitIndex: chunk.startUnit, atomIndex: 0 };
      if (
        onLine({ width: 0, start: cursor, end: cursor, next: cursor }) === false
      ) {
        lineCount += 1;
        return lineCount;
      }
      lineCount += 1;
      continue;
    }
    let cursor: PreparedInlineCursor = {
      chunkIndex,
      unitIndex: chunk.startUnit,
      atomIndex: 0,
    };
    while (true) {
      const line = layoutNextPreparedLine(prepared, cursor, maxWidth);
      if (line == null) {
        break;
      }
      if (onLine(line) === false) {
        lineCount += 1;
        return lineCount;
      }
      lineCount += 1;
      if (cursorEquals(line.next, cursor)) {
        break;
      }
      cursor = line.next;
      if (cursor.unitIndex >= chunk.endUnit && cursor.atomIndex === 0) {
        break;
      }
    }
  }
  return lineCount;
}

export function measurePreparedLineStats(
  prepared: PreparedInlineLayout,
  maxWidth: number,
): PreparedInlineStats {
  const cache = (prepared.lineStatsCache ??= new Map());
  const cached = readLruValue(cache, maxWidth);
  if (cached != null) {
    return cached;
  }
  let lineCount = 0;
  let maxLineWidth = 0;
  walkPreparedLineRanges(prepared, maxWidth, (line) => {
    lineCount += 1;
    if (line.width > maxLineWidth) {
      maxLineWidth = line.width;
    }
  });
  return writeLruValue(
    cache,
    maxWidth,
    { lineCount, maxLineWidth },
    PREPARED_LINE_STATS_CACHE_CAPACITY,
  );
}

export function measurePreparedNaturalWidth(
  prepared: PreparedInlineLayout,
): number {
  return measurePreparedLineStats(prepared, Number.POSITIVE_INFINITY)
    .maxLineWidth;
}

export function measurePreparedMinContentWidth(
  prepared: PreparedInlineLayout,
  overflowWrap: TextOverflowWrapMode = "break-word",
): number {
  const cache = (prepared.minContentWidthCache ??= new Map());
  const cached = cache.get(overflowWrap);
  if (cached != null) {
    return cached;
  }
  let maxWidth = 0;
  let maxAnyWidth = 0;
  for (const unit of prepared.units) {
    if (unit.width > maxAnyWidth) {
      maxAnyWidth = unit.width;
    }
    if (unit.kind !== "text") {
      continue;
    }
    let candidateWidth = unit.width;
    if (overflowWrap === "anywhere" && unit.breakable) {
      candidateWidth = 0;
      for (let i = unit.startAtom; i < unit.endAtom; i++) {
        const atom = prepared.atoms[i]!;
        candidateWidth = Math.max(
          candidateWidth,
          atom.width + atom.extraWidthAfter,
        );
      }
    }
    if (candidateWidth > maxWidth) {
      maxWidth = candidateWidth;
    }
  }
  const resolvedWidth = maxWidth > 0 ? maxWidth : maxAnyWidth;
  cache.set(overflowWrap, resolvedWidth);
  return resolvedWidth;
}
