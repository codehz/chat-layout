import {
  layoutEllipsizedFirstLine,
  layoutFirstLine,
  layoutFirstLineIntrinsic,
  layoutRichEllipsizedFirstLine,
  layoutRichFirstLine,
  layoutRichFirstLineIntrinsic,
  layoutRichText,
  layoutRichTextIntrinsic,
  layoutRichTextWithOverflow,
  layoutText,
  layoutTextIntrinsic,
  layoutTextWithOverflow,
  measureRichText,
  measureRichTextIntrinsic,
  measureRichTextMinContent,
  measureText,
  measureTextIntrinsic,
  measureTextMinContent,
  type RichLineLayout,
  type TextLayout,
  type TextMeasurement,
} from "../text";
import type { Context, Node } from "../types";
import type { MultilineText, Text } from "./text";

type TextLayoutCacheAccess<C extends CanvasRenderingContext2D> = {
  getTextLayout<T>(node: Node<C>, key: string): T | undefined;
  setTextLayout<T>(node: Node<C>, key: string, layout: T): void;
};

export function normalizeTextMaxWidth(
  maxWidth: number | undefined,
): number | undefined {
  if (maxWidth == null) {
    return undefined;
  }
  return Math.max(0, maxWidth);
}

function readCachedTextLayout<C extends CanvasRenderingContext2D, T>(
  node: Text<C> | MultilineText<C>,
  ctx: Context<C>,
  key: string,
  compute: () => T,
): T {
  const textCtx = ctx as Context<C> & TextLayoutCacheAccess<C>;
  const cached = textCtx.getTextLayout<T>(node, key);
  if (cached != null) {
    return cached;
  }
  // Plain layout reads the canvas font; rich layout resolves fonts per span.
  const layout =
    typeof node.text === "string"
      ? ctx.with((g) => {
          g.font = node.options.font;
          return compute();
        })
      : compute();
  textCtx.setTextLayout(node, key, layout);
  return layout;
}

export function getSingleLineLayout<C extends CanvasRenderingContext2D>(
  node: Text<C>,
  ctx: Context<C>,
): TextLayout | RichLineLayout {
  const { text, options } = node;
  const {
    font,
    color,
    whiteSpace,
    wordBreak,
    overflow,
    ellipsisPosition = "end",
  } = options;
  const width = normalizeTextMaxWidth(ctx.constraints?.maxWidth);
  return readCachedTextLayout(
    node,
    ctx,
    `single:${width ?? "intrinsic"}`,
    () => {
      if (typeof text === "string") {
        if (width == null)
          return layoutFirstLineIntrinsic(ctx, text, whiteSpace, wordBreak);
        return overflow === "ellipsis"
          ? layoutEllipsizedFirstLine(
              ctx,
              text,
              width,
              ellipsisPosition,
              whiteSpace,
              wordBreak,
            )
          : layoutFirstLine(ctx, text, width, whiteSpace, wordBreak);
      }
      if (width == null)
        return layoutRichFirstLineIntrinsic(
          ctx,
          text,
          font,
          color,
          whiteSpace,
          wordBreak,
        );
      return overflow === "ellipsis"
        ? layoutRichEllipsizedFirstLine(
            ctx,
            text,
            width,
            font,
            color,
            ellipsisPosition,
            whiteSpace,
            wordBreak,
          )
        : layoutRichFirstLine(
            ctx,
            text,
            width,
            font,
            color,
            whiteSpace,
            wordBreak,
          );
    },
  );
}

export function measureMinContent<C extends CanvasRenderingContext2D>(
  node: Text<C> | MultilineText<C>,
  ctx: Context<C>,
  kind: "single" | "multi",
): TextMeasurement {
  const {
    text,
    options: { font, whiteSpace, wordBreak, overflowWrap },
  } = node;
  const prefix = kind === "multi" && typeof text !== "string" ? "rich" : kind;
  return readCachedTextLayout(node, ctx, `${prefix}:min-content`, () =>
    typeof text === "string"
      ? measureTextMinContent(ctx, text, whiteSpace, wordBreak, overflowWrap)
      : measureRichTextMinContent(
          ctx,
          text,
          font,
          overflowWrap,
          whiteSpace,
          wordBreak,
        ),
  );
}

export function measureBlock<C extends CanvasRenderingContext2D>(
  node: MultilineText<C>,
  ctx: Context<C>,
): TextMeasurement {
  const {
    text,
    options: { font, whiteSpace, wordBreak, maxLines },
  } = node;
  const width = normalizeTextMaxWidth(ctx.constraints?.maxWidth);
  // Truncation changes both the width and the visible line count. Reuse the painted block.
  if (width != null && maxLines != null) {
    const block = getBlockLayout(node, ctx, width);
    return { width: block.width, lineCount: block.lines.length };
  }
  const prefix = typeof text === "string" ? "multi" : "rich";
  return readCachedTextLayout(
    node,
    ctx,
    `${prefix}:measure:${width ?? "intrinsic"}`,
    () => {
      if (typeof text === "string")
        return width == null
          ? measureTextIntrinsic(ctx, text, whiteSpace, wordBreak)
          : measureText(ctx, text, width, whiteSpace, wordBreak);
      return width == null
        ? measureRichTextIntrinsic(ctx, text, font, whiteSpace, wordBreak)
        : measureRichText(ctx, text, width, font, whiteSpace, wordBreak);
    },
  );
}

export function getBlockLayout<C extends CanvasRenderingContext2D>(
  node: MultilineText<C>,
  ctx: Context<C>,
  width: number | undefined,
): { width: number; lines: TextLayout[] | RichLineLayout[] } {
  const { text, options } = node;
  const { font, color, whiteSpace, wordBreak, maxLines, overflow } = options;
  const constrained = width != null && maxLines != null;
  const prefix = typeof text === "string" ? "multi" : "rich";
  const key = `${prefix}:${constrained ? "overflow" : "draw"}:${width ?? "intrinsic"}`;
  return readCachedTextLayout(node, ctx, key, () => {
    if (typeof text === "string") {
      if (constrained) return layoutTextWithOverflow(ctx, text, width, options);
      return width == null
        ? layoutTextIntrinsic(ctx, text, whiteSpace, wordBreak)
        : layoutText(ctx, text, width, whiteSpace, wordBreak);
    }
    if (constrained)
      return layoutRichTextWithOverflow(
        ctx,
        text,
        width,
        font,
        color,
        maxLines,
        overflow,
        whiteSpace,
        wordBreak,
      );
    return width == null
      ? layoutRichTextIntrinsic(ctx, text, font, color, whiteSpace, wordBreak)
      : layoutRichText(ctx, text, width, font, color, whiteSpace, wordBreak);
  });
}
