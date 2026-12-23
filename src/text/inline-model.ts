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
  kind: "text" | "space";
  atoms: InlineAtom[];
  width: number;
  fitEndWidth: number;
  paintEndWidth: number;
  breakAfter: boolean;
  breakable: boolean;
  atomic: boolean;
};

export type PreparedInlineChunk = {
  startUnit: number;
  endUnit: number;
};

export type PreparedInlineLayout = {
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

export function joinAtomText(atoms: readonly InlineAtom[]): string {
  let text = "";
  for (const atom of atoms) text += atom.text;
  return text;
}
