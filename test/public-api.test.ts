import { describe, expect, test } from "bun:test";

import type {
  Box,
  Context,
  DeleteListItemAnimationOptions,
  FlexItemOptions,
  InsertListItemsAnimationOptions,
  MultilineTextOptions,
  Node,
  PushListItemsAnimationOptions,
  ScrollToOptions,
  TextEllipsisPosition,
  TextJustifyMode,
  TextJustifyOptions,
  TextOptions,
  TextOverflowMode,
  TextOverflowWrapMode,
  TextWhiteSpaceMode,
  UnshiftListItemsAnimationOptions,
  UpdateListItemAnimationOptions,
} from "@src";
import * as api from "@src";

type C = CanvasRenderingContext2D;

const flexItemOptionsTypecheck: FlexItemOptions = {
  grow: 1,
  shrink: 0,
  alignSelf: "auto",
};

const nodeWithMinContentTypecheck: Node<C> = {
  measure() {
    return { width: 10, height: 10 };
  },
  measureMinContent(_ctx: Context<C>) {
    return { width: 5, height: 10 };
  },
  draw() {
    return false;
  },
  hittest() {
    return false;
  },
};

const overflowModeTypecheck: TextOverflowMode = "ellipsis";
const overflowWrapModeTypecheck: TextOverflowWrapMode = "anywhere";
const ellipsisPositionTypecheck: TextEllipsisPosition = "middle";
const whiteSpaceModeTypecheck: TextWhiteSpaceMode = "pre-wrap";

const textOptionsTypecheck: TextOptions<C> = {
  lineHeight: 20,
  font: "16px sans-serif",
  color: "#000",
  overflow: overflowModeTypecheck,
  overflowWrap: overflowWrapModeTypecheck,
  whiteSpace: whiteSpaceModeTypecheck,
  ellipsisPosition: ellipsisPositionTypecheck,
};

const multilineTextOptionsTypecheck: MultilineTextOptions<C> = {
  lineHeight: 20,
  font: "16px sans-serif",
  color: "#000",
  align: "start",
  overflow: overflowModeTypecheck,
  overflowWrap: overflowWrapModeTypecheck,
  whiteSpace: whiteSpaceModeTypecheck,
  maxLines: 2,
  justify: true,
  justifyLastLine: false,
  justifyGapThreshold: 2.0,
};

const justifyModeTypecheck: TextJustifyMode = "inter-word";
const justifyOptionsTypecheck: TextJustifyOptions = {
  justify: "inter-character",
  justifyLastLine: true,
  justifyGapThreshold: 1.5,
};

const updateAnimationOptionsTypecheck: UpdateListItemAnimationOptions = {
  duration: 180,
};
const deleteAnimationOptionsTypecheck: DeleteListItemAnimationOptions = {
  duration: 180,
};
const insertAnimationOptionsTypecheck: InsertListItemsAnimationOptions = {
  duration: 180,
};
const unshiftAnimationOptionsTypecheck: UnshiftListItemsAnimationOptions = {
  duration: 180,
};
const invalidPushAnimationOptionsTypecheck:
  PushListItemsAnimationOptions | undefined =
  // @ts-expect-error fade was removed from insert animations
  { duration: 180, fade: false };
const scrollToOptionsTypecheck: ScrollToOptions = {
  animated: false,
  block: "center",
  duration: 180,
  onComplete: () => undefined,
};

const richTextSpans = [
  { text: "alpha ", color: "#111" },
  { text: "bold", font: "700 16px sans-serif", extraWidth: 4 },
  { text: "[atomic]", break: "never", color: "#06c" },
] as const;

const richTextNodeTypecheck = new api.Text<C>(richTextSpans, {
  lineHeight: 20,
  font: "16px sans-serif",
  color: "#000",
});

const richMultilineTextNodeTypecheck = new api.MultilineText<C>(richTextSpans, {
  lineHeight: 20,
  font: "16px sans-serif",
  color: "#000",
  justify: true,
});

function contextMethodsTypecheck(ctx: Context<C>, node: Node<C>) {
  const measured: Box = ctx.measureNode(node, { maxWidth: 100 });
  const minContent: Box = ctx.measureMinContentNode(node, ctx.constraints);
  const drew: boolean = ctx.drawNode(node, 0, 0, { maxWidth: 100 });
  const hit: boolean = ctx.hittestNode(
    node,
    { x: 0, y: 0, type: "click" },
    ctx.constraints,
  );
  // @ts-expect-error Context constraints cannot be reassigned
  ctx.constraints = { maxWidth: 100 };
  // @ts-expect-error Context constraints are read-only
  ctx.constraints!.maxWidth = 100;
  void measured;
  void minContent;
  void drew;
  void hit;
}

function listRendererOptionsTypecheck(list: api.ListState<{ id: number }>) {
  const options: api.ListRendererOptions<C, { id: number }> = {
    list,
    anchorMode: "top",
    itemCacheSize: 128,
    renderItem: () => new api.Fixed(10, 10),
  };
  void options;
}

function listStateTypecheck() {
  const items = [1, 2, 3] as const;
  const list = new api.ListState<number>(items);
  const length: number = list.length;
  const itemAt: number | undefined = list.at(0);
  const index: number = list.indexOf(2);
  const iterator: IterableIterator<number> = list[Symbol.iterator]();
  list.replaceAll(items);
  list.pushAll(items);
  list.unshiftAll(items);
  list.reset(items);
  // @ts-expect-error ListState items are read through the list API
  list.items;
  // @ts-expect-error ListState items cannot be assigned directly
  list.items = [1];
  void length;
  void itemAt;
  void index;
  void iterator;
}

void flexItemOptionsTypecheck;
void nodeWithMinContentTypecheck;
void overflowModeTypecheck;
void overflowWrapModeTypecheck;
void ellipsisPositionTypecheck;
void whiteSpaceModeTypecheck;
void textOptionsTypecheck;
void multilineTextOptionsTypecheck;
void justifyModeTypecheck;
void justifyOptionsTypecheck;
void updateAnimationOptionsTypecheck;
void deleteAnimationOptionsTypecheck;
void insertAnimationOptionsTypecheck;
void unshiftAnimationOptionsTypecheck;
void invalidPushAnimationOptionsTypecheck;
void scrollToOptionsTypecheck;
void richTextNodeTypecheck;
void richMultilineTextNodeTypecheck;
void contextMethodsTypecheck;
void listRendererOptionsTypecheck;
void listStateTypecheck;

describe("root exports", () => {
  test("stable public API stays available while internal registry stays hidden", () => {
    expect(api.BaseRenderer).toBeDefined();
    expect(api.DebugRenderer).toBeDefined();
    expect(api.ListRenderer).toBeDefined();
    expect(api.ListState).toBeDefined();
    expect(api.memoRenderItem).toBeDefined();
    const bounded = api.memoRenderItem(
      (item: { size: number }) => new api.Fixed(item.size, item.size),
      { maxEntries: 0 },
    );
    const item = { size: 10 };
    expect(bounded(item)).not.toBe(bounded(item));
    expect(api.memoRenderItemBy).toBeDefined();
    expect(api.Wrapper).toBeDefined();
    expect(api.PaddingBox).toBeDefined();
    expect(api.Place).toBeDefined();
    expect(api.FlexItem).toBeDefined();
    expect(api.Flex).toBeDefined();
    expect(api.Text).toBeDefined();
    expect(api.MultilineText).toBeDefined();
    expect(api.Fixed).toBeDefined();

    expect("registerNodeParent" in api).toBe(false);
    expect("unregisterNodeParent" in api).toBe(false);
    expect("getNodeParent" in api).toBe(false);
    expect("getNodeRevision" in api).toBe(false);
    expect("forEachNodeAncestor" in api).toBe(false);
  });
});
