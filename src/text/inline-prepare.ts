import { readLruValue, writeLruValue } from "../internal/lru";
import type {
  InlineSpan,
  TextWhiteSpaceMode,
  TextWordBreakMode,
} from "../types";
import { splitGraphemes } from "./core";
import type {
  InlineAtom,
  PreparedInlineChunk,
  PreparedInlineLayout,
  PreparedInlineUnit,
} from "./inline-model";
import { segmentTextRun } from "./inline-segmentation";

export const PREPARED_INLINE_CACHE_CAPACITY = 512;

type MeasureContext =
  CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

type SourceItem = {
  text: string;
  font: string;
  itemIndex: number;
  breakMode: "normal" | "never";
  extraWidth: number;
};

let sharedMeasureContext: MeasureContext | null = null;
// Separate short keys from runs so unique words cannot evict common glyphs.
const WIDTH_FONT_CAPACITY = 8;
const SHORT_WIDTH_CAPACITY = 1024;
const RUN_WIDTH_CAPACITY = 256;
const MAX_CACHED_RUN_LENGTH = 128;
type FontWidths = {
  font: string;
  short: Map<string, number>;
  runs: Map<string, number>;
};
const textWidthCache = new Map<string, FontWidths>();
let lastWidths: FontWidths | undefined;
const preparedInlineCache = new Map<string, PreparedInlineLayout>();

function getMeasureContext(): MeasureContext {
  if (sharedMeasureContext != null) {
    return sharedMeasureContext;
  }
  if (typeof OffscreenCanvas !== "undefined") {
    const ctx = new OffscreenCanvas(1, 1).getContext("2d");
    if (ctx != null) {
      sharedMeasureContext = ctx;
      return ctx;
    }
  }
  if (typeof document !== "undefined") {
    const ctx = document.createElement("canvas").getContext("2d");
    if (ctx != null) {
      sharedMeasureContext = ctx;
      return ctx;
    }
  }
  throw new Error(
    "Text measurement requires OffscreenCanvas or a DOM canvas context.",
  );
}

function getTextWidthCache(font: string): FontWidths {
  if (lastWidths?.font === font) return lastWidths;
  lastWidths = readLruValue(textWidthCache, font);
  if (lastWidths == null) {
    lastWidths = { font, short: new Map(), runs: new Map() };
    writeLruValue(textWidthCache, font, lastWidths, WIDTH_FONT_CAPACITY);
  }
  return lastWidths;
}

function measureTextWidth(font: string, text: string): number {
  if (text.length > MAX_CACHED_RUN_LENGTH) {
    const ctx = getMeasureContext();
    ctx.font = font;
    return ctx.measureText(text).width;
  }
  const widths = getTextWidthCache(font);
  const short = text.length <= 2;
  const cache = short ? widths.short : widths.runs;
  const cached = readLruValue(cache, text);
  if (cached != null) {
    return cached;
  }
  const ctx = getMeasureContext();
  ctx.font = font;
  const width = ctx.measureText(text).width;
  return writeLruValue(
    cache,
    text,
    width,
    short ? SHORT_WIDTH_CAPACITY : RUN_WIDTH_CAPACITY,
  );
}

function isCollapsibleWhitespace(text: string): boolean {
  return /^[ \t\n\f\r]+$/u.test(text);
}

function isPreservedWhitespaceGrapheme(text: string): boolean {
  return text === " " || text === "\t";
}

function normalizePreWrapText(text: string): string {
  if (!/[\r\f]/.test(text)) {
    return text.replace(/\r\n/g, "\n");
  }
  return text.replace(/\r\n/g, "\n").replace(/[\r\f]/g, "\n");
}

function measureAtomSequenceWidth(atoms: readonly InlineAtom[]): number {
  if (atoms.length === 0) {
    return 0;
  }
  let width = 0;
  let currentFont = atoms[0]!.font;
  let currentText = "";
  for (const atom of atoms) {
    if (atom.font !== currentFont && currentText.length > 0) {
      width += measureTextWidth(currentFont, currentText);
      currentFont = atom.font;
      currentText = "";
    }
    currentText += atom.text;
    width += atom.extraWidthAfter;
  }
  if (currentText.length > 0) {
    width += measureTextWidth(currentFont, currentText);
  }
  return width;
}

function pushTextPartAtoms(
  target: InlineAtom[],
  text: string,
  font: string,
  itemIndex: number,
  atomicGroupId: number | null,
  extraWidth: number,
): void {
  const graphemes = splitGraphemes(text);
  for (let index = 0; index < graphemes.length; index += 1) {
    const grapheme = graphemes[index] ?? "";
    target.push({
      text: grapheme,
      font,
      itemIndex,
      width: measureTextWidth(font, grapheme),
      extraWidthAfter: index === graphemes.length - 1 ? extraWidth : 0,
      kind: "text",
      preservesLineEnd: false,
      atomicGroupId,
    });
  }
}

function buildCollapsedWhitespaceAtoms(
  items: readonly SourceItem[],
): InlineAtom[][] {
  const chunks: InlineAtom[][] = [[]];
  const atoms = chunks[0]!;
  let pendingSpace: {
    font: string;
    itemIndex: number;
    atomicGroupId: number | null;
  } | null = null;
  let lastVisible: {
    font: string;
    itemIndex: number;
    atomicGroupId: number | null;
  } | null = null;

  for (const item of items) {
    const atomicGroupId =
      item.breakMode === "never" ? item.itemIndex + 1 : null;
    const parts = item.text.match(/[ \t\n\f\r]+|[^ \t\n\f\r]+/gu) ?? [];
    for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
      const part = parts[partIndex] ?? "";
      if (isCollapsibleWhitespace(part)) {
        if (lastVisible != null) {
          pendingSpace = {
            font: lastVisible.font,
            itemIndex: lastVisible.itemIndex,
            atomicGroupId,
          };
        }
        continue;
      }

      if (pendingSpace != null) {
        atoms.push({
          text: " ",
          font: pendingSpace.font,
          itemIndex: pendingSpace.itemIndex,
          width: measureTextWidth(pendingSpace.font, " "),
          extraWidthAfter: 0,
          kind: "space",
          preservesLineEnd: false,
          atomicGroupId: pendingSpace.atomicGroupId,
        });
        pendingSpace = null;
      }

      pushTextPartAtoms(
        atoms,
        part,
        item.font,
        item.itemIndex,
        atomicGroupId,
        partIndex === parts.length - 1 ? item.extraWidth : 0,
      );
      lastVisible = {
        font: item.font,
        itemIndex: item.itemIndex,
        atomicGroupId,
      };
    }
  }

  return chunks;
}

function buildPreWrapAtoms(items: readonly SourceItem[]): InlineAtom[][] {
  const chunks: InlineAtom[][] = [[]];
  let currentChunk = chunks[0]!;

  for (const item of items) {
    const atomicGroupId =
      item.breakMode === "never" ? item.itemIndex + 1 : null;
    const normalizedText = normalizePreWrapText(item.text);
    const graphemes = splitGraphemes(normalizedText);
    for (let index = 0; index < graphemes.length; index += 1) {
      const grapheme = graphemes[index] ?? "";
      if (grapheme === "\n") {
        currentChunk = [];
        chunks.push(currentChunk);
        continue;
      }
      const isSpace = isPreservedWhitespaceGrapheme(grapheme);
      currentChunk.push({
        text: grapheme,
        font: item.font,
        itemIndex: item.itemIndex,
        width: measureTextWidth(item.font, grapheme),
        extraWidthAfter: index === graphemes.length - 1 ? item.extraWidth : 0,
        kind: isSpace ? "space" : "text",
        preservesLineEnd: isSpace,
        atomicGroupId,
      });
    }
  }

  return chunks;
}

function makeTextUnit(atoms: InlineAtom[], atomic = false): PreparedInlineUnit {
  const width = measureAtomSequenceWidth(atoms);
  return {
    kind: "text",
    atoms,
    width,
    fitEndWidth: width,
    paintEndWidth: width,
    breakAfter: true,
    breakable: !atomic && atoms.length > 1,
    atomic,
  };
}

function makeSpaceUnit(atoms: InlineAtom[]): PreparedInlineUnit {
  const width = measureAtomSequenceWidth(atoms);
  const preservesLineEnd = atoms.every((atom) => atom.preservesLineEnd);
  return {
    kind: "space",
    atoms,
    width,
    fitEndWidth: 0,
    paintEndWidth: preservesLineEnd ? width : 0,
    breakAfter: true,
    breakable: atoms.length > 1,
    atomic: false,
  };
}

function tokenizeChunkAtoms(
  chunkAtoms: readonly InlineAtom[],
  wordBreak: TextWordBreakMode,
): PreparedInlineUnit[] {
  const units: PreparedInlineUnit[] = [];
  let index = 0;

  while (index < chunkAtoms.length) {
    const atom = chunkAtoms[index]!;
    if (atom.atomicGroupId != null) {
      const start = index;
      const atomicGroupId = atom.atomicGroupId;
      while (
        index < chunkAtoms.length &&
        chunkAtoms[index]?.atomicGroupId === atomicGroupId
      ) {
        index += 1;
      }
      units.push(makeTextUnit(chunkAtoms.slice(start, index), true));
      continue;
    }

    if (atom.kind === "space") {
      const start = index;
      while (
        index < chunkAtoms.length &&
        chunkAtoms[index]?.kind === "space" &&
        chunkAtoms[index]?.atomicGroupId == null
      ) {
        index += 1;
      }
      units.push(makeSpaceUnit(chunkAtoms.slice(start, index)));
      continue;
    }

    const start = index;
    while (
      index < chunkAtoms.length &&
      chunkAtoms[index]?.kind === "text" &&
      chunkAtoms[index]?.atomicGroupId == null
    ) {
      index += 1;
    }
    const textRunAtoms = chunkAtoms.slice(start, index);
    for (const unitAtoms of segmentTextRun(textRunAtoms, wordBreak)) {
      units.push(makeTextUnit(unitAtoms));
    }
  }

  return units;
}

function buildPreparedInlineLayout(
  items: readonly SourceItem[],
  whiteSpace: TextWhiteSpaceMode,
  wordBreak: TextWordBreakMode,
): PreparedInlineLayout {
  const atomChunks =
    whiteSpace === "pre-wrap"
      ? buildPreWrapAtoms(items)
      : buildCollapsedWhitespaceAtoms(items);
  const chunks: PreparedInlineChunk[] = [];
  const units: PreparedInlineUnit[] = [];

  for (const atomChunk of atomChunks) {
    const startUnit = units.length;
    const chunkUnits = tokenizeChunkAtoms(atomChunk, wordBreak);
    units.push(...chunkUnits);
    chunks.push({
      startUnit,
      endUnit: units.length,
    });
  }

  return {
    units,
    chunks,
    whiteSpace,
    wordBreak,
  };
}

function readPreparedInlineLayout(
  key: string,
  createItems: () => SourceItem[],
  whiteSpace: TextWhiteSpaceMode,
  wordBreak: TextWordBreakMode,
): PreparedInlineLayout {
  const cached = readLruValue(preparedInlineCache, key);
  if (cached != null) {
    return cached;
  }
  return writeLruValue(
    preparedInlineCache,
    key,
    buildPreparedInlineLayout(createItems(), whiteSpace, wordBreak),
    PREPARED_INLINE_CACHE_CAPACITY,
  );
}

function getPlainPreparedKey(
  text: string,
  font: string,
  whiteSpace: TextWhiteSpaceMode,
  wordBreak: TextWordBreakMode,
): string {
  return `plain\u0000${font}\u0000${whiteSpace}\u0000${wordBreak}\u0000${text}`;
}

function getRichPreparedKey<C extends CanvasRenderingContext2D>(
  spans: readonly InlineSpan<C>[],
  defaultFont: string,
  whiteSpace: TextWhiteSpaceMode,
  wordBreak: TextWordBreakMode,
): string {
  let key = "";
  for (let index = 0; index < spans.length; index += 1) {
    const span = spans[index]!;
    if (index > 0) {
      key += "\u0001";
    }
    key += span.font ?? defaultFont;
    key += "\u0000";
    key += span.text;
    key += "\u0000";
    key += span.break ?? "";
    key += "\u0000";
    key += span.extraWidth ?? 0;
  }
  key += "\u0002";
  key += whiteSpace;
  key += "\u0002";
  key += wordBreak;
  return key;
}

function createPlainSourceItems(text: string, font: string): SourceItem[] {
  return [
    {
      text,
      font,
      itemIndex: 0,
      breakMode: "normal",
      extraWidth: 0,
    },
  ];
}

function createRichSourceItems<C extends CanvasRenderingContext2D>(
  spans: readonly InlineSpan<C>[],
  defaultFont: string,
): SourceItem[] {
  return spans.map((span, index) => ({
    text: span.text,
    font: span.font ?? defaultFont,
    itemIndex: index,
    breakMode: span.break ?? "normal",
    extraWidth: span.extraWidth ?? 0,
  }));
}

export function readPreparedText(
  text: string,
  font: string,
  whiteSpace: TextWhiteSpaceMode,
  wordBreak: TextWordBreakMode,
): PreparedInlineLayout {
  return readPreparedInlineLayout(
    getPlainPreparedKey(text, font, whiteSpace, wordBreak),
    () => createPlainSourceItems(text, font),
    whiteSpace,
    wordBreak,
  );
}

export function readRichPrepared<C extends CanvasRenderingContext2D>(
  spans: InlineSpan<C>[],
  defaultFont: string,
  whiteSpace: TextWhiteSpaceMode,
  wordBreak: TextWordBreakMode,
): PreparedInlineLayout {
  return readPreparedInlineLayout(
    getRichPreparedKey(spans, defaultFont, whiteSpace, wordBreak),
    () => createRichSourceItems(spans, defaultFont),
    whiteSpace,
    wordBreak,
  );
}
