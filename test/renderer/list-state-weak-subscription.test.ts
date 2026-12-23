import { describe, expect, test } from "bun:test";

import { ListState } from "@src/renderer";
import type {
  DrawProbe,
  VirtualizedProbeItem,
} from "@test/helpers/virtualized-fixtures";
import {
  createListRenderer,
  createTopTrackedRenderer,
  withMockedNow,
} from "@test/helpers/virtualized-fixtures";

type Item = VirtualizedProbeItem;

describe("ListState queued renderer updates", () => {
  test("ListRenderer drains queued update, delete, push, set, and reset changes on render", () => {
    const now = { current: 0 };
    withMockedNow(now, () => {
      const draws: string[] = [];
      const oldItem = { id: "old", height: 20 };
      const trackedDraws: DrawProbe[] = [];
      const { list, renderer } = createTopTrackedRenderer(
        [oldItem, { id: "tail", height: 10 }],
        trackedDraws,
      );

      list.update(oldItem, { id: "new", height: 30 }, { duration: 100 });
      now.current = 50;
      renderer.render();
      draws.push(...trackedDraws.map((draw) => draw.id));
      expect(draws).toEqual(["old", "new", "tail"]);

      draws.length = 0;
      trackedDraws.length = 0;
      list.delete(list.at(0)!, { duration: 100 });
      now.current = 150;
      renderer.render();
      draws.push(...trackedDraws.map((draw) => draw.id));
      expect(draws).toEqual(["tail"]);

      draws.length = 0;
      trackedDraws.length = 0;
      list.push({ id: "pushed", height: 15 });
      renderer.render();
      draws.push(...trackedDraws.map((draw) => draw.id));
      expect(draws).toEqual(["tail", "pushed"]);

      draws.length = 0;
      trackedDraws.length = 0;
      list.replaceAll([{ id: "set", height: 25 }]);
      renderer.render();
      draws.push(...trackedDraws.map((draw) => draw.id));
      expect(draws).toEqual(["set"]);

      draws.length = 0;
      trackedDraws.length = 0;
      list.update(
        list.at(0)!,
        { id: "set-next", height: 35 },
        { duration: 100 },
      );
      now.current = 200;
      renderer.render();
      draws.push(...trackedDraws.map((draw) => draw.id));
      expect(draws).toEqual(["set", "set-next"]);

      draws.length = 0;
      trackedDraws.length = 0;
      list.reset([{ id: "reset", height: 18 }]);
      renderer.render();
      draws.push(...trackedDraws.map((draw) => draw.id));
      expect(draws).toEqual(["reset"]);
    });
  });

  test("multiple queued changes are applied in order on the next render", () => {
    const now = { current: 0 };
    withMockedNow(now, () => {
      const draws: string[] = [];
      const trackedDraws: DrawProbe[] = [];
      const first = { id: "first", height: 20 };
      const second = { id: "second", height: 20 };
      const third = { id: "third", height: 20 };
      const { list, renderer } = createTopTrackedRenderer(
        [first],
        trackedDraws,
      );

      list.push(second);
      list.push(third);
      renderer.render();

      draws.push(...trackedDraws.map((draw) => draw.id));
      expect(draws).toEqual(["first", "second", "third"]);
      expect([...list]).toEqual([first, second, third]);
    });
  });

  test("hittest commits queued list changes without rendering", () => {
    const now = { current: 0 };
    withMockedNow(now, () => {
      const draws: DrawProbe[] = [];
      const hits: string[] = [];
      const first = { id: "first", height: 20 };
      const second = { id: "second", height: 20 };
      const { list, renderer } = createTopTrackedRenderer([first], draws, hits);

      list.push(second);
      expect(list.length).toBe(1);

      expect(renderer.hittest({ x: 10, y: 10, type: "click" })).toBe(true);
      expect([...list]).toEqual([first, second]);
      expect(hits).toEqual(["first"]);
      expect(draws).toEqual([]);

      expect(renderer.hittest({ x: 10, y: 30, type: "click" })).toBe(true);
      expect(hits).toEqual(["first", "second"]);
    });
  });

  test("offscreen animated delete followed by append finalizes without a ghost", () => {
    const now = { current: 0 };
    withMockedNow(now, () => {
      const trackedDraws: DrawProbe[] = [];
      const head = { id: "head", height: 20 };
      const middle = { id: "middle", height: 20 };
      const hidden = { id: "hidden", height: 20 };
      const appended = { id: "appended", height: 20 };
      const { list, renderer } = createTopTrackedRenderer(
        [head, middle, hidden],
        trackedDraws,
        [],
        40,
      );

      renderer.render();
      trackedDraws.length = 0;

      list.delete(hidden, { duration: 100 });
      list.push(appended);
      renderer.render();

      expect([...list].map((item) => item.id)).toEqual([
        "head",
        "middle",
        "appended",
      ]);
      expect(trackedDraws.map((draw) => draw.id)).toEqual(["head", "middle"]);

      now.current = 100;
      trackedDraws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(trackedDraws.map((draw) => draw.id)).toEqual(["head", "middle"]);

      list.push(hidden);
      trackedDraws.length = 0;
      renderer.render();
      expect([...list].map((item) => item.id)).toEqual([
        "head",
        "middle",
        "appended",
        "hidden",
      ]);
      expect(trackedDraws.map((draw) => draw.id)).toEqual(["head", "middle"]);
    });
  });

  test("writing during a frame schedules another render", () => {
    const now = { current: 0 };
    withMockedNow(now, () => {
      const item = { id: "first", height: 20 };
      const appended = { id: "second", height: 20 };
      const list = new ListState<Item>([item]);
      let queued = false;
      const renderer = createListRenderer(100, {
        anchorMode: "top",
        list,
        renderItem: (current) => ({
          measure() {
            return { width: 320, height: current.height };
          },
          draw() {
            if (!queued) {
              queued = true;
              list.push(appended);
            }
            return false;
          },
          hittest() {
            return false;
          },
        }),
      });

      expect(renderer.render()).toBe(true);
      expect(queued).toBe(true);
      expect([...list]).toEqual([item]);

      expect(renderer.render()).toBe(false);
      expect([...list]).toEqual([item, appended]);
    });
  });

  test("controlled clock fades a deleted item and settles the final anchor", () => {
    const now = { current: 0 };
    withMockedNow(now, () => {
      const trackedDraws: DrawProbe[] = [];
      const item = { id: "item", height: 20 };
      const tail = { id: "tail", height: 10 };
      const { list, renderer } = createTopTrackedRenderer(
        [item, tail],
        trackedDraws,
      );

      renderer.render();
      expect(list.position).toBe(0);
      expect(list.offset).toBe(0);

      list.delete(item, { duration: 100 });
      trackedDraws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(trackedDraws.map((draw) => draw.id)).toEqual(["item", "tail"]);
      expect(
        trackedDraws.find((draw) => draw.id === "item")?.alpha,
      ).toBeCloseTo(1);
      expect([...list]).toEqual([item, tail]);

      now.current = 50;
      trackedDraws.length = 0;
      expect(renderer.render()).toBe(true);
      expect(trackedDraws.map((draw) => draw.id)).toEqual(["item", "tail"]);
      expect(
        trackedDraws.find((draw) => draw.id === "item")?.alpha,
      ).toBeCloseTo(0.5);
      expect([...list]).toEqual([item, tail]);

      now.current = 100;
      trackedDraws.length = 0;
      expect(renderer.render()).toBe(false);
      expect(trackedDraws.map((draw) => draw.id)).toEqual(["tail"]);
      expect([...list]).toEqual([tail]);
      expect(list.position).toBe(0);
      expect(list.offset).toBe(0);
    });
  });
});
