import { describe, expect, test } from "bun:test";

import { mockPerformanceNow } from "@test/helpers/graphics";
import {
  createBottomTrackedRenderer as createBottomRenderer,
  createFeedback,
  createTopTrackedRenderer as createTopRenderer,
  type DrawProbe,
  expectFiniteFeedback,
  readDrawY,
  type VirtualizedProbeItem,
} from "@test/helpers/virtualized-fixtures";

type Item = VirtualizedProbeItem;

describe("delete animation", () => {
  test("remove hard-cuts by default", () => {
    const draws: DrawProbe[] = [];
    const item = { id: "item", height: 20 };
    const { list, renderer } = createTopRenderer(
      [item, { id: "tail", height: 10 }],
      draws,
    );
    renderer.render();
    draws.length = 0;

    list.remove(item.id);
    renderer.render();
    expect(draws.map((d) => d.id)).toEqual(["tail"]);
    expect(Array.from(list, (i) => i.id)).toEqual(["tail"]);
  });

  test("top-anchor fades out and shrinks slot height when deleting", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const item = { id: "item", height: 20 };
      const { list, renderer } = createTopRenderer(
        [item, { id: "tail", height: 10 }],
        draws,
      );

      renderer.render();
      draws.length = 0;
      list.remove(item.id, { duration: 100 });

      const feedbackAtStart = createFeedback();
      expect(renderer.render(feedbackAtStart)).toBe(true);
      expect(draws.map((d) => d.id)).toEqual(["item", "tail"]);
      expect(draws.find((d) => d.id === "item")?.alpha).toBeCloseTo(1);
      expect(draws.find((d) => d.id === "tail")?.y).toBeCloseTo(20);
      expectFiniteFeedback(feedbackAtStart);
      expect(Array.from(list, (i) => i.id)).toEqual(["tail"]);

      now.current = 50;
      draws.length = 0;
      const feedbackAtMid = createFeedback();
      expect(renderer.render(feedbackAtMid)).toBe(true);
      expect(draws.map((d) => d.id)).toEqual(["item", "tail"]);
      expect(draws.find((d) => d.id === "item")?.alpha).toBeCloseTo(0.5);
      expect(draws.find((d) => d.id === "tail")?.y).toBeCloseTo(10);
      expectFiniteFeedback(feedbackAtMid);
      expect(Array.from(list, (i) => i.id)).toEqual(["tail"]);

      now.current = 100;
      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(draws.map((d) => d.id)).toEqual(["tail"]);
      expect(draws.find((d) => d.id === "tail")?.y).toBeCloseTo(0);
      expect(Array.from(list, (i) => i.id)).toEqual(["tail"]);
    } finally {
      restoreNow();
    }
  });

  test("top-anchor bottom-underflow reflows a deleted leading item with the flow layout", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const head = { id: "head", height: 40 };
      const { list, renderer } = createTopRenderer(
        [head, { id: "tail", height: 40 }],
        draws,
        [],
        100,
        "bottom",
      );

      renderer.render();
      draws.length = 0;
      list.remove(head.id, { duration: 100 });

      expect(renderer.render()).toBe(true);
      expect(draws.find((draw) => draw.id === "head")?.y).toBeCloseTo(20);
      expect(draws.find((draw) => draw.id === "tail")?.y).toBeCloseTo(60);

      now.current = 50;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.find((draw) => draw.id === "head")?.y).toBeCloseTo(40);
      expect(draws.find((draw) => draw.id === "head")?.alpha).toBeCloseTo(0.5);
      expect(draws.find((draw) => draw.id === "tail")?.y).toBeCloseTo(60);

      now.current = 100;
      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(draws.map((draw) => draw.id)).toEqual(["tail"]);
      expect(draws.find((draw) => draw.id === "tail")?.y).toBeCloseTo(60);
    } finally {
      restoreNow();
    }
  });

  test("top-anchor bottom-underflow reflows a deleted trailing item with the flow layout", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const tail = { id: "tail", height: 40 };
      const { list, renderer } = createTopRenderer(
        [{ id: "head", height: 40 }, tail],
        draws,
        [],
        100,
        "bottom",
      );

      renderer.render();
      draws.length = 0;
      list.remove(tail.id, { duration: 100 });

      expect(renderer.render()).toBe(true);
      expect(draws.find((draw) => draw.id === "head")?.y).toBeCloseTo(20);
      expect(draws.find((draw) => draw.id === "tail")?.y).toBeCloseTo(60);

      now.current = 50;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.find((draw) => draw.id === "head")?.y).toBeCloseTo(40);
      expect(draws.find((draw) => draw.id === "tail")?.y).toBeCloseTo(80);
      expect(draws.find((draw) => draw.id === "tail")?.alpha).toBeCloseTo(0.5);

      now.current = 100;
      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(draws.map((draw) => draw.id)).toEqual(["head"]);
      expect(draws.find((draw) => draw.id === "head")?.y).toBeCloseTo(60);
    } finally {
      restoreNow();
    }
  });

  test("delete ghosts still follow explicit scrolling outside underflow relayout", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const head = { id: "head", height: 50 };
      const { list, renderer } = createTopRenderer(
        [head, { id: "middle", height: 50 }, { id: "tail", height: 50 }],
        draws,
        [],
        100,
      );

      renderer.render();
      list.remove(head.id, { duration: 100 });
      now.current = 50;

      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.find((draw) => draw.id === "head")?.y).toBeCloseTo(0);
      expect(draws.find((draw) => draw.id === "middle")?.y).toBeCloseTo(25);

      list.scrollBy(-10);
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.find((draw) => draw.id === "head")?.y).toBeCloseTo(-10);
      expect(draws.find((draw) => draw.id === "middle")?.y).toBeCloseTo(15);
    } finally {
      restoreNow();
    }
  });

  test("bottom-anchor top-underflow delete behavior stays stable", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const head = { id: "head", height: 40 };
      const { list, renderer } = createBottomRenderer(
        [head, { id: "tail", height: 40 }],
        draws,
        [],
        100,
        "top",
      );

      renderer.render();
      draws.length = 0;
      list.remove(head.id, { duration: 100 });

      expect(renderer.render()).toBe(true);
      expect(draws.find((draw) => draw.id === "head")?.y).toBeCloseTo(0);
      expect(draws.find((draw) => draw.id === "tail")?.y).toBeCloseTo(40);

      now.current = 50;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.find((draw) => draw.id === "head")?.y).toBeCloseTo(0);
      expect(draws.find((draw) => draw.id === "head")?.alpha).toBeCloseTo(0.5);
      expect(draws.find((draw) => draw.id === "tail")?.y).toBeCloseTo(20);

      now.current = 100;
      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(draws.map((draw) => draw.id)).toEqual(["tail"]);
      expect(draws.find((draw) => draw.id === "tail")?.y).toBeCloseTo(0);
    } finally {
      restoreNow();
    }
  });

  test("delete settle keeps a latched bottom follow armed so the next push still auto-follows", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const item = { id: "item", height: 80 };
      const { list, renderer } = createBottomRenderer(
        [{ id: "head", height: 40 }, { id: "middle", height: 40 }, item],
        draws,
        [],
        40,
      );

      list.scrollTo({ edge: "bottom" });
      renderer.render();

      list.model.writeScroll({ position: 2, offset: 35 }, "internal");
      renderer.render();

      list.remove(item.id, { duration: 100 });

      now.current = 60;
      const settledFeedback = createFeedback();
      renderer.render(settledFeedback);
      expect(settledFeedback.canAutoFollowBottom).toBe(true);

      list.append([{ id: "tail-2", height: 20 }], {
        duration: 200,
        follow: true,
      });

      for (const time of [60, 160, 260]) {
        now.current = time;
        renderer.render();
      }

      const expected = createBottomRenderer(
        [
          { id: "head", height: 40 },
          { id: "middle", height: 40 },
          { id: "tail-2", height: 20 },
        ],
        [],
        [],
        40,
      );
      expected.list.scrollTo({ edge: "bottom" });
      expected.renderer.render();

      expect(list.model.position).toBe(expected.list.model.position);
      expect(list.model.offset).toBeCloseTo(expected.list.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("bottom auto-follow promotes to both boundaries when a delete settles from overflow into underflow", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const item = { id: "item", height: 80 };
      const { list, renderer } = createBottomRenderer(
        [{ id: "head", height: 40 }, { id: "middle", height: 40 }, item],
        draws,
        [],
        100,
      );

      list.scrollTo({ edge: "bottom" });
      const initialFeedback = createFeedback();
      renderer.render(initialFeedback);
      expect(initialFeedback.canAutoFollowTop).toBe(false);
      expect(initialFeedback.canAutoFollowBottom).toBe(true);

      list.remove(item.id, { duration: 100 });

      now.current = 100;
      const settledFeedback = createFeedback();
      expect(renderer.render(settledFeedback)).toBe(false);
      expect(settledFeedback.canAutoFollowTop).toBe(true);
      expect(settledFeedback.canAutoFollowBottom).toBe(true);
    } finally {
      restoreNow();
    }
  });

  test("hard-cut deletes invalidate boundary follow on the next render", () => {
    const draws: DrawProbe[] = [];
    const item = { id: "item", height: 80 };
    const { list, renderer } = createBottomRenderer(
      [item, { id: "middle", height: 40 }, { id: "tail", height: 40 }],
      draws,
      [],
      100,
    );

    list.scrollTo({ edge: "bottom" });
    const initialFeedback = createFeedback();
    renderer.render(initialFeedback);
    expect(initialFeedback.canAutoFollowTop).toBe(false);
    expect(initialFeedback.canAutoFollowBottom).toBe(true);

    list.remove(item.id);

    const settledFeedback = createFeedback();
    expect(renderer.render(settledFeedback)).toBe(false);
    expect(settledFeedback.canAutoFollowTop).toBe(true);
    expect(settledFeedback.canAutoFollowBottom).toBe(true);
  });

  test("bottom auto-follow keeps only the inserted boundary when push leaves underflow", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const { list, renderer } = createBottomRenderer(
        [
          { id: "head", height: 20 },
          { id: "tail", height: 20 },
        ],
        draws,
        [],
        100,
      );

      list.scrollTo({ edge: "bottom" });
      const initialFeedback = createFeedback();
      renderer.render(initialFeedback);
      expect(initialFeedback.canAutoFollowTop).toBe(true);
      expect(initialFeedback.canAutoFollowBottom).toBe(true);

      list.append([{ id: "new", height: 80 }], {
        duration: 100,
        follow: true,
      });

      now.current = 100;
      const settledFeedback = createFeedback();
      expect(renderer.render(settledFeedback)).toBe(false);
      expect(settledFeedback.canAutoFollowTop).toBe(false);
      expect(settledFeedback.canAutoFollowBottom).toBe(true);
    } finally {
      restoreNow();
    }
  });

  test("delete ghosts stay visible while fading inside bottom padding", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const item = { id: "ghost", height: 20 };
      const { list, renderer } = createTopRenderer(
        [{ id: "head", height: 40 }, { id: "middle", height: 40 }, item],
        draws,
        [],
        100,
        "top",
        { bottom: 20 },
      );

      renderer.render();
      list.remove(item.id, { duration: 100 });

      now.current = 50;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.find((draw) => draw.id === "ghost")?.y).toBeCloseTo(80);
      expect(draws.find((draw) => draw.id === "ghost")?.alpha).toBeCloseTo(0.5);
    } finally {
      restoreNow();
    }
  });

  test("delete animation disables hittest on the ghost slot", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const hits: string[] = [];
      const item = { id: "item", height: 30, hit: true };
      const { list, renderer } = createTopRenderer(
        [item, { id: "neighbor", height: 30, hit: true }],
        draws,
        hits,
      );

      renderer.render();
      list.remove(item.id, { duration: 100 });
      now.current = 50;

      expect(list.hitTest({ x: 10, y: 10, type: "click" })).toBe(false);
      expect(list.hitTest({ x: 10, y: 40, type: "click" })).toBe(true);
      expect(hits).toEqual(["neighbor"]);
    } finally {
      restoreNow();
    }
  });

  test("offscreen delete hard-removes without leaving a pending ghost", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const hidden = { id: "hidden", height: 20 };
      const { list, renderer } = createTopRenderer(
        [{ id: "head", height: 20 }, { id: "middle", height: 20 }, hidden],
        draws,
        [],
        40,
      );

      renderer.render();
      draws.length = 0;
      list.remove(hidden.id, { duration: 100 });

      expect(renderer.render()).toBe(false);
      expect(draws.map((d) => d.id)).toEqual(["head", "middle"]);
      expect(Array.from(list, (i) => i.id)).toEqual(["head", "middle"]);
    } finally {
      restoreNow();
    }
  });

  test("delete animation finalizes on the first frame where the slot is fully invisible", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const item = { id: "item", height: 20 };
      const { list, renderer } = createTopRenderer(
        [item, { id: "middle", height: 20 }, { id: "tail", height: 20 }],
        draws,
        [],
        40,
      );

      renderer.render();
      list.remove(item.id, { duration: 100 });

      now.current = 50;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.map((d) => d.id)).toContain("item");

      list.scrollBy(-20);
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.map((d) => d.id)).not.toContain("item");
      expect(Array.from(list, (i) => i.id)).not.toContain("item");

      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(draws.map((d) => d.id)).not.toContain("item");
      expect(Array.from(list, (i) => i.id)).not.toContain("item");
    } finally {
      restoreNow();
    }
  });

  test("top-anchor clipped-leading deletes snap the first visible item to the viewport edge", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const item = { id: "item", height: 80 };
      const { list, renderer } = createTopRenderer(
        [item, { id: "middle", height: 40 }, { id: "tail", height: 40 }],
        draws,
        [],
        40,
      );

      list.model.writeScroll({ position: 0, offset: -50 }, "internal");
      renderer.render();

      draws.length = 0;
      list.remove(item.id, { duration: 100 });

      now.current = 50;
      expect(renderer.render()).toBe(true);
      expect(draws.map((draw) => draw.id)).toEqual(["middle"]);
      expect(readDrawY(draws, "middle")).toBeCloseTo(0);
      expect(Array.from(list, (current) => current.id)).toEqual([
        "middle",
        "tail",
      ]);
      expect(list.model.position).toBe(0);
      expect(list.model.offset).toBeCloseTo(0);

      now.current = 75;
      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(draws.map((draw) => draw.id)).toEqual(["middle"]);
      expect(readDrawY(draws, "middle")).toBeCloseTo(0);
      expect(Array.from(list, (current) => current.id)).toEqual([
        "middle",
        "tail",
      ]);

      now.current = 100;
      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(readDrawY(draws, "middle")).toBeCloseTo(0);
      expect(Array.from(list, (current) => current.id)).toEqual([
        "middle",
        "tail",
      ]);
    } finally {
      restoreNow();
    }
  });

  test("top-anchor clipped-leading deletes keep the current scroll stop when user scrolling causes the prune", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const item = { id: "item", height: 80 };
      const { list, renderer } = createTopRenderer(
        [item, { id: "middle", height: 40 }, { id: "tail", height: 40 }],
        draws,
        [],
        40,
      );

      list.model.writeScroll({ position: 0, offset: -35 }, "internal");
      renderer.render();

      list.remove(item.id, { duration: 100 });

      now.current = 35;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(readDrawY(draws, "middle")).toBeCloseTo(22.46, 2);

      list.scrollBy(-10);
      now.current = 50;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.map((draw) => draw.id)).toEqual(["middle", "tail"]);
      expect(readDrawY(draws, "middle")).toBeCloseTo(-5);
      expect(readDrawY(draws, "tail")).toBeCloseTo(35);
      expect(list.model.position).toBe(0);
      expect(list.model.offset).toBeCloseTo(-5);

      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(draws.map((draw) => draw.id)).toEqual(["middle", "tail"]);
      expect(readDrawY(draws, "middle")).toBeCloseTo(-5);
      expect(readDrawY(draws, "tail")).toBeCloseTo(35);
    } finally {
      restoreNow();
    }
  });

  test("bottom-anchor delete-finalize remaps anchors when a hidden leading item disappears", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const items = [
        { id: "head", height: 80 },
        { id: "middle", height: 40 },
        { id: "tail", height: 40 },
      ] as const;
      const { list, renderer } = createBottomRenderer(
        [...items],
        draws,
        [],
        60,
      );

      list.model.writeScroll({ position: 0, offset: -50 }, "internal");
      renderer.render();

      list.remove(items[0]!.id, { duration: 100 });

      now.current = 99;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      const middleAt99 = readDrawY(draws, "middle");
      const tailAt99 = readDrawY(draws, "tail");
      expect(middleAt99).toBeCloseTo(0.02384, 4);
      expect(tailAt99).toBeCloseTo(40.02384, 4);
      expect(list.model.position).toBe(2);
      expect(list.model.offset).toBeCloseTo(20.02384, 4);

      now.current = 100;
      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(Math.abs(readDrawY(draws, "middle")! - middleAt99!)).toBeLessThan(
        0.05,
      );
      expect(Math.abs(readDrawY(draws, "tail")! - tailAt99!)).toBeLessThan(
        0.05,
      );
      expect(Array.from(list, (item) => item.id)).toEqual(["middle", "tail"]);
      expect(list.model.position).toBe(1);
      expect(list.model.offset).toBeCloseTo(20, 2);
    } finally {
      restoreNow();
    }
  });

  test("top-anchor delete-finalize remaps anchors when a hidden prior item disappears", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const items = [
        { id: "head", height: 80 },
        { id: "middle", height: 40 },
        { id: "tail", height: 40 },
      ] as const;
      const { list, renderer } = createTopRenderer([...items], draws, [], 60);

      list.model.writeScroll({ position: 0, offset: -90 }, "internal");
      renderer.render();

      list.remove(items[1]!.id, { duration: 100 });

      now.current = 99;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      const headAt99 = readDrawY(draws, "head");
      const tailAt99 = readDrawY(draws, "tail");
      expect(headAt99).toBeCloseTo(-60.01192, 4);
      expect(tailAt99).toBeCloseTo(20, 4);
      expect(list.model.position).toBe(2);
      expect(list.model.offset).toBeCloseTo(20, 4);

      now.current = 100;
      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(Math.abs(readDrawY(draws, "head")! - headAt99!)).toBeLessThan(
        0.05,
      );
      expect(Math.abs(readDrawY(draws, "tail")! - tailAt99!)).toBeLessThan(
        0.05,
      );
      expect(Array.from(list, (item) => item.id)).toEqual(["head", "tail"]);
      expect(list.model.position).toBe(1);
      expect(list.model.offset).toBeCloseTo(20, 2);
    } finally {
      restoreNow();
    }
  });

  test("bottom-anchor clipped-trailing deletes snap the last visible item to the viewport edge", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const item = { id: "item", height: 80 };
      const { list, renderer } = createBottomRenderer(
        [{ id: "head", height: 40 }, { id: "middle", height: 40 }, item],
        draws,
        [],
        40,
      );

      list.model.writeScroll({ position: 2, offset: 50 }, "internal");
      renderer.render();

      draws.length = 0;
      list.remove(item.id, { duration: 100 });

      now.current = 50;
      expect(renderer.render()).toBe(true);
      expect(draws.map((draw) => draw.id)).toEqual(["middle", "head"]);
      expect(readDrawY(draws, "middle")).toBeCloseTo(0);
      expect(readDrawY(draws, "head")).toBeCloseTo(-40);
      expect(Array.from(list, (current) => current.id)).toEqual([
        "head",
        "middle",
      ]);
      expect(list.model.position).toBe(1);
      expect(list.model.offset).toBeCloseTo(0);

      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(draws.map((draw) => draw.id)).toEqual(["middle", "head"]);
      expect(readDrawY(draws, "middle")).toBeCloseTo(0);
      expect(readDrawY(draws, "head")).toBeCloseTo(-40);
      expect(Array.from(list, (current) => current.id)).toEqual([
        "head",
        "middle",
      ]);

      now.current = 100;
      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(Array.from(list, (current) => current.id)).toEqual([
        "head",
        "middle",
      ]);
    } finally {
      restoreNow();
    }
  });

  test("synchronous remove drives delete and delete-finalize rendering", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const item = { id: "item", height: 20 };
      const { list, renderer } = createTopRenderer(
        [item, { id: "tail", height: 10 }],
        draws,
      );

      renderer.render();
      list.remove(item.id, { duration: 100 });

      now.current = 100;
      draws.length = 0;
      renderer.render();
      expect(draws.map((d) => d.id)).toEqual(["tail"]);
      expect(Array.from(list, (i) => i.id)).toEqual(["tail"]);
    } finally {
      restoreNow();
    }
  });

  test("remove excludes the item immediately while its exit draws until completion", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const { list } = createTopRenderer(
        [
          { id: "A", height: 20, hit: true },
          { id: "B", height: 10, hit: true },
        ],
        draws,
      );
      list.render();
      draws.length = 0;

      list.remove("A", { duration: 100 });
      expect(Array.from(list, (item) => item.id)).toEqual(["B"]);
      expect(list.get("A")).toBeUndefined();
      expect(list.get("B")?.id).toBe("B");
      expect(list.indexOfKey("B")).toBe(0);
      expect(list.hitTest({ x: 10, y: 5, type: "click" })).toBe(false);
      expect(list.hitTest({ x: 10, y: 25, type: "click" })).toBe(true);

      const frameAtStart = list.render();
      expect(draws.find((draw) => draw.id === "B")?.y).toBeCloseTo(20);
      expect(draws.find((draw) => draw.id === "A")?.alpha).toBeCloseTo(1);
      expect(frameAtStart.first).toBe(0);
      expect(frameAtStart.last).toBe(0);
      expect(frameAtStart.needsRender).toBe(true);

      now.current = 50;
      draws.length = 0;
      const frameAtMid = list.render();
      expect(draws.find((draw) => draw.id === "B")?.y).toBeCloseTo(10);
      expect(draws.find((draw) => draw.id === "A")?.alpha).toBeCloseTo(0.5);
      expect(frameAtMid.first).toBe(0);
      expect(frameAtMid.last).toBe(0);
      expect(frameAtMid.needsRender).toBe(true);

      now.current = 100;
      draws.length = 0;
      const frameAtEnd = list.render();
      expect(draws.map((draw) => draw.id)).toEqual(["B"]);
      expect(draws.find((draw) => draw.id === "B")?.y).toBeCloseTo(0);
      expect(frameAtEnd.first).toBe(0);
      expect(frameAtEnd.last).toBe(0);
      expect(frameAtEnd.needsRender).toBe(false);
      // B now occupies A's former hit area.
      expect(list.hitTest({ x: 10, y: 5, type: "click" })).toBe(true);
    } finally {
      restoreNow();
    }
  });

  test("concurrent adjacent exits keep alignment through a prepend and finalize together", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const { list } = createTopRenderer(
        [
          { id: "A", height: 20 },
          { id: "B", height: 20 },
          { id: "C", height: 20 },
          { id: "D", height: 20 },
        ],
        draws,
      );
      list.render();
      draws.length = 0;

      list.remove("A", { duration: 100 });
      list.remove("B", { duration: 100 });
      expect(Array.from(list, (item) => item.id)).toEqual(["C", "D"]);
      expect(list.indexOfKey("C")).toBe(0);
      expect(list.indexOfKey("D")).toBe(1);
      expect(list.get("B")).toBeUndefined();

      now.current = 50;
      list.prepend([{ id: "X", height: 10 }]);
      expect(Array.from(list, (item) => item.id)).toEqual(["X", "C", "D"]);
      expect(list.get("C")?.id).toBe("C");
      expect(list.indexOfKey("D")).toBe(2);

      draws.length = 0;
      expect(list.render().needsRender).toBe(true);
      expect(readDrawY(draws, "X")).toBeCloseTo(0);
      expect(readDrawY(draws, "A")).toBeCloseTo(10);
      expect(readDrawY(draws, "B")).toBeCloseTo(20);
      expect(readDrawY(draws, "C")).toBeCloseTo(30);
      expect(readDrawY(draws, "D")).toBeCloseTo(50);

      now.current = 100;
      draws.length = 0;
      expect(list.render().needsRender).toBe(false);
      expect(draws.map((draw) => draw.id)).toEqual(["X", "C", "D"]);
      expect(readDrawY(draws, "X")).toBeCloseTo(0);
      expect(readDrawY(draws, "C")).toBeCloseTo(10);
      expect(readDrawY(draws, "D")).toBeCloseTo(30);
      expect(Array.from(list, (item) => item.id)).toEqual(["X", "C", "D"]);
    } finally {
      restoreNow();
    }
  });

  test("reinserting a removed key ends its exit and reuses the same reference safely", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const itemA = { id: "A", height: 20 };
      const { list } = createTopRenderer(
        [itemA, { id: "B", height: 10 }],
        draws,
      );
      list.render();
      draws.length = 0;

      list.remove("A", { duration: 100 });
      list.append([itemA]);

      expect(Array.from(list, (item) => item.id)).toEqual(["B", "A"]);
      expect(list.get("A")).toBe(itemA);
      expect(list.indexOfKey("A")).toBe(1);

      now.current = 50;
      const frame = list.render();
      expect(draws.map((draw) => draw.id)).toEqual(["B", "A"]);
      expect(readDrawY(draws, "B")).toBeCloseTo(0);
      expect(readDrawY(draws, "A")).toBeCloseTo(10);
      expect(draws.find((draw) => draw.id === "A")?.alpha).toBeCloseTo(1);
      expect(frame.needsRender).toBe(false);
    } finally {
      restoreNow();
    }
  });

  test("the last item exits visibly before feedback becomes empty and non-interactive", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const hits: string[] = [];
      const { list } = createTopRenderer(
        [{ id: "A", height: 20, hit: true }],
        draws,
        hits,
      );
      list.render();
      draws.length = 0;

      list.remove("A", { duration: 100 });
      expect(list.length).toBe(0);
      expect(Array.from(list)).toEqual([]);
      expect(list.at(0)).toBeUndefined();
      expect(list.hitTest({ x: 10, y: 5, type: "click" })).toBe(false);

      const frameAtStart = list.render();
      expect(draws.map((draw) => draw.id)).toEqual(["A"]);
      expect(draws[0]?.alpha).toBeCloseTo(1);
      expect(frameAtStart.needsRender).toBe(true);
      expect(frameAtStart.first).toBeUndefined();
      expect(frameAtStart.last).toBeUndefined();
      expect(frameAtStart.start).toBeUndefined();
      expect(frameAtStart.end).toBeUndefined();
      expect(frameAtStart.canFollowTop).toBe(false);
      expect(frameAtStart.canFollowBottom).toBe(false);

      now.current = 50;
      draws.length = 0;
      const frameAtMid = list.render();
      expect(draws.map((draw) => draw.id)).toEqual(["A"]);
      expect(draws[0]?.alpha).toBeCloseTo(0.5);
      expect(list.hitTest({ x: 10, y: 5, type: "click" })).toBe(false);
      expect(hits).toEqual([]);
      expect(frameAtMid.first).toBeUndefined();
      expect(frameAtMid.last).toBeUndefined();
      expect(frameAtMid.needsRender).toBe(true);

      now.current = 100;
      draws.length = 0;
      const frameAtEnd = list.render();
      expect(draws).toEqual([]);
      expect(frameAtEnd.needsRender).toBe(false);
      expect(frameAtEnd.first).toBeUndefined();
      expect(frameAtEnd.last).toBeUndefined();
    } finally {
      restoreNow();
    }
  });

  test("configure during an exit clears the ghost without disturbing remaining live items", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const { list } = createTopRenderer(
        [
          { id: "A", height: 20 },
          { id: "B", height: 20 },
          { id: "C", height: 20 },
        ],
        draws,
      );
      list.render();
      list.remove("A", { duration: 100 });

      now.current = 50;
      draws.length = 0;
      expect(list.render().needsRender).toBe(true);
      expect(draws.map((draw) => draw.id)).toContain("A");

      list.configure({ padding: { top: 10 } });
      draws.length = 0;
      expect(list.render().needsRender).toBe(true);
      expect(draws.map((draw) => draw.id)).toContain("A");
      list.configure({ underflowAlign: "bottom" });
      expect(Array.from(list, (item) => item.id)).toEqual(["B", "C"]);
      expect(list.get("A")).toBeUndefined();
      expect(list.get("B")?.id).toBe("B");

      now.current = 60;
      draws.length = 0;
      list.render();
      expect(draws.map((draw) => draw.id)).toEqual(["B", "C"]);
      expect(readDrawY(draws, "C")! - readDrawY(draws, "B")!).toBeCloseTo(20);
    } finally {
      restoreNow();
    }
  });
});
