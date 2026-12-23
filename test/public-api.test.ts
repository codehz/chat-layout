import { describe, expect, test } from "bun:test";

import type {
  Box,
  BoxOptions,
  ComponentOptions,
  ComponentScope,
  ComponentState,
  Context,
  CrossAxisAlignment,
  DynValue,
  FlexItemOptions,
  HitTest,
  InlineSpan,
  InsertOptions,
  Insets,
  LayoutConstraints,
  ListAnchorMode,
  ListConfig,
  ListFrame,
  ListKey,
  ListLayoutOptions,
  ListOptions,
  ListPadding,
  ListUnderflowAlign,
  ListView,
  MainAxisAlignment,
  MainAxisSize,
  Motion,
  MultilineTextOptions,
  Node,
  NodeSpec,
  PhysicalTextAlign,
  PlaceOptions,
  ScrollOptions,
  ScrollTarget,
  ShrinkWrapOptions,
  StackOptions,
  Surface,
  SurfaceOptions,
  TextAlign,
  TextContent,
  TextEllipsisPosition,
  TextJustifyMode,
  TextJustifyOptions,
  TextOptions,
  TextOverflowMode,
  TextOverflowWrapMode,
  TextStyleOptions,
  TextWhiteSpaceMode,
  TextWordBreakMode,
} from "@src";
import * as api from "@src";
import { createTextGraphics } from "@test/helpers/graphics";

type C = CanvasRenderingContext2D;

const flexItemOptionsTypecheck: FlexItemOptions = {
  grow: 1,
  shrink: 0,
  alignSelf: "auto",
};

const nodeSpecTypecheck: NodeSpec<C> = {
  measure() {
    return { width: 10, height: 10 };
  },
  minContent() {
    return { width: 5, height: 10 };
  },
  paint() {
    return false;
  },
  hit() {
    return true;
  },
};

const boxOptionsTypecheck: BoxOptions<C> = {
  padding: { top: 4, bottom: 4, left: 6, right: 6 },
  fill: (graphics: C) => graphics.fillStyle as string,
  radius: 4,
  onHit: () => true,
};

const insetsTypecheck: Insets = { top: 1, bottom: 2 };
const placeOptionsTypecheck: PlaceOptions = { align: "end", expand: false };
const shrinkWrapOptionsTypecheck: ShrinkWrapOptions = {
  tolerance: 1,
  preferredMinWidth: 20,
};
const stackOptionsTypecheck: StackOptions = {
  gap: 4,
  alignItems: "center",
  reverse: true,
};

const overflowModeTypecheck: TextOverflowMode = "ellipsis";
const overflowWrapModeTypecheck: TextOverflowWrapMode = "anywhere";
const ellipsisPositionTypecheck: TextEllipsisPosition = "middle";
const whiteSpaceModeTypecheck: TextWhiteSpaceMode = "pre-wrap";
const wordBreakModeTypecheck: TextWordBreakMode = "keep-all";
const textAlignTypecheck: TextAlign = "center";
const physicalTextAlignTypecheck: PhysicalTextAlign = "right";
const mainAxisAlignmentTypecheck: MainAxisAlignment = "space-between";
const mainAxisSizeTypecheck: MainAxisSize = "fit-content";
const crossAxisAlignmentTypecheck: CrossAxisAlignment = "stretch";
const listAnchorModeTypecheck: ListAnchorMode = "bottom";
const listUnderflowAlignTypecheck: ListUnderflowAlign = "top";
const listPaddingTypecheck: ListPadding = { top: 4, bottom: 8 };
const listLayoutOptionsTypecheck: ListLayoutOptions = {
  anchorMode: listAnchorModeTypecheck,
  underflowAlign: listUnderflowAlignTypecheck,
  padding: listPaddingTypecheck,
};

const textOptionsTypecheck: TextOptions<C> = {
  lineHeight: 20,
  font: "16px sans-serif",
  color: "#000",
  overflow: overflowModeTypecheck,
  overflowWrap: overflowWrapModeTypecheck,
  whiteSpace: whiteSpaceModeTypecheck,
  ellipsisPosition: ellipsisPositionTypecheck,
};

const textStyleOptionsTypecheck: TextStyleOptions<C> = {
  lineHeight: 20,
  font: "16px sans-serif",
  color: "#000",
  wordBreak: wordBreakModeTypecheck,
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

const keyTypecheck: ListKey = "row";
const motionTypecheck: Motion = { duration: 100 };
const insertOptionsTypecheck: InsertOptions = { duration: 100, follow: true };
const scrollOptionsTypecheck: ScrollOptions = {
  duration: 180,
  onComplete: () => undefined,
};
const scrollTargetTypecheck: ScrollTarget<number> = {
  key: 1,
  block: "center",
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

const richTextSpans = [
  { text: "alpha ", color: "#111" },
  { text: "bold", font: "700 16px sans-serif", extraWidth: 4 },
  { text: "[atomic]", break: "never", color: "#06c" },
] as const;

const readonlyContentTypecheck: TextContent<C> = richTextSpans;
const richTextNodeTypecheck = api.text(richTextSpans, {
  lineHeight: 20,
  font: "16px sans-serif",
  color: "#000",
});
const richMultilineTextNodeTypecheck = api.paragraph(richTextSpans, {
  lineHeight: 20,
  font: "16px sans-serif",
  color: "#000",
  justify: true,
});
const inferredCNodeTypecheck = api.column([
  api.box(
    api.paragraph("hello", {
      lineHeight: 20,
      font: "16px sans-serif",
      color: "#000",
      align: "start",
    }),
    { padding: 4 },
  ),
]);

function contextMethodsTypecheck(ctx: Context<C>, node: Node<C>) {
  const graphics: C = ctx.graphics;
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
  // @ts-expect-error Context graphics is read-only
  ctx.graphics = graphics;
  void measured;
  void minContent;
  void drew;
  void hit;
}

function typedListTypecheck(graphics: C) {
  const items: { id: number; label: string }[] = [
    { id: 1, label: "one" },
    { id: 2, label: "two" },
  ];
  const list = api.createList(graphics, {
    items,
    key: (item) => item.id,
    renderItem: (item) => {
      const id: number = item.id;
      const label: string = item.label;
      return api.text(label, {
        lineHeight: 20,
        font: "16px sans-serif",
        color: "#000",
      });
    },
  });
  const found: { id: number; label: string } | undefined = list.get(1);
  const at: { id: number; label: string } | undefined = list.at(0);
  const index: number = list.indexOfKey(1);
  const length: number = list.length;
  list.append([{ id: 3, label: "three" }], { duration: 100, follow: true });
  list.prepend([{ id: 0, label: "zero" }], { duration: 0 });
  const updated: boolean = list.update(
    1,
    { id: 1, label: "One" },
    { duration: 100 },
  );
  const removed: boolean = list.remove(1, { duration: 100 });
  list.replace([{ id: 4, label: "four" }], { preserveScroll: true });
  list.scrollBy(10);
  const scrolled: boolean = list.scrollTo(
    { key: 1, block: "center" },
    { duration: 100, onComplete: () => undefined },
  );
  list.scrollTo({ index: 0 }, { duration: 0 });
  list.scrollTo({ edge: "bottom" });
  list.configure({
    padding: { top: 4 },
    renderItem: (item) => api.fixed(item.id, 10),
  });
  const frame: ListFrame = list.render();
  const hit: boolean = list.hitTest({ x: 0, y: 0, type: "click" });
  const view: ListView<{ id: number; label: string }, number, C> = list;
  const config: ListConfig<{ id: number; label: string }, C> = {
    anchorMode: "top",
    padding: { bottom: 4 },
    renderItem: (item) => api.fixed(item.id, 10),
  };
  const options: ListOptions<{ id: number; label: string }, number, C> = {
    items,
    key: (item) => item.id,
    renderItem: (item) => api.fixed(item.id, 10),
    cacheSize: 64,
    requestRender: () => undefined,
  };
  // @ts-expect-error key type is inferred from the item key extractor
  list.get("1");
  // @ts-expect-error appended items must match the inferred item type
  list.append([{ id: "3", label: "three" }]);
  // @ts-expect-error key and index are mutually exclusive
  const badScrollTarget: ScrollTarget<number> = { key: 1, index: 0 };
  const badEdgeTarget: ScrollTarget<number> = {
    key: 1,
    // @ts-expect-error key and edge are mutually exclusive
    edge: "top",
  };
  // @ts-expect-error key and edge are mutually exclusive
  list.scrollTo({ edge: "top", key: 1 });
  // @ts-expect-error ListFrame is read-only
  frame.needsRender = true;
  // @ts-expect-error ListFrame is read-only
  frame.first = 0;
  // @ts-expect-error createList requires a key extractor
  api.createList(graphics, { items, renderItem: () => api.fixed(1, 1) });
  const badSingleLineOptions: TextOptions<C> = {
    lineHeight: 20,
    font: "16px sans-serif",
    color: "#000",
    // @ts-expect-error single-line text does not accept maxLines
    maxLines: 2,
  };
  const badSingleLineJustify: TextOptions<C> = {
    lineHeight: 20,
    font: "16px sans-serif",
    color: "#000",
    // @ts-expect-error single-line text does not accept justify
    justify: true,
  };
  const badParagraphOptions: MultilineTextOptions<C> = {
    lineHeight: 20,
    font: "16px sans-serif",
    color: "#000",
    // @ts-expect-error multiline text does not accept ellipsisPosition
    ellipsisPosition: "middle",
  };
  api.text("hi", {
    lineHeight: 20,
    font: "f",
    color: "#000",
    // @ts-expect-error single-line text does not accept maxLines
    maxLines: 2,
  });
  api.paragraph("hi", {
    lineHeight: 20,
    font: "f",
    color: "#000",
    // @ts-expect-error multiline text does not accept ellipsisPosition
    ellipsisPosition: "middle",
  });
  void found;
  void at;
  void index;
  void length;
  void updated;
  void removed;
  void scrolled;
  void hit;
  void view;
  void config;
  void options;
  void badScrollTarget;
  void badEdgeTarget;
  void badSingleLineOptions;
  void badSingleLineJustify;
  void badParagraphOptions;
}

type FillRecordingGraphics = Omit<C, "fill" | "rect" | "roundRect"> & {
  fill(): void;
  rect(x: number, y: number, width: number, height: number): void;
  roundRect(
    x: number,
    y: number,
    width: number,
    height: number,
    radius?: number,
  ): void;
};

function createInteractiveGraphics(
  width: number,
  height = 100,
): {
  graphics: C;
  fills: string[];
  roundRects: number[];
} {
  const fills: string[] = [];
  const roundRects: number[] = [];
  const graphics = createTextGraphics(
    width,
    height,
  ) as unknown as FillRecordingGraphics;
  graphics.fill = () => {
    fills.push(String(graphics.fillStyle));
  };
  graphics.rect = () => undefined;
  graphics.roundRect = (_x, _y, _width, _height, radius) => {
    if (radius != null) {
      roundRects.push(radius);
    }
  };
  return { graphics, fills, roundRects };
}

function setCanvasWidth(graphics: C, width: number): void {
  const canvas = graphics.canvas as unknown as { clientWidth: number };
  canvas.clientWidth = width;
}

function expectTypechecks(): void {
  void flexItemOptionsTypecheck;
  void nodeSpecTypecheck;
  void boxOptionsTypecheck;
  void insetsTypecheck;
  void placeOptionsTypecheck;
  void shrinkWrapOptionsTypecheck;
  void stackOptionsTypecheck;
  void overflowModeTypecheck;
  void overflowWrapModeTypecheck;
  void ellipsisPositionTypecheck;
  void whiteSpaceModeTypecheck;
  void wordBreakModeTypecheck;
  void textAlignTypecheck;
  void physicalTextAlignTypecheck;
  void mainAxisAlignmentTypecheck;
  void mainAxisSizeTypecheck;
  void crossAxisAlignmentTypecheck;
  void listAnchorModeTypecheck;
  void listUnderflowAlignTypecheck;
  void listPaddingTypecheck;
  void listLayoutOptionsTypecheck;
  void textOptionsTypecheck;
  void textStyleOptionsTypecheck;
  void multilineTextOptionsTypecheck;
  void justifyModeTypecheck;
  void justifyOptionsTypecheck;
  void keyTypecheck;
  void motionTypecheck;
  void insertOptionsTypecheck;
  void scrollOptionsTypecheck;
  void scrollTargetTypecheck;
  void nodeWithMinContentTypecheck;
  void readonlyContentTypecheck;
  void richTextNodeTypecheck;
  void richMultilineTextNodeTypecheck;
  void inferredCNodeTypecheck;
  const surface: Surface<C> = api.createSurface(createTextGraphics());
  const options: SurfaceOptions = { requestRender() {} };
  const state: ComponentState<number> = api.createComponentState(0);
  const config: ComponentOptions<number, C> = {
    state,
    build(scope: ComponentScope<number>) {
      return api.fixed(scope.value, scope.sample);
    },
  };
  api
    .createSurface(createTextGraphics(), options)
    .render(api.component(config));
  api.component({
    state,
    build(scope) {
      scope.value.toFixed();
      // @ts-expect-error Only numbers may be written.
      scope.set("0");
      return api.custom(nodeSpecTypecheck);
    },
  });
  void surface;
  void contextMethodsTypecheck;
  void typedListTypecheck;
}

void expectTypechecks;

describe("root exports", () => {
  test("exposes only the new runtime API and keeps internals hidden", () => {
    const runtimeExports = [
      "box",
      "column",
      "component",
      "createComponentState",
      "createList",
      "createSurface",
      "custom",
      "fixed",
      "flexItem",
      "paragraph",
      "place",
      "row",
      "shrinkWrap",
      "text",
    ] as const;
    for (const name of runtimeExports) {
      expect(typeof api[name]).toBe("function");
    }

    const hiddenExports = [
      "ComponentRuntime",
      "ComponentNode",
      "getNow",
      "readComponentState",
      "invalidateNodePath",
      "BaseRenderer",
      "DebugRenderer",
      "ListRenderer",
      "ListState",
      "VirtualizedRenderer",
      "memoRenderItem",
      "memoRenderItemBy",
      "Group",
      "Wrapper",
      "Fixed",
      "PaddingBox",
      "Flex",
      "FlexItem",
      "Place",
      "ShrinkWrap",
      "Text",
      "MultilineText",
      "initRenderFeedback",
      "registerNodeParent",
      "unregisterNodeParent",
      "getNodeParent",
      "getNodeRevision",
      "forEachNodeAncestor",
    ];
    for (const name of hiddenExports) {
      expect(name in api).toBe(false);
    }
  });

  test("carries over the stable supporting types", () => {
    const spans: readonly Readonly<InlineSpan<C>>[] = richTextSpans;
    const node: Node<C> = richTextNodeTypecheck;
    const typecheck: TextContent<C> = spans;
    expect(node).toBeDefined();
    expect(typecheck).toBe(spans);
  });
});

describe("box", () => {
  test("measures padding and consumes hits only inside its padded bounds", () => {
    const { graphics } = createInteractiveGraphics(100);
    const hits: Array<{ x: number; y: number }> = [];
    const node = api.box(api.fixed(20, 10), {
      padding: 4,
      fill: "#fff",
      radius: 3,
      onHit: (test) => {
        hits.push({ x: test.x, y: test.y });
        return true;
      },
    });
    const surface = api.createSurface(graphics);

    expect(surface.measure(node)).toEqual({ width: 28, height: 18 });
    expect(surface.hitTest(node, { x: 1, y: 1, type: "click" })).toBe(true);
    expect(surface.hitTest(node, { x: 28, y: 1, type: "click" })).toBe(false);
    expect(hits).toEqual([{ x: 1, y: 1 }]);
  });

  test("draws the current dynamic fill without measuring again", () => {
    const { graphics, fills, roundRects } = createInteractiveGraphics(100);
    let fill = "#f00";
    let childMeasures = 0;
    const child = api.custom({
      measure() {
        childMeasures += 1;
        return { width: 20, height: 10 };
      },
    });
    const node = api.box(child, {
      padding: 4,
      fill: () => fill,
      radius: 3,
    });
    const surface = api.createSurface(graphics);

    expect(surface.measure(node)).toEqual({ width: 28, height: 18 });
    expect(roundRects).toEqual([]);

    surface.render(node);
    surface.render(node);
    expect(fills).toEqual(["#f00", "#f00"]);
    expect(roundRects).toEqual([3, 3]);
    expect(childMeasures).toBe(1);

    fill = "#0f0";
    surface.render(node);
    expect(fills).toEqual(["#f00", "#f00", "#0f0"]);
    expect(roundRects).toEqual([3, 3, 3]);
    expect(childMeasures).toBe(1);
  });
});

describe("custom", () => {
  test("recomputes ancestors after a child invalidates", () => {
    let childWidth = 10;
    let childMeasures = 0;
    let parentMeasures = 0;
    const child = api.custom({
      measure() {
        childMeasures += 1;
        return { width: childWidth, height: 10 };
      },
    });
    const parent = api.custom({
      children: [child],
      measure(ctx) {
        parentMeasures += 1;
        const box = ctx.measureNode(child, ctx.constraints);
        return { width: box.width + 20, height: box.height };
      },
    });
    const surface = api.createSurface(createTextGraphics(100, 100));

    expect(surface.measure(parent)).toEqual({ width: 30, height: 10 });
    childWidth = 50;
    surface.invalidate(child);
    expect(surface.measure(parent)).toEqual({ width: 70, height: 10 });
    expect(childMeasures).toBe(2);
    expect(parentMeasures).toBe(2);
  });

  test("restores constraints after nested errors and propagates them", () => {
    const seen: Array<LayoutConstraints | undefined> = [];
    const throwing = api.custom({
      measure(ctx) {
        seen.push(ctx.constraints == null ? undefined : { ...ctx.constraints });
        throw new Error("custom measure failed");
      },
    });
    const parent = api.custom({
      children: [throwing],
      measure(ctx) {
        seen.push(ctx.constraints == null ? undefined : { ...ctx.constraints });
        let caught: string | undefined;
        try {
          ctx.measureNode(throwing, { maxWidth: 20 });
        } catch (error) {
          caught = (error as Error).message;
        }
        seen.push(ctx.constraints == null ? undefined : { ...ctx.constraints });
        return {
          width: caught === "custom measure failed" ? 10 : 0,
          height: 10,
        };
      },
    });
    const surface = api.createSurface(createTextGraphics(100, 100));

    expect(surface.measure(parent, { maxWidth: 80 })).toEqual({
      width: 10,
      height: 10,
    });
    expect(seen).toEqual([
      { maxWidth: 80 },
      { maxWidth: 20 },
      { maxWidth: 80 },
    ]);

    const failing = api.custom({
      measure() {
        throw new Error("root custom failed");
      },
    });
    expect(() => surface.measure(failing, { maxWidth: 80 })).toThrow(
      "root custom failed",
    );
  });

  test("paint receives the size for the current width", () => {
    const sizes: Box[] = [];
    const node = api.custom({
      measure(ctx) {
        return {
          width: Math.min(120, ctx.constraints?.maxWidth ?? 80),
          height: 12,
        };
      },
      paint(_ctx, _x, _y, size) {
        sizes.push({ width: size.width, height: size.height });
      },
    });
    const graphics = createTextGraphics(100, 100);
    const surface = api.createSurface(graphics);

    surface.render(node);
    setCanvasWidth(graphics, 60);
    surface.render(node);

    expect(sizes).toEqual([
      { width: 100, height: 12 },
      { width: 60, height: 12 },
    ]);
  });
});
