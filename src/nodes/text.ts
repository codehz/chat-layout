import type {
  Box,
  Context,
  InlineSpan,
  MultilineTextOptions,
  Node,
  TextOptions,
} from "../types";
import {
  getSingleLineLayout,
  measureBlock,
  measureMinContent,
} from "./text-layout";
import { drawBlock, drawLine } from "./text-paint";

function paint<C extends CanvasRenderingContext2D>(
  node: Text<C> | MultilineText<C>,
  ctx: Context<C>,
  draw: () => void,
): boolean {
  if (typeof node.text === "string")
    ctx.with((g) => {
      g.font = node.options.font;
      g.fillStyle = ctx.resolveDynValue(node.options.color);
      draw();
    });
  else draw();
  return false;
}

/**
 * Draws wrapped text using the configured line height and alignment.
 * Accepts either a plain string or an array of `InlineSpan` items for mixed inline styles.
 */
export class MultilineText<
  C extends CanvasRenderingContext2D,
> implements Node<C> {
  /**
   * @param text Source text to measure and draw. Pass an `InlineSpan[]` for mixed inline styles.
   * @param options Text layout and drawing options.
   */
  constructor(
    readonly text: TextContent<C>,
    readonly options: Readonly<MultilineTextOptions<C>>,
  ) {}

  measure(ctx: Context<C>): Box {
    const { width, lineCount } = measureBlock(this, ctx);
    return { width, height: lineCount * this.options.lineHeight };
  }

  measureMinContent(ctx: Context<C>): Box {
    const { width, lineCount } = measureMinContent(this, ctx);
    return { width, height: lineCount * this.options.lineHeight };
  }

  draw(ctx: Context<C>, x: number, y: number): boolean {
    return paint(this, ctx, () => drawBlock(this, ctx, x, y));
  }

  hittest(
    _ctx: Context<C>,
    _test: { x: number; y: number; type: "click" | "auxclick" | "hover" },
  ): boolean {
    return false;
  }
}

/**
 * Draws a single line of text, clipped logically by measurement width.
 */
export class Text<C extends CanvasRenderingContext2D> implements Node<C> {
  /**
   * @param text Source text to measure and draw. Pass an `InlineSpan[]` for mixed inline styles.
   * @param options Text layout and drawing options.
   */
  constructor(
    readonly text: TextContent<C>,
    readonly options: Readonly<TextOptions<C>>,
  ) {}

  measure(ctx: Context<C>): Box {
    return {
      width: getSingleLineLayout(this, ctx).width,
      height: this.options.lineHeight,
    };
  }

  measureMinContent(ctx: Context<C>): Box {
    return {
      width: measureMinContent(this, ctx).width,
      height: this.options.lineHeight,
    };
  }

  draw(ctx: Context<C>, x: number, y: number): boolean {
    return paint(this, ctx, () =>
      drawLine(ctx, getSingleLineLayout(this, ctx), this.options, x, y),
    );
  }

  hittest(
    _ctx: Context<C>,
    _test: { x: number; y: number; type: "click" | "auxclick" | "hover" },
  ): boolean {
    return false;
  }
}

export type TextContent<
  C extends CanvasRenderingContext2D = CanvasRenderingContext2D,
> = string | readonly Readonly<InlineSpan<C>>[];
export function text<
  C extends CanvasRenderingContext2D = CanvasRenderingContext2D,
>(content: TextContent<C>, options: Readonly<TextOptions<C>>): Node<C> {
  return new Text(content, options);
}
export function paragraph<
  C extends CanvasRenderingContext2D = CanvasRenderingContext2D,
>(
  content: TextContent<C>,
  options: Readonly<MultilineTextOptions<C>>,
): Node<C> {
  return new MultilineText(content, options);
}
