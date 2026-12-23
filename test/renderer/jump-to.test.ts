import { describe, expect, test } from "bun:test";

import { ListState } from "@src/renderer";
import {
  consumeInternalListChanges,
  writeInternalListScrollState,
} from "@src/renderer/list-state";
import type { Box, Context, HitTest, RenderFeedback } from "@src/types";
import { mockPerformanceNow } from "@test/helpers/graphics";
import {
  createFeedback,
  createNode,
  expectedAnchor,
  readAnchor,
} from "@test/helpers/renderer-fixtures";
import {
  createListRenderer as createRenderer,
  createTrackedItemNode,
  type DrawProbe,
} from "@test/helpers/virtualized-fixtures";

type C = CanvasRenderingContext2D;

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
  test("ListState exposes explicit seed, reset, and relative scroll helpers", () => {
    const list = new ListState<number>([1, 2, 3]);

    expect([...list]).toEqual([1, 2, 3]);
    expect(list.position).toBeUndefined();
    expect(list.offset).toBe(0);

    writeInternalListScrollState(list, {
      position: 4.9,
      offset: 12,
    });
    expect(list.position).toBe(4);
    expect(list.offset).toBe(12);

    list.applyScroll(-5);
    expect(list.position).toBe(4);
    expect(list.offset).toBe(7);

    list.reset([9, 10]);
    consumeInternalListChanges(list, () => {});
    expect([...list]).toEqual([9, 10]);
    expect(list.position).toBeUndefined();
    expect(list.offset).toBe(0);
  });

  test("ListRenderer top-anchor jumpTo without animation matches direct positioning", () => {
    const heights = [40, 50, 60, 70, 80];
    const jumpedList = new ListState<number>();
    jumpedList.pushAll(heights);
    const jumpedRenderer = createRenderer(100, {
      anchorMode: "top",
      list: jumpedList,
      renderItem: (height) => createNode(height),
    });

    jumpedList.scrollTo(3, { animated: false });
    const jumpedFeedback = createFeedback();
    jumpedRenderer.render(jumpedFeedback);

    const manualList = new ListState<number>();
    manualList.pushAll(heights);
    writeInternalListScrollState(manualList, {
      position: 3,
      offset: 0,
    });
    const manualRenderer = createRenderer(100, {
      anchorMode: "top",
      list: manualList,
      renderItem: (height) => createNode(height),
    });
    const manualFeedback = createFeedback();
    manualRenderer.render(manualFeedback);

    expect(jumpedList.position).toBe(manualList.position);
    expect(jumpedList.offset).toBeCloseTo(manualList.offset);
    expect(jumpedFeedback).toEqual(manualFeedback);
  });

  test("ListRenderer bottom-anchor jumpTo without animation matches direct positioning", () => {
    const heights = [40, 50, 60, 70, 80];
    const jumpedList = new ListState<number>();
    jumpedList.pushAll(heights);
    const jumpedRenderer = createRenderer(100, {
      anchorMode: "bottom",
      list: jumpedList,
      renderItem: (height) => createNode(height),
    });

    jumpedList.scrollTo(1, { animated: false });
    const jumpedFeedback = createFeedback();
    jumpedRenderer.render(jumpedFeedback);

    const manualList = new ListState<number>();
    manualList.pushAll(heights);
    writeInternalListScrollState(manualList, {
      position: 1,
      offset: 0,
    });
    const manualRenderer = createRenderer(100, {
      anchorMode: "bottom",
      list: manualList,
      renderItem: (height) => createNode(height),
    });
    const manualFeedback = createFeedback();
    manualRenderer.render(manualFeedback);

    expect(jumpedList.position).toBe(manualList.position);
    expect(jumpedList.offset).toBe(manualList.offset);
    expect(jumpedFeedback).toEqual(manualFeedback);
  });

  test("jumpTo clamps indices and ignores empty lists", () => {
    const emptyTimelineList = new ListState<number>();
    const emptyTimeline = createRenderer(100, {
      anchorMode: "top",
      list: emptyTimelineList,
      renderItem: (height) => createNode(height),
    });
    emptyTimelineList.scrollTo(10);
    expect(emptyTimeline.render()).toBe(false);

    const timelineList = new ListState<number>();
    timelineList.push(20, 20, 20);
    const timeline = createRenderer(100, {
      anchorMode: "top",
      list: timelineList,
      renderItem: (height) => createNode(height),
    });
    timelineList.scrollTo(-10, { animated: false });
    timeline.render();
    expect(timelineList.position).toBe(0);

    const chatList = new ListState<number>();
    chatList.push(20, 20, 20);
    const chat = createRenderer(100, {
      anchorMode: "bottom",
      list: chatList,
      renderItem: (height) => createNode(height),
    });
    chatList.scrollTo(99, { animated: false });
    chat.render();
    expect(chatList.position).toBe(2);
  });

  test("top-anchor block start matches the default jump target", () => {
    const heights = [40, 50, 60, 70];
    const viewportHeight = 100;
    const defaultList = new ListState<number>();
    defaultList.pushAll(heights);
    const defaultRenderer = createRenderer(viewportHeight, {
      anchorMode: "top",
      list: defaultList,
      renderItem: (height) => createNode(height),
    });

    const explicitList = new ListState<number>();
    explicitList.pushAll(heights);
    const explicitRenderer = createRenderer(viewportHeight, {
      anchorMode: "top",
      list: explicitList,
      renderItem: (height) => createNode(height),
    });

    defaultList.scrollTo(2, { animated: false });
    explicitList.scrollTo(2, { animated: false, block: "start" });
    defaultRenderer.render();
    explicitRenderer.render();

    expect(readAnchor(defaultList, heights, "top")).toBeCloseTo(
      readAnchor(explicitList, heights, "top"),
    );
  });

  test("bottom-anchor block end matches the default jump target", () => {
    const heights = [40, 50, 60, 70];
    const viewportHeight = 100;
    const defaultList = new ListState<number>();
    defaultList.pushAll(heights);
    const defaultRenderer = createRenderer(viewportHeight, {
      anchorMode: "bottom",
      list: defaultList,
      renderItem: (height) => createNode(height),
    });

    const explicitList = new ListState<number>();
    explicitList.pushAll(heights);
    const explicitRenderer = createRenderer(viewportHeight, {
      anchorMode: "bottom",
      list: explicitList,
      renderItem: (height) => createNode(height),
    });

    defaultList.scrollTo(1, { animated: false });
    explicitList.scrollTo(1, { animated: false, block: "end" });
    defaultRenderer.render();
    explicitRenderer.render();

    expect(readAnchor(defaultList, heights, "bottom")).toBeCloseTo(
      readAnchor(explicitList, heights, "bottom"),
    );
  });

  test("top-anchor block center aligns the item center to the viewport center", () => {
    const heights = [30, 40, 120, 50];
    const viewportHeight = 100;
    const list = new ListState<number>();
    list.pushAll(heights);
    const renderer = createRenderer(viewportHeight, {
      anchorMode: "top",
      list,
      renderItem: (height) => createNode(height),
    });

    list.scrollTo(2, { animated: false, block: "center" });
    renderer.render();

    expect(readAnchor(list, heights, "top")).toBeCloseTo(
      expectedAnchor(heights, viewportHeight, 2, "center", "top"),
    );
  });

  test("bottom-anchor block center aligns the item center to the viewport center", () => {
    const heights = [30, 120, 40, 50];
    const viewportHeight = 100;
    const list = new ListState<number>();
    list.pushAll(heights);
    const renderer = createRenderer(viewportHeight, {
      anchorMode: "bottom",
      list,
      renderItem: (height) => createNode(height),
    });

    list.scrollTo(1, { animated: false, block: "center" });
    renderer.render();

    expect(readAnchor(list, heights, "bottom")).toBeCloseTo(
      expectedAnchor(heights, viewportHeight, 1, "center", "bottom"),
    );
  });

  test("top-anchor block end aligns the item bottom to the viewport bottom", () => {
    const heights = [40, 60, 80, 50];
    const viewportHeight = 100;
    const list = new ListState<number>();
    list.pushAll(heights);
    const renderer = createRenderer(viewportHeight, {
      anchorMode: "top",
      list,
      renderItem: (height) => createNode(height),
    });

    list.scrollTo(2, { animated: false, block: "end" });
    renderer.render();

    expect(readAnchor(list, heights, "top")).toBeCloseTo(
      expectedAnchor(heights, viewportHeight, 2, "end", "top"),
    );
  });

  test("bottom-anchor block start aligns the item top to the viewport top", () => {
    const heights = [40, 60, 80, 50];
    const viewportHeight = 100;
    const list = new ListState<number>();
    list.pushAll(heights);
    const renderer = createRenderer(viewportHeight, {
      anchorMode: "bottom",
      list,
      renderItem: (height) => createNode(height),
    });

    list.scrollTo(1, { animated: false, block: "start" });
    renderer.render();

    expect(readAnchor(list, heights, "bottom")).toBeCloseTo(
      expectedAnchor(heights, viewportHeight, 1, "start", "bottom"),
    );
  });

  test("block center on an oversized item keeps the target centered", () => {
    const heights = [40, 180, 40];
    const viewportHeight = 100;

    const timelineList = new ListState<number>();
    timelineList.pushAll(heights);
    const timeline = createRenderer(viewportHeight, {
      anchorMode: "top",
      list: timelineList,
      renderItem: (height) => createNode(height),
    });
    timelineList.scrollTo(1, { animated: false, block: "center" });
    timeline.render();
    expect(readAnchor(timelineList, heights, "top")).toBeCloseTo(
      expectedAnchor(heights, viewportHeight, 1, "center", "top"),
    );

    const chatList = new ListState<number>();
    chatList.pushAll(heights);
    const chat = createRenderer(viewportHeight, {
      anchorMode: "bottom",
      list: chatList,
      renderItem: (height) => createNode(height),
    });
    chatList.scrollTo(1, { animated: false, block: "center" });
    chat.render();
    expect(readAnchor(chatList, heights, "bottom")).toBeCloseTo(
      expectedAnchor(heights, viewportHeight, 1, "center", "bottom"),
    );
  });

  test("block alignment clamps cleanly near list edges", () => {
    const heights = [40, 40, 40];
    const viewportHeight = 100;

    const timelineList = new ListState<number>();
    timelineList.pushAll(heights);
    const timeline = createRenderer(viewportHeight, {
      anchorMode: "top",
      list: timelineList,
      renderItem: (height) => createNode(height),
    });
    timelineList.scrollTo(0, { animated: false, block: "end" });
    timeline.render();
    expect(readAnchor(timelineList, heights, "top")).toBeCloseTo(
      expectedAnchor(heights, viewportHeight, 0, "end", "top"),
    );
    expect(Number.isFinite(timelineList.position)).toBe(true);
    expect(Number.isFinite(timelineList.offset)).toBe(true);

    const chatList = new ListState<number>();
    chatList.pushAll(heights);
    const chat = createRenderer(viewportHeight, {
      anchorMode: "bottom",
      list: chatList,
      renderItem: (height) => createNode(height),
    });
    chatList.scrollTo(2, { animated: false, block: "start" });
    chat.render();
    expect(readAnchor(chatList, heights, "bottom")).toBeCloseTo(
      expectedAnchor(heights, viewportHeight, 2, "start", "bottom"),
    );
    expect(Number.isFinite(chatList.position)).toBe(true);
    expect(Number.isFinite(chatList.offset)).toBe(true);
  });

  test("jump blocks align against the padded content viewport", () => {
    const draws: DrawProbe[] = [];
    const list = new ListState([
      { id: "a", height: 30 },
      { id: "b", height: 30 },
      { id: "c", height: 30 },
      { id: "d", height: 30 },
      { id: "e", height: 30 },
    ]);
    const renderer = createRenderer(100, {
      anchorMode: "top",
      padding: { top: 20, bottom: 10 },
      list,
      renderItem: (item) => createTrackedItemNode(item, draws, []),
    });

    list.scrollTo(1, { animated: false, block: "start" });
    renderer.render();
    expect(draws.find((draw) => draw.id === "b")?.y).toBeCloseTo(20);

    draws.length = 0;
    list.scrollTo(2, { animated: false, block: "end" });
    renderer.render();
    expect(draws.find((draw) => draw.id === "c")?.y).toBeCloseTo(60);
  });

  test("changing padding keeps the visual anchor inside the content viewport", () => {
    const draws: DrawProbe[] = [];
    const list = new ListState([
      { id: "a", height: 40 },
      { id: "b", height: 40 },
      { id: "c", height: 40 },
    ]);
    list.applyScroll(-10);
    const renderer = createRenderer(100, {
      anchorMode: "top",
      list,
      renderItem: (item) => createTrackedItemNode(item, draws, []),
    });

    renderer.render();
    const before = draws.find((draw) => draw.id === "a")?.y;

    draws.length = 0;
    renderer.padding = { top: 15, bottom: 5 };
    renderer.render();
    const after = draws.find((draw) => draw.id === "a")?.y;

    expect(before).toBeCloseTo(-10);
    expect(after).toBeCloseTo(5);
    expect(list.position).toBe(0);
    expect(list.offset).toBeCloseTo(-10);
  });

  test("non-animated scrollTo runs onComplete when the command is consumed", () => {
    const list = new ListState<number>();
    list.push(40, 50, 60);
    const renderer = createRenderer(100, {
      anchorMode: "top",
      list,
      renderItem: (height) => createNode(height),
    });

    let completed = 0;
    list.scrollTo(1, {
      animated: false,
      onComplete: () => {
        completed += 1;
      },
    });

    expect(completed).toBe(0);
    renderer.render();
    expect(completed).toBe(1);
    expect(list.position).toBe(1);
    expect(list.offset).toBe(0);
  });

  test("same-frame scrollTo commands keep the last command", () => {
    const list = new ListState<number>();
    list.push(40, 40, 40, 40, 40, 40, 40);
    const renderer = createRenderer(100, {
      anchorMode: "top",
      list,
      renderItem: (height) => createNode(height),
    });

    let firstCompleted = 0;
    let secondCompleted = 0;
    list.scrollTo(6, {
      onComplete: () => {
        firstCompleted += 1;
      },
    });
    list.scrollTo(2, {
      animated: false,
      onComplete: () => {
        secondCompleted += 1;
      },
    });

    expect(renderer.render()).toBe(false);
    expect(firstCompleted).toBe(0);
    expect(secondCompleted).toBe(1);
    expect(list.position).toBe(2);
    expect(list.offset).toBe(0);
  });

  test("hittest drains pending scrollTo commands before resolving hits", () => {
    const hits: string[] = [];
    const list = new ListState([
      { id: "a", height: 30, hit: true },
      { id: "b", height: 30, hit: true },
      { id: "c", height: 30, hit: true },
    ]);
    const renderer = createRenderer(30, {
      anchorMode: "top",
      list,
      renderItem: (item) => createTrackedItemNode(item, [], hits),
    });

    renderer.render();
    list.scrollTo(2, {
      animated: false,
      block: "start",
    });

    expect(renderer.hittest({ x: 10, y: 10, type: "click" })).toBe(true);
    expect(hits).toEqual(["c"]);
    expect(list.position).toBe(2);
    expect(list.offset).toBe(0);
  });

  test("top-anchor default jumpTo animates smoothly and settles", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const heights = [40, 40, 40, 40, 40, 40, 40, 40];
      const list = new ListState<number>();
      list.pushAll(heights);
      const renderer = createRenderer(100, {
        anchorMode: "top",
        list,
        renderItem: (height) => createNode(height),
      });

      renderer.render();
      list.scrollTo(3);

      const anchors: number[] = [];
      const feedbacks: RenderFeedback[] = [];
      const returns: boolean[] = [];

      for (const time of [0, 80, 160, 240, 320]) {
        now.current = time;
        const feedback = createFeedback();
        returns.push(renderer.render(feedback));
        anchors.push(readAnchor(list, heights, "top"));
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
      const list = new ListState<number>();
      list.pushAll(heights);
      const renderer = createRenderer(100, {
        anchorMode: "bottom",
        list,
        renderItem: (height) => createNode(height),
      });

      renderer.render();
      list.scrollTo(4);

      const anchors: number[] = [];
      const feedbacks: RenderFeedback[] = [];
      const returns: boolean[] = [];

      for (const time of [0, 80, 160, 240, 320]) {
        now.current = time;
        const feedback = createFeedback();
        returns.push(renderer.render(feedback));
        anchors.push(readAnchor(list, heights, "bottom"));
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
      const list = new ListState<number>();
      list.push(40, 40, 40, 40, 40);
      const renderer = createRenderer(100, {
        anchorMode: "top",
        list,
        renderItem: (height) => createNode(height),
      });

      renderer.render();
      let completed = 0;
      list.scrollTo(3, {
        duration: 200,
        onComplete: () => {
          completed += 1;
        },
      });

      for (const [time, expectedCompleted] of [
        [0, 0],
        [100, 0],
        [200, 1],
      ] as const) {
        now.current = time;
        renderer.render();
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
      const list = new ListState<number>();
      list.pushAll(heights);
      const renderer = createRenderer(100, {
        anchorMode: "top",
        list,
        renderItem: (height) => createNode(height),
      });

      renderer.render();
      list.scrollTo(6);
      now.current = 80;
      renderer.render();

      list.scrollTo(2);
      for (const time of [80, 160, 240, 320]) {
        now.current = time;
        renderer.render();
      }

      const expectedList = new ListState<number>();
      expectedList.pushAll(heights);
      writeInternalListScrollState(expectedList, {
        position: 2,
        offset: 0,
      });
      const expected = createRenderer(100, {
        anchorMode: "top",
        list: expectedList,
        renderItem: (height) => createNode(height),
      });
      expected.render();

      expect(list.position).toBe(expectedList.position);
      expect(list.offset).toBeCloseTo(expectedList.offset);
    } finally {
      restoreNow();
    }
  });

  test("cancelled jumpTo onComplete does not fire after override", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const list = new ListState<number>();
      list.push(40, 40, 40, 40, 40, 40, 40, 40);
      const renderer = createRenderer(100, {
        anchorMode: "top",
        list,
        renderItem: (height) => createNode(height),
      });

      renderer.render();
      let firstCompleted = 0;
      let secondCompleted = 0;
      list.scrollTo(6, {
        duration: 200,
        onComplete: () => {
          firstCompleted += 1;
        },
      });

      now.current = 100;
      renderer.render();

      list.scrollTo(2, {
        duration: 200,
        onComplete: () => {
          secondCompleted += 1;
        },
      });

      for (const time of [100, 200, 300]) {
        now.current = time;
        renderer.render();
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
      const list = new ListState<number>();
      list.pushAll(heights);
      const renderer = createRenderer(100, {
        anchorMode: "bottom",
        list,
        renderItem: (height) => createNode(height),
      });

      renderer.render();
      list.scrollTo(2);
      now.current = 80;
      expect(renderer.render()).toBe(true);

      list.applyScroll(5);
      const expectedPosition = list.position;
      const expectedOffset = list.offset;
      now.current = 160;
      expect(renderer.render()).toBe(false);

      const expectedList = new ListState<number>();
      expectedList.pushAll(heights);
      writeInternalListScrollState(expectedList, {
        position: expectedPosition,
        offset: expectedOffset,
      });
      const expected = createRenderer(100, {
        anchorMode: "bottom",
        list: expectedList,
        renderItem: (height) => createNode(height),
      });
      expected.render();

      now.current = 320;
      renderer.render();
      expect(list.position).toBe(expectedList.position);
      expect(list.offset).toBe(expectedList.offset);
    } finally {
      restoreNow();
    }
  });

  test("cancelled jumpTo onComplete does not fire after external scroll", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const list = new ListState<number>();
      list.push(40, 40, 40, 40, 40, 40, 40, 40);
      const renderer = createRenderer(100, {
        anchorMode: "bottom",
        list,
        renderItem: (height) => createNode(height),
      });

      renderer.render();
      let completed = 0;
      list.scrollTo(2, {
        duration: 200,
        onComplete: () => {
          completed += 1;
        },
      });

      now.current = 100;
      expect(renderer.render()).toBe(true);

      list.applyScroll(5);
      now.current = 200;
      expect(renderer.render()).toBe(false);
      expect(completed).toBe(0);
    } finally {
      restoreNow();
    }
  });

  test("far jump renders without measuring the whole list", () => {
    type Item = { height: number };

    const makeItems = (): Item[] =>
      Array.from({ length: 1000 }, () => ({ height: 12 }));
    const measureCount = { count: 0 };
    const renderItem = (item: Item) => ({
      measure(_ctx: Context<C>): Box {
        measureCount.count += 1;
        return { width: 320, height: item.height };
      },
      draw(_ctx: Context<C>, _x: number, _y: number): boolean {
        return false;
      },
      hittest(_ctx: Context<C>, _test: HitTest): boolean {
        return false;
      },
    });

    const list = new ListState<Item>();
    list.pushAll(makeItems());
    const renderer = createRenderer(120, {
      anchorMode: "top",
      list,
      renderItem,
    });

    list.scrollTo(700, { animated: false });
    renderer.render();

    expect(measureCount.count).toBeLessThan(20);
  });

  test("animated block jump settles at the requested alignment", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const heights = [40, 60, 80, 50, 30];
      const viewportHeight = 100;
      const list = new ListState<number>();
      list.pushAll(heights);
      const renderer = createRenderer(viewportHeight, {
        anchorMode: "bottom",
        list,
        renderItem: (height) => createNode(height),
      });

      renderer.render();
      list.scrollTo(1, { block: "start", duration: 200 });

      for (const time of [0, 100, 200]) {
        now.current = time;
        renderer.render();
      }

      expect(readAnchor(list, heights, "bottom")).toBeCloseTo(
        expectedAnchor(heights, viewportHeight, 1, "start", "bottom"),
      );
    } finally {
      restoreNow();
    }
  });

  test("auto-duration uses real pixel distance instead of item span", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const shortHeights = [40, 40, 40, 40];
      const shortList = new ListState<number>();
      shortList.pushAll(shortHeights);
      const shortRenderer = createRenderer(100, {
        anchorMode: "top",
        list: shortList,
        renderItem: (height) => createNode(height),
      });

      const tallHeights = [80, 80, 80, 80];
      const tallList = new ListState<number>();
      tallList.pushAll(tallHeights);
      const tallRenderer = createRenderer(100, {
        anchorMode: "top",
        list: tallList,
        renderItem: (height) => createNode(height),
      });

      shortRenderer.render();
      tallRenderer.render();
      shortList.scrollTo(1);
      tallList.scrollTo(1);

      now.current = 200;
      expect(shortRenderer.render()).toBe(false);
      expect(readAnchor(shortList, shortHeights, "top")).toBeCloseTo(1);

      expect(tallRenderer.render()).toBe(true);
      expect(readAnchor(tallList, tallHeights, "top")).toBeLessThan(1);

      now.current = 240;
      expect(tallRenderer.render()).toBe(false);
      expect(readAnchor(tallList, tallHeights, "top")).toBeCloseTo(1);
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
      const list = new ListState<number>();
      list.pushAll(heights);
      const renderer = createRenderer(viewportHeight, {
        anchorMode: "top",
        list,
        renderItem: (height) => createNode(height),
      });

      renderer.render();
      const startPixel = pixelAtAnchor(
        heights,
        readAnchor(list, heights, "top"),
      );
      list.scrollTo(1, { block: "end", duration: 200 });
      const targetPixel = pixelAtAnchor(
        heights,
        expectedAnchor(heights, viewportHeight, 1, "end", "top"),
      );

      for (const time of [0, 50, 100, 150, 200]) {
        now.current = time;
        renderer.render();
        expect(
          pixelAtAnchor(heights, readAnchor(list, heights, "top")),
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
      const list = new ListState<number>();
      list.pushAll(heights);
      const renderer = createRenderer(viewportHeight, {
        anchorMode: "bottom",
        list,
        renderItem: (height) => createNode(height),
      });

      renderer.render();
      const startPixel = pixelAtAnchor(
        heights,
        readAnchor(list, heights, "bottom"),
      );
      list.scrollTo(1, { block: "start", duration: 200 });
      const targetPixel = pixelAtAnchor(
        heights,
        expectedAnchor(heights, viewportHeight, 1, "start", "bottom"),
      );

      for (const time of [0, 50, 100, 150, 200]) {
        now.current = time;
        renderer.render();
        expect(
          pixelAtAnchor(heights, readAnchor(list, heights, "bottom")),
        ).toBeCloseTo(expectedPixelAtTime(startPixel, targetPixel, time, 200));
      }
    } finally {
      restoreNow();
    }
  });
});
