import { describe, expect, test } from "bun:test";

import { createList, custom, type ListView } from "@src";
import type { Box, Context, HitTest, Node } from "@src/types";
import { createGraphics } from "@test/helpers/graphics";

type C = CanvasRenderingContext2D;

type Item = {
  id: string;
  height?: number;
  label?: string;
};

type PagedItem = {
  key: string | number;
  version: number;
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
      return (
        test.x >= 0 &&
        test.x < size.width &&
        test.y >= 0 &&
        test.y < size.height
      );
    },
  });
}

function expectItems<T extends { id: string }>(
  list: ListView<T, string>,
  expected: readonly T[],
): void {
  expect(list.length).toBe(expected.length);
  const iterated = [...list];
  expect(iterated.length).toBe(expected.length);
  for (let index = 0; index < expected.length; index++) {
    const item = expected[index]!;
    expect(iterated[index]).toBe(item);
    expect(list.at(index)).toBe(item);
    expect(list.get(item.id)).toBe(item);
    expect(list.indexOfKey(item.id)).toBe(index);
  }
  expect(list.at(-1)).toBeUndefined();
  expect(list.at(expected.length)).toBeUndefined();
  expect(list.at(0.5)).toBeUndefined();
  expect(list.at(Number.NaN)).toBeUndefined();
  expect(list.at(Number.POSITIVE_INFINITY)).toBeUndefined();
  expect(list.at(Number.NEGATIVE_INFINITY)).toBeUndefined();
  expect(list.get("__missing__")).toBeUndefined();
  expect(list.indexOfKey("__missing__")).toBe(-1);
}

describe("list data", () => {
  test("same-frame prepend, updates, removal, and replace are immediately readable", () => {
    const a = { id: "a" };
    const b = { id: "b" };
    const c = { id: "c" };
    const x = { id: "x" };
    const a2 = { id: "a", label: "second" };
    const a3 = { id: "a", label: "third" };
    const r = { id: "r" };
    const d = { id: "d" };
    const notifications: number[] = [];
    const list = createList(createGraphics(120), {
      items: [a, b, c],
      key: (item) => item.id,
      renderItem: (item) => createProbeNode(item),
      requestRender: () => notifications.push(1),
    });

    expect(notifications).toHaveLength(0);

    const prepended = [x];
    list.prepend(prepended);
    prepended.push({ id: "late" });
    expectItems(list, [x, a, b, c]);

    expect(list.update("a", a2)).toBe(true);
    expect(list.update("a", a3)).toBe(true);
    expectItems(list, [x, a3, b, c]);

    expect(list.remove("b", { duration: 100 })).toBe(true);
    expectItems(list, [x, a3, c]);
    expect(list.get("b")).toBeUndefined();
    expect(list.indexOfKey("b")).toBe(-1);

    const replacement = [r, d];
    list.replace(replacement);
    replacement.push({ id: "after" });
    expectItems(list, [r, d]);
    expect(notifications).toHaveLength(1);
  });

  test("input arrays may be mutated after construction, append, prepend, and replace", () => {
    const a = { id: "a" };
    const b = { id: "b" };
    const initial = [a];
    const list = createList(createGraphics(100), {
      items: initial,
      key: (item) => item.id,
      renderItem: (item) => createProbeNode(item),
    });
    initial.push(b);
    expectItems(list, [a]);

    const appended = [b];
    list.append(appended);
    expectItems(list, [a, b]);
    appended[0] = { id: "changed" };
    appended.push({ id: "late" });
    expectItems(list, [a, b]);

    const prepended = [{ id: "p" }];
    const p = prepended[0]!;
    list.prepend(prepended);
    prepended[0] = { id: "changed-p" };
    prepended.push({ id: "late-p" });
    expectItems(list, [p, a, b]);

    const replaced = [{ id: "r" }];
    const r = replaced[0]!;
    list.replace(replaced);
    replaced[0] = { id: "changed-r" };
    replaced.push({ id: "late-r" });
    expectItems(list, [r]);
  });

  test("out-of-range reads, missing writes, empty batches, and identical updates are no-ops", () => {
    const a = { id: "a" };
    const b = { id: "b" };
    const notifications: number[] = [];
    const list = createList(createGraphics(100), {
      items: [a, b],
      key: (item) => item.id,
      renderItem: (item) => createProbeNode(item),
      requestRender: () => notifications.push(1),
    });

    expect(list.at(2)).toBeUndefined();
    expect(list.at(-1)).toBeUndefined();
    expect(list.at(0.5)).toBeUndefined();
    expect(list.at(Number.NaN)).toBeUndefined();
    expect(list.at("0" as unknown as number)).toBeUndefined();
    expect(list.update("missing", { id: "missing" })).toBe(false);
    expect(list.remove("missing")).toBe(false);
    expect(list.update("a", a)).toBe(false);

    list.append([]);
    list.prepend([]);

    expectItems(list, [a, b]);
    expect(notifications).toHaveLength(0);
  });

  test("primitive items and string/number keys follow Map key identity", () => {
    const list = createList(createGraphics(100), {
      items: [10, 20, 30],
      key: (item: number) => item,
      renderItem: () =>
        custom<C>({
          measure(): Box {
            return { width: 320, height: 20 };
          },
        }),
    });

    expect([...list]).toEqual([10, 20, 30]);
    expect(list.get(20)).toBe(20);
    expect(list.indexOfKey(20)).toBe(1);
    list.append([40]);
    expect(list.update(10, 10)).toBe(false);
    expect(list.remove(20)).toBe(true);
    expect([...list]).toEqual([10, 30, 40]);
    const duplicate = captureError(() => list.append([10]));
    expect(duplicate).toBeInstanceOf(Error);
    expect((duplicate as Error).message).toBe("Duplicate list key.");

    const mixedItems = [{ key: 1 }, { key: "1" }];
    const mixed = createList(createGraphics(100), {
      items: mixedItems,
      key: (item: { key: string | number }) => item.key,
      renderItem: () =>
        custom<C>({
          measure(): Box {
            return { width: 320, height: 20 };
          },
        }),
    });
    expect(mixed.length).toBe(2);
    expect(mixed.get(1)).toBe(mixedItems[0]);
    expect(mixed.get("1")).toBe(mixedItems[1]);
    expect(mixed.indexOfKey(1)).toBe(0);
    expect(mixed.indexOfKey("1")).toBe(1);

    const zero = createList<number, number>(createGraphics(100), {
      items: [0],
      key: (item) => item,
      renderItem: () =>
        custom<C>({
          measure(): Box {
            return { width: 320, height: 20 };
          },
        }),
    });
    const negativeZero = captureError(() => zero.append([-0]));
    expect(negativeZero).toBeInstanceOf(Error);
    expect((negativeZero as Error).message).toBe("Duplicate list key.");
    expect([...zero]).toEqual([0]);
  });

  test("invalid batches, extractor failures, and key changes reject atomically", () => {
    const a = { id: "a" };
    const b = { id: "b" };
    const fresh = { id: "fresh" };
    const boom = new Error("key extraction failed");
    const notifications: number[] = [];
    let throwOnBoom = false;
    const list = createList(createGraphics(100), {
      items: [a, b],
      key: (item: Item) => {
        if (throwOnBoom && item.id === "boom") {
          throw boom;
        }
        return item.id;
      },
      renderItem: (item) => createProbeNode(item),
      requestRender: () => notifications.push(1),
    });

    const duplicateWithExisting = captureError(() =>
      list.append([fresh, { id: "a" }]),
    );
    expect(duplicateWithExisting).toBeInstanceOf(Error);
    expect((duplicateWithExisting as Error).message).toBe(
      "Duplicate list key.",
    );
    const duplicateInBatch = captureError(() =>
      list.append([{ id: "batch" }, { id: "batch" }]),
    );
    expect(duplicateInBatch).toBeInstanceOf(Error);
    expect((duplicateInBatch as Error).message).toBe("Duplicate list key.");
    expectItems(list, [a, b]);
    expect(notifications).toHaveLength(0);

    throwOnBoom = true;
    const badKeyItem = { id: "boom" };
    expect(captureError(() => list.prepend([fresh, badKeyItem]))).toBe(boom);
    expect(captureError(() => list.replace([fresh, badKeyItem]))).toBe(boom);
    expectItems(list, [a, b]);
    expect(notifications).toHaveLength(0);
    throwOnBoom = false;

    const changedKey = captureError(() => list.update("a", { id: "changed" }));
    expect(changedKey).toBeInstanceOf(Error);
    expect((changedKey as Error).message).toBe("Cannot change list key.");

    const nullItem = captureError(() => list.append([null as unknown as Item]));
    expect(nullItem).toBeInstanceOf(TypeError);
    expect((nullItem as TypeError).message).toBe(
      "List item cannot be null or undefined.",
    );
    const undefinedItem = captureError(() =>
      list.replace([undefined as unknown as Item]),
    );
    expect(undefinedItem).toBeInstanceOf(TypeError);
    expect((undefinedItem as TypeError).message).toBe(
      "List item cannot be null or undefined.",
    );
    const nullNext = captureError(() =>
      list.update("a", null as unknown as Item),
    );
    expect(nullNext).toBeInstanceOf(TypeError);
    expect((nullNext as TypeError).message).toBe(
      "List item cannot be null or undefined.",
    );

    const badReplace = captureError(() =>
      list.replace([{ id: "x" }, { id: "x" }]),
    );
    expect(badReplace).toBeInstanceOf(Error);
    expect((badReplace as Error).message).toBe("Duplicate list key.");
    expectItems(list, [a, b]);
    expect(notifications).toHaveLength(0);

    const constructorError = captureError(() =>
      createList(createGraphics(100), {
        items: [a, null as unknown as Item],
        key: (item: Item) => item.id,
        renderItem: (item) => createProbeNode(item),
      }),
    );
    expect(constructorError).toBeInstanceOf(TypeError);
    expect((constructorError as TypeError).message).toBe(
      "List item cannot be null or undefined.",
    );

    const invalidKeys = createList(createGraphics(100), {
      items: [] as Item[],
      key: (item: Item): string => {
        if (item.id === "nan") return Number.NaN as unknown as string;
        if (item.id === "inf") {
          return Number.POSITIVE_INFINITY as unknown as string;
        }
        if (item.id === "missing") return undefined as unknown as string;
        return item.id;
      },
      renderItem: (item) => createProbeNode(item),
    });
    for (const id of ["nan", "inf", "missing"]) {
      const error = captureError(() => invalidKeys.append([{ id }]));
      expect(error).toBeInstanceOf(TypeError);
      expect((error as TypeError).message).toBe(
        "List key must be a string or finite number.",
      );
    }
    expect(invalidKeys.length).toBe(0);
  });

  test("paged storage matches an array oracle across positive and negative pages", () => {
    const initial: PagedItem[] = [
      { key: 0, version: 0 },
      { key: "0", version: 0 },
      { key: "", version: 0 },
    ];
    for (let index = 0; index < 24; index++) {
      initial.push({
        key: index % 3 === 0 ? `k${index + 1}` : index + 1,
        version: 0,
      });
    }

    const list = createList(createGraphics(120), {
      items: initial,
      key: (item: PagedItem) => item.key,
      renderItem: () =>
        custom<C>({
          measure(): Box {
            return { width: 320, height: 20 };
          },
        }),
    });
    const oracle = [...initial];
    expect(list.get(0)).toBe(initial[0]);
    expect(list.get("0")).toBe(initial[1]);
    expect(list.get("")).toBe(initial[2]);
    expect(list.indexOfKey(0)).toBe(0);
    expect(list.indexOfKey("0")).toBe(1);

    let rng = 0x9e3779b9;
    const random = (): number => {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      return rng / 0x100000000;
    };
    const randomInt = (max: number): number => Math.floor(random() * max);
    let nextKey = 10_000;

    const verifyAll = (): void => {
      expect(list.length).toBe(oracle.length);
      const iterated = [...list];
      expect(iterated.length).toBe(oracle.length);
      for (let index = 0; index < oracle.length; index++) {
        const item = oracle[index]!;
        expect(iterated[index]).toBe(item);
        expect(list.at(index)).toBe(item);
        expect(list.get(item.key)).toBe(item);
        expect(list.indexOfKey(item.key)).toBe(index);
      }
    };
    const verifyEdges = (): void => {
      expect(list.length).toBe(oracle.length);
      if (oracle.length === 0) {
        expect(list.at(0)).toBeUndefined();
        return;
      }
      expect(list.at(0)).toBe(oracle[0]);
      expect(list.at(oracle.length - 1)).toBe(oracle[oracle.length - 1]);
      expect(list.at(-1)).toBeUndefined();
      expect(list.at(oracle.length)).toBeUndefined();
    };

    const appended = Array.from({ length: 300 }, () => ({
      key: nextKey++,
      version: 0,
    }));
    list.append(appended);
    oracle.push(...appended);
    const prepended = Array.from({ length: 300 }, () => ({
      key: -nextKey++,
      version: 0,
    }));
    list.prepend(prepended);
    oracle.unshift(...prepended);
    verifyAll();

    for (let step = 0; step < 240; step++) {
      if (step === 120) {
        const replacement = Array.from({ length: 300 }, (_, index) => ({
          key: index % 2 === 0 ? `r${index}` : index + 20_000,
          version: 0,
        }));
        list.replace(replacement, { preserveScroll: true });
        oracle.length = 0;
        oracle.push(...replacement);
        verifyAll();
      }
      const operation = randomInt(4);
      if (operation === 0) {
        const count = 1 + randomInt(4);
        const batch = Array.from({ length: count }, () => ({
          key: nextKey++,
          version: 0,
        }));
        list.append(batch);
        oracle.push(...batch);
      } else if (operation === 1) {
        const count = 1 + randomInt(4);
        const batch = Array.from({ length: count }, () => ({
          key: -nextKey++,
          version: 0,
        }));
        list.prepend(batch);
        oracle.unshift(...batch);
      } else if (operation === 2 && oracle.length > 0) {
        const index = randomInt(oracle.length);
        const [expected = undefined] = oracle.splice(index, 1);
        expect(expected).toBeDefined();
        expect(list.remove(expected!.key)).toBe(true);
        expect(list.get(expected!.key)).toBeUndefined();
        expect(list.indexOfKey(expected!.key)).toBe(-1);
      } else if (oracle.length > 0) {
        const index = randomInt(oracle.length);
        const previous = oracle[index]!;
        const next = { key: previous.key, version: previous.version + 1 };
        expect(list.update(previous.key, next)).toBe(true);
        oracle[index] = next;
        expect(list.at(index)).toBe(next);
        expect(list.get(previous.key)).toBe(next);
        expect(list.indexOfKey(previous.key)).toBe(index);
      }
      verifyEdges();
      if (step % 20 === 0) {
        verifyAll();
      }
    }
    verifyAll();
  });

  test("50,000-item seed keeps key extraction constant for append, prepend, lookup, and update", () => {
    type LargeItem = { id: number; version?: number };
    let keyCalls = 0;
    const seed = Array.from({ length: 50_000 }, (_, id) => ({ id }));
    const list = createList(createGraphics(120), {
      items: seed,
      key: (item: LargeItem) => {
        keyCalls++;
        return item.id;
      },
      renderItem: () =>
        custom<C>({
          measure(): Box {
            return { width: 320, height: 20 };
          },
        }),
    });
    expect(keyCalls).toBeGreaterThanOrEqual(50_000);
    expect(list.length).toBe(50_000);
    keyCalls = 0;

    const tail = { id: 50_000 };
    list.append([tail]);
    expect(keyCalls).toBeGreaterThanOrEqual(1);
    expect(keyCalls).toBeLessThanOrEqual(4);
    const afterAppend = keyCalls;
    expect(list.at(50_000)).toBe(tail);
    expect(list.get(50_000)).toBe(tail);
    expect(list.indexOfKey(50_000)).toBe(50_000);
    expect(keyCalls).toBe(afterAppend);

    const head = { id: -1 };
    list.prepend([head]);
    expect(keyCalls - afterAppend).toBeGreaterThanOrEqual(1);
    expect(keyCalls - afterAppend).toBeLessThanOrEqual(4);
    const afterPrepend = keyCalls;
    expect(list.at(0)).toBe(head);
    expect(list.at(1)).toBe(seed[0]);
    expect(list.get(-1)).toBe(head);
    expect(list.indexOfKey(-1)).toBe(0);
    expect(list.indexOfKey(50_000)).toBe(50_001);
    expect(list.at(50_001)).toBe(tail);
    expect(keyCalls).toBe(afterPrepend);

    const updated = { id: 25_000, version: 2 };
    expect(list.update(25_000, updated)).toBe(true);
    expect(keyCalls - afterPrepend).toBeGreaterThanOrEqual(1);
    expect(keyCalls - afterPrepend).toBeLessThanOrEqual(4);
    expect(list.at(25_001)).toBe(updated);
    expect(list.get(25_000)).toBe(updated);
    expect(list.length).toBe(50_002);
  });
});

describe("list row cache", () => {
  test("default cache reuses rows across renders and hits, update replaces one row, and a new factory builds only the current window", () => {
    const painted: Item[] = [];
    const built: Item[] = [];
    const hits: string[] = [];
    const items = Array.from({ length: 20 }, (_, index) => ({
      id: `i-${index}`,
    }));
    const list = createList(createGraphics(100), {
      items,
      key: (item) => item.id,
      renderItem: (item) => {
        built.push(item);
        return createProbeNode(item, painted, hits);
      },
    });

    list.render();
    const initialBuilt = built.length;
    expect(initialBuilt).toBeGreaterThan(0);
    expect(initialBuilt).toBeLessThan(items.length);

    painted.length = 0;
    list.render();
    expect(built.length).toBe(initialBuilt);
    expect(painted.length).toBeGreaterThan(0);

    expect(list.hitTest({ x: 10, y: 10, type: "click" })).toBe(true);
    expect(hits).toEqual([items[0]!.id]);
    expect(built.length).toBe(initialBuilt);
    expect(list.hitTest({ x: 10, y: 1000, type: "click" })).toBe(false);
    expect(built.length).toBe(initialBuilt);

    const updated = { ...items[0]!, label: "updated" };
    expect(list.update(items[0]!.id, updated)).toBe(true);
    painted.length = 0;
    list.render();
    expect(built.length).toBe(initialBuilt + 1);
    expect(built[built.length - 1]).toBe(updated);
    expect(painted.find((item) => item.id === items[0]!.id)).toBe(updated);

    const nextPainted: Item[] = [];
    const nextBuilt: Item[] = [];
    const nextHits: string[] = [];
    const oldFactoryCalls = built.length;
    list.configure({
      renderItem: (item) => {
        nextBuilt.push(item);
        return createProbeNode(item, nextPainted, nextHits);
      },
    });
    list.render();
    expect(built.length).toBe(oldFactoryCalls);
    expect(nextBuilt.length).toBeGreaterThan(0);
    expect(nextBuilt.length).toBeLessThan(items.length);
    expect(
      nextBuilt.every((item) => items.some((old) => old.id === item.id)),
    ).toBe(true);
    expect(nextBuilt.some((item) => item === updated)).toBe(true);
    const nextBuiltCount = nextBuilt.length;
    list.render();
    expect(nextBuilt.length).toBe(nextBuiltCount);
  });

  test("cacheSize 0 disables row reuse", () => {
    const painted: Item[] = [];
    const built: Item[] = [];
    const hits: string[] = [];
    const items = Array.from({ length: 30 }, (_, index) => ({
      id: `n-${index}`,
    }));
    const list = createList(createGraphics(100), {
      items,
      cacheSize: 0,
      key: (item) => item.id,
      renderItem: (item) => {
        built.push(item);
        return createProbeNode(item, painted, hits);
      },
    });

    list.render();
    const firstBuilt = built.length;
    expect(firstBuilt).toBeGreaterThan(0);
    expect(firstBuilt).toBeLessThan(items.length);
    list.render();
    const secondBuilt = built.length;
    expect(secondBuilt).toBeGreaterThan(firstBuilt);
    expect(list.hitTest({ x: 10, y: 10, type: "click" })).toBe(true);
    expect(built.length).toBeGreaterThan(secondBuilt);
  });

  test("scrolling to row 5000 constructs fewer than 100 rows", () => {
    const items = Array.from({ length: 10_000 }, (_, index) => ({
      id: `m-${index}`,
    }));
    const built = new Set<Item>();
    const list = createList(createGraphics(200), {
      items,
      key: (item) => item.id,
      renderItem: (item) => {
        built.add(item);
        return createProbeNode(item);
      },
    });

    list.render();
    expect(built.size).toBeLessThan(100);
    expect(list.scrollTo({ index: 5000, block: "center" })).toBe(true);
    const frame = list.render();
    expect(frame.first ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(5000);
    expect(frame.last ?? Number.NEGATIVE_INFINITY).toBeGreaterThanOrEqual(5000);
    expect(built.size).toBeLessThan(100);
  });
});
