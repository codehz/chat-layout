import { describe, expect, test } from "bun:test";

import { ListRenderer, ListState } from "@src/renderer";
import { writeInternalListScrollState } from "@src/renderer/list-state";
import type { Box, Context, HitTest, RenderFeedback } from "@src/types";
import { createGraphics } from "@test/helpers/graphics";
import {
  createHitNode,
  createNode,
  expectFiniteFeedback,
  expectNaNFeedback,
  type ProbeHit,
} from "@test/helpers/renderer-fixtures";
import {
  createFeedback,
  createListRenderer,
} from "@test/helpers/virtualized-fixtures";

type C = CanvasRenderingContext2D;

describe("virtualized visible window", () => {
  test("collapsed runs at flush edges count towards auto-follow", () => {
    const list = new ListState([0, 0, 40, 60, 0, 0]);
    const renderer = createListRenderer(100, {
      anchorMode: "top",
      list,
      renderItem: (height) => createNode(height),
    });
    const feedback = createFeedback();
    renderer.render(feedback);
    expect(feedback.canAutoFollowTop).toBe(true);
    expect(feedback.canAutoFollowBottom).toBe(true);
    expect(feedback.minIdx).toBe(2);
    expect(feedback.maxIdx).toBe(3);
  });

  test("a prepend cannot hide a manual scroll during a jump", () => {
    const list = new ListState([40, 40, 40, 40, 40]);
    const renderer = createListRenderer(80, {
      anchorMode: "top",
      list,
      renderItem: (height) => createNode(height),
    });
    renderer.render();
    list.scrollToBottom({ duration: 400 });
    renderer.render();
    const offset = list.offset;
    list.applyScroll(-10);
    list.unshift(30);
    expect(renderer.render()).toBe(false);
    expect(list.position).toBe(1);
    expect(list.offset).toBeCloseTo(offset - 10);
  });

  for (const anchorMode of ["top", "bottom"] as const) {
    test(`${anchorMode} clamps large scrolls and reverses without residual offset`, () => {
      const list = new ListState([40, 40, 40, 40, 40]);
      const renderer = createListRenderer(130, {
        anchorMode,
        padding: { top: 10, bottom: 20 },
        list,
        renderItem: (height) => createNode(height),
      });
      const feedback = createFeedback();
      function scroll(delta: number, expectedMin: number, expectedMax: number) {
        list.applyScroll(delta);
        renderer.render(feedback);
        expect(list.position!).toBeGreaterThanOrEqual(0);
        expect(list.position!).toBeLessThan(list.length);
        expect(feedback.min).toBeCloseTo(expectedMin);
        expect(feedback.max).toBeCloseTo(expectedMax);
      }

      renderer.render();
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
    const list = new ListState([40, 40, 40, 40, 0]);
    const renderer = createListRenderer(100, {
      anchorMode: "top",
      list,
      renderItem: (height) => createNode(height),
    });
    list.applyScroll(-120);
    const feedback = createFeedback();
    renderer.render(feedback);
    expect(feedback.min).toBeCloseTo(1.5);
    expect(feedback.max).toBeCloseTo(4);
  });

  test("top-anchor hittest is stable before the first render", () => {
    const hits: ProbeHit[] = [];
    const list = new ListState<number>();
    list.push(20);
    const node = createHitNode(20, hits);
    const renderer = createListRenderer(100, {
      anchorMode: "top",
      list,
      renderItem: () => node,
    });

    expect(list.position).toBeUndefined();

    expect(renderer.hittest({ x: 12, y: 10, type: "click" })).toBe(true);
    expect(hits).toEqual([{ x: 12, y: 10 }]);
    expect(list.position).toBeUndefined();
    expect(list.offset).toBe(0);

    renderer.render();
    expect(list.position).toBe(0);
    expect(list.offset).toBe(0);
    expect(renderer.hittest({ x: 12, y: 10, type: "click" })).toBe(true);
    expect(hits.at(-1)).toEqual({ x: 12, y: 10 });
    expect(renderer.hittest({ x: 12, y: 40, type: "click" })).toBe(false);
  });

  test("bottom-anchor hittest is stable before the first render", () => {
    const hits: ProbeHit[] = [];
    const list = new ListState<number>();
    list.push(20);
    const node = createHitNode(20, hits);
    const renderer = createListRenderer(100, {
      anchorMode: "bottom",
      list,
      renderItem: () => node,
    });

    expect(list.position).toBeUndefined();

    expect(renderer.hittest({ x: 16, y: 10, type: "click" })).toBe(true);
    expect(hits).toEqual([{ x: 16, y: 10 }]);
    expect(list.position).toBeUndefined();
    expect(list.offset).toBe(0);

    renderer.render();
    expect(list.position).toBe(0);
    expect(list.offset).toBe(0);
    expect(renderer.hittest({ x: 16, y: 10, type: "click" })).toBe(true);
    expect(hits.at(-1)).toEqual({ x: 16, y: 10 });
    expect(renderer.hittest({ x: 16, y: 40, type: "click" })).toBe(false);
  });

  test("bottom underflow alignment places short-list hittest at the rendered bottom edge", () => {
    const hits: ProbeHit[] = [];
    const list = new ListState<number>();
    list.push(20);
    const node = createHitNode(20, hits);
    const renderer = createListRenderer(100, {
      anchorMode: "top",
      underflowAlign: "bottom",
      list,
      renderItem: () => node,
    });

    expect(renderer.hittest({ x: 12, y: 10, type: "click" })).toBe(false);
    expect(renderer.hittest({ x: 12, y: 90, type: "click" })).toBe(true);
    expect(hits).toEqual([{ x: 12, y: 10 }]);

    renderer.render();
    expect(list.position).toBe(0);
    expect(list.offset).toBe(0);
    expect(renderer.hittest({ x: 12, y: 10, type: "click" })).toBe(false);
    expect(renderer.hittest({ x: 12, y: 90, type: "click" })).toBe(true);
    expect(hits.at(-1)).toEqual({ x: 12, y: 10 });
  });

  test("top-anchor render and hittest inspect the same visible window", () => {
    const list = new ListState<number>();
    list.push(0, 1, 2, 3, 4, 5);

    const renderSeen: number[] = [];
    const renderRenderer = createListRenderer(60, {
      anchorMode: "top",
      list,
      renderItem: (item) => {
        renderSeen.push(item);
        return createNode(20);
      },
    });
    renderRenderer.render();

    const hittestSeen: number[] = [];
    const hittestRenderer = createListRenderer(60, {
      anchorMode: "top",
      list,
      renderItem: (item) => {
        hittestSeen.push(item);
        return createNode(20);
      },
    });
    hittestRenderer.hittest({ x: 0, y: 25, type: "click" });

    expect(hittestSeen).toEqual(renderSeen);
  });

  test("bottom-anchor hittest scales with the visible window instead of the full history", () => {
    const items = Array.from({ length: 1000 }, (_, idx) => idx);
    const measureCount = { count: 0 };
    const list = new ListState<number>();
    list.pushAll(items);

    const renderer = createListRenderer(120, {
      anchorMode: "bottom",
      list,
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

    renderer.hittest({ x: 0, y: 60, type: "hover" });

    expect(measureCount.count).toBeLessThan(20);
  });

  test("top-anchor reports a monotonic visible range for an oversized item", () => {
    const list = new ListState<number>();
    list.push(200);

    const renderer = createListRenderer(100, {
      anchorMode: "top",
      list,
      renderItem: (height) => createNode(height),
    });

    const feedback = createFeedback();
    renderer.render(feedback);

    expect(feedback.minIdx).toBe(0);
    expect(feedback.maxIdx).toBe(0);
    expect(feedback.min).toBeCloseTo(0);
    expect(feedback.max).toBeCloseTo(0.5);
    expect(feedback.max).toBeGreaterThanOrEqual(feedback.min);
    expect(feedback.canAutoFollowTop).toBe(true);
    expect(feedback.canAutoFollowBottom).toBe(false);
  });

  test("bottom-anchor reports a monotonic visible range for an oversized item", () => {
    const list = new ListState<number>();
    list.push(200);

    const renderer = createListRenderer(100, {
      anchorMode: "bottom",
      list,
      renderItem: (height) => createNode(height),
    });

    const feedback = createFeedback();
    renderer.render(feedback);

    expect(feedback.minIdx).toBe(0);
    expect(feedback.maxIdx).toBe(0);
    expect(feedback.min).toBeCloseTo(0.5);
    expect(feedback.max).toBeCloseTo(1);
    expect(feedback.max).toBeGreaterThanOrEqual(feedback.min);
    expect(feedback.canAutoFollowTop).toBe(false);
    expect(feedback.canAutoFollowBottom).toBe(true);
  });

  test("top-anchor keeps feedback finite and smooth while crossing into an oversized item", () => {
    const list = new ListState<number>();
    list.push(40, 300, 40);

    const renderer = createListRenderer(100, {
      anchorMode: "top",
      list,
      renderItem: (height) => createNode(height),
    });

    let previous: RenderFeedback | undefined;
    for (const delta of [0, -10, -10, -10, -10, -10, -10, -10, -10]) {
      list.applyScroll(delta);
      const feedback = createFeedback();
      renderer.render(feedback);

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
    const list = new ListState<number>();
    list.push(40, 300, 40);

    const renderer = createListRenderer(100, {
      anchorMode: "bottom",
      list,
      renderItem: (height) => createNode(height),
    });

    let previous: RenderFeedback | undefined;
    for (const delta of [0, 10, 10, 10, 10, 10, 10, 10, 10]) {
      list.applyScroll(delta);
      const feedback = createFeedback();
      renderer.render(feedback);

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
    const list = new ListState<number>();
    list.push(50, 50, 50);
    list.applyScroll(-25);

    const renderer = createListRenderer(100, {
      anchorMode: "top",
      list,
      renderItem: (height) => createNode(height),
    });

    const feedback = createFeedback();
    renderer.render(feedback);

    expect(feedback.minIdx).toBe(0);
    expect(feedback.maxIdx).toBe(2);
    expect(feedback.min).toBeCloseTo(0.5);
    expect(feedback.max).toBeCloseTo(2.5);
  });

  test("bottom-anchor reports edge indices for mixed partially visible items", () => {
    const list = new ListState<number>();
    list.push(50, 50, 50);
    list.applyScroll(25);

    const renderer = createListRenderer(100, {
      anchorMode: "bottom",
      list,
      renderItem: (height) => createNode(height),
    });

    const feedback = createFeedback();
    renderer.render(feedback);

    expect(feedback.minIdx).toBe(0);
    expect(feedback.maxIdx).toBe(2);
    expect(feedback.min).toBeCloseTo(0.5);
    expect(feedback.max).toBeCloseTo(2.5);
  });

  test("renderer resets a reused feedback object when no items are visible", () => {
    const list = new ListState<number>();
    list.push(200);

    const renderer = createListRenderer(100, {
      anchorMode: "top",
      list,
      renderItem: (height) => createNode(height),
    });

    const feedback = createFeedback();
    renderer.render(feedback);
    expectFiniteFeedback(feedback);

    list.reset();
    renderer.render(feedback);
    expectNaNFeedback(feedback);
    expect(feedback.canAutoFollowTop).toBe(false);
    expect(feedback.canAutoFollowBottom).toBe(false);
  });

  test("zero-height items do not contaminate feedback", () => {
    const list = new ListState<number>();
    list.push(50, 0, 100);

    const renderer = createListRenderer(100, {
      anchorMode: "top",
      list,
      renderItem: (height) => createNode(height),
    });

    const feedback = createFeedback();
    renderer.render(feedback);

    expectFiniteFeedback(feedback);
    expect(feedback.minIdx).toBe(0);
    expect(feedback.maxIdx).toBe(2);
    expect(feedback.min).toBeCloseTo(0);
    expect(feedback.max).toBeCloseTo(2.5);
  });

  test("feedback reports top and bottom auto-follow capabilities from the rendered window", () => {
    const list = new ListState<number>();
    list.push(50, 50, 50);

    const renderer = createListRenderer(100, {
      anchorMode: "top",
      list,
      renderItem: (height) => createNode(height),
    });

    const topFeedback = createFeedback();
    renderer.render(topFeedback);
    expect(topFeedback.canAutoFollowTop).toBe(true);
    expect(topFeedback.canAutoFollowBottom).toBe(false);

    list.applyScroll(-25);
    const middleFeedback = createFeedback();
    renderer.render(middleFeedback);
    expect(middleFeedback.canAutoFollowTop).toBe(false);
    expect(middleFeedback.canAutoFollowBottom).toBe(false);

    list.scrollToBottom({ animated: false });
    const bottomFeedback = createFeedback();
    renderer.render(bottomFeedback);
    expect(bottomFeedback.canAutoFollowTop).toBe(false);
    expect(bottomFeedback.canAutoFollowBottom).toBe(true);
  });

  test("short fully visible lists can auto-follow both boundaries", () => {
    const list = new ListState<number>();
    list.push(20, 20);

    const renderer = createListRenderer(120, {
      anchorMode: "top",
      list,
      renderItem: (height) => createNode(height),
    });

    const feedback = createFeedback();
    renderer.render(feedback);

    expect(feedback.canAutoFollowTop).toBe(true);
    expect(feedback.canAutoFollowBottom).toBe(true);
  });

  test("viewport width changes strictly recompute the latched auto-follow state", () => {
    const list = new ListState<number>();
    list.push(0);

    const renderer = createListRenderer(100, {
      anchorMode: "top",
      list,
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
    renderer.render(wideFeedback);
    expect(wideFeedback.canAutoFollowTop).toBe(true);
    expect(wideFeedback.canAutoFollowBottom).toBe(true);

    (
      renderer.graphics.canvas as unknown as { clientWidth: number }
    ).clientWidth = 120;

    const narrowFeedback = createFeedback();
    renderer.render(narrowFeedback);
    expect(narrowFeedback.canAutoFollowTop).toBe(true);
    expect(narrowFeedback.canAutoFollowBottom).toBe(false);
  });

  test("padding areas still draw content and allow hittest while feedback only counts the content viewport", () => {
    const hits: ProbeHit[] = [];
    const list = new ListState<number>();
    list.push(50, 50);

    const renderer = createListRenderer(100, {
      anchorMode: "top",
      padding: { top: 10, bottom: 10 },
      list,
      renderItem: (height) => createHitNode(height, hits),
    });

    const feedback = createFeedback();
    renderer.render(feedback);

    expect(renderer.hittest({ x: 10, y: 95, type: "click" })).toBe(true);
    expect(hits.at(-1)).toEqual({ x: 10, y: 35 });
    expect(feedback.minIdx).toBe(0);
    expect(feedback.maxIdx).toBe(1);
    expect(feedback.min).toBeCloseTo(0);
    expect(feedback.max).toBeCloseTo(1.6);
  });

  test("collapsed content viewport still allows draw and hittest through padding while feedback stays empty", () => {
    const hits: ProbeHit[] = [];
    const list = new ListState<number>();
    list.push(30);

    const renderer = createListRenderer(100, {
      anchorMode: "top",
      padding: { top: 60, bottom: 50 },
      list,
      renderItem: (height) => createHitNode(height, hits),
    });

    const feedback = createFeedback();
    renderer.render(feedback);

    expect(renderer.hittest({ x: 10, y: 70, type: "click" })).toBe(true);
    expect(hits.at(-1)).toEqual({ x: 10, y: 10 });
    expectNaNFeedback(feedback);
  });

  test("item rendering is cached by identity across render and hittest", () => {
    const hits: ProbeHit[] = [];
    const list = new ListState([{ id: 0 }]);
    let builds = 0;
    const renderer = new ListRenderer(createGraphics(100), {
      anchorMode: "top",
      list,
      renderItem: () => {
        builds += 1;
        return createHitNode(20, hits);
      },
    });

    renderer.render();
    renderer.render();
    expect(builds).toBe(1);
    expect(renderer.hittest({ x: 12, y: 10, type: "click" })).toBe(true);
    expect(builds).toBe(1);
    expect(hits.at(-1)).toEqual({ x: 12, y: 10 });
  });

  test("itemCacheSize 0 rebuilds rendered items on every render and hittest entry", () => {
    const hits: ProbeHit[] = [];
    const list = new ListState([{ id: 0 }]);
    let builds = 0;
    const renderer = new ListRenderer(createGraphics(100), {
      anchorMode: "top",
      list,
      itemCacheSize: 0,
      renderItem: () => {
        builds += 1;
        return createHitNode(20, hits);
      },
    });

    renderer.render();
    expect(builds).toBe(1);
    renderer.render();
    expect(builds).toBe(2);
    expect(renderer.hittest({ x: 12, y: 10, type: "click" })).toBe(true);
    expect(builds).toBe(3);
    expect(hits.at(-1)).toEqual({ x: 12, y: 10 });
  });

  test("item cache evicts least recently used items and clears on reset", () => {
    const items = [{ id: 0 }, { id: 1 }, { id: 2 }];
    const list = new ListState(items);
    const built: number[] = [];
    const renderer = new ListRenderer(createGraphics(60), {
      anchorMode: "top",
      itemCacheSize: 2,
      list,
      renderItem: (item) => {
        built.push(item.id);
        return createNode(200);
      },
    });

    const renderSequence = () => {
      for (const index of [0, 1, 0, 2, 1]) {
        writeInternalListScrollState(list, { position: index, offset: -30 });
        renderer.render();
      }
    };

    renderSequence();
    expect(built).toEqual([0, 1, 2, 1]);

    list.reset(items);
    renderSequence();
    expect(built).toEqual([0, 1, 2, 1, 0, 1, 2, 1]);
  });
});
