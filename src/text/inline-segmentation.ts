import type { TextWordBreakMode } from "../types";
import { type InlineAtom, joinAtomText } from "./inline-model";

const kinsokuStart = new Set([
  "\uFF0C",
  "\uFF0E",
  "\uFF01",
  "\uFF1A",
  "\uFF1B",
  "\uFF1F",
  "\u3001",
  "\u3002",
  "\u30FB",
  "\uFF09",
  "\u3015",
  "\u3009",
  "\u300B",
  "\u300D",
  "\u300F",
  "\u3011",
  "\u3017",
  "\u3019",
  "\u301B",
  "\u30FC",
  "\u3005",
  "\u303B",
  "\u309D",
  "\u309E",
  "\u30FD",
  "\u30FE",
]);

const kinsokuEnd = new Set([
  '"',
  "(",
  "[",
  "{",
  "“",
  "‘",
  "«",
  "‹",
  "\uFF08",
  "\u3014",
  "\u3008",
  "\u300A",
  "\u300C",
  "\u300E",
  "\u3010",
  "\u3016",
  "\u3018",
  "\u301A",
]);

const leftStickyPunctuation = new Set([
  ".",
  ",",
  "!",
  "?",
  ":",
  ";",
  "\u060C",
  "\u061B",
  "\u061F",
  "\u0964",
  "\u0965",
  "\u104A",
  "\u104B",
  "\u104C",
  "\u104D",
  "\u104F",
  ")",
  "]",
  "}",
  "%",
  '"',
  "”",
  "’",
  "»",
  "›",
  "…",
]);

const keepAllGlueChars = new Set(["\u00A0", "\u202F", "\u2060", "\uFEFF"]);

const closingQuoteChars = new Set([
  "”",
  "’",
  "»",
  "›",
  "\u300D",
  "\u300F",
  "\u3011",
]);

const cjkCodePointRanges: Array<[number, number]> = [
  [0x4e00, 0x9fff],
  [0x3400, 0x4dbf],
  [0x20000, 0x2a6df],
  [0x2a700, 0x2b73f],
  [0x2b740, 0x2b81f],
  [0x2b820, 0x2ceaf],
  [0x2ceb0, 0x2ebef],
  [0x2ebf0, 0x2ee5d],
  [0x2f800, 0x2fa1f],
  [0x30000, 0x3134f],
  [0x31350, 0x323af],
  [0x323b0, 0x33479],
  [0xf900, 0xfaff],
  [0x3000, 0x303f],
  [0x3040, 0x309f],
  [0x30a0, 0x30ff],
  [0xac00, 0xd7af],
  [0xff00, 0xffef],
];

let sharedWordSegmenter: Intl.Segmenter | null | undefined;

function getLastCodePoint(text: string): string | null {
  if (text.length === 0) {
    return null;
  }
  const codePoints = Array.from(text);
  return codePoints[codePoints.length - 1] ?? null;
}

function isCJKCodePoint(codePoint: number): boolean {
  for (const [start, end] of cjkCodePointRanges) {
    if (codePoint >= start && codePoint <= end) {
      return true;
    }
  }
  return false;
}

export function isCJK(text: string): boolean {
  for (const char of text) {
    const codePoint = char.codePointAt(0);
    if (codePoint != null && isCJKCodePoint(codePoint)) {
      return true;
    }
  }
  return false;
}

function endsWithClosingQuote(text: string): boolean {
  const last = getLastCodePoint(text);
  return last != null && closingQuoteChars.has(last);
}

function endsWithKeepAllGlueText(text: string): boolean {
  const last = getLastCodePoint(text);
  return last != null && keepAllGlueChars.has(last);
}

function endsWithLineStartProhibitedText(text: string): boolean {
  const last = getLastCodePoint(text);
  return (
    last != null && (kinsokuStart.has(last) || leftStickyPunctuation.has(last))
  );
}

function canContinueKeepAllTextRun(text: string): boolean {
  return (
    !endsWithLineStartProhibitedText(text) && !endsWithKeepAllGlueText(text)
  );
}

function getSharedWordSegmenter(): Intl.Segmenter | null {
  if (sharedWordSegmenter !== undefined) {
    return sharedWordSegmenter;
  }
  sharedWordSegmenter =
    typeof Intl.Segmenter === "function"
      ? new Intl.Segmenter(undefined, { granularity: "word" })
      : null;
  return sharedWordSegmenter;
}

// Emit contiguous ranges without allocating per-word or per-grapheme arrays.
export function segmentTextRun(
  atoms: readonly InlineAtom[],
  start: number,
  end: number,
  wordBreak: TextWordBreakMode,
  emit: (start: number, end: number) => void,
): void {
  if (end === start + 1) {
    emit(start, end);
    return;
  }
  const text = joinAtomText(atoms, start, end);
  if (!isCJK(text)) {
    const segmenter = getSharedWordSegmenter();
    if (segmenter == null) {
      emit(start, end);
      return;
    }
    let offset = 0;
    let index = start;
    for (const segment of segmenter.segment(text)) {
      const limit = segment.index + segment.segment.length;
      const from = index;
      while (offset < limit) offset += atoms[index++]!.text.length;
      if (from < index) emit(from, index);
    }
    return;
  }

  let unitStart = start;
  let baseStart = start;
  let containsCJK = isCJK(atoms[start]!.text);
  let closingQuote = endsWithClosingQuote(atoms[start]!.text);
  let merging = false;
  for (let i = start + 1; i < end; i++) {
    const value = atoms[i]!.text;
    const cjk = isCJK(value);
    const sticky = leftStickyPunctuation.has(value);
    if (
      (i === baseStart + 1 && kinsokuEnd.has(atoms[baseStart]!.text)) ||
      kinsokuStart.has(value) ||
      sticky ||
      (cjk && closingQuote) ||
      (!containsCJK && !cjk)
    ) {
      containsCJK ||= cjk;
      closingQuote = (sticky && closingQuote) || endsWithClosingQuote(value);
      continue;
    }
    // keep-all merges base units but must not change their punctuation rules.
    merging =
      wordBreak === "keep-all" &&
      (merging || containsCJK) &&
      canContinueKeepAllTextRun(atoms[i - 1]!.text);
    if (!merging) {
      emit(unitStart, i);
      unitStart = i;
    }
    baseStart = i;
    containsCJK = cjk;
    closingQuote = endsWithClosingQuote(value);
  }
  emit(unitStart, end);
}
