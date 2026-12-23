import type {
  Context,
  TextOverflowWrapMode,
  TextWhiteSpaceMode,
  TextWordBreakMode,
} from "../types";
import {
  getPreparedLineStart,
  layoutNextPreparedLine,
  measurePreparedMinContentWidth as measureInlinePreparedMinContentWidth,
} from "./inline-engine";
import type { PreparedInlineLayout } from "./inline-model";
import { readPreparedText } from "./inline-prepare";
import {
  getPreparedUnits as getInlinePreparedUnits,
  joinPreparedUnitText,
  materializePreparedLineText,
} from "./inline-ranges";

export {
  PREPARED_INLINE_CACHE_CAPACITY as PREPARED_TEXT_CACHE_CAPACITY,
  readPreparedText,
} from "./inline-prepare";

export type PreparedTextWithSegments = PreparedInlineLayout;

export type PreparedTextUnit = {
  text: string;
  width: number;
};

export function readPreparedFirstLine<C extends CanvasRenderingContext2D>(
  ctx: Context<C>,
  text: string,
  whiteSpace: TextWhiteSpaceMode,
  wordBreak: TextWordBreakMode,
): { text: string; prepared: PreparedTextWithSegments } | undefined {
  const prepared = readPreparedText(
    text,
    ctx.graphics.font,
    whiteSpace,
    wordBreak,
  );
  const start = getPreparedLineStart(prepared);
  if (start == null) {
    return undefined;
  }
  const line = layoutNextPreparedLine(
    prepared,
    start,
    Number.POSITIVE_INFINITY,
  );
  if (line == null) {
    return undefined;
  }
  return {
    text: materializePreparedLineText(prepared, line),
    prepared,
  };
}

export function measurePreparedMinContentWidth(
  prepared: PreparedTextWithSegments,
  overflowWrap: TextOverflowWrapMode = "break-word",
): number {
  return measureInlinePreparedMinContentWidth(prepared, overflowWrap);
}

export function getPreparedUnits(
  prepared: PreparedTextWithSegments,
): PreparedTextUnit[] {
  return getInlinePreparedUnits(prepared);
}

export function joinUnitText(
  units: readonly PreparedTextUnit[],
  start: number,
  end: number,
): string {
  return joinPreparedUnitText(units, start, end);
}
