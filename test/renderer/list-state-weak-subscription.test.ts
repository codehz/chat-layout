import { describe, expect, test } from "bun:test";

import { createList, custom, type ListView } from "@src";
import type { Box, Context, HitTest, Node } from "@src/types";
import { createGraphics, mockPerformanceNow } from "@test/helpers/graphics";

type C = CanvasRenderingContext2D;

type Item = {
  id: string;
  height?: number;
  label?: string;
};

function captureError(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("Expected function to throw.");
}

function createProbeNode(
  item: Item,
  painted: Item[] = [],
  hits: string[] = [],
  onHit?: (item: Item) => void,
): Node<C> {
  return custom<C>({
    measure(): Box {
      return { width: 320, height: item.height ?? 20 };
    },
    paint(_ctx: Context<C>, _x: number, _y: number): boolean {
      painted.push(item);
      return false;
    },
    hit(_ctx: Context<C>, test: HitTest, size: Readonly<Box>): boolean {
      hits.push(item.id);
      onHit?.(item);
      return (
        test.x >= 0 &&
        test.x < size.width &&
        test.y >= 0 &&
        test.y < size.height
      );
    },
  });
}

describe("list notifications and frames", () => {
  test("successful writes coalesce into one notification until render and hitTest leaves dirty", () => {
    const notifications: number[] = [];
    const items: Item[] = [
      { id: "a" },
      { id: "b" },
      { id: "c" },
      { id: "d" },
      { id: "e" },
      { id: "f" },
      { id: "g" },
      { id: "h" },
    ];
    const list = createList(createGraphics(100), {
      items,
      key: (item) => item.id,
      renderItem: (item) => createProbeNode(item),
      requestRender: () => notifications.push(1),
    });
    expect(notifications).toHaveLength(0);

    list.append([{ id: "i" }]);
    expect(notifications).toHaveLength(1);
    list.prepend([{ id: "j" }]);
    expect(list.update("a", { id: "a", label: "updated" })).toBe(true);
    expect(list.remove("b")).toBe(true);
    list.scrollBy(-10);
    list.configure({ padding: { top: 4 } });
    expect(notifications).toHaveLength(1);

    expect(() => list.append([{ id: "a" }])).toThrow("Duplicate list key.");
    expect(notifications).toHaveLength(1);

    list.render();
    expect(notifications).toHaveLength(1);

    list.append([{ id: "k" }]);
    expect(notifications).toHaveLength(2);
    expect(list.hitTest({ x: 10, y: 20, type: "click" })).toBe(true);
    expect(notifications).toHaveLength(2);
    list.scrollBy(-5);
    expect(notifications).toHaveLength(2);
    list.render();
    list.scrollBy(-5);
    expect(notifications).toHaveLength(3);
  });

  test("requestRender errors keep committed data and let the next write notify again", () => {
    let calls = 0;
    let fail = true;
    const notifyError = new Error("requestRender failed");
    const list = createList(createGraphics(100), {
      items: [] as Item[],
      key: (item) => item.id,
      renderItem: (item) => createProbeNode(item),
      requestRender: () => {
        calls++;
        if (fail) {
          fail = false;
          throw notifyError;
        }
      },
    });
    const a = { id: "a" };
    const b = { id: "b" };

    expect(captureError(() => list.append([a]))).toBe(notifyError);
    expect(calls).toBe(1);
    expect(list.get("a")).toBe(a);
    expect(list.length).toBe(1);

    list.append([b]);
    expect(calls).toBe(2);
    expect(list.get("b")).toBe(b);
    expect(list.length).toBe(2);
  });

  test("render reuses one frame object and hitTest leaves the last successful frame untouched", () => {
    const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
    const list = createList(createGraphics(100), {
      items: [] as Item[],
      key: (item) => item.id,
      renderItem: (item) => createProbeNode(item),
    });

    const frame = list.render();
    expect(list.render()).toBe(frame);
    expect(frame.needsRender).toBe(false);
    expect(frame.first).toBeUndefined();
    expect(frame.last).toBeUndefined();
    expect(frame.start).toBeUndefined();
    expect(frame.end).toBeUndefined();
    expect(frame.offset).toBe(0);
    expect(list.hitTest({ x: 10, y: 10, type: "click" })).toBe(false);

    list.replace(items);
    expect(list.render()).toBe(frame);
    expect(frame.first).toBe(0);
    expect(typeof frame.last).toBe("number");
    expect(typeof frame.start).toBe("number");
    expect(typeof frame.end).toBe("number");
    expect(frame.needsRender).toBe(false);
    const snapshot = { ...frame };

    expect(list.hitTest({ x: 10, y: 10, type: "click" })).toBe(true);
    expect({ ...frame }).toEqual(snapshot);
  });

  test("hitTest resolves the current data before the first render", () => {
    const hits: string[] = [];
    const list = createList(createGraphics(100), {
      items: [{ id: "a" }, { id: "b" }] as Item[],
      key: (item) => item.id,
      renderItem: (item) => createProbeNode(item, [], hits),
    });

    expect(list.hitTest({ x: 10, y: 10, type: "click" })).toBe(true);
    list.append([{ id: "c" }]);
    expect(list.hitTest({ x: 10, y: 50, type: "click" })).toBe(true);
    expect(list.hitTest({ x: 10, y: 70, type: "click" })).toBe(false);
    expect(hits).toEqual(["a", "c"]);
  });
});

describe("list guards and errors", () => {
  test("a hit callback can update data and the next render paints the replacement", () => {
    const painted: Item[] = [];
    const hits: string[] = [];
    const a: Item = { id: "a", height: 20 };
    const b: Item = { id: "b", height: 20 };
    const updated: Item = { id: "a", height: 20, label: "updated" };
    let list!: ListView<Item, string>;
    list = createList(createGraphics(100), {
      items: [a, b],
      key: (item) => item.id,
      renderItem: (item) =>
        createProbeNode(item, painted, hits, () => {
          if (item.id === "a") {
            expect(list.update("a", updated)).toBe(true);
            expect(list.get("a")).toBe(updated);
            expect(list.at(0)).toBe(updated);
            expect(list.indexOfKey("a")).toBe(0);
          }
        }),
    });

    list.render();
    painted.length = 0;
    expect(list.hitTest({ x: 10, y: 10, type: "click" })).toBe(true);
    expect(hits).toEqual(["a"]);
    expect(list.get("a")).toBe(updated);
    expect(list.at(0)).toBe(updated);
    expect(list.length).toBe(2);

    painted.length = 0;
    list.render();
    expect(painted.map((item) => item.id)).toEqual(["a", "b"]);
    expect(painted[0]).toBe(updated);
  });

  test("animated jump completion writes leave the final frame needing another render", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const painted: Item[] = [];
      const items: Item[] = Array.from({ length: 50 }, (_, index) => ({
        id: `item-${index}`,
        height: 20,
      }));
      const initialTarget = items[20]!;
      const replacement: Item = {
        id: "item-20",
        height: 20,
        label: "updated",
      };
      let completions = 0;
      let list!: ListView<Item, string>;
      list = createList(createGraphics(100), {
        items,
        key: (item) => item.id,
        renderItem: (item) => createProbeNode(item, painted),
      });

      expect(list.render().needsRender).toBe(false);
      painted.length = 0;
      expect(
        list.scrollTo(
          { index: 20, block: "start" },
          {
            duration: 100,
            onComplete: () => {
              completions++;
              expect(list.update("item-20", replacement)).toBe(true);
              expect(list.get("item-20")).toBe(replacement);
            },
          },
        ),
      ).toBe(true);
      expect(completions).toBe(0);

      const startFrame = list.render();
      expect(startFrame.needsRender).toBe(true);
      expect(completions).toBe(0);

      now.current = 100;
      painted.length = 0;
      const finalFrame = list.render();
      expect(completions).toBe(1);
      expect(list.get("item-20")).toBe(replacement);
      expect(finalFrame.needsRender).toBe(true);
      expect(painted.find((item) => item.id === "item-20")).toBe(initialTarget);

      painted.length = 0;
      const nextFrame = list.render();
      expect(nextFrame).toBe(finalFrame);
      expect(nextFrame.needsRender).toBe(false);
      expect(painted.find((item) => item.id === "item-20")).toBe(replacement);
    } finally {
      restoreNow();
    }
  });

  test("a factory error during delete planning keeps the removal and configure recovers without an exit ghost", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const boom = new Error("factory failed");
      const a: Item = { id: "a", height: 20 };
      const b: Item = { id: "b", height: 20 };
      const c: Item = { id: "c", height: 20 };
      const painted: Item[] = [];
      const hits: string[] = [];
      let failOnA = false;
      let list!: ListView<Item, string>;
      list = createList(createGraphics(60), {
        items: [a, b, c],
        cacheSize: 1,
        key: (item) => item.id,
        renderItem: (item) => {
          if (failOnA && item.id === "a") {
            throw boom;
          }
          return createProbeNode(item, painted, hits);
        },
      });

      list.render();
      painted.length = 0;
      failOnA = true;
      expect(captureError(() => list.remove("a", { duration: 100 }))).toBe(
        boom,
      );
      expect(list.get("a")).toBeUndefined();
      expect(list.length).toBe(2);
      expect([...list].map((item) => item.id)).toEqual(["b", "c"]);

      const recoveredBuilt: Item[] = [];
      const recoveredPainted: Item[] = [];
      list.configure({
        renderItem: (item) => {
          recoveredBuilt.push(item);
          return createProbeNode(item, recoveredPainted, hits);
        },
      });
      expect(recoveredBuilt.map((item) => item.id)).not.toContain("a");
      const frame = list.render();
      expect(frame.needsRender).toBe(false);
      expect(frame.first).toBe(0);
      expect(frame.last).toBe(1);
      expect(recoveredBuilt.map((item) => item.id)).not.toContain("a");
      expect(recoveredPainted.map((item) => item.id)).toEqual(["b", "c"]);
      expect(list.hitTest({ x: 10, y: 10, type: "click" })).toBe(true);
      expect(hits).toEqual(["b"]);
    } finally {
      restoreNow();
    }
  });

  test("writes during paint throw without changing data and the next render paints normally", () => {
    const errors: string[] = [];
    const painted: Item[] = [];
    let guard = true;
    let list!: ListView<Item, string>;
    list = createList(createGraphics(100), {
      items: [{ id: "a" }, { id: "b" }] as Item[],
      key: (item) => item.id,
      renderItem: (item) =>
        custom<C>({
          measure(): Box {
            return { width: 320, height: 20 };
          },
          paint(): boolean {
            painted.push(item);
            if (guard) {
              guard = false;
              for (const attempt of [
                () => list.append([{ id: "c" }]),
                () => list.configure({ padding: { top: 4 } }),
              ]) {
                const error = captureError(attempt);
                expect(error).toBeInstanceOf(Error);
                errors.push((error as Error).message);
              }
            }
            return false;
          },
          hit(): boolean {
            return true;
          },
        }),
    });

    expect(list.render().needsRender).toBe(false);
    expect(errors).toEqual([
      "Cannot mutate list during layout or paint.",
      "Cannot mutate list during layout or paint.",
    ]);
    expect(list.length).toBe(2);
    expect(list.get("c")).toBeUndefined();

    expect(list.render().needsRender).toBe(false);
    list.append([{ id: "c" }]);
    painted.length = 0;
    list.render();
    expect(painted.map((item) => item.id)).toEqual(["a", "b", "c"]);
  });

  test("nested render and hitTest throw while a frame is active", () => {
    const errors: unknown[] = [];
    const hits: string[] = [];
    const painted: Item[] = [];
    let active = true;
    let list!: ListView<Item, string>;
    list = createList(createGraphics(100), {
      items: [{ id: "a" }, { id: "b" }] as Item[],
      key: (item) => item.id,
      renderItem: (item) =>
        custom<C>({
          measure(): Box {
            return { width: 320, height: 20 };
          },
          paint(): boolean {
            painted.push(item);
            if (active) {
              active = false;
              errors.push(captureError(() => list.render()));
              errors.push(
                captureError(() =>
                  list.hitTest({ x: 10, y: 10, type: "click" }),
                ),
              );
            }
            return false;
          },
          hit(_ctx: Context<C>, test: HitTest, size: Readonly<Box>): boolean {
            hits.push(item.id);
            return (
              test.x >= 0 &&
              test.x < size.width &&
              test.y >= 0 &&
              test.y < size.height
            );
          },
        }),
    });

    const frame = list.render();
    expect(errors.map((error) => (error as Error).message)).toEqual([
      "List frame is already active.",
      "List frame is already active.",
    ]);
    expect(hits).toEqual([]);
    expect(painted.map((item) => item.id)).toEqual(["a", "b"]);

    painted.length = 0;
    expect(list.render()).toBe(frame);
    expect(painted.map((item) => item.id)).toEqual(["a", "b"]);
    expect(list.hitTest({ x: 10, y: 10, type: "click" })).toBe(true);
    expect(hits).toEqual(["a"]);
  });

  test("a paint error releases the frame lock and keeps the last successful frame until retry", () => {
    const painted: Item[] = [];
    const boom = new Error("paint failed");
    let fail = false;
    const list = createList(createGraphics(100), {
      items: [{ id: "a" }, { id: "b" }] as Item[],
      key: (item) => item.id,
      renderItem: (item) =>
        custom<C>({
          measure(): Box {
            return { width: 320, height: 20 };
          },
          paint(): boolean {
            if (fail) {
              throw boom;
            }
            painted.push(item);
            return false;
          },
          hit(): boolean {
            return true;
          },
        }),
    });

    const frame = list.render();
    const snapshot = { ...frame };
    expect(frame.first).toBe(0);

    painted.length = 0;
    fail = true;
    expect(captureError(() => list.render())).toBe(boom);
    expect({ ...frame }).toEqual(snapshot);

    fail = false;
    list.append([{ id: "c" }]);
    painted.length = 0;
    expect(list.render()).toBe(frame);
    expect(painted.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(frame.last).toBe(2);
  });
});
