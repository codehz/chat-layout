import type {
  TextOverflowWrapMode,
  TextWhiteSpaceMode,
  TextWordBreakMode,
} from "../types";

export type InlineAtom = {
  text: string;
  font: string;
  itemIndex: number;
  width: number;
  extraWidthAfter: number;
  kind: "text" | "space";
  preservesLineEnd: boolean;
  atomicGroupId: number | null;
};

export type PreparedInlineUnit = {
  kind: "text" | "space" | "preserved-space";
  // Absolute half-open range. Cursor atomIndex remains relative to startAtom.
  startAtom: number;
  endAtom: number;
  width: number;
  breakable: boolean;
};

export type PreparedInlineChunk = {
  startUnit: number;
  endUnit: number;
};

export type PreparedInlineLayout = {
  atoms: InlineAtom[];
  units: PreparedInlineUnit[];
  chunks: PreparedInlineChunk[];
  whiteSpace: TextWhiteSpaceMode;
  wordBreak: TextWordBreakMode;
  lineStatsCache?: Map<number, PreparedInlineStats>;
  minContentWidthCache?: Map<TextOverflowWrapMode, number>;
};

export type PreparedInlineCursor = {
  chunkIndex: number;
  unitIndex: number;
  atomIndex: number;
};

/** [start, end) is painted; next also skips any collapsed trailing space. */
export type PreparedInlineLineRange = {
  width: number;
  start: PreparedInlineCursor;
  end: PreparedInlineCursor;
  next: PreparedInlineCursor;
};

export type PreparedInlineStats = {
  lineCount: number;
  maxLineWidth: number;
};

export function joinAtomText(
  atoms: readonly InlineAtom[],
  start: number,
  end: number,
): string {
  let text = "";
  for (let i = start; i < end; i++) text += atoms[i]!.text;
  return text;
}
