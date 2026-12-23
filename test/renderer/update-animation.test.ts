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

describe("update animation", () => {
  test("update hard-cuts by default", () => {
    const draws: DrawProbe[] = [];
    const before = { id: "before", key: "row", height: 20 };
    const { list, renderer } = createTopRenderer([before], draws);

    const afterDefault = { id: "after-default", key: "row", height: 30 };
    list.update("row", afterDefault);
    renderer.render();
    expect(draws.map((draw) => draw.id)).toEqual(["after-default"]);

    draws.length = 0;
    list.update(
      "row",
      { id: "after-zero", key: "row", height: 40 },
      { duration: 0 },
    );
    renderer.render();
    expect(draws.map((draw) => draw.id)).toEqual(["after-zero"]);
  });

  test("top-anchor crossfades updates and transitions slot height", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const oldItem = { id: "old", key: "row", height: 20 };
      const { list, renderer } = createTopRenderer(
        [oldItem, { id: "tail", height: 10 }],
        draws,
      );

      list.update(
        "row",
        { id: "new", key: "row", height: 60 },
        { duration: 100 },
      );

      const feedbackAtStart = createFeedback();
      expect(renderer.render(feedbackAtStart)).toBe(true);
      expect(draws.map((draw) => draw.id)).toEqual(["old", "tail"]);
      expect(draws.find((draw) => draw.id === "old")?.alpha).toBeCloseTo(1);
      expect(draws.find((draw) => draw.id === "new")).toBeUndefined();
      expect(draws.find((draw) => draw.id === "tail")?.y).toBeCloseTo(20);
      expectFiniteFeedback(feedbackAtStart);

      now.current = 50;
      draws.length = 0;
      const feedbackAtMid = createFeedback();
      expect(renderer.render(feedbackAtMid)).toBe(true);
      expect(draws.map((draw) => draw.id)).toEqual(["old", "new", "tail"]);
      expect(draws.find((draw) => draw.id === "old")?.alpha).toBeCloseTo(0.5);
      expect(draws.find((draw) => draw.id === "new")?.alpha).toBeCloseTo(0.5);
      expect(draws.find((draw) => draw.id === "tail")?.y).toBeCloseTo(40);
      expectFiniteFeedback(feedbackAtMid);

      now.current = 100;
      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(draws.map((draw) => draw.id)).toEqual(["new", "tail"]);
      expect(draws.find((draw) => draw.id === "tail")?.y).toBeCloseTo(60);
    } finally {
      restoreNow();
    }
  });

  test("same slot restarts with only the current outgoing and incoming layers", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const itemA = { id: "a", key: "row", height: 20 };
      const itemB = { id: "b", key: "row", height: 60 };
      const itemC = { id: "c", key: "row", height: 40 };
      const { list, renderer } = createTopRenderer(
        [itemA, { id: "tail", height: 10 }],
        draws,
      );

      list.update("row", itemB, { duration: 100 });
      now.current = 50;
      list.update("row", itemC, { duration: 100 });

      expect(list.get("row")).toBe(itemC);
      expect(list.at(0)).toBe(itemC);
      expect(list.indexOfKey("row")).toBe(0);
      expect(Array.from(list, (item) => item.id)).toEqual(["c", "tail"]);

      now.current = 75;
      renderer.render();

      const ids = draws.map((draw) => draw.id);
      expect(ids).toEqual(["b", "c", "tail"]);
      expect(draws.find((draw) => draw.id === "a")).toBeUndefined();
      const alphaB = draws.find((draw) => draw.id === "b")!.alpha;
      const alphaC = draws.find((draw) => draw.id === "c")!.alpha;
      expect(alphaB).toBeCloseTo(0.421875);
      expect(alphaC).toBeCloseTo(0.15625);
      expect(draws.find((draw) => draw.id === "tail")?.y).toBeCloseTo(40);
    } finally {
      restoreNow();
    }
  });

  test("animated slot disables hittest while neighbors remain interactive", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const hits: string[] = [];
      const animatedOld = {
        id: "animated-old",
        key: "row",
        height: 30,
        hit: true,
      };
      const { list, renderer } = createTopRenderer(
        [animatedOld, { id: "neighbor", height: 30, hit: true }],
        draws,
        hits,
      );

      list.update(
        "row",
        { id: "animated-new", key: "row", height: 30, hit: true },
        { duration: 100 },
      );
      now.current = 50;

      expect(list.hitTest({ x: 10, y: 10, type: "click" })).toBe(false);
      expect(list.hitTest({ x: 10, y: 40, type: "click" })).toBe(true);
      expect(hits).toEqual(["neighbor"]);
    } finally {
      restoreNow();
    }
  });

  test("update alpha proxies through node-owned globalAlpha", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const oldItem = {
        id: "old",
        key: "row",
        height: 20,
        innerAlpha: 0.4,
      };
      const { list, renderer } = createTopRenderer([oldItem], draws);

      list.update(
        "row",
        { id: "new", key: "row", height: 20, innerAlpha: 0.25 },
        { duration: 100 },
      );
      now.current = 50;
      renderer.render();

      expect(draws.find((draw) => draw.id === "old")?.alpha).toBeCloseTo(0.2);
      expect(draws.find((draw) => draw.id === "new")?.alpha).toBeCloseTo(0.125);
    } finally {
      restoreNow();
    }
  });

  test("unshift and push keep animated slot positions stable", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const tailOld = { id: "tail-old", key: "tail", height: 20 };
      const { list, renderer } = createTopRenderer(
        [{ id: "head", height: 20 }, tailOld],
        draws,
      );

      list.update(
        "tail",
        { id: "tail-new", key: "tail", height: 20 },
        { duration: 100 },
      );
      list.prepend([{ id: "prefix", height: 5 }]);
      list.append([{ id: "suffix", height: 15 }]);

      now.current = 50;
      renderer.render();

      expect(draws.find((draw) => draw.id === "tail-old")?.y).toBeCloseTo(25);
      expect(draws.find((draw) => draw.id === "tail-new")?.y).toBeCloseTo(25);
      expect(draws.find((draw) => draw.id === "suffix")?.y).toBeCloseTo(45);
    } finally {
      restoreNow();
    }
  });

  test("offscreen updates hard-cut without requiring a prior visible snapshot", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const hiddenOld = { id: "hidden-old", key: "hidden", height: 20 };
      const { list, renderer } = createTopRenderer(
        [{ id: "head", height: 20 }, { id: "middle", height: 20 }, hiddenOld],
        draws,
        [],
        40,
      );

      list.update(
        "hidden",
        { id: "hidden-new", key: "hidden", height: 20 },
        { duration: 100 },
      );

      expect(renderer.render()).toBe(false);
      expect(draws.map((draw) => draw.id)).toEqual(["head", "middle"]);

      now.current = 50;
      draws.length = 0;
      list.scrollBy(-20);

      expect(renderer.render()).toBe(false);
      expect(draws.map((draw) => draw.id)).toEqual(["middle", "hidden-new"]);
    } finally {
      restoreNow();
    }
  });

  test("animations stay alive until they become fully invisible", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const animatedOld = { id: "animated-old", key: "row", height: 20 };
      const { list, renderer } = createTopRenderer(
        [animatedOld, { id: "middle", height: 20 }, { id: "tail", height: 20 }],
        draws,
        [],
        40,
      );

      renderer.render();

      list.update(
        "row",
        { id: "animated-new", key: "row", height: 20 },
        { duration: 100 },
      );

      now.current = 50;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.map((draw) => draw.id)).toEqual([
        "animated-old",
        "animated-new",
        "middle",
      ]);

      list.scrollBy(-20);
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.map((draw) => draw.id)).toEqual(["middle", "tail"]);

      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(draws.map((draw) => draw.id)).toEqual(["middle", "tail"]);

      now.current = 100;
      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(draws.map((draw) => draw.id)).toEqual(["middle", "tail"]);
    } finally {
      restoreNow();
    }
  });

  test("partially visible chat updates keep animating", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const middleOld = { id: "middle-old", key: "row", height: 30 };
      const { list, renderer } = createBottomRenderer(
        [{ id: "top", height: 20 }, middleOld, { id: "bottom", height: 20 }],
        draws,
        [],
        40,
      );

      renderer.render();

      list.update(
        "row",
        { id: "middle-new", key: "row", height: 30 },
        { duration: 100 },
      );

      now.current = 50;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.map((draw) => draw.id)).toContain("middle-old");
      expect(draws.map((draw) => draw.id)).toContain("middle-new");
      expect(draws.find((draw) => draw.id === "middle-old")?.alpha).toBeCloseTo(
        0.5,
      );
      expect(draws.find((draw) => draw.id === "middle-new")?.alpha).toBeCloseTo(
        0.5,
      );
      expect(draws.find((draw) => draw.id === "middle-old")?.y).toBeCloseTo(
        -10,
      );
      expect(draws.find((draw) => draw.id === "middle-new")?.y).toBeCloseTo(
        -10,
      );
    } finally {
      restoreNow();
    }
  });

  test("updates keep animating when the slot is only visible in bottom padding", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const oldItem = { id: "old", key: "row", height: 20 };
      const { list, renderer } = createTopRenderer(
        [{ id: "head", height: 40 }, { id: "middle", height: 40 }, oldItem],
        draws,
        [],
        100,
        "top",
        { bottom: 20 },
      );

      renderer.render();
      list.update(
        "row",
        { id: "new", key: "row", height: 20 },
        { duration: 100 },
      );

      now.current = 50;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.map((draw) => draw.id)).toContain("old");
      expect(draws.map((draw) => draw.id)).toContain("new");
      expect(draws.find((draw) => draw.id === "old")?.y).toBeCloseTo(80);
      expect(draws.find((draw) => draw.id === "new")?.y).toBeCloseTo(80);
      expect(draws.find((draw) => draw.id === "old")?.alpha).toBeCloseTo(0.5);
      expect(draws.find((draw) => draw.id === "new")?.alpha).toBeCloseTo(0.5);
    } finally {
      restoreNow();
    }
  });

  test("restarting an offscreen update hard-cuts to the latest item", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const oldItem = { id: "old", key: "row", height: 20 };
      const midItem = { id: "mid", key: "row", height: 20 };
      const newItem = { id: "new", key: "row", height: 20 };
      const { list, renderer } = createTopRenderer(
        [oldItem, { id: "middle", height: 20 }, { id: "tail", height: 20 }],
        draws,
        [],
        40,
      );

      renderer.render();
      list.update("row", midItem, { duration: 100 });

      now.current = 50;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.map((draw) => draw.id)).toEqual(["old", "mid", "middle"]);

      list.scrollBy(-20);
      list.update("row", newItem, { duration: 100 });

      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(draws.map((draw) => draw.id)).toEqual(["middle", "tail"]);

      list.scrollBy(20);
      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(draws.map((draw) => draw.id)).toEqual(["new", "middle"]);
      expect(draws.find((draw) => draw.id === "new")?.alpha).toBeCloseTo(1);
    } finally {
      restoreNow();
    }
  });

  test("chat shrink updates keep animating when the previous visible slot snapshot says the item is visible", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const oldItem = { id: "old", key: "row", height: 160 };
      const newItem = { id: "new", key: "row", height: 80 };
      const { list, renderer } = createBottomRenderer(
        [
          { id: "head", height: 20 },
          oldItem,
          { id: "tail-a", height: 20 },
          { id: "tail-b", height: 20 },
        ],
        draws,
        [],
        80,
      );

      list.model.writeScroll({ position: 1, offset: 100 }, "internal");
      renderer.render();

      draws.length = 0;
      list.update("row", newItem, { duration: 100 });

      now.current = 50;
      expect(renderer.render()).toBe(true);
      expect(draws.map((draw) => draw.id)).toContain("old");
      expect(draws.map((draw) => draw.id)).toContain("new");
      expect(draws.find((draw) => draw.id === "old")?.alpha).toBeCloseTo(0.5);
      expect(draws.find((draw) => draw.id === "new")?.alpha).toBeCloseTo(0.5);
    } finally {
      restoreNow();
    }
  });

  test("top-anchor clipped-leading shrink updates snap the first visible item to the viewport edge", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const oldItem = { id: "old", key: "row", height: 80 };
      const newItem = { id: "new", key: "row", height: 30 };
      const { list, renderer } = createTopRenderer(
        [oldItem, { id: "middle", height: 40 }, { id: "tail", height: 40 }],
        draws,
        [],
        40,
      );

      list.model.writeScroll({ position: 0, offset: -45 }, "internal");
      renderer.render();

      draws.length = 0;
      list.update("row", newItem, { duration: 100 });

      now.current = 50;
      expect(renderer.render()).toBe(true);
      expect(draws.find((draw) => draw.id === "middle")?.y).toBeCloseTo(10);

      now.current = 70;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.map((draw) => draw.id)).toEqual(["middle"]);
      expect(draws.find((draw) => draw.id === "middle")?.y).toBeCloseTo(0);
      expect(list.model.position).toBe(1);
      expect(list.model.offset).toBeCloseTo(0);

      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(draws.find((draw) => draw.id === "middle")?.y).toBeCloseTo(0);
    } finally {
      restoreNow();
    }
  });

  test("top-anchor clipped-leading shrink updates keep the current scroll stop when user scrolling causes the prune", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const oldItem = { id: "old", key: "row", height: 80 };
      const newItem = { id: "new", key: "row", height: 30 };
      const { list, renderer } = createTopRenderer(
        [oldItem, { id: "middle", height: 40 }, { id: "tail", height: 40 }],
        draws,
        [],
        40,
      );

      list.model.writeScroll({ position: 0, offset: -45 }, "internal");
      renderer.render();

      draws.length = 0;
      list.update("row", newItem, { duration: 100 });

      now.current = 50;
      expect(renderer.render()).toBe(true);
      expect(draws.find((draw) => draw.id === "middle")?.y).toBeCloseTo(10);

      list.scrollBy(-10);
      now.current = 60;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.map((draw) => draw.id)).toEqual(["middle", "tail"]);
      // At 60ms the shrinking row occupies 47.6px of the 55px scrolled.
      const middleY = 47.6 - 55;
      expect(draws.find((draw) => draw.id === "middle")?.y).toBeCloseTo(
        middleY,
      );
      expect(draws.find((draw) => draw.id === "tail")?.y).toBeCloseTo(
        middleY + 40,
      );
      expect(list.model.position).toBe(1);
      expect(list.model.offset).toBeCloseTo(middleY);

      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(draws.map((draw) => draw.id)).toEqual(["middle", "tail"]);
      expect(draws.find((draw) => draw.id === "middle")?.y).toBeCloseTo(
        middleY,
      );
      expect(draws.find((draw) => draw.id === "tail")?.y).toBeCloseTo(
        middleY + 40,
      );
    } finally {
      restoreNow();
    }
  });

  test("bottom-anchor clipped-trailing shrink updates snap the last visible item to the viewport edge", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const oldItem = { id: "old", key: "row", height: 80 };
      const newItem = { id: "new", key: "row", height: 30 };
      const { list, renderer } = createBottomRenderer(
        [{ id: "head", height: 40 }, { id: "middle", height: 40 }, oldItem],
        draws,
        [],
        40,
      );

      list.model.writeScroll({ position: 2, offset: 50 }, "internal");
      renderer.render();

      draws.length = 0;
      list.update("row", newItem, { duration: 100 });

      now.current = 50;
      expect(renderer.render()).toBe(true);
      expect(draws.find((draw) => draw.id === "middle")?.y).toBeCloseTo(-5);

      now.current = 60;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.map((draw) => draw.id)).toEqual(["middle", "head"]);
      expect(draws.find((draw) => draw.id === "middle")?.y).toBeCloseTo(0);
      expect(draws.find((draw) => draw.id === "head")?.y).toBeCloseTo(-40);
      expect(list.model.position).toBe(1);
      expect(list.model.offset).toBeCloseTo(0);

      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(draws.find((draw) => draw.id === "middle")?.y).toBeCloseTo(0);
      expect(draws.find((draw) => draw.id === "head")?.y).toBeCloseTo(-40);
    } finally {
      restoreNow();
    }
  });

  test("completed shrink updates preserve the visual anchor even without an earlier prune pass", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const oldItem = { id: "old", key: "row", height: 80 };
      const newItem = { id: "new", key: "row", height: 30 };
      const { list, renderer } = createTopRenderer(
        [oldItem, { id: "middle", height: 40 }, { id: "tail", height: 40 }],
        draws,
        [],
        40,
      );

      list.model.writeScroll({ position: 0, offset: -50 }, "internal");
      renderer.render();

      draws.length = 0;
      list.update("row", newItem, { duration: 100 });

      now.current = 100;
      expect(renderer.render()).toBe(false);
      expect(draws.map((draw) => draw.id)).toEqual(["middle", "tail"]);
      const middleY = newItem.height - 50;
      expect(draws.find((draw) => draw.id === "middle")?.y).toBeCloseTo(
        middleY,
      );
      expect(draws.find((draw) => draw.id === "tail")?.y).toBeCloseTo(
        middleY + 40,
      );
      expect(list.model.position).toBe(1);
      expect(list.model.offset).toBeCloseTo(middleY);
    } finally {
      restoreNow();
    }
  });

  test("top-underflow append still animates when the list remains short", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const { list, renderer } = createTopRenderer(
        [
          { id: "head", height: 20 },
          { id: "tail", height: 20 },
        ],
        draws,
      );

      renderer.render();

      draws.length = 0;
      list.append([{ id: "new", height: 30 }], {
        duration: 100,
      });

      expect(renderer.render()).toBe(true);
      expect(readDrawY(draws, "head")).toBeCloseTo(0);
      expect(readDrawY(draws, "tail")).toBeCloseTo(20);
      expect(draws.find((draw) => draw.id === "new")).toBeUndefined();

      now.current = 50;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(readDrawY(draws, "new")).toBeCloseTo(40);
      expect(draws.find((draw) => draw.id === "new")?.alpha).toBeCloseTo(0.5);

      now.current = 100;
      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(readDrawY(draws, "new")).toBeCloseTo(40);
      expect(draws.find((draw) => draw.id === "new")?.alpha).toBeCloseTo(1);
    } finally {
      restoreNow();
    }
  });

  test("top-underflow prepend reflows existing content without a first-frame jump", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const { list, renderer } = createTopRenderer(
        [
          { id: "head", height: 20 },
          { id: "tail", height: 20 },
        ],
        draws,
      );

      renderer.render();

      draws.length = 0;
      list.prepend([{ id: "new", height: 10 }], {
        duration: 100,
      });

      expect(renderer.render()).toBe(true);
      expect(readDrawY(draws, "head")).toBeCloseTo(0);
      expect(readDrawY(draws, "tail")).toBeCloseTo(20);
      expect(draws.find((draw) => draw.id === "new")).toBeUndefined();

      now.current = 50;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(readDrawY(draws, "new")).toBeCloseTo(0);
      expect(draws.find((draw) => draw.id === "new")?.alpha).toBeCloseTo(0.5);
      expect(readDrawY(draws, "head")!).toBeGreaterThan(0);
      expect(readDrawY(draws, "head")!).toBeLessThan(10);
      expect(readDrawY(draws, "tail")!).toBeGreaterThan(20);
      expect(readDrawY(draws, "tail")!).toBeLessThan(30);

      now.current = 100;
      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(readDrawY(draws, "new")).toBeCloseTo(0);
      expect(readDrawY(draws, "head")).toBeCloseTo(10);
      expect(readDrawY(draws, "tail")).toBeCloseTo(30);
    } finally {
      restoreNow();
    }
  });

  test("bottom-underflow append reflows continuously while crossing the fill threshold", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const { list, renderer } = createBottomRenderer(
        [
          { id: "head", height: 20 },
          { id: "tail", height: 60 },
        ],
        draws,
        [],
        100,
        "bottom",
      );

      renderer.render();

      draws.length = 0;
      list.append([{ id: "new", height: 50 }], {
        duration: 100,
      });

      expect(renderer.render()).toBe(true);
      expect(readDrawY(draws, "head")).toBeCloseTo(20);
      expect(readDrawY(draws, "tail")).toBeCloseTo(40);
      expect(draws.find((draw) => draw.id === "new")).toBeUndefined();

      now.current = 35;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      const headAt35 = readDrawY(draws, "head")!;
      const tailAt35 = readDrawY(draws, "tail")!;
      const newAt35 = readDrawY(draws, "new")!;
      expect(headAt35).toBeGreaterThan(0);
      expect(headAt35).toBeLessThan(20);
      expect(tailAt35).toBeGreaterThan(20);
      expect(tailAt35).toBeLessThan(40);
      expect(newAt35).toBeGreaterThan(80);
      expect(newAt35).toBeLessThan(100);
      const alphaAt35 = draws.find((draw) => draw.id === "new")!.alpha;
      expect(alphaAt35).toBeGreaterThan(0);
      expect(alphaAt35).toBeLessThan(1);

      now.current = 70;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      const headAt70 = readDrawY(draws, "head")!;
      const tailAt70 = readDrawY(draws, "tail")!;
      const newAt70 = readDrawY(draws, "new")!;
      expect(headAt70).toBeLessThanOrEqual(headAt35);
      expect(tailAt70).toBeLessThanOrEqual(tailAt35);
      expect(newAt70).toBeLessThanOrEqual(newAt35);
      expect(draws.find((draw) => draw.id === "new")!.alpha).toBeGreaterThan(
        alphaAt35,
      );

      now.current = 100;
      renderer.render();
      const expected = createBottomRenderer(
        [
          { id: "head", height: 20 },
          { id: "tail", height: 60 },
          { id: "new", height: 50 },
        ],
        [],
        [],
        100,
        "bottom",
      );
      expected.renderer.render();
      expect(list.model.position).toBe(expected.list.model.position);
      expect(list.model.offset).toBeCloseTo(expected.list.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("append animates into bottom padding without moving the filled content viewport", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const { list, renderer } = createTopRenderer(
        [
          { id: "head", height: 40 },
          { id: "tail", height: 40 },
        ],
        draws,
        [],
        100,
        "top",
        { bottom: 20 },
      );

      renderer.render();

      draws.length = 0;
      list.append([{ id: "new", height: 20 }], {
        duration: 100,
      });

      expect(renderer.render()).toBe(true);
      expect(readDrawY(draws, "head")).toBeCloseTo(0);
      expect(readDrawY(draws, "tail")).toBeCloseTo(40);
      expect(draws.find((draw) => draw.id === "new")).toBeUndefined();

      now.current = 50;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(readDrawY(draws, "head")).toBeCloseTo(0);
      expect(readDrawY(draws, "tail")).toBeCloseTo(40);
      expect(readDrawY(draws, "new")).toBeCloseTo(80);
      expect(draws.find((draw) => draw.id === "new")?.alpha).toBeCloseTo(0.5);

      now.current = 100;
      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(readDrawY(draws, "new")).toBeCloseTo(80);
      expect(draws.find((draw) => draw.id === "new")?.alpha).toBeCloseTo(1);
    } finally {
      restoreNow();
    }
  });

  test("auto-follow keeps the insert fade while retargeting to the boundary", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const viewportHeight = 100;
      const heights = [40, 40, 40];
      const items = heights.map((height, index) => ({
        id: `item-${index}`,
        height,
      }));
      const { list, renderer } = createTopRenderer(
        items,
        draws,
        [],
        viewportHeight,
      );

      list.scrollTo({ index: items.length - 1, block: "end" });
      renderer.render();

      draws.length = 0;
      list.append([{ id: "new", height: 50 }], {
        duration: 200,
        follow: true,
      });

      now.current = 100;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(draws.find((draw) => draw.id === "new")?.alpha).toBeCloseTo(0.5);

      now.current = 200;
      draws.length = 0;
      expect(renderer.render()).toBe(false);

      const expected = createTopRenderer(
        [...items, { id: "new", height: 50 }],
        [],
        [],
        viewportHeight,
      );
      expected.list.scrollTo({
        index: expected.list.length - 1,
        block: "end",
      });
      expected.renderer.render();

      expect(list.model.position).toBe(expected.list.model.position);
      expect(list.model.offset).toBeCloseTo(expected.list.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("bottom auto-follow stays armed through update settle reconciliation and keeps feedback latched during the corrective snap", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const item = { id: "item", key: "item", height: 80 };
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

      list.update(
        "item",
        { id: "new", key: "item", height: 30 },
        { duration: 100 },
      );

      now.current = 100;
      draws.length = 0;
      const settledFeedback = createFeedback();
      expect(renderer.render(settledFeedback)).toBe(true);
      expect(settledFeedback.canAutoFollowBottom).toBe(true);
      expect(readDrawY(draws, "middle")!).toBeGreaterThan(0);

      now.current = 110;
      draws.length = 0;
      const snappingFeedback = createFeedback();
      expect(renderer.render(snappingFeedback)).toBe(true);
      expect(snappingFeedback.canAutoFollowBottom).toBe(true);
      expect(readDrawY(draws, "middle")!).toBeGreaterThan(0);

      list.append([{ id: "tail-2", height: 20 }], {
        duration: 200,
        follow: true,
      });

      for (const time of [110, 210, 310]) {
        now.current = time;
        renderer.render();
      }

      const expected = createBottomRenderer(
        [
          { id: "head", height: 40 },
          { id: "middle", height: 40 },
          { id: "new", height: 30 },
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

  test("padded top auto-follow keeps unshift fade visible while scrolling in", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const { list, renderer } = createBottomRenderer(
        [
          { id: "a", height: 40 },
          { id: "b", height: 40 },
          { id: "c", height: 40 },
          { id: "d", height: 40 },
        ],
        draws,
        [],
        100,
        "top",
        { top: 20, bottom: 20 },
      );

      list.scrollTo({ edge: "top" });
      renderer.render();

      list.prepend([{ id: "new", height: 30 }], {
        duration: 200,
        follow: true,
      });

      expect(renderer.render()).toBe(true);
      expect(draws.find((draw) => draw.id === "new")).toBeUndefined();

      now.current = 100;
      draws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(readDrawY(draws, "new")).toBeCloseTo(5);
      expect(draws.find((draw) => draw.id === "new")?.alpha).toBeCloseTo(0.5);

      now.current = 200;
      draws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(readDrawY(draws, "new")).toBeCloseTo(20);
      expect(draws.find((draw) => draw.id === "new")?.alpha).toBeCloseTo(1);
    } finally {
      restoreNow();
    }
  });

  test("top auto-follow stays armed through update settle reconciliation and still auto-follows unshift while snapping back", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const item = { id: "item", key: "item", height: 80 };
      const { list, renderer } = createTopRenderer(
        [item, { id: "middle", height: 40 }, { id: "tail", height: 40 }],
        draws,
        [],
        40,
      );

      list.scrollTo({ edge: "top" });
      renderer.render();

      list.model.writeScroll({ position: 0, offset: -35 }, "internal");
      renderer.render();

      list.update(
        "item",
        { id: "new", key: "item", height: 30 },
        { duration: 100 },
      );

      now.current = 100;
      draws.length = 0;
      const settledFeedback = createFeedback();
      expect(renderer.render(settledFeedback)).toBe(true);
      expect(settledFeedback.canAutoFollowTop).toBe(true);
      expect(readDrawY(draws, "middle")!).toBeLessThan(0);

      now.current = 110;
      draws.length = 0;
      const snappingFeedback = createFeedback();
      expect(renderer.render(snappingFeedback)).toBe(true);
      expect(snappingFeedback.canAutoFollowTop).toBe(true);
      expect(readDrawY(draws, "middle")!).toBeLessThan(0);

      list.prepend([{ id: "head-2", height: 20 }], {
        duration: 200,
        follow: true,
      });

      for (const time of [110, 210, 310]) {
        now.current = time;
        renderer.render();
      }

      const expected = createTopRenderer(
        [
          { id: "head-2", height: 20 },
          { id: "new", height: 30 },
          { id: "middle", height: 40 },
          { id: "tail", height: 40 },
        ],
        [],
        [],
        40,
      );
      expected.list.scrollTo({ edge: "top" });
      expected.renderer.render();

      expect(list.model.position).toBe(expected.list.model.position);
      expect(list.model.offset).toBeCloseTo(expected.list.model.offset);
    } finally {
      restoreNow();
    }
  });

  test("bottom-anchor opposite-side shrink updates can turn on top auto-follow", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const item = { id: "item", key: "item", height: 80 };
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

      list.update(
        "item",
        { id: "new", key: "item", height: 20 },
        { duration: 100 },
      );

      now.current = 100;
      const settledFeedback = createFeedback();
      expect(renderer.render(settledFeedback)).toBe(false);
      expect(settledFeedback.canAutoFollowTop).toBe(true);
      expect(settledFeedback.canAutoFollowBottom).toBe(true);
    } finally {
      restoreNow();
    }
  });

  test("bottom-anchor opposite-side growth updates can turn off top auto-follow", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const item = { id: "item", key: "item", height: 20 };
      const { list, renderer } = createBottomRenderer(
        [item, { id: "middle", height: 40 }, { id: "tail", height: 40 }],
        draws,
        [],
        100,
      );

      list.scrollTo({ edge: "bottom" });
      const initialFeedback = createFeedback();
      renderer.render(initialFeedback);
      expect(initialFeedback.canAutoFollowTop).toBe(true);
      expect(initialFeedback.canAutoFollowBottom).toBe(true);

      list.update(
        "item",
        { id: "new", key: "item", height: 80 },
        { duration: 100 },
      );

      now.current = 100;
      const settledFeedback = createFeedback();
      expect(renderer.render(settledFeedback)).toBe(false);
      expect(settledFeedback.canAutoFollowTop).toBe(false);
      expect(settledFeedback.canAutoFollowBottom).toBe(true);
    } finally {
      restoreNow();
    }
  });

  test("top-anchor opposite-side shrink updates can turn on bottom auto-follow", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const item = { id: "item", key: "item", height: 80 };
      const { list, renderer } = createTopRenderer(
        [{ id: "head", height: 40 }, { id: "middle", height: 40 }, item],
        draws,
        [],
        100,
      );

      list.scrollTo({ edge: "top" });
      const initialFeedback = createFeedback();
      renderer.render(initialFeedback);
      expect(initialFeedback.canAutoFollowTop).toBe(true);
      expect(initialFeedback.canAutoFollowBottom).toBe(false);

      list.update(
        "item",
        { id: "new", key: "item", height: 20 },
        { duration: 100 },
      );

      now.current = 100;
      const settledFeedback = createFeedback();
      expect(renderer.render(settledFeedback)).toBe(false);
      expect(settledFeedback.canAutoFollowTop).toBe(true);
      expect(settledFeedback.canAutoFollowBottom).toBe(true);
    } finally {
      restoreNow();
    }
  });

  test("insert animation disables hittest for the animated slot while neighbors stay interactive", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const draws: DrawProbe[] = [];
      const hits: string[] = [];
      const { list, renderer } = createTopRenderer(
        [{ id: "head", height: 20, hit: true }],
        draws,
        hits,
      );

      renderer.render();
      list.append([{ id: "new", height: 30, hit: true }], {
        duration: 100,
      });
      now.current = 50;

      expect(list.hitTest({ x: 10, y: 10, type: "click" })).toBe(true);
      expect(list.hitTest({ x: 10, y: 30, type: "click" })).toBe(false);
      expect(hits).toEqual(["head"]);
    } finally {
      restoreNow();
    }
  });

  test("append and prepend hard-cut without a prior visible snapshot or with zero duration", () => {
    const noSnapshotDraws: DrawProbe[] = [];
    const noSnapshot = createTopRenderer(
      [{ id: "head", height: 20 }],
      noSnapshotDraws,
    );

    noSnapshot.list.append([{ id: "new", height: 30 }], {
      duration: 100,
    });
    expect(noSnapshot.renderer.render()).toBe(false);
    expect(readDrawY(noSnapshotDraws, "new")).toBeCloseTo(20);
    expect(
      noSnapshotDraws.find((draw) => draw.id === "new")?.alpha,
    ).toBeCloseTo(1);

    const zeroDurationDraws: DrawProbe[] = [];
    const zeroDuration = createTopRenderer(
      [{ id: "head", height: 20 }],
      zeroDurationDraws,
    );
    zeroDuration.renderer.render();

    zeroDurationDraws.length = 0;
    zeroDuration.list.prepend([{ id: "new-head", height: 10 }], {
      duration: 0,
    });
    expect(zeroDuration.renderer.render()).toBe(false);
    expect(readDrawY(zeroDurationDraws, "new-head")).toBeCloseTo(0);
    expect(readDrawY(zeroDurationDraws, "head")).toBeCloseTo(10);
  });

  test("rendered empty top-aligned lists animate the first append and prepend without directional slide", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const pushDraws: DrawProbe[] = [];
      const pushCase = createTopRenderer<Item>([], pushDraws);
      expect(pushCase.renderer.render()).toBe(false);

      pushCase.list.append([{ id: "push", height: 30 }], {
        duration: 100,
      });
      expect(pushCase.renderer.render()).toBe(true);
      expect(pushDraws.find((draw) => draw.id === "push")).toBeUndefined();

      now.current = 50;
      pushDraws.length = 0;
      expect(pushCase.renderer.render()).toBe(true);
      expect(readDrawY(pushDraws, "push")).toBeCloseTo(0);
      expect(pushDraws.find((draw) => draw.id === "push")?.alpha).toBeCloseTo(
        0.5,
      );

      now.current = 100;
      pushDraws.length = 0;
      expect(pushCase.renderer.render()).toBe(false);
      expect(readDrawY(pushDraws, "push")).toBeCloseTo(0);

      now.current = 0;
      const unshiftDraws: DrawProbe[] = [];
      const unshiftCase = createTopRenderer<Item>([], unshiftDraws);
      expect(unshiftCase.renderer.render()).toBe(false);

      unshiftCase.list.prepend([{ id: "unshift", height: 30 }], {
        duration: 100,
      });
      expect(unshiftCase.renderer.render()).toBe(true);
      expect(
        unshiftDraws.find((draw) => draw.id === "unshift"),
      ).toBeUndefined();

      now.current = 50;
      unshiftDraws.length = 0;
      expect(unshiftCase.renderer.render()).toBe(true);
      expect(readDrawY(unshiftDraws, "unshift")).toBeCloseTo(0);
      expect(
        unshiftDraws.find((draw) => draw.id === "unshift")?.alpha,
      ).toBeCloseTo(0.5);

      now.current = 100;
      unshiftDraws.length = 0;
      expect(unshiftCase.renderer.render()).toBe(false);
      expect(readDrawY(unshiftDraws, "unshift")).toBeCloseTo(0);
    } finally {
      restoreNow();
    }
  });

  test("rendered empty bottom-underflow lists animate the first item while preserving final layout", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const pushDraws: DrawProbe[] = [];
      const pushCase = createBottomRenderer<Item>(
        [],
        pushDraws,
        [],
        120,
        "bottom",
      );
      expect(pushCase.renderer.render()).toBe(false);

      pushCase.list.append([{ id: "push", height: 30 }], {
        duration: 100,
      });
      expect(pushCase.renderer.render()).toBe(true);
      expect(pushDraws.find((draw) => draw.id === "push")).toBeUndefined();

      now.current = 50;
      pushDraws.length = 0;
      expect(pushCase.renderer.render()).toBe(true);
      expect(readDrawY(pushDraws, "push")).toBeCloseTo(105);
      expect(pushDraws.find((draw) => draw.id === "push")?.alpha).toBeCloseTo(
        0.5,
      );

      now.current = 100;
      pushDraws.length = 0;
      expect(pushCase.renderer.render()).toBe(false);
      expect(readDrawY(pushDraws, "push")).toBeCloseTo(90);

      now.current = 0;
      const unshiftDraws: DrawProbe[] = [];
      const unshiftCase = createBottomRenderer<Item>(
        [],
        unshiftDraws,
        [],
        120,
        "bottom",
      );
      expect(unshiftCase.renderer.render()).toBe(false);

      unshiftCase.list.prepend([{ id: "unshift", height: 30 }], {
        duration: 100,
      });
      expect(unshiftCase.renderer.render()).toBe(true);
      expect(
        unshiftDraws.find((draw) => draw.id === "unshift"),
      ).toBeUndefined();

      now.current = 50;
      unshiftDraws.length = 0;
      expect(unshiftCase.renderer.render()).toBe(true);
      expect(readDrawY(unshiftDraws, "unshift")).toBeCloseTo(105);
      expect(
        unshiftDraws.find((draw) => draw.id === "unshift")?.alpha,
      ).toBeCloseTo(0.5);

      now.current = 100;
      unshiftDraws.length = 0;
      expect(unshiftCase.renderer.render()).toBe(false);
      expect(readDrawY(unshiftDraws, "unshift")).toBeCloseTo(90);
    } finally {
      restoreNow();
    }
  });

  test("empty lists still hard-cut on the first insert when no empty snapshot was rendered", () => {
    const draws: DrawProbe[] = [];
    const { list, renderer } = createTopRenderer<Item>([], draws);

    list.append([{ id: "new", height: 30 }], {
      duration: 100,
    });

    expect(renderer.render()).toBe(false);
    expect(readDrawY(draws, "new")).toBeCloseTo(0);
    expect(draws.find((draw) => draw.id === "new")?.alpha).toBeCloseTo(1);
  });
});
