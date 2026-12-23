import { describe, expect, test } from "bun:test";

import type { Box, Context, HitTest, RenderFeedback } from "@src/types";
import { mockPerformanceNow } from "@test/helpers/graphics";
import {
  createFeedback,
  createNode,
  expectedAnchor,
  readAnchor,
} from "@test/helpers/renderer-fixtures";
import {
  createHeightItems,
  createListRenderer as createRenderer,
  createTrackedItemNode,
  type DrawProbe,
} from "@test/helpers/virtualized-fixtures";

type C = CanvasRenderingContext2D;

function createHeightRenderer(
  viewportHeight: number,
  anchorMode: "top" | "bottom",
  items: readonly number[],
  padding?: { top?: number; bottom?: number },
) {
  return createRenderer(viewportHeight, {
    anchorMode,
    padding,
    items: createHeightItems(items),
    key: (item) => item.key,
    renderItem: (item) => createNode(item.height),
  });
}

function smoothstep(value: number): number {
  return value * value * (3 - 2 * value);
}

function pixelAtAnchor(heights: number[], anchor: number): number {
  const clampedAnchor = Math.min(Math.max(anchor, 0), heights.length);
  let remaining = clampedAnchor;
  let pixel = 0;

  for (const height of heights) {
    if (remaining <= 0) {
      break;
    }
    const portion = Math.min(remaining, 1);
    if (height > 0 && portion > 0) {
      pixel += portion * height;
    }
    remaining -= portion;
  }

  return pixel;
}

function expectedPixelAtTime(
  start: number,
  target: number,
  time: number,
  duration: number,
): number {
  const progress = Math.min(Math.max(time / duration, 0), 1);
  const eased = progress >= 1 ? 1 : smoothstep(progress);
  return start + (target - start) * eased;
}

describe("scrollTo", () => {
  for (const interrupt of [false, true]) {
    test(`far key jump uses the padded viewport (interrupt: ${interrupt})`, () => {
      const now = { current: 0 };
      const restore = mockPerformanceNow(now);
      try {
        const built = new Set<number>();
        const hits: string[] = [];
        const draws: DrawProbe[] = [];
        const list = createRenderer(140, {
          anchorMode: "top",
          padding: { top: 20, bottom: 20 },
          items: Array.from({ length: 10_000 }, (_, i) => ({
            id: String(i),
            height: 20,
          })),
          key: (item) => item.id,
          renderItem: (item) => {
            built.add(Number(item.id));
            return createTrackedItemNode(item, draws, hits);
          },
        });
        const checkWindow = () => {
          expect(built.size).toBeLessThan(100);
          expect([...built].some((i) => i >= 100 && i < 4900)).toBe(false);
        };
        list.render();
        let completed = 0;
        list.scrollTo(
          { key: "5000", block: "start" },
          { duration: 200, onComplete: () => completed++ },
        );
        checkWindow();
        const starts = interrupt
          ? [0, 3.125, 4990, 4990.25, 4990.25]
          : [0, 3.125, 4990, 4996.875, 5000];
        for (const [i, start] of starts.entries()) {
          now.current = i * 50;
          draws.length = 0;
          const frame = list.render();
          expect(frame.start).toBeCloseTo(start);
          expect(frame.first).toBeDefined();
          expect(draws.length).toBeGreaterThan(0);
          checkWindow();
          if (now.current === 100) {
            expect(list.hitTest({ x: 10, y: 25, type: "click" })).toBe(true);
            expect(hits).toEqual(["4990"]);
            if (interrupt) list.scrollBy(-5);
          }
          if (now.current === 200) expect(frame.needsRender).toBe(false);
          expect(completed).toBe(!interrupt && now.current === 200 ? 1 : 0);
        }
      } finally {
        restore();
      }
    });
  }

  test("reverse far jump lands at the immediate variable-height center", () => {
    const now = { current: 0 };
    const restore = mockPerformanceNow(now);
    try {
      const heights = Array.from({ length: 500 }, () => [
        20, 35, 55, 30,
      ]).flat();
      const list = createHeightRenderer(100, "bottom", heights);
      const direct = createHeightRenderer(100, "bottom", heights);
      const target = { index: 100, block: "center" } as const;
      direct.scrollTo(target, { duration: 0 });
      direct.render();
      list.render();
      list.scrollTo(target, { duration: 200 });
      let previous = heights.length;
      for (const time of [0, 99, 100, 200]) {
        now.current = time;
        const start = list.render().start!;
        expect(start).toBeLessThanOrEqual(previous);
        if (time === 99)
          expect(start).toBeGreaterThanOrEqual(heights.length - 100);
        if (time === 100) {
          expect(start).toBeGreaterThanOrEqual(80);
          expect(start).toBeLessThanOrEqual(120);
        }
        previous = start;
      }
      expect(list.model.position).toBe(direct.model.position);
      expect(list.model.offset).toBeCloseTo(direct.model.offset);
    } finally {
      restore();
    }
  });

  test("ListController exposes explicit seed, replace, and relative scroll helpers", () => {
    const list = createHeightRenderer(100, "top", [1, 2, 3]);

    expect([...list].map((item) => item.height)).toEqual([1, 2, 3]);
    expect(list.model.position).toBeUndefined();
    expect(list.model.offset).toBe(0);

    list.model.writeScroll({ position: 4.9, offset: 12 }, "internal");
    expect(list.model.position).toBe(4);
    expect(list.model.offset).toBe(12);

    list.scrollBy(-5);
    expect(list.model.position).toBe(4);
    expect(list.model.offset).toBe(7);

    list.replace(createHeightItems([9, 10]));
    expect([...list].map((item) => item.height)).toEqual([9, 10]);
    expect(list.model.position).toBeUndefined();
    expect(list.model.offset).toBe(0);
  });

  test("ListRenderer top-anchor jumpTo without animation matches direct positioning", () => {
    const heights = [40, 50, 60, 70, 80];
    const jumpedList = createHeightRenderer(100, "top", heights);
    jumpedList.scrollTo({ index: 3 }, { duration: 0 });
    const jumpedFeedback = createFeedback();
    jumpedList.renderer.render(jumpedFeedback);

    const manualList = createHeightRenderer(100, "top", heights);
    manualList.model.writeScroll({ position: 3, offset: 0 }, "internal");
    const manualFeedback = createFeedback();
    manualList.renderer.render(manualFeedback);

    expect(jumpedList.model.position).toBe(manualList.model.position);
    expect(jumpedList.model.offset).toBeCloseTo(manualList.model.offset);
    expect(jumpedFeedback).toEqual(manualFeedback);
  });

  test("ListRenderer bottom-anchor jumpTo without animation matches direct positioning", () => {
    const heights = [40, 50, 60, 70, 80];
    const jumpedList = createHeightRenderer(100, "bottom", heights);
    jumpedList.scrollTo({ index: 1 }, { duration: 0 });
    const jumpedFeedback = createFeedback();
    jumpedList.renderer.render(jumpedFeedback);

    const manualList = createHeightRenderer(100, "bottom", heights);
    manualList.model.writeScroll({ position: 1, offset: 0 }, "internal");
    const manualFeedback = createFeedback();
    manualList.renderer.render(manualFeedback);

    expect(jumpedList.model.position).toBe(manualList.model.position);
    expect(jumpedList.model.offset).toBe(manualList.model.offset);
    expect(jumpedFeedback).toEqual(manualFeedback);
  });

  test("jumpTo clamps indices and ignores empty lists", () => {
    const emptyTimelineList = createHeightRenderer(100, "top", []);
    expect(emptyTimelineList.scrollTo({ index: 10 }, { duration: 0 })).toBe(
      false,
    );
    expect(emptyTimelineList.renderer.render()).toBe(false);

    const timelineList = createHeightRenderer(100, "top", [20, 20, 20]);
    timelineList.scrollTo({ index: -10 }, { duration: 0 });
    timelineList.renderer.render();
    expect(timelineList.model.position).toBe(0);

    const chatList = createHeightRenderer(100, "bottom", [20, 20, 20]);
    chatList.scrollTo({ index: 99 }, { duration: 0 });
    chatList.renderer.render();
    expect(chatList.model.position).toBe(2);
  });

  test("top-anchor block start matches the default jump target", () => {
    const heights = [40, 50, 60, 70];
    const viewportHeight = 100;
    const defaultList = createHeightRenderer(viewportHeight, "top", heights);
    const explicitList = createHeightRenderer(viewportHeight, "top", heights);

    defaultList.scrollTo({ index: 2 }, { duration: 0 });
    explicitList.scrollTo({ index: 2, block: "start" }, { duration: 0 });
    defaultList.renderer.render();
    explicitList.renderer.render();

    expect(readAnchor(defaultList.model, heights, "top")).toBeCloseTo(
      readAnchor(explicitList.model, heights, "top"),
    );
  });

  test("bottom-anchor block end matches the default jump target", () => {
    const heights = [40, 50, 60, 70];
    const viewportHeight = 100;
    const defaultList = createHeightRenderer(viewportHeight, "bottom", heights);
    const explicitList = createHeightRenderer(
      viewportHeight,
      "bottom",
      heights,
    );

    defaultList.scrollTo({ index: 1 }, { duration: 0 });
    explicitList.scrollTo({ index: 1, block: "end" }, { duration: 0 });
    defaultList.renderer.render();
    explicitList.renderer.render();

    expect(readAnchor(defaultList.model, heights, "bottom")).toBeCloseTo(
      readAnchor(explicitList.model, heights, "bottom"),
    );
  });

  test("top-anchor block center aligns the item center to the viewport center", () => {
    const heights = [30, 40, 120, 50];
    const viewportHeight = 100;
    const list = createHeightRenderer(viewportHeight, "top", heights);

    list.scrollTo({ index: 2, block: "center" }, { duration: 0 });
    list.renderer.render();

    expect(readAnchor(list.model, heights, "top")).toBeCloseTo(
      expectedAnchor(heights, viewportHeight, 2, "center", "top"),
    );
  });

  test("bottom-anchor block center aligns the item center to the viewport center", () => {
    const heights = [30, 120, 40, 50];
    const viewportHeight = 100;
    const list = createHeightRenderer(viewportHeight, "bottom", heights);

    list.scrollTo({ index: 1, block: "center" }, { duration: 0 });
    list.renderer.render();

    expect(readAnchor(list.model, heights, "bottom")).toBeCloseTo(
      expectedAnchor(heights, viewportHeight, 1, "center", "bottom"),
    );
  });

  test("top-anchor block end aligns the item bottom to the viewport bottom", () => {
    const heights = [40, 60, 80, 50];
    const viewportHeight = 100;
    const list = createHeightRenderer(viewportHeight, "top", heights);

    list.scrollTo({ index: 2, block: "end" }, { duration: 0 });
    list.renderer.render();

    expect(readAnchor(list.model, heights, "top")).toBeCloseTo(
      expectedAnchor(heights, viewportHeight, 2, "end", "top"),
    );
  });

  test("bottom-anchor block start aligns the item top to the viewport top", () => {
    const heights = [40, 60, 80, 50];
    const viewportHeight = 100;
    const list = createHeightRenderer(viewportHeight, "bottom", heights);

    list.scrollTo({ index: 1, block: "start" }, { duration: 0 });
    list.renderer.render();

    expect(readAnchor(list.model, heights, "bottom")).toBeCloseTo(
      expectedAnchor(heights, viewportHeight, 1, "start", "bottom"),
    );
  });

  test("block center on an oversized item keeps the target centered", () => {
    const heights = [40, 180, 40];
    const viewportHeight = 100;

    const timelineList = createHeightRenderer(viewportHeight, "top", heights);
    timelineList.scrollTo({ index: 1, block: "center" }, { duration: 0 });
    timelineList.renderer.render();
    expect(readAnchor(timelineList.model, heights, "top")).toBeCloseTo(
      expectedAnchor(heights, viewportHeight, 1, "center", "top"),
    );

    const chatList = createHeightRenderer(viewportHeight, "bottom", heights);
    chatList.scrollTo({ index: 1, block: "center" }, { duration: 0 });
    chatList.renderer.render();
    expect(readAnchor(chatList.model, heights, "bottom")).toBeCloseTo(
      expectedAnchor(heights, viewportHeight, 1, "center", "bottom"),
    );
  });

  test("block alignment clamps cleanly near list edges", () => {
    const heights = [40, 40, 40];
    const viewportHeight = 100;

    const timelineList = createHeightRenderer(viewportHeight, "top", heights);
    timelineList.scrollTo({ index: 0, block: "end" }, { duration: 0 });
    timelineList.renderer.render();
    expect(readAnchor(timelineList.model, heights, "top")).toBeCloseTo(
      expectedAnchor(heights, viewportHeight, 0, "end", "top"),
    );
    expect(Number.isFinite(timelineList.model.position)).toBe(true);
    expect(Number.isFinite(timelineList.model.offset)).toBe(true);

    const chatList = createHeightRenderer(viewportHeight, "bottom", heights);
    chatList.scrollTo({ index: 2, block: "start" }, { duration: 0 });
    chatList.renderer.render();
    expect(readAnchor(chatList.model, heights, "bottom")).toBeCloseTo(
      expectedAnchor(heights, viewportHeight, 2, "start", "bottom"),
    );
    expect(Number.isFinite(chatList.model.position)).toBe(true);
    expect(Number.isFinite(chatList.model.offset)).toBe(true);
  });

  test("jump blocks align against the padded content viewport", () => {
    const draws: DrawProbe[] = [];
    const list = createRenderer(100, {
      anchorMode: "top",
      padding: { top: 20, bottom: 10 },
      items: [
        { id: "a", height: 30 },
        { id: "b", height: 30 },
        { id: "c", height: 30 },
        { id: "d", height: 30 },
        { id: "e", height: 30 },
      ],
      key: (item) => item.id,
      renderItem: (item) => createTrackedItemNode(item, draws, []),
    });

    list.scrollTo({ index: 1, block: "start" }, { duration: 0 });
    list.renderer.render();
    expect(draws.find((draw) => draw.id === "b")?.y).toBeCloseTo(20);

    draws.length = 0;
    list.scrollTo({ index: 2, block: "end" }, { duration: 0 });
    list.renderer.render();
    expect(draws.find((draw) => draw.id === "c")?.y).toBeCloseTo(60);
  });

  test("changing padding keeps the visual anchor inside the content viewport", () => {
    const draws: DrawProbe[] = [];
    const list = createRenderer(100, {
      anchorMode: "top",
      items: [
        { id: "a", height: 40 },
        { id: "b", height: 40 },
        { id: "c", height: 40 },
      ],
      key: (item) => item.id,
      renderItem: (item) => createTrackedItemNode(item, draws, []),
    });
    list.scrollBy(-10);

    list.renderer.render();
    const before = draws.find((draw) => draw.id === "a")?.y;

    draws.length = 0;
    list.configure({ padding: { top: 15, bottom: 5 } });
    list.renderer.render();
    const after = draws.find((draw) => draw.id === "a")?.y;

    expect(before).toBeCloseTo(-10);
    expect(after).toBeCloseTo(5);
    expect(list.model.position).toBe(0);
    expect(list.model.offset).toBeCloseTo(-10);
  });

  test("instant scrollTo runs onComplete synchronously", () => {
    const list = createHeightRenderer(100, "top", [40, 50, 60]);

    let completed = 0;
    list.scrollTo(
      { index: 1 },
      {
        duration: 0,
        onComplete: () => {
          completed += 1;
        },
      },
    );

    expect(completed).toBe(1);
    list.renderer.render();
    expect(completed).toBe(1);
    expect(list.model.position).toBe(1);
    expect(list.model.offset).toBe(0);
  });

  test("a later scrollTo overrides an in-flight jump command", () => {
    const list = createHeightRenderer(100, "top", [40, 40, 40, 40, 40, 40, 40]);

    let firstCompleted = 0;
    let secondCompleted = 0;
    list.scrollTo(
      { index: 6 },
      {
        duration: 200,
        onComplete: () => {
          firstCompleted += 1;
        },
      },
    );
    list.scrollTo(
      { index: 2 },
      {
        duration: 0,
        onComplete: () => {
          secondCompleted += 1;
        },
      },
    );

    expect(list.renderer.render()).toBe(false);
    expect(firstCompleted).toBe(0);
    expect(secondCompleted).toBe(1);
    expect(list.model.position).toBe(2);
    expect(list.model.offset).toBe(0);
  });

  test("hittest observes an instant scrollTo before resolving hits", () => {
    const hits: string[] = [];
    const list = createRenderer(30, {
      anchorMode: "top",
      items: [
        { id: "a", height: 30, hit: true },
        { id: "b", height: 30, hit: true },
        { id: "c", height: 30, hit: true },
      ],
      key: (item) => item.id,
      renderItem: (item) => createTrackedItemNode(item, [], hits),
    });

    list.renderer.render();
    list.scrollTo({ index: 2, block: "start" }, { duration: 0 });

    expect(list.hitTest({ x: 10, y: 10, type: "click" })).toBe(true);
    expect(hits).toEqual(["c"]);
    expect(list.model.position).toBe(2);
    expect(list.model.offset).toBe(0);
  });

  test("top-anchor default jumpTo animates smoothly and settles", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const heights = [40, 40, 40, 40, 40, 40, 40, 40];
      const list = createHeightRenderer(100, "top", heights);

      list.renderer.render();
      list.scrollTo({ index: 3 }, { duration: 244 });

      const anchors: number[] = [];
      const feedbacks: RenderFeedback[] = [];
      const returns: boolean[] = [];

      for (const time of [0, 80, 160, 240, 320]) {
        now.current = time;
        const feedback = createFeedback();
        returns.push(list.renderer.render(feedback));
        anchors.push(readAnchor(list.model, heights, "top"));
        feedbacks.push({ ...feedback });
      }

      expect(returns.slice(0, -1).every(Boolean)).toBe(true);
      expect(returns[returns.length - 1]).toBe(false);
      for (let i = 1; i < anchors.length; i += 1) {
        expect(anchors[i]).toBeGreaterThanOrEqual(anchors[i - 1]);
        expect(feedbacks[i].min).toBeGreaterThanOrEqual(feedbacks[i - 1].min);
        expect(feedbacks[i].max).toBeGreaterThanOrEqual(feedbacks[i - 1].max);
      }
      expect(anchors[anchors.length - 1]).toBeCloseTo(3);
    } finally {
      restoreNow();
    }
  });

  test("bottom-anchor default jumpTo animates smoothly and settles", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const heights = [40, 40, 40, 40, 40, 40, 40, 40];
      const list = createHeightRenderer(100, "bottom", heights);

      list.renderer.render();
      list.scrollTo({ index: 4 }, { duration: 244 });

      const anchors: number[] = [];
      const feedbacks: RenderFeedback[] = [];
      const returns: boolean[] = [];

      for (const time of [0, 80, 160, 240, 320]) {
        now.current = time;
        const feedback = createFeedback();
        returns.push(list.renderer.render(feedback));
        anchors.push(readAnchor(list.model, heights, "bottom"));
        feedbacks.push({ ...feedback });
      }

      expect(returns.slice(0, -1).every(Boolean)).toBe(true);
      expect(returns[returns.length - 1]).toBe(false);
      for (let i = 1; i < anchors.length; i += 1) {
        expect(anchors[i]).toBeLessThanOrEqual(anchors[i - 1]);
        expect(feedbacks[i].min).toBeLessThanOrEqual(feedbacks[i - 1].min);
        expect(feedbacks[i].max).toBeLessThanOrEqual(feedbacks[i - 1].max);
      }
      expect(anchors[anchors.length - 1]).toBeCloseTo(5);
    } finally {
      restoreNow();
    }
  });

  test("jumpTo onComplete runs after animated success settles", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const list = createHeightRenderer(100, "top", [40, 40, 40, 40, 40]);

      list.renderer.render();
      let completed = 0;
      list.scrollTo(
        { index: 3 },
        {
          duration: 200,
          onComplete: () => {
            completed += 1;
          },
        },
      );

      for (const [time, expectedCompleted] of [
        [0, 0],
        [100, 0],
        [200, 1],
      ] as const) {
        now.current = time;
        list.render();
        expect(completed).toBe(expectedCompleted);
      }
    } finally {
      restoreNow();
    }
  });

  test("new jumpTo overrides an in-flight animation", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const heights = [40, 40, 40, 40, 40, 40, 40, 40];
      const list = createHeightRenderer(100, "top", heights);

      list.renderer.render();
      list.scrollTo({ index: 6 }, { duration: 328 });
      now.current = 80;
      list.renderer.render();

      list.scrollTo({ index: 2 }, { duration: 200 });
      for (const time of [80, 160, 240, 320]) {
        now.current = time;
        list.renderer.render();
      }

      const expectedList = createHeightRenderer(100, "top", heights);
      expectedList.model.writeScroll({ position: 2, offset: 0 }, "internal");
      expectedList.renderer.render();

      expect(list.model.position).toBe(expectedList.model.position);
      expect(list.model.offset).toBeCloseTo(expectedList.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("cancelled jumpTo onComplete does not fire after override", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const list = createHeightRenderer(
        100,
        "top",
        [40, 40, 40, 40, 40, 40, 40, 40],
      );

      list.renderer.render();
      let firstCompleted = 0;
      let secondCompleted = 0;
      list.scrollTo(
        { index: 6 },
        {
          duration: 200,
          onComplete: () => {
            firstCompleted += 1;
          },
        },
      );

      now.current = 100;
      list.render();

      list.scrollTo(
        { index: 2 },
        {
          duration: 200,
          onComplete: () => {
            secondCompleted += 1;
          },
        },
      );

      for (const time of [100, 200, 300]) {
        now.current = time;
        list.render();
      }

      expect(firstCompleted).toBe(0);
      expect(secondCompleted).toBe(1);
    } finally {
      restoreNow();
    }
  });

  test("external scroll changes cancel an in-flight animation", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const heights = [40, 40, 40, 40, 40, 40, 40, 40];
      const list = createHeightRenderer(100, "bottom", heights);

      list.renderer.render();
      list.scrollTo({ index: 2 }, { duration: 300 });
      now.current = 80;
      expect(list.renderer.render()).toBe(true);

      list.scrollBy(5);
      const expectedPosition = list.model.position;
      const expectedOffset = list.model.offset;
      now.current = 160;
      expect(list.renderer.render()).toBe(false);

      const expectedList = createHeightRenderer(100, "bottom", heights);
      expectedList.model.writeScroll(
        { position: expectedPosition, offset: expectedOffset },
        "internal",
      );
      expectedList.renderer.render();

      now.current = 320;
      list.renderer.render();
      expect(list.model.position).toBe(expectedList.model.position);
      expect(list.model.offset).toBe(expectedList.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("cancelled jumpTo onComplete does not fire after external scroll", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const list = createHeightRenderer(
        100,
        "bottom",
        [40, 40, 40, 40, 40, 40, 40, 40],
      );

      list.renderer.render();
      let completed = 0;
      list.scrollTo(
        { index: 2 },
        {
          duration: 200,
          onComplete: () => {
            completed += 1;
          },
        },
      );

      now.current = 100;
      expect(list.render().needsRender).toBe(true);
      list.scrollBy(5);
      now.current = 200;
      list.render();
      expect(completed).toBe(0);
    } finally {
      restoreNow();
    }
  });

  test("far jump renders without measuring the whole list", () => {
    type Item = { height: number };
    const items = createHeightItems(Array.from({ length: 1000 }, () => 12));
    const measureCount = { count: 0 };
    const renderItem = (_item: Item) => ({
      measure(_ctx: Context<C>): Box {
        measureCount.count += 1;
        return { width: 320, height: 12 };
      },
      draw(_ctx: Context<C>, _x: number, _y: number): boolean {
        return false;
      },
      hittest(_ctx: Context<C>, _test: HitTest): boolean {
        return false;
      },
    });

    const renderer = createRenderer(120, {
      anchorMode: "top",
      items,
      key: (item) => item.key,
      renderItem,
    });

    renderer.scrollTo({ index: 700 }, { duration: 0 });
    renderer.renderer.render();

    expect(measureCount.count).toBeLessThan(20);
  });

  test("animated block jump settles at the requested alignment", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const heights = [40, 60, 80, 50, 30];
      const viewportHeight = 100;
      const list = createHeightRenderer(viewportHeight, "bottom", heights);

      list.renderer.render();
      list.scrollTo({ index: 1, block: "start" }, { duration: 200 });

      for (const time of [0, 100, 200]) {
        now.current = time;
        list.renderer.render();
      }

      expect(readAnchor(list.model, heights, "bottom")).toBeCloseTo(
        expectedAnchor(heights, viewportHeight, 1, "start", "bottom"),
      );
    } finally {
      restoreNow();
    }
  });

  test("jump durations follow pixel travel across item sizes", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const shortHeights = [40, 40, 40, 40];
      const shortList = createHeightRenderer(100, "top", shortHeights);

      const tallHeights = [80, 80, 80, 80];
      const tallList = createHeightRenderer(100, "top", tallHeights);

      shortList.renderer.render();
      tallList.renderer.render();
      shortList.scrollTo(
        { index: 1 },
        { duration: Math.min(420, 160 + 40 * 0.7) },
      );
      tallList.scrollTo(
        { index: 1 },
        { duration: Math.min(420, 160 + 80 * 0.7) },
      );

      now.current = 200;
      expect(shortList.renderer.render()).toBe(false);
      expect(readAnchor(shortList.model, shortHeights, "top")).toBeCloseTo(1);

      expect(tallList.renderer.render()).toBe(true);
      expect(readAnchor(tallList.model, tallHeights, "top")).toBeLessThan(1);

      now.current = 240;
      expect(tallList.renderer.render()).toBe(false);
      expect(readAnchor(tallList.model, tallHeights, "top")).toBeCloseTo(1);
    } finally {
      restoreNow();
    }
  });

  test("top-anchor animated jumps follow eased pixel travel across mixed heights", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const heights = [20, 100, 20];
      const viewportHeight = 40;
      const list = createHeightRenderer(viewportHeight, "top", heights);

      list.renderer.render();
      const startPixel = pixelAtAnchor(
        heights,
        readAnchor(list.model, heights, "top"),
      );
      list.scrollTo({ index: 1, block: "end" }, { duration: 200 });
      const targetPixel = pixelAtAnchor(
        heights,
        expectedAnchor(heights, viewportHeight, 1, "end", "top"),
      );

      for (const time of [0, 50, 100, 150, 200]) {
        now.current = time;
        list.renderer.render();
        expect(
          pixelAtAnchor(heights, readAnchor(list.model, heights, "top")),
        ).toBeCloseTo(expectedPixelAtTime(startPixel, targetPixel, time, 200));
      }
    } finally {
      restoreNow();
    }
  });

  test("bottom-anchor animated jumps follow eased pixel travel across mixed heights", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const heights = [20, 100, 20];
      const viewportHeight = 40;
      const list = createHeightRenderer(viewportHeight, "bottom", heights);

      list.renderer.render();
      const startPixel = pixelAtAnchor(
        heights,
        readAnchor(list.model, heights, "bottom"),
      );
      list.scrollTo({ index: 1, block: "start" }, { duration: 200 });
      const targetPixel = pixelAtAnchor(
        heights,
        expectedAnchor(heights, viewportHeight, 1, "start", "bottom"),
      );

      for (const time of [0, 50, 100, 150, 200]) {
        now.current = time;
        list.renderer.render();
        expect(
          pixelAtAnchor(heights, readAnchor(list.model, heights, "bottom")),
        ).toBeCloseTo(expectedPixelAtTime(startPixel, targetPixel, time, 200));
      }
    } finally {
      restoreNow();
    }
  });
});
