import {
  analyzeLineForJustify,
  computeJustifySpacing,
  isJustifySupported,
  type JustifySpacing,
  resolveJustifyMode,
  type RichLineLayout,
  type TextLayout,
} from "../text";
import { walkPreparedLineRanges } from "../text/inline-engine";
import { readRichPrepared } from "../text/inline-prepare";
import { readPreparedText } from "../text/plain-core";
import type { Context, PhysicalTextAlign, TextOptions } from "../types";
import type { MultilineText } from "./text";
import { getBlockLayout, normalizeTextMaxWidth } from "./text-layout";

const DEFAULT_TEXT_SPACING: JustifySpacing = {
  wordSpacing: "0px",
  letterSpacing: "0px",
  wordSpacingPx: 0,
  letterSpacingPx: 0,
};

function withTextSpacing<C extends CanvasRenderingContext2D, T>(
  g: C,
  spacing: { wordSpacing: string; letterSpacing: string },
  cb: () => T,
): T {
  if (
    typeof g.wordSpacing !== "string" ||
    typeof g.letterSpacing !== "string"
  ) {
    return cb();
  }
  const savedWordSpacing = g.wordSpacing;
  const savedLetterSpacing = g.letterSpacing;
  try {
    g.wordSpacing = spacing.wordSpacing;
    g.letterSpacing = spacing.letterSpacing;
    return cb();
  } finally {
    g.wordSpacing = savedWordSpacing;
    g.letterSpacing = savedLetterSpacing;
  }
}

export function drawLine<C extends CanvasRenderingContext2D>(
  ctx: Context<C>,
  line: TextLayout | RichLineLayout,
  options: Readonly<TextOptions<C>>,
  x: number,
  y: number,
  align: PhysicalTextAlign = "left",
  spacing: JustifySpacing = DEFAULT_TEXT_SPACING,
) {
  const { lineHeight, color } = options;
  if (!("fragments" in line)) {
    const g = ctx.graphics;
    g.textAlign = align;
    withTextSpacing(g, spacing, () =>
      g.fillText(line.text, x, y + (lineHeight + line.shift) / 2),
    );
    return;
  }
  // Anchor the whole line once, not each fragment independently.
  let cursorX =
    x -
    (align === "right" ? line.width : align === "center" ? line.width / 2 : 0);
  for (let i = 0; i < line.fragments.length; i++) {
    const frag = line.fragments[i]!;
    const leadingGaps = i > 0 ? frag.gapAtomCount + 1 : 0;
    cursorX +=
      frag.gapBefore +
      leadingGaps * spacing.letterSpacingPx +
      frag.gapSpaceCount * spacing.wordSpacingPx;
    ctx.with((g) => {
      g.font = frag.font;
      g.fillStyle = ctx.resolveDynValue(frag.color ?? color);
      g.textAlign = "left";
      withTextSpacing(g, spacing, () =>
        g.fillText(frag.text, cursorX, y + (lineHeight + frag.shift) / 2),
      );
    });
    cursorX +=
      frag.occupiedWidth +
      Math.max(frag.atomCount - 1, 0) * spacing.letterSpacingPx +
      frag.spaceCount * spacing.wordSpacingPx;
  }
}

export function drawBlock<C extends CanvasRenderingContext2D>(
  node: MultilineText<C>,
  ctx: Context<C>,
  x: number,
  y: number,
) {
  const { text, options } = node;
  const maxWidth = normalizeTextMaxWidth(ctx.constraints?.maxWidth);
  const block = getBlockLayout(node, ctx, maxWidth);
  const { width, lines } = block;
  const align =
    options.physicalAlign ??
    (options.align === "end"
      ? "right"
      : options.align === "center"
        ? "center"
        : "left");
  const anchor =
    x + (align === "right" ? width : align === "center" ? width / 2 : 0);
  const mode = resolveJustifyMode(options.justify);
  if (
    mode == null ||
    maxWidth == null ||
    maxWidth <= 0 ||
    !isJustifySupported(ctx.graphics)
  ) {
    for (const line of lines) {
      drawLine(ctx, line, options, anchor, y, align);
      y += options.lineHeight;
    }
    return;
  }
  if (!block.spacing) {
    const values: (JustifySpacing | null)[] = [];
    if (lines.length) {
      const {
        font,
        whiteSpace = "normal",
        wordBreak = "normal",
        justifyGapThreshold = 2,
      } = options;
      const prepared =
        typeof text === "string"
          ? readPreparedText(text, font, whiteSpace, wordBreak)
          : readRichPrepared(text, font, whiteSpace, wordBreak);
      const justifyLast =
        options.justifyLastLine === true &&
        !(options.maxLines != null && options.overflow === "ellipsis");
      walkPreparedLineRanges(prepared, maxWidth, (range) => {
        values.push(
          values.length < lines.length - 1 || justifyLast
            ? computeJustifySpacing(
                range.width,
                maxWidth,
                analyzeLineForJustify(prepared, range),
                mode,
                justifyGapThreshold,
              )
            : null,
        );
        return values.length < lines.length;
      });
    }
    block.spacing = values;
  }
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const spacing = block.spacing[index];
    if (spacing) drawLine(ctx, line, options, x, y, "left", spacing);
    else drawLine(ctx, line, options, anchor, y, align);
    y += options.lineHeight;
  }
}
