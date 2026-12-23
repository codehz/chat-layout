import { describe, expect, test } from "bun:test";

import {
  consumeInternalListChanges,
  drainInternalListScrollCommands,
  finalizeInternalListDelete,
  ListState,
  type ListStateChange,
  readInternalListScrollCommandTime,
  writeInternalListScrollState,
} from "@src/renderer/list-state";

type Item = {
  id: string;
};

function consume<T extends {}>(
  list: ListState<T>,
  visit?: (change: ListStateChange<T>, time: number) => void,
): ListStateChange<T>[] {
  const changes: ListStateChange<T>[] = [];
  consumeInternalListChanges(list, (change, time) => {
    changes.push(change);
    visit?.(change, time);
  });
  return changes;
}

function expectItems<T extends {}>(
  list: ListState<T>,
  expected: readonly T[],
): void {
  expect(list.length).toBe(expected.length);
  expect<readonly T[]>([...list]).toEqual(expected);
  for (let index = 0; index < expected.length; index++) {
    expect(list.at(index)).toBe(expected[index]);
  }
  expect(list.at(-1)).toBeUndefined();
  expect(list.at(expected.length)).toBeUndefined();
  expect(list.at(0.5)).toBeUndefined();
  expect(list.at(Number.NaN)).toBeUndefined();
  expect(list.at(Number.POSITIVE_INFINITY)).toBeUndefined();
  expect(list.at(Number.NEGATIVE_INFINITY)).toBeUndefined();
}

describe("ListState item identity", () => {
  test("queued edits commit in visit order across replacements and later live edits", () => {
    const a = { id: "a" };
    const b = { id: "b" };
    const c = { id: "c" };
    const d = { id: "d" };
    const list = new ListState([a]);
    list.push(b);
    list.unshiftAll([c]);
    list.update(a, d);
    list.delete(b, { duration: 0 });
    list.replaceAll([b]);
    list.push(a, c);
    list.reset([d]);
    list.push(c);

    expectItems(list, [a]);

    const frames: string[] = [];
    let queuedDuringVisit = false;
    consumeInternalListChanges(list, () => {
      frames.push(Array.from(list, (item) => item.id).join(""));
      if (frames.length === 8 && !queuedDuringVisit) {
        queuedDuringVisit = true;
        list.push(b);
      }
    });
    expect(frames).toEqual(["ab", "cab", "cdb", "cd", "b", "bac", "d", "dc"]);
    expect(queuedDuringVisit).toBe(true);
    expectItems(list, [d, c]);

    const laterFrames: string[] = [];
    consumeInternalListChanges(list, () => {
      laterFrames.push(Array.from(list, (item) => item.id).join(""));
    });
    expect(laterFrames).toEqual(["dcb"]);
    expectItems(list, [d, c, b]);
  });

  test("update replaces by item reference and queues an index-free change", () => {
    const first = { id: "first" };
    const second = { id: "second" };
    const next = { id: "next" };
    const list = new ListState<Item>([first, second]);

    list.update(first, next, { duration: 180 });
    expectItems(list, [first, second]);

    const changes = consume(list);

    expectItems(list, [next, second]);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toEqual({
      type: "update",
      prevItem: first,
      nextItem: next,
      animation: { duration: 180 },
    });
    expect("index" in changes[0]!).toBe(false);
  });

  test("delete queues an index-free change and defers removal while animated", () => {
    const first = { id: "first" };
    const second = { id: "second" };
    const list = new ListState<Item>([first, second]);

    list.delete(first, { duration: 180 });
    expectItems(list, [first, second]);

    const changes = consume(list);

    expectItems(list, [first, second]);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toEqual({
      type: "delete",
      item: first,
      animation: { duration: 180 },
    });
    expect("index" in changes[0]!).toBe(false);

    expect(finalizeInternalListDelete(list, first)).toEqual({
      type: "delete-finalize",
      index: 0,
      item: first,
    });
    expectItems(list, [second]);
    expect(finalizeInternalListDelete(list, first)).toBeUndefined();
  });

  test("delete with zero duration removes immediately on commit and visits finalize", () => {
    const first = { id: "first" };
    const second = { id: "second" };
    const list = new ListState<Item>([first, second]);

    list.delete(first, { duration: 0 });
    expectItems(list, [first, second]);

    const changes = consume(list);

    expectItems(list, [second]);
    expect(changes).toEqual([
      {
        type: "delete-finalize",
        index: 0,
        item: first,
      },
    ]);
    expect(finalizeInternalListDelete(list, first)).toBeUndefined();
  });

  test("delete rejects missing items and non-object items", () => {
    const first = { id: "first" };
    const missing = { id: "missing" };
    const list = new ListState<Item>([first]);

    expect(() => {
      list.delete(missing);
      consume(list);
    }).toThrow("item is not present");
    expectItems(list, [first]);
    expect(consume(list)).toEqual([]);

    expect(() => new ListState<number>([1, 2, 3]).delete(1)).toThrow(
      "only supports object items",
    );
  });

  test("delete is idempotent for pending items and pending deletes cannot be updated", () => {
    const first = { id: "first" };
    const second = { id: "second" };
    const list = new ListState<Item>([first, second]);

    list.delete(first, { duration: 180 });
    expect(consume(list)).toEqual([
      {
        type: "delete",
        item: first,
        animation: { duration: 180 },
      },
    ]);

    list.delete(first, { duration: 180 });
    expect(consume(list)).toEqual([]);

    expect(() => {
      list.update(first, { id: "next" });
      consume(list);
    }).toThrow("pending deletion");
    expectItems(list, [first, second]);
    expect(finalizeInternalListDelete(list, first)).toEqual({
      type: "delete-finalize",
      index: 0,
      item: first,
    });
    expectItems(list, [second]);
  });

  test("update rejects missing targets, reused identities, and duplicate replacements", () => {
    const first = { id: "first" };
    const second = { id: "second" };
    const missing = { id: "missing" };
    const list = new ListState<Item>([first, second]);

    expect(() => {
      list.update(missing, { id: "next" });
      consume(list);
    }).toThrow("targetItem is not present");
    expect(() => {
      list.update(first, second);
      consume(list);
    }).toThrow("nextItem is already present");
    expectItems(list, [first, second]);
    expect(consume(list)).toEqual([]);

    expect(() => list.update(first, first)).toThrow(
      "requires nextItem to be a new object reference",
    );
  });

  test("update only supports object items", () => {
    const list = new ListState<number>([1, 2, 3]);

    expect(() => list.update(1, 4)).toThrow("only supports object items");
  });

  test("duplicate item references are rejected on construction and commits", () => {
    const item = { id: "shared" };
    const other = { id: "other" };

    expect(() => new ListState<Item>([item, item])).toThrow(
      "unique object references",
    );

    const list = new ListState<Item>([item]);
    expect(() => {
      list.replaceAll([other, other]);
      consume(list);
    }).toThrow("unique object references");
    expectItems(list, [item]);
    expect(() => {
      list.reset([other, other]);
      consume(list);
    }).toThrow("unique object references");
    expectItems(list, [item]);
    expect(() => {
      list.push(item);
      consume(list);
    }).toThrow("unique object references");
    expectItems(list, [item]);
    expect(() => {
      list.unshift(item);
      consume(list);
    }).toThrow("unique object references");
    expectItems(list, [item]);
    expect(() => {
      list.pushAll([other, item]);
      consume(list);
    }).toThrow("unique object references");
    expectItems(list, [item]);
    expect(() => {
      list.unshiftAll([other, other]);
      consume(list);
    }).toThrow("unique object references");
    expectItems(list, [item]);
    expect(consume(list)).toEqual([]);
  });

  test("failed replacement keeps committed items and pending deletions", () => {
    const keep = { id: "keep" };
    const doomed = { id: "doomed" };
    const other = { id: "other" };
    const list = new ListState<Item>([keep, doomed]);

    list.delete(doomed, { duration: 100 });
    expect(consume(list)).toHaveLength(1);

    expect(() => {
      list.replaceAll([other, other]);
      consume(list);
    }).toThrow("unique object references");
    expectItems(list, [keep, doomed]);

    expect(finalizeInternalListDelete(list, doomed)).toEqual({
      type: "delete-finalize",
      index: 1,
      item: doomed,
    });
    expectItems(list, [keep]);
  });

  test("failed insertion leaves no identity behind and drops the rest of the batch", () => {
    const existing = { id: "existing" };
    const fresh = { id: "fresh" };
    const freshHead = { id: "fresh-head" };
    const tail = { id: "tail" };
    const list = new ListState<Item>([existing]);

    list.pushAll([fresh, existing]);
    list.push(tail);
    expect(() => consume(list)).toThrow("unique object references");
    expectItems(list, [existing]);
    expect(consume(list)).toEqual([]);

    list.push(fresh);
    expect(consume(list)).toHaveLength(1);
    expectItems(list, [existing, fresh]);
    expect(list.indexOf(tail)).toBe(-1);

    list.unshiftAll([freshHead, existing]);
    list.push(tail);
    expect(() => consume(list)).toThrow("unique object references");
    expectItems(list, [existing, fresh]);
    expect(consume(list)).toEqual([]);

    list.unshift(freshHead);
    expect(consume(list)).toHaveLength(1);
    expectItems(list, [freshHead, existing, fresh]);
    expect(list.indexOf(tail)).toBe(-1);
  });

  test("storage matches an array across page boundaries and deletions", () => {
    const items = Array.from({ length: 513 }, (_, index) => ({
      id: `item-${index}`,
    }));
    const front = Array.from({ length: 257 }, (_, index) => ({
      id: `front-${index}`,
    }));
    const expected = [...items];
    const list = new ListState<Item>(items);

    expectItems(list, expected);
    expect(list.indexOf({ id: "missing" })).toBe(-1);

    list.unshiftAll(front);
    expect(consume(list)).toHaveLength(1);
    expected.unshift(...front);
    expectItems(list, expected);
    for (let index = 0; index < expected.length; index++) {
      expect(list.indexOf(expected[index]!)).toBe(index);
    }

    const head = expected.shift()!;
    list.delete(head, { duration: 0 });
    const tail = expected.pop()!;
    list.delete(tail, { duration: 0 });
    const middleIndex = Math.floor(expected.length / 2);
    const middle = expected.splice(middleIndex, 1)[0]!;
    list.delete(middle, { duration: 0 });

    expect(consume(list)).toHaveLength(3);
    expectItems(list, expected);
    for (let index = 0; index < expected.length; index++) {
      expect(list.indexOf(expected[index]!)).toBe(index);
    }
    expect(list.indexOf(head)).toBe(-1);
    expect(list.indexOf(tail)).toBe(-1);
    expect(list.indexOf(middle)).toBe(-1);
  });

  test("primitive items may repeat and indexOf uses strict equality", () => {
    const list = new ListState<number>([1, 2, 1, 3]);

    expect(list.length).toBe(4);
    expect(list.at(2)).toBe(1);
    expect(list.indexOf(1)).toBe(0);
    expect(list.indexOf(2)).toBe(1);
    expect(list.indexOf(4)).toBe(-1);
    expect([...list]).toEqual([1, 2, 1, 3]);

    list.push(1);
    list.unshiftAll([2, 2]);
    expect(consume(list)).toHaveLength(2);
    expect([...list]).toEqual([2, 2, 1, 2, 1, 3, 1]);
    expect(list.indexOf(2)).toBe(0);
    expect(list.indexOf(1)).toBe(2);
    expect(() => list.delete(1)).toThrow("only supports object items");
    expect(() => list.update(1, 4)).toThrow("only supports object items");
  });

  test("empty insertions are ignored while empty replacements commit", () => {
    const item = { id: "item" };
    const list = new ListState<Item>([item]);

    list.pushAll([]);
    list.unshiftAll([]);
    expect(consume(list)).toEqual([]);
    expectItems(list, [item]);

    list.replaceAll([]);
    expectItems(list, [item]);
    expect(consume(list)).toEqual([{ type: "set" }]);
    expectItems(list, []);

    list.reset([]);
    expectItems(list, []);
    expect(consume(list)).toEqual([{ type: "reset" }]);
  });

  test("replaceAll preserves scroll state while reset clears it", () => {
    const first = { id: "first" };
    const second = { id: "second" };
    const third = { id: "third" };
    const list = new ListState<Item>([first, second]);

    writeInternalListScrollState(list, { position: 1, offset: -10 });
    expect(list.position).toBe(1);
    expect(list.offset).toBe(-10);

    list.replaceAll([third]);
    consume(list);
    expect(list.position).toBe(1);
    expect(list.offset).toBe(-10);

    list.reset([first]);
    consume(list);
    expect(list.position).toBeUndefined();
    expect(list.offset).toBe(0);
  });

  test("queued arrays are borrowed until commit and not indexed afterward", () => {
    const seed = { id: "seed" };
    const first = { id: "first" };
    const second = { id: "second" };
    const third = { id: "third" };
    const source = [first, second];
    const readIndexes: string[] = [];
    const viewed = new Proxy(source, {
      get(target, prop, receiver) {
        if (typeof prop === "string" && /^(?:0|[1-9]\d*)$/.test(prop)) {
          readIndexes.push(prop);
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as readonly Item[];
    const list = new ListState<Item>([seed]);

    list.pushAll(viewed);
    expect(readIndexes).toEqual([]);
    expectItems(list, [seed]);

    const changes = consume(list);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.type).toBe("push");
    expect(new Set(readIndexes)).toEqual(new Set(["0", "1"]));
    const readsAfterCommit = readIndexes.length;
    expectItems(list, [seed, first, second]);
    expect(list.indexOf(second)).toBe(2);
    expect(readIndexes.length).toBe(readsAfterCommit);

    const replacement = [second, third];
    const replacementReads: string[] = [];
    const replacementProxy = new Proxy(replacement, {
      get(target, prop, receiver) {
        if (typeof prop === "string" && /^(?:0|[1-9]\d*)$/.test(prop)) {
          replacementReads.push(prop);
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as readonly Item[];

    list.replaceAll(replacementProxy);
    expect(replacementReads).toEqual([]);
    expectItems(list, [seed, first, second]);

    const setChanges = consume(list);
    expect(setChanges).toHaveLength(1);
    expect(setChanges[0]?.type).toBe("set");
    expect(new Set(replacementReads)).toEqual(new Set(["0", "1"]));
    const replacementReadsAfterCommit = replacementReads.length;
    expectItems(list, [second, third]);
    expect(list.indexOf(third)).toBe(1);
    expect(replacementReads.length).toBe(replacementReadsAfterCommit);
    expect(readIndexes.length).toBe(readsAfterCommit);
  });

  test("scroll position and offset are read-only to external callers", () => {
    const list = new ListState<Item>([{ id: "existing" }]);

    expect(() => {
      (
        list as ListState<Item> & {
          position: number | undefined;
        }
      ).position = 1;
    }).toThrow(TypeError);
    expect(() => {
      (
        list as ListState<Item> & {
          offset: number;
        }
      ).offset = 10;
    }).toThrow(TypeError);
  });

  test("pushAll and unshiftAll keep hard-cut behavior by default", () => {
    const existing = { id: "existing" };
    const head = { id: "head" };
    const tail = { id: "tail" };
    const list = new ListState<Item>([existing]);

    list.pushAll([tail]);
    list.unshiftAll([head]);
    const changes = consume(list);

    expect(changes).toEqual([
      {
        type: "push",
        count: 1,
        animation: undefined,
      },
      {
        type: "unshift",
        count: 1,
        animation: undefined,
      },
    ]);
    expectItems(list, [head, existing, tail]);
  });

  test("pushAll and unshiftAll normalize animated insertion options", () => {
    const head = { id: "head" };
    const tail = { id: "tail" };
    const list = new ListState<Item>([{ id: "existing" }]);

    list.pushAll([tail], {
      duration: 180,
      autoFollow: true,
    });
    list.unshiftAll([head], {
      duration: 180,
      autoFollow: true,
    });
    const changes = consume(list);

    expect(changes).toEqual([
      {
        type: "push",
        count: 1,
        animation: {
          duration: 180,
          autoFollow: true,
        },
      },
      {
        type: "unshift",
        count: 1,
        animation: {
          duration: 180,
          autoFollow: true,
        },
      },
    ]);
  });

  test("pushAll and unshiftAll default follow duration to the insert animation default", () => {
    const head = { id: "head" };
    const tail = { id: "tail" };
    const list = new ListState<Item>([{ id: "existing" }]);

    list.pushAll([tail], {
      autoFollow: true,
    });
    list.unshiftAll([head], {
      autoFollow: true,
    });
    const changes = consume(list);

    expect(changes).toEqual([
      {
        type: "push",
        count: 1,
        animation: {
          duration: 220,
          autoFollow: true,
        },
      },
      {
        type: "unshift",
        count: 1,
        animation: {
          duration: 220,
          autoFollow: true,
        },
      },
    ]);
  });

  test("pushAll and unshiftAll drop animation payloads when duration is non-positive", () => {
    const head = { id: "head" };
    const tail = { id: "tail" };
    const list = new ListState<Item>([{ id: "existing" }]);

    list.pushAll([tail], {
      duration: 0,
      autoFollow: true,
    });
    list.unshiftAll([head], {
      duration: -1,
      autoFollow: true,
    });
    const changes = consume(list);

    expect(changes).toEqual([
      {
        type: "push",
        count: 1,
        animation: undefined,
      },
      {
        type: "unshift",
        count: 1,
        animation: undefined,
      },
    ]);
  });

  test("consume visits queued changes in order and clears the queue", () => {
    const first = { id: "first" };
    const second = { id: "second" };
    const replacement = { id: "replacement" };
    const list = new ListState<Item>([first]);

    list.push(second);
    list.update(first, replacement, { duration: 80 });

    const visits: { change: ListStateChange<Item>; time: number }[] = [];
    const changes = consume(list, (change, time) => {
      visits.push({ change, time });
    });

    expect(changes).toEqual([
      {
        type: "push",
        count: 1,
        animation: undefined,
      },
      {
        type: "update",
        prevItem: first,
        nextItem: replacement,
        animation: { duration: 80 },
      },
    ]);
    expect(visits).toHaveLength(2);
    expect(visits.map((visit) => visit.change)).toEqual(changes);
    expect(visits.every((visit) => typeof visit.time === "number")).toBe(true);
    expectItems(list, [replacement, second]);
    expect(consume(list)).toEqual([]);
  });

  test("scrollTo helpers queue independent scroll commands in order", () => {
    const list = new ListState<Item>([{ id: "existing" }]);

    list.scrollTo(8.9, {
      animated: false,
      block: "center",
      duration: 180,
    });
    list.scrollToTop();
    list.scrollToBottom({
      duration: Number.NaN,
      onComplete: () => undefined,
    });

    const commands = drainInternalListScrollCommands(list);

    expect(commands).toHaveLength(3);
    expect(commands).toEqual([
      {
        type: "index",
        index: 8.9,
        options: {
          animated: false,
          block: "center",
          duration: 180,
        },
      },
      {
        type: "boundary",
        boundary: "top",
        options: {},
      },
      {
        type: "boundary",
        boundary: "bottom",
        options: {
          onComplete: expect.any(Function),
        },
      },
    ]);
    expect(readInternalListScrollCommandTime(commands[0]!)).toEqual(
      expect.any(Number),
    );
    expect(consume(list)).toEqual([]);
    expect(drainInternalListScrollCommands(list)).toEqual([]);
  });
});
