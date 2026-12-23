import { describe, expect, test } from "bun:test";

import type { Box, Context, HitTest, RenderFeedback } from "@src/types";
import {
  createHitNode,
  createNode,
  expectFiniteFeedback,
  expectNaNFeedback,
  type ProbeHit,
} from "@test/helpers/renderer-fixtures";
import {
  createFeedback,
  createHeightItem,
  createHeightItems,
  createListRenderer,
} from "@test/helpers/virtualized-fixtures";

type C = CanvasRenderingContext2D;

const heights = (values: readonly number[]) => ({
  items: createHeightItems(values),
  key: (item: { key: number }) => item.key,
  renderItem: (item: { height: number }) => createNode(item.height),
});

describe("virtualized visible window", () => {
  test("collapsed runs at flush edges count towards auto-follow", () => {
    const list = createListRenderer(100, {
      anchorMode: "top",
      ...heights([0, 0, 40, 60, 0, 0]),
    });
    const feedback = createFeedback();
    list.renderer.render(feedback);
    expect(feedback.canAutoFollowTop).toBe(true);
    expect(feedback.canAutoFollowBottom).toBe(true);
    expect(feedback.minIdx).toBe(2);
    expect(feedback.maxIdx).toBe(3);
  });

  test("a prepend cannot hide a manual scroll during a jump", () => {
    const list = createListRenderer(80, {
      anchorMode: "top",
      ...heights([40, 40, 40, 40, 40]),
    });
    list.renderer.render();
    list.scrollTo({ edge: "bottom" }, { duration: 400 });
    list.renderer.render();
    const offset = list.model.offset;
    list.scrollBy(-10);
    list.prepend(createHeightItems([30]));
    expect(list.renderer.render()).toBe(false);
    expect(list.model.position).toBe(1);
    expect(list.model.offset).toBeCloseTo(offset - 10);
  });

  for (const anchorMode of ["top", "bottom"] as const) {
    test(`${anchorMode} clamps large scrolls and reverses without residual offset`, () => {
      const list = createListRenderer(130, {
        anchorMode,
        padding: { top: 10, bottom: 20 },
        ...heights([40, 40, 40, 40, 40]),
      });
      const feedback = createFeedback();
      function scroll(delta: number, expectedMin: number, expectedMax: number) {
        list.scrollBy(delta);
        list.renderer.render(feedback);
        expect(list.model.position!).toBeGreaterThanOrEqual(0);
        expect(list.model.position!).toBeLessThan(list.length);
        expect(feedback.min).toBeCloseTo(expectedMin);
        expect(feedback.max).toBeCloseTo(expectedMax);
      }

      list.renderer.render();
      scroll(anchorMode === "bottom" ? 60 : -40, 1, 3.5);
      scroll(-80, 2.5, 5);
      scroll(10, 2.25, 4.75);
      scroll(500, 0, 2.5);
      scroll(-500, 2.5, 5);
      scroll(0, 2.5, 5);
      scroll(20, 2, 4.5);
    });
  }

  test("a static zero-height tail does not suppress backfill", () => {
    const list = createListRenderer(100, {
      anchorMode: "top",
      ...heights([40, 40, 40, 40, 0]),
    });
    list.scrollBy(-120);
    const feedback = createFeedback();
    list.renderer.render(feedback);
    expect(feedback.min).toBeCloseTo(1.5);
    expect(feedback.max).toBeCloseTo(4);
  });

  test("top-anchor hittest is stable before the first render", () => {
    const hits: ProbeHit[] = [];
    const node = createHitNode(20, hits);
    const list = createListRenderer(100, {
      anchorMode: "top",
      items: [createHeightItem(20)],
      key: (item) => item.key,
      renderItem: () => node,
    });

    expect(list.model.position).toBeUndefined();

    expect(list.hitTest({ x: 12, y: 10, type: "click" })).toBe(true);
    expect(hits).toEqual([{ x: 12, y: 10 }]);
    expect(list.model.position).toBeUndefined();
    expect(list.model.offset).toBe(0);

    list.renderer.render();
    expect(list.model.position).toBe(0);
    expect(list.model.offset).toBe(0);
    expect(list.hitTest({ x: 12, y: 10, type: "click" })).toBe(true);
    expect(hits.at(-1)).toEqual({ x: 12, y: 10 });
    expect(list.hitTest({ x: 12, y: 40, type: "click" })).toBe(false);
  });

  test("bottom-anchor hittest is stable before the first render", () => {
    const hits: ProbeHit[] = [];
    const node = createHitNode(20, hits);
    const list = createListRenderer(100, {
      anchorMode: "bottom",
      items: [createHeightItem(20)],
      key: (item) => item.key,
      renderItem: () => node,
    });

    expect(list.model.position).toBeUndefined();

    expect(list.hitTest({ x: 16, y: 10, type: "click" })).toBe(true);
    expect(hits).toEqual([{ x: 16, y: 10 }]);
    expect(list.model.position).toBeUndefined();
    expect(list.model.offset).toBe(0);

    list.renderer.render();
    expect(list.model.position).toBe(0);
    expect(list.model.offset).toBe(0);
    expect(list.hitTest({ x: 16, y: 10, type: "click" })).toBe(true);
    expect(hits.at(-1)).toEqual({ x: 16, y: 10 });
    expect(list.hitTest({ x: 16, y: 40, type: "click" })).toBe(false);
  });

  test("bottom underflow alignment places short-list hittest at the rendered bottom edge", () => {
    const hits: ProbeHit[] = [];
    const node = createHitNode(20, hits);
    const list = createListRenderer(100, {
      anchorMode: "top",
      underflowAlign: "bottom",
      items: [createHeightItem(20)],
      key: (item) => item.key,
      renderItem: () => node,
    });

    expect(list.hitTest({ x: 12, y: 10, type: "click" })).toBe(false);
    expect(list.hitTest({ x: 12, y: 90, type: "click" })).toBe(true);
    expect(hits).toEqual([{ x: 12, y: 10 }]);

    list.renderer.render();
    expect(list.model.position).toBe(0);
    expect(list.model.offset).toBe(0);
    expect(list.hitTest({ x: 12, y: 10, type: "click" })).toBe(false);
    expect(list.hitTest({ x: 12, y: 90, type: "click" })).toBe(true);
    expect(hits.at(-1)).toEqual({ x: 12, y: 10 });
  });

  test("top-anchor render and hittest inspect the same visible window", () => {
    const items = createHeightItems([0, 1, 2, 3, 4, 5]);
    const key = (item: { key: number }) => item.key;

    const renderSeen: number[] = [];
    const renderList = createListRenderer(60, {
      anchorMode: "top",
      items,
      key,
      renderItem: (item) => {
        renderSeen.push(item.height);
        return createNode(20);
      },
    });
    renderList.renderer.render();

    const hittestSeen: number[] = [];
    const hittestList = createListRenderer(60, {
      anchorMode: "top",
      items,
      key,
      renderItem: (item) => {
        hittestSeen.push(item.height);
        return createNode(20);
      },
    });
    hittestList.hitTest({ x: 0, y: 25, type: "click" });

    expect(hittestSeen).toEqual(renderSeen);
  });

  test("bottom-anchor hittest scales with the visible window instead of the full history", () => {
    const items = createHeightItems(Array.from({ length: 1000 }, () => 12));
    const measureCount = { count: 0 };
    const list = createListRenderer(120, {
      anchorMode: "bottom",
      items,
      key: (item) => item.key,
      renderItem: () => ({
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
      }),
    });

    list.hitTest({ x: 0, y: 60, type: "hover" });

    expect(measureCount.count).toBeLessThan(20);
  });

  test("top-anchor reports a monotonic visible range for an oversized item", () => {
    const list = createListRenderer(100, {
      anchorMode: "top",
      ...heights([200]),
    });

    const feedback = createFeedback();
    list.renderer.render(feedback);

    expect(feedback.minIdx).toBe(0);
    expect(feedback.maxIdx).toBe(0);
    expect(feedback.min).toBeCloseTo(0);
    expect(feedback.max).toBeCloseTo(0.5);
    expect(feedback.max).toBeGreaterThanOrEqual(feedback.min);
    expect(feedback.canAutoFollowTop).toBe(true);
    expect(feedback.canAutoFollowBottom).toBe(false);
  });

  test("bottom-anchor reports a monotonic visible range for an oversized item", () => {
    const list = createListRenderer(100, {
      anchorMode: "bottom",
      ...heights([200]),
    });

    const feedback = createFeedback();
    list.renderer.render(feedback);

    expect(feedback.minIdx).toBe(0);
    expect(feedback.maxIdx).toBe(0);
    expect(feedback.min).toBeCloseTo(0.5);
    expect(feedback.max).toBeCloseTo(1);
    expect(feedback.max).toBeGreaterThanOrEqual(feedback.min);
    expect(feedback.canAutoFollowTop).toBe(false);
    expect(feedback.canAutoFollowBottom).toBe(true);
  });

  test("top-anchor keeps feedback finite and smooth while crossing into an oversized item", () => {
    const list = createListRenderer(100, {
      anchorMode: "top",
      ...heights([40, 300, 40]),
    });

    let previous: RenderFeedback | undefined;
    for (const delta of [0, -10, -10, -10, -10, -10, -10, -10, -10]) {
      list.scrollBy(delta);
      const feedback = createFeedback();
      list.renderer.render(feedback);

      expectFiniteFeedback(feedback);
      if (previous != null) {
        expect(feedback.min).toBeGreaterThanOrEqual(previous.min);
        expect(feedback.max).toBeGreaterThanOrEqual(previous.max);
        expect(feedback.min - previous.min).toBeLessThanOrEqual(
          0.25 + Number.EPSILON,
        );
        expect(feedback.max - previous.max).toBeLessThanOrEqual(
          0.25 + Number.EPSILON,
        );
      }

      previous = { ...feedback };
    }
  });

  test("bottom-anchor keeps feedback finite and smooth while crossing into an oversized item", () => {
    const list = createListRenderer(100, {
      anchorMode: "bottom",
      ...heights([40, 300, 40]),
    });

    let previous: RenderFeedback | undefined;
    for (const delta of [0, 10, 10, 10, 10, 10, 10, 10, 10]) {
      list.scrollBy(delta);
      const feedback = createFeedback();
      list.renderer.render(feedback);

      expectFiniteFeedback(feedback);
      if (previous != null) {
        expect(feedback.min).toBeLessThanOrEqual(previous.min);
        expect(feedback.max).toBeLessThanOrEqual(previous.max);
        expect(previous.min - feedback.min).toBeLessThanOrEqual(
          0.25 + Number.EPSILON,
        );
        expect(previous.max - feedback.max).toBeLessThanOrEqual(
          0.25 + Number.EPSILON,
        );
      }

      previous = { ...feedback };
    }
  });

  test("top-anchor reports edge indices for mixed partially visible items", () => {
    const list = createListRenderer(100, {
      anchorMode: "top",
      ...heights([50, 50, 50]),
    });
    list.scrollBy(-25);

    const feedback = createFeedback();
    list.renderer.render(feedback);

    expect(feedback.minIdx).toBe(0);
    expect(feedback.maxIdx).toBe(2);
    expect(feedback.min).toBeCloseTo(0.5);
    expect(feedback.max).toBeCloseTo(2.5);
  });

  test("bottom-anchor reports edge indices for mixed partially visible items", () => {
    const list = createListRenderer(100, {
      anchorMode: "bottom",
      ...heights([50, 50, 50]),
    });
    list.scrollBy(25);

    const feedback = createFeedback();
    list.renderer.render(feedback);

    expect(feedback.minIdx).toBe(0);
    expect(feedback.maxIdx).toBe(2);
    expect(feedback.min).toBeCloseTo(0.5);
    expect(feedback.max).toBeCloseTo(2.5);
  });

  test("renderer resets a reused feedback object when no items are visible", () => {
    const list = createListRenderer(100, {
      anchorMode: "top",
      ...heights([200]),
    });

    const feedback = createFeedback();
    list.renderer.render(feedback);
    expectFiniteFeedback(feedback);

    list.replace([]);
    list.renderer.render(feedback);
    expectNaNFeedback(feedback);
    expect(feedback.canAutoFollowTop).toBe(false);
    expect(feedback.canAutoFollowBottom).toBe(false);
  });

  test("zero-height items do not contaminate feedback", () => {
    const list = createListRenderer(100, {
      anchorMode: "top",
      ...heights([50, 0, 100]),
    });

    const feedback = createFeedback();
    list.renderer.render(feedback);

    expectFiniteFeedback(feedback);
    expect(feedback.minIdx).toBe(0);
    expect(feedback.maxIdx).toBe(2);
    expect(feedback.min).toBeCloseTo(0);
    expect(feedback.max).toBeCloseTo(2.5);
  });

  test("feedback reports top and bottom auto-follow capabilities from the rendered window", () => {
    const list = createListRenderer(100, {
      anchorMode: "top",
      ...heights([50, 50, 50]),
    });

    const topFeedback = createFeedback();
    list.renderer.render(topFeedback);
    expect(topFeedback.canAutoFollowTop).toBe(true);
    expect(topFeedback.canAutoFollowBottom).toBe(false);

    list.scrollBy(-25);
    const middleFeedback = createFeedback();
    list.renderer.render(middleFeedback);
    expect(middleFeedback.canAutoFollowTop).toBe(false);
    expect(middleFeedback.canAutoFollowBottom).toBe(false);

    list.scrollTo({ edge: "bottom" }, { duration: 0 });
    const bottomFeedback = createFeedback();
    list.renderer.render(bottomFeedback);
    expect(bottomFeedback.canAutoFollowTop).toBe(false);
    expect(bottomFeedback.canAutoFollowBottom).toBe(true);
  });

  test("short fully visible lists can auto-follow both boundaries", () => {
    const list = createListRenderer(120, {
      anchorMode: "top",
      ...heights([20, 20]),
    });

    const feedback = createFeedback();
    list.renderer.render(feedback);

    expect(feedback.canAutoFollowTop).toBe(true);
    expect(feedback.canAutoFollowBottom).toBe(true);
  });

  test("viewport width changes strictly recompute the latched auto-follow state", () => {
    const list = createListRenderer(100, {
      anchorMode: "top",
      ...heights([0]),
      renderItem: () => ({
        measure(ctx: Context<C>): Box {
          return {
            width: 320,
            height: (ctx.constraints?.maxWidth ?? 320) <= 160 ? 120 : 40,
          };
        },
        draw(_ctx: Context<C>, _x: number, _y: number): boolean {
          return false;
        },
        hittest(_ctx: Context<C>, _test: HitTest): boolean {
          return false;
        },
      }),
    });

    const wideFeedback = createFeedback();
    list.renderer.render(wideFeedback);
    expect(wideFeedback.canAutoFollowTop).toBe(true);
    expect(wideFeedback.canAutoFollowBottom).toBe(true);

    (
      list.renderer.graphics.canvas as unknown as { clientWidth: number }
    ).clientWidth = 120;

    const narrowFeedback = createFeedback();
    list.renderer.render(narrowFeedback);
    expect(narrowFeedback.canAutoFollowTop).toBe(true);
    expect(narrowFeedback.canAutoFollowBottom).toBe(false);
  });

  test("padding areas still draw content and allow hittest while feedback only counts the content viewport", () => {
    const hits: ProbeHit[] = [];
    const list = createListRenderer(100, {
      anchorMode: "top",
      padding: { top: 10, bottom: 10 },
      ...heights([50, 50]),
      renderItem: (item) => createHitNode(item.height, hits),
    });

    const feedback = createFeedback();
    list.renderer.render(feedback);

    expect(list.hitTest({ x: 10, y: 95, type: "click" })).toBe(true);
    expect(hits.at(-1)).toEqual({ x: 10, y: 35 });
    expect(feedback.minIdx).toBe(0);
    expect(feedback.maxIdx).toBe(1);
    expect(feedback.min).toBeCloseTo(0);
    expect(feedback.max).toBeCloseTo(1.6);
  });

  test("collapsed content viewport still allows draw and hittest through padding while feedback stays empty", () => {
    const hits: ProbeHit[] = [];
    const list = createListRenderer(100, {
      anchorMode: "top",
      padding: { top: 60, bottom: 50 },
      ...heights([30]),
      renderItem: (item) => createHitNode(item.height, hits),
    });

    const feedback = createFeedback();
    list.renderer.render(feedback);

    expect(list.hitTest({ x: 10, y: 70, type: "click" })).toBe(true);
    expect(hits.at(-1)).toEqual({ x: 10, y: 10 });
    expectNaNFeedback(feedback);
  });

  test("item rendering is cached by identity across render and hittest", () => {
    const hits: ProbeHit[] = [];
    let builds = 0;
    const list = createListRenderer(100, {
      anchorMode: "top",
      items: [{ id: 0 }],
      key: (item) => item.id,
      renderItem: () => {
        builds += 1;
        return createHitNode(20, hits);
      },
    });

    list.renderer.render();
    list.renderer.render();
    expect(builds).toBe(1);
    expect(list.hitTest({ x: 12, y: 10, type: "click" })).toBe(true);
    expect(builds).toBe(1);
    expect(hits.at(-1)).toEqual({ x: 12, y: 10 });
  });

  test("cacheSize 0 rebuilds rendered items on every render and hittest entry", () => {
    const hits: ProbeHit[] = [];
    let builds = 0;
    const list = createListRenderer(100, {
      anchorMode: "top",
      items: [{ id: 0 }],
      key: (item) => item.id,
      cacheSize: 0,
      renderItem: () => {
        builds += 1;
        return createHitNode(20, hits);
      },
    });

    list.renderer.render();
    expect(builds).toBe(1);
    list.renderer.render();
    expect(builds).toBe(2);
    expect(list.hitTest({ x: 12, y: 10, type: "click" })).toBe(true);
    expect(builds).toBe(3);
    expect(hits.at(-1)).toEqual({ x: 12, y: 10 });
  });

  test("item cache evicts least recently used items and clears on reset", () => {
    const items = [{ id: 0 }, { id: 1 }, { id: 2 }];
    const built: number[] = [];
    const list = createListRenderer(60, {
      anchorMode: "top",
      cacheSize: 2,
      items,
      key: (item) => item.id,
      renderItem: (item) => {
        built.push(item.id);
        return createNode(200);
      },
    });

    const renderSequence = () => {
      for (const index of [0, 1, 0, 2, 1]) {
        list.model.writeScroll({ position: index, offset: -30 }, "internal");
        list.renderer.render();
      }
    };

    renderSequence();
    expect(built).toEqual([0, 1, 2, 1]);

    list.replace(items);
    renderSequence();
    expect(built).toEqual([0, 1, 2, 1, 0, 1, 2, 1]);
  });
});
