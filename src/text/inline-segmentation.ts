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

function buildBaseCjkUnits(atoms: readonly InlineAtom[]): InlineAtom[][] {
  const units: InlineAtom[][] = [];
  let current: InlineAtom[] = [];
  let currentContainsCJK = false;
  let currentEndsWithClosingQuote = false;
  let currentIsSingleKinsokuEnd = false;

  const flushCurrent = () => {
    if (current.length === 0) {
      return;
    }
    units.push(current);
    current = [];
    currentContainsCJK = false;
    currentEndsWithClosingQuote = false;
    currentIsSingleKinsokuEnd = false;
  };

  for (const atom of atoms) {
    const atomContainsCJK = isCJK(atom.text);
    if (current.length === 0) {
      current = [atom];
      currentContainsCJK = atomContainsCJK;
      currentEndsWithClosingQuote = endsWithClosingQuote(atom.text);
      currentIsSingleKinsokuEnd = kinsokuEnd.has(atom.text);
      continue;
    }

    if (
      currentIsSingleKinsokuEnd ||
      kinsokuStart.has(atom.text) ||
      leftStickyPunctuation.has(atom.text) ||
      (atomContainsCJK && currentEndsWithClosingQuote)
    ) {
      current.push(atom);
      currentContainsCJK = currentContainsCJK || atomContainsCJK;
      currentEndsWithClosingQuote = leftStickyPunctuation.has(atom.text)
        ? currentEndsWithClosingQuote || endsWithClosingQuote(atom.text)
        : endsWithClosingQuote(atom.text);
      currentIsSingleKinsokuEnd = false;
      continue;
    }

    if (!currentContainsCJK && !atomContainsCJK) {
      current.push(atom);
      currentEndsWithClosingQuote = endsWithClosingQuote(atom.text);
      currentIsSingleKinsokuEnd = false;
      continue;
    }

    flushCurrent();
    current = [atom];
    currentContainsCJK = atomContainsCJK;
    currentEndsWithClosingQuote = endsWithClosingQuote(atom.text);
    currentIsSingleKinsokuEnd = kinsokuEnd.has(atom.text);
  }

  flushCurrent();
  return units;
}

function mergeKeepAllUnits(units: readonly InlineAtom[][]): InlineAtom[][] {
  if (units.length <= 1) {
    return units.slice();
  }

  const merged: InlineAtom[][] = [];
  let current = units[0]!.slice();
  let currentText = joinAtomText(current);
  let currentContainsCJK = isCJK(currentText);
  let currentCanContinue = canContinueKeepAllTextRun(currentText);

  const flush = () => {
    merged.push(current);
  };

  for (let index = 1; index < units.length; index += 1) {
    const next = units[index]!;
    const nextText = joinAtomText(next);
    const nextContainsCJK = isCJK(nextText);
    const nextCanContinue = canContinueKeepAllTextRun(nextText);

    if (currentContainsCJK && currentCanContinue) {
      current = [...current, ...next];
      currentText += nextText;
      currentContainsCJK = currentContainsCJK || nextContainsCJK;
      currentCanContinue = nextCanContinue;
      continue;
    }

    flush();
    current = next.slice();
    currentText = nextText;
    currentContainsCJK = nextContainsCJK;
    currentCanContinue = nextCanContinue;
  }

  flush();
  return merged;
}

function splitAtomsByWordSegments(
  text: string,
  atoms: readonly InlineAtom[],
): InlineAtom[][] {
  if (atoms.length <= 1) {
    return atoms.length === 0 ? [] : [atoms.slice()];
  }
  const segmenter = getSharedWordSegmenter();
  if (segmenter == null) {
    return [atoms.slice()];
  }

  const offsets = [0];
  for (let index = 0; index < atoms.length; index += 1) {
    offsets.push((offsets[index] ?? 0) + (atoms[index]?.text.length ?? 0));
  }

  const units: InlineAtom[][] = [];
  let atomStart = 0;
  let atomEnd = 0;
  for (const segment of segmenter.segment(text)) {
    const start = segment.index;
    const end = start + segment.segment.length;
    while ((offsets[atomStart] ?? 0) < start) {
      atomStart += 1;
    }
    atomEnd = atomStart;
    while ((offsets[atomEnd] ?? 0) < end) {
      atomEnd += 1;
    }
    if (atomStart < atomEnd) {
      units.push(atoms.slice(atomStart, atomEnd));
    }
    atomStart = atomEnd;
  }

  return units.length > 0 ? units : [atoms.slice()];
}

export function segmentTextRun(
  atoms: readonly InlineAtom[],
  wordBreak: TextWordBreakMode,
): InlineAtom[][] {
  const text = joinAtomText(atoms);
  if (!isCJK(text)) {
    return splitAtomsByWordSegments(text, atoms);
  }
  const units = buildBaseCjkUnits(atoms);
  return wordBreak === "keep-all" ? mergeKeepAllUnits(units) : units;
}
