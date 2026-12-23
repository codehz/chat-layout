import { expect, test } from "bun:test";

import { createList, createSurface } from "@src";
import {
  createTextGraphics,
  ensureMockOffscreenCanvas,
} from "@test/helpers/graphics";

import {
  type Message,
  messageRow,
  samples,
  toggleRecall,
} from "../../example/messages";

function graphics(width: number, height: number) {
  ensureMockOffscreenCanvas();
  const text: string[] = [];
  const ctx = Object.assign(createTextGraphics(width, height), {
    roundRect() {},
    fill() {},
    fillText(value: string) {
      text.push(value);
    },
  });
  return { ctx, text };
}

test("a recalled rich reply restores the quote and formatted body", () => {
  const { ctx, text } = graphics(480, 300);
  const surface = createSurface(ctx);
  const item: Message = {
    id: 1,
    mine: true,
    content: [{ text: "hello" }, { text: "world", color: "blue" }],
    quote: "previous",
  };
  const recalled = toggleRecall(item);
  surface.render(messageRow(recalled));
  expect(text.join("")).toContain("撤回");
  expect(text.join("")).not.toContain("previous");
  text.length = 0;
  surface.render(messageRow(toggleRecall(recalled)));
  expect(text.join("")).toContain("previous");
  expect(text.join("")).toContain("helloworld");
});

test("narrowing the viewport reflows a cached long token without losing the bottom hit target", () => {
  const { ctx } = graphics(600, 260);
  const last: Message = { id: 9, mine: true, content: "a".repeat(140) };
  const hits: number[] = [];
  const list = createList(ctx, {
    items: samples(8),
    key: (item) => item.id,
    anchorMode: "bottom",
    renderItem: (item: Message) =>
      messageRow(item, { onHit: () => hits.push(item.id) }),
  });
  list.append([last]);
  const wide = { ...list.render() };
  Object.assign(ctx.canvas, { clientWidth: 220 });
  const frame = list.render();
  expect(frame.start).toBeGreaterThan(wide.start!);
  expect(frame.last).toBe(8);
  expect(list.hitTest({ type: "click", x: 110, y: 228 })).toBe(true);
  expect(hits).toEqual([9]);
  list.replace([]);
  const empty = list.render();
  expect(empty.first).toBeUndefined();
  expect(empty.last).toBeUndefined();
  expect(empty.start).toBeUndefined();
  expect(empty.end).toBeUndefined();
  expect(list.hitTest({ type: "click", x: 110, y: 228 })).toBe(false);
});

test("a large history jumps to a middle row without constructing every bubble", () => {
  const { ctx } = graphics(360, 400);
  const built = new Set<Message>();
  const list = createList(ctx, {
    items: samples(10000),
    key: (item) => item.id,
    renderItem: (item: Message) => {
      built.add(item);
      return messageRow(item);
    },
  });
  list.render();
  list.scrollTo({ index: 5000, block: "center" }, { duration: 0 });
  const frame = list.render();
  expect(frame.first).toBeLessThanOrEqual(5000);
  expect(frame.last).toBeGreaterThanOrEqual(5000);
  expect(built.size).toBeLessThan(100);
});
