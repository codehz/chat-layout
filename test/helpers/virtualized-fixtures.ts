import type {
  ListAnchorMode,
  ListPadding,
  ListUnderflowAlign,
} from "@src/renderer";
import type { ListKey } from "@src/renderer/list-state";
import {
  ListController,
  type ListOptions,
} from "@src/renderer/virtualized/list";
import type { Box, Context, HitTest, Node } from "@src/types";

import { createGraphics, mockPerformanceNow } from "./graphics";
export {
  createFeedback,
  expectFiniteFeedback,
  expectNaNFeedback,
} from "./renderer-fixtures";

type C = CanvasRenderingContext2D;

export type VirtualizedProbeItem = {
  key?: string;
  id: string;
  height: number;
  innerAlpha?: number;
  hit?: boolean;
};

export type HeightItem = {
  key: number;
  height: number;
};

export type DrawProbe = {
  id: string;
  alpha: number;
  y: number;
};

let nextHeightKey = 0;

export function createHeightItem(height: number): HeightItem {
  return { key: nextHeightKey++, height };
}

export function createHeightItems(heights: readonly number[]): HeightItem[] {
  return heights.map((height) => createHeightItem(height));
}

export function createListRenderer<T extends {}, K extends ListKey>(
  viewportHeight: number,
  options: ListOptions<T, K, C>,
): ListController<T, K, C> {
  return new ListController(createGraphics(viewportHeight), options);
}

export function readDrawY(draws: DrawProbe[], id: string): number | undefined {
  return draws.find((draw) => draw.id === id)?.y;
}

export function createTrackedItemNode(
  item: VirtualizedProbeItem,
  draws: DrawProbe[],
  hits: string[],
): Node<C> {
  return {
    measure(_ctx: Context<C>): Box {
      return { width: 320, height: item.height };
    },
    draw(ctx: Context<C>, _x: number, y: number): boolean {
      ctx.with((graphics) => {
        graphics.globalAlpha *= item.innerAlpha ?? 1;
        draws.push({
          id: item.id,
          alpha: graphics.globalAlpha,
          y,
        });
      });
      return false;
    },
    hittest(_ctx: Context<C>, _test: HitTest): boolean {
      hits.push(item.id);
      return item.hit ?? true;
    },
  };
}

export function createTrackedRenderer<T extends VirtualizedProbeItem>(
  anchorMode: ListAnchorMode,
  items: readonly T[],
  draws: DrawProbe[],
  hits: string[] = [],
  viewportHeight = 120,
  underflowAlign: ListUnderflowAlign = "top",
  padding?: ListPadding,
) {
  const list = createListRenderer<T, string>(viewportHeight, {
    anchorMode,
    underflowAlign,
    padding,
    items,
    key: (item) => item.key ?? item.id,
    renderItem: (item) => createTrackedItemNode(item, draws, hits),
  });
  return {
    list,
    model: list.model,
    renderer: list.renderer,
  };
}

export function createTopTrackedRenderer<T extends VirtualizedProbeItem>(
  items: readonly T[],
  draws: DrawProbe[],
  hits: string[] = [],
  viewportHeight = 120,
  underflowAlign: ListUnderflowAlign = "top",
  padding?: ListPadding,
) {
  return createTrackedRenderer(
    "top",
    items,
    draws,
    hits,
    viewportHeight,
    underflowAlign,
    padding,
  );
}

export function createBottomTrackedRenderer<T extends VirtualizedProbeItem>(
  items: readonly T[],
  draws: DrawProbe[],
  hits: string[] = [],
  viewportHeight = 120,
  underflowAlign: ListUnderflowAlign = "top",
  padding?: ListPadding,
) {
  return createTrackedRenderer(
    "bottom",
    items,
    draws,
    hits,
    viewportHeight,
    underflowAlign,
    padding,
  );
}

export function withMockedNow<T>(now: { current: number }, run: () => T): T {
  const restoreNow = mockPerformanceNow(now);
  try {
    return run();
  } finally {
    restoreNow();
  }
}
