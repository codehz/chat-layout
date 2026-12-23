import { describe, expect, test } from "bun:test";

import type { RenderFeedback } from "@src/types";
import { mockPerformanceNow } from "@test/helpers/graphics";
import { createNode } from "@test/helpers/renderer-fixtures";
import {
  createFeedback,
  createHeightItems,
  createListRenderer as createRenderer,
} from "@test/helpers/virtualized-fixtures";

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

describe("scrollTo auto-follow", () => {
  test("scrollToBottom arms bottom auto-follow before the first render", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const viewportHeight = 100;
      const heights = [40, 40, 40];
      const list = createHeightRenderer(viewportHeight, "top", heights);
      const renderer = list.renderer;

      renderer.render();
      list.scrollTo({ edge: "bottom" }, { duration: 200 });
      list.append(createHeightItems([30]), {
        duration: 200,
        follow: true,
      });

      const feedbacks: RenderFeedback[] = [];
      for (const time of [0, 100, 200, 300]) {
        now.current = time;
        const feedback = createFeedback();
        renderer.render(feedback);
        feedbacks.push({ ...feedback });
      }

      const expectedHeights = [...heights, 30];
      const expectedList = createHeightRenderer(
        viewportHeight,
        "top",
        expectedHeights,
      );
      const expectedRenderer = expectedList.renderer;
      expectedList.scrollTo({ edge: "bottom" }, { duration: 0 });
      expectedRenderer.render();

      expect(feedbacks[0]?.canAutoFollowBottom).toBe(true);
      expect(list.model.position).toBe(expectedList.model.position);
      expect(list.model.offset).toBeCloseTo(expectedList.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("scrollToTop arms top auto-follow before the first render", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const viewportHeight = 100;
      const heights = [40, 40, 40];
      const list = createHeightRenderer(viewportHeight, "bottom", heights);
      const renderer = list.renderer;

      renderer.render();
      list.scrollTo({ edge: "top" }, { duration: 200 });
      list.prepend(createHeightItems([30]), {
        duration: 200,
        follow: true,
      });

      const feedbacks: RenderFeedback[] = [];
      for (const time of [0, 100, 200, 300]) {
        now.current = time;
        const feedback = createFeedback();
        renderer.render(feedback);
        feedbacks.push({ ...feedback });
      }

      const expectedHeights = [30, ...heights];
      const expectedList = createHeightRenderer(
        viewportHeight,
        "bottom",
        expectedHeights,
      );
      const expectedRenderer = expectedList.renderer;
      expectedList.scrollTo({ edge: "top" }, { duration: 0 });
      expectedRenderer.render();

      expect(feedbacks[0]?.canAutoFollowTop).toBe(true);
      expect(list.model.position).toBe(expectedList.model.position);
      expect(list.model.offset).toBeCloseTo(expectedList.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("plain jumpTo does not pre-arm boundary auto-follow during the animation", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const viewportHeight = 100;
      const heights = [40, 40, 40];
      const list = createHeightRenderer(viewportHeight, "top", heights);
      const renderer = list.renderer;

      renderer.render();
      list.scrollTo(
        { index: heights.length - 1, block: "end" },
        { duration: 200 },
      );
      list.append(createHeightItems([30]), {
        duration: 200,
        follow: true,
      });

      const feedback = createFeedback();
      now.current = 0;
      renderer.render(feedback);

      expect(feedback.canAutoFollowBottom).toBe(false);
      expect(list.model.position).toBe(0);
      expect(list.model.offset).toBe(0);
    } finally {
      restoreNow();
    }
  });

  test("plain jumpTo enables boundary auto-follow after settling at the boundary", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const viewportHeight = 100;
      const heights = [40, 40, 40];
      const list = createHeightRenderer(viewportHeight, "top", heights);
      const renderer = list.renderer;

      renderer.render();
      list.scrollTo(
        { index: heights.length - 1, block: "end" },
        { duration: 200 },
      );

      const feedbacks: RenderFeedback[] = [];
      for (const time of [0, 100, 200]) {
        now.current = time;
        const feedback = createFeedback();
        renderer.render(feedback);
        feedbacks.push({ ...feedback });
      }

      expect(feedbacks[0]?.canAutoFollowBottom).toBe(false);
      expect(feedbacks.at(-1)?.canAutoFollowBottom).toBe(true);

      list.append(createHeightItems([20]), {
        duration: 200,
        follow: true,
      });
      for (const time of [200, 300, 400]) {
        now.current = time;
        renderer.render();
      }

      const expectedAfterFollowList = createHeightRenderer(
        viewportHeight,
        "top",
        [...heights, 20],
      );
      const expectedAfterFollowRenderer = expectedAfterFollowList.renderer;
      expectedAfterFollowList.scrollTo({ edge: "bottom" }, { duration: 0 });
      expectedAfterFollowRenderer.render();

      expect(list.model.position).toBe(expectedAfterFollowList.model.position);
      expect(list.model.offset).toBeCloseTo(
        expectedAfterFollowList.model.offset,
      );
    } finally {
      restoreNow();
    }
  });

  test("pushAll auto-follows the end boundary when pinned there", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const viewportHeight = 100;
      const heights = [40, 40, 40];
      const list = createHeightRenderer(viewportHeight, "top", heights);
      const renderer = list.renderer;

      list.scrollTo(
        { index: heights.length - 1, block: "end" },
        { duration: 0 },
      );
      renderer.render();

      list.append(createHeightItems([50]), {
        duration: 200,
        follow: true,
      });

      for (const time of [0, 100, 200]) {
        now.current = time;
        renderer.render();
      }

      const expectedHeights = [...heights, 50];
      const expectedList = createHeightRenderer(
        viewportHeight,
        "top",
        expectedHeights,
      );
      const expectedRenderer = expectedList.renderer;
      expectedList.scrollTo(
        { index: expectedHeights.length - 1, block: "end" },
        { duration: 0 },
      );
      expectedRenderer.render();

      expect(list.model.position).toBe(expectedList.model.position);
      expect(list.model.offset).toBeCloseTo(expectedList.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("unshiftAll auto-follows the start boundary when pinned there", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const viewportHeight = 100;
      const heights = [40, 40, 40];
      const list = createHeightRenderer(viewportHeight, "bottom", heights);
      const renderer = list.renderer;

      list.scrollTo({ index: 0, block: "start" }, { duration: 0 });
      renderer.render();

      list.prepend(createHeightItems([30]), {
        duration: 200,
        follow: true,
      });

      for (const time of [0, 100, 200]) {
        now.current = time;
        renderer.render();
      }

      const expectedHeights = [30, ...heights];
      const expectedList = createHeightRenderer(
        viewportHeight,
        "bottom",
        expectedHeights,
      );
      const expectedRenderer = expectedList.renderer;
      expectedList.scrollTo({ index: 0, block: "start" }, { duration: 0 });
      expectedRenderer.render();

      expect(list.model.position).toBe(expectedList.model.position);
      expect(list.model.offset).toBeCloseTo(expectedList.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("fully visible short lists can auto-follow both insertion edges", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const viewportHeight = 120;
      const heights = [20, 20];

      const pushList = createHeightRenderer(viewportHeight, "top", heights);
      const pushRenderer = pushList.renderer;
      pushRenderer.render();
      pushList.append(createHeightItems([30]), {
        follow: true,
      });
      for (const time of [0, 110, 220]) {
        now.current = time;
        pushRenderer.render();
      }
      const expectedPushList = createHeightRenderer(viewportHeight, "top", [
        ...heights,
        30,
      ]);
      const expectedPushRenderer = expectedPushList.renderer;
      expectedPushList.scrollTo({ index: 2, block: "end" }, { duration: 0 });
      expectedPushRenderer.render();
      expect(pushList.model.position).toBe(expectedPushList.model.position);
      expect(pushList.model.offset).toBeCloseTo(expectedPushList.model.offset);

      now.current = 0;
      const unshiftList = createHeightRenderer(
        viewportHeight,
        "bottom",
        heights,
      );
      const unshiftRenderer = unshiftList.renderer;
      unshiftRenderer.render();
      unshiftList.prepend(createHeightItems([30]), {
        follow: true,
      });
      for (const time of [0, 110, 220]) {
        now.current = time;
        unshiftRenderer.render();
      }
      const expectedUnshiftList = createHeightRenderer(
        viewportHeight,
        "bottom",
        [30, ...heights],
      );
      const expectedUnshiftRenderer = expectedUnshiftList.renderer;
      expectedUnshiftList.scrollTo(
        { index: 0, block: "start" },
        { duration: 0 },
      );
      expectedUnshiftRenderer.render();
      expect(unshiftList.model.position).toBe(
        expectedUnshiftList.model.position,
      );
      expect(unshiftList.model.offset).toBeCloseTo(
        expectedUnshiftList.model.offset,
      );
    } finally {
      restoreNow();
    }
  });

  test("pushAll does not auto-follow when the viewport is away from the end boundary", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const list = createHeightRenderer(100, "top", [40, 40, 40]);
      const renderer = list.renderer;

      renderer.render();
      list.append(createHeightItems([50]), {
        duration: 200,
        follow: true,
      });

      now.current = 0;
      expect(renderer.render()).toBe(false);
      expect(list.model.position).toBe(0);
      expect(list.model.offset).toBe(0);
    } finally {
      restoreNow();
    }
  });

  test("same-direction follow inserts retarget to the latest boundary item", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const viewportHeight = 100;
      const heights = [40, 40, 40];
      const list = createHeightRenderer(viewportHeight, "bottom", heights);
      const renderer = list.renderer;

      renderer.render();
      list.append(createHeightItems([30]), {
        duration: 200,
        follow: true,
      });

      now.current = 100;
      expect(renderer.render()).toBe(true);

      list.append(createHeightItems([20]), {
        duration: 200,
        follow: true,
      });

      now.current = 200;
      expect(renderer.render()).toBe(true);

      now.current = 300;
      expect(renderer.render()).toBe(false);

      const expectedHeights = [...heights, 30, 20];
      const expectedList = createHeightRenderer(
        viewportHeight,
        "bottom",
        expectedHeights,
      );
      const expectedRenderer = expectedList.renderer;
      expectedList.scrollTo(
        { index: expectedHeights.length - 1, block: "end" },
        { duration: 0 },
      );
      expectedRenderer.render();

      expect(list.model.position).toBe(expectedList.model.position);
      expect(list.model.offset).toBeCloseTo(expectedList.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("pushAll keeps auto-following after a settled boundary follow", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const viewportHeight = 100;
      const heights = [40, 40, 40];
      const list = createHeightRenderer(viewportHeight, "top", heights);
      const renderer = list.renderer;

      list.scrollTo(
        { index: heights.length - 1, block: "end" },
        { duration: 0 },
      );
      renderer.render();

      list.append(createHeightItems([30]), {
        duration: 200,
        follow: true,
      });
      for (const time of [0, 100, 200]) {
        now.current = time;
        renderer.render();
      }

      list.append(createHeightItems([20]), {
        duration: 200,
        follow: true,
      });
      for (const time of [200, 300, 400]) {
        now.current = time;
        renderer.render();
      }

      const expectedHeights = [...heights, 30, 20];
      const expectedList = createHeightRenderer(
        viewportHeight,
        "top",
        expectedHeights,
      );
      const expectedRenderer = expectedList.renderer;
      expectedList.scrollTo(
        { index: expectedHeights.length - 1, block: "end" },
        { duration: 0 },
      );
      expectedRenderer.render();

      expect(list.model.position).toBe(expectedList.model.position);
      expect(list.model.offset).toBeCloseTo(expectedList.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("unshiftAll keeps auto-following after a settled boundary follow", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const viewportHeight = 100;
      const heights = [40, 40, 40];
      const list = createHeightRenderer(viewportHeight, "bottom", heights);
      const renderer = list.renderer;

      list.scrollTo({ index: 0, block: "start" }, { duration: 0 });
      renderer.render();

      list.prepend(createHeightItems([30]), {
        duration: 200,
        follow: true,
      });
      for (const time of [0, 100, 200]) {
        now.current = time;
        renderer.render();
      }

      list.prepend(createHeightItems([20]), {
        duration: 200,
        follow: true,
      });
      for (const time of [200, 300, 400]) {
        now.current = time;
        renderer.render();
      }

      const expectedHeights = [20, 30, ...heights];
      const expectedList = createHeightRenderer(
        viewportHeight,
        "bottom",
        expectedHeights,
      );
      const expectedRenderer = expectedList.renderer;
      expectedList.scrollTo({ index: 0, block: "start" }, { duration: 0 });
      expectedRenderer.render();

      expect(list.model.position).toBe(expectedList.model.position);
      expect(list.model.offset).toBeCloseTo(expectedList.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("padded containers keep unshift auto-follow latched after a settled follow", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const viewportHeight = 160;
      const padding = { top: 32, bottom: 28 };
      const heights = [41.125, 23.5, 57.375, 28.25];
      const list = createHeightRenderer(
        viewportHeight,
        "bottom",
        heights,
        padding,
      );
      const renderer = list.renderer;

      list.scrollTo({ index: 0, block: "start" }, { duration: 0 });
      renderer.render();

      list.prepend(createHeightItems([19.875]), {
        duration: 200,
        follow: true,
      });
      for (const time of [0, 100, 200]) {
        now.current = time;
        renderer.render();
      }

      const settledFeedback = createFeedback();
      now.current = 200;
      renderer.render(settledFeedback);
      expect(settledFeedback.canAutoFollowTop).toBe(true);

      list.prepend(createHeightItems([27.625]), {
        duration: 200,
        follow: true,
      });
      for (const time of [200, 300, 400]) {
        now.current = time;
        renderer.render();
      }

      const expectedHeights = [27.625, 19.875, ...heights];
      const expectedList = createHeightRenderer(
        viewportHeight,
        "bottom",
        expectedHeights,
        padding,
      );
      const expectedRenderer = expectedList.renderer;
      expectedList.scrollTo({ index: 0, block: "start" }, { duration: 0 });
      expectedRenderer.render();

      expect(list.model.position).toBe(expectedList.model.position);
      expect(list.model.offset).toBeCloseTo(expectedList.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("padded containers keep push auto-follow latched after a settled follow", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const viewportHeight = 168;
      const padding = { top: 24, bottom: 31 };
      const heights = [26.75, 44.125, 31.5, 52.875];
      const list = createHeightRenderer(
        viewportHeight,
        "top",
        heights,
        padding,
      );
      const renderer = list.renderer;

      list.scrollTo(
        { index: heights.length - 1, block: "end" },
        { duration: 0 },
      );
      renderer.render();

      list.append(createHeightItems([18.625]), {
        duration: 200,
        follow: true,
      });
      for (const time of [0, 100, 200]) {
        now.current = time;
        renderer.render();
      }

      const settledFeedback = createFeedback();
      now.current = 200;
      renderer.render(settledFeedback);
      expect(settledFeedback.canAutoFollowBottom).toBe(true);

      list.append(createHeightItems([29.375]), {
        duration: 200,
        follow: true,
      });
      for (const time of [200, 300, 400]) {
        now.current = time;
        renderer.render();
      }

      const expectedHeights = [...heights, 18.625, 29.375];
      const expectedList = createHeightRenderer(
        viewportHeight,
        "top",
        expectedHeights,
        padding,
      );
      const expectedRenderer = expectedList.renderer;
      expectedList.scrollTo(
        { index: expectedHeights.length - 1, block: "end" },
        { duration: 0 },
      );
      expectedRenderer.render();

      expect(list.model.position).toBe(expectedList.model.position);
      expect(list.model.offset).toBeCloseTo(expectedList.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("manual scroll resets the settled auto-follow latch", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const viewportHeight = 100;
      const heights = [40, 40, 40];
      const list = createHeightRenderer(viewportHeight, "top", heights);
      const renderer = list.renderer;

      list.scrollTo(
        { index: heights.length - 1, block: "end" },
        { duration: 0 },
      );
      renderer.render();

      list.append(createHeightItems([30]), {
        duration: 200,
        follow: true,
      });
      for (const time of [0, 100, 200]) {
        now.current = time;
        renderer.render();
      }

      list.scrollBy(-10);
      const expectedPosition = list.model.position;
      const expectedOffset = list.model.offset;

      list.append(createHeightItems([20]), {
        duration: 200,
        follow: true,
      });
      for (const time of [200, 300, 400]) {
        now.current = time;
        renderer.render();
      }

      const expectedList = createHeightRenderer(viewportHeight, "top", [
        ...heights,
        30,
        20,
      ]);
      const expectedRenderer = expectedList.renderer;
      expectedList.model.writeScroll(
        { position: expectedPosition, offset: expectedOffset },
        "internal",
      );
      expectedRenderer.render();

      expect(list.model.position).toBe(expectedList.model.position);
      expect(list.model.offset).toBeCloseTo(expectedList.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("manual scroll before a new frame resets the settled unshift auto-follow latch", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const viewportHeight = 100;
      const heights = [40, 40, 40];
      const list = createHeightRenderer(viewportHeight, "bottom", heights);
      const renderer = list.renderer;

      list.scrollTo({ index: 0, block: "start" }, { duration: 0 });
      renderer.render();

      list.prepend(createHeightItems([30]), {
        duration: 200,
        follow: true,
      });
      for (const time of [0, 100, 200]) {
        now.current = time;
        renderer.render();
      }

      list.scrollBy(-10);
      renderer.render();
      const expectedPosition = list.model.position;
      const expectedOffset = list.model.offset;

      list.prepend(createHeightItems([20]), {
        duration: 200,
        follow: true,
      });
      for (const time of [200, 300, 400]) {
        now.current = time;
        renderer.render();
      }

      const expectedList = createHeightRenderer(viewportHeight, "bottom", [
        20,
        30,
        ...heights,
      ]);
      const expectedRenderer = expectedList.renderer;
      expectedList.model.writeScroll(
        {
          position: expectedPosition == null ? undefined : expectedPosition + 1,
          offset: expectedOffset,
        },
        "internal",
      );
      expectedRenderer.render();

      expect(list.model.position).toBe(expectedList.model.position);
      expect(list.model.offset).toBeCloseTo(expectedList.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("non-boundary jumpTo keeps the settled auto-follow latch until a recompute trigger", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const viewportHeight = 100;
      const heights = [40, 40, 40];
      const list = createHeightRenderer(viewportHeight, "top", heights);
      const renderer = list.renderer;

      list.scrollTo(
        { index: heights.length - 1, block: "end" },
        { duration: 0 },
      );
      renderer.render();

      list.append(createHeightItems([30]), {
        duration: 200,
        follow: true,
      });
      for (const time of [0, 100, 200]) {
        now.current = time;
        renderer.render();
      }

      list.scrollTo({ index: 1 }, { duration: 0 });
      const jumpedFeedback = createFeedback();
      renderer.render(jumpedFeedback);
      expect(jumpedFeedback.canAutoFollowBottom).toBe(true);

      list.append(createHeightItems([20]), {
        duration: 200,
        follow: true,
      });
      for (const time of [200, 300, 400]) {
        now.current = time;
        renderer.render();
      }

      const expectedList = createHeightRenderer(viewportHeight, "top", [
        ...heights,
        30,
        20,
      ]);
      const expectedRenderer = expectedList.renderer;
      expectedList.scrollTo({ edge: "bottom" }, { duration: 0 });
      expectedRenderer.render();

      expect(list.model.position).toBe(expectedList.model.position);
      expect(list.model.offset).toBeCloseTo(expectedList.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("manual scroll cancels an in-flight auto-follow jump", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const list = createHeightRenderer(100, "bottom", [40, 40, 40]);
      const renderer = list.renderer;

      renderer.render();
      list.append(createHeightItems([30]), {
        duration: 200,
        follow: true,
      });

      now.current = 100;
      expect(renderer.render()).toBe(true);

      list.scrollBy(5);
      const expectedPosition = list.model.position;
      const expectedOffset = list.model.offset;

      const expectedList = createHeightRenderer(
        100,
        "bottom",
        [40, 40, 40, 30],
      );
      const expectedRenderer = expectedList.renderer;
      expectedList.model.writeScroll(
        { position: expectedPosition, offset: expectedOffset },
        "internal",
      );

      now.current = 200;
      expect(renderer.render()).toBe(false);
      expectedRenderer.render();
      expect(list.model.position).toBe(expectedList.model.position);
      expect(list.model.offset).toBeCloseTo(expectedList.model.offset);

      now.current = 300;
      renderer.render();
      expect(list.model.position).toBe(expectedList.model.position);
      expect(list.model.offset).toBeCloseTo(expectedList.model.offset);
    } finally {
      restoreNow();
    }
  });
});
