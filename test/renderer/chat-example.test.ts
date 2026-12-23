import { expect, test } from "bun:test";

import { createList, createSurface } from "@src";
import {
  createTextGraphics,
  ensureMockOffscreenCanvas,
  mockPerformanceNow,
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
  const labels = new Map<string, { x: number; y: number }>();
  const ctx = Object.assign(createTextGraphics(width, height), {
    roundRect() {},
    fill() {},
    fillText(value: string, x: number, y: number) {
      labels.set(value, { x: x + 1, y: y - 2 });
      text.push(value);
    },
  });
  return { ctx, text, labels };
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

test("controls consume clicks only, reverse expansion, and retain message state by identity", () => {
  const now = { current: 0 },
    restore = mockPerformanceNow(now);
  try {
    const { ctx, labels } = graphics(220, 800),
      surface = createSurface(ctx);
    const item = { id: 1, mine: false, content: "a".repeat(140) };
    const events: string[] = [];
    const options = {
      maxLines: 1,
      animated: () => true,
      onHit: (e: { type: string }) => events.push(e.type),
    };
    const node = messageRow(item, options);
    function paint(row = node) {
      labels.clear();
      surface.render(row);
      return surface.measure(row).height;
    }
    function hit(
      label: string,
      type: "click" | "hover" | "auxclick" = "click",
    ) {
      const point = labels.get(label);
      expect(point).toBeDefined();
      expect(surface.hitTest(node, { ...point!, type })).toBe(true);
    }
    const initial = paint();
    expect(labels.has("展开")).toBe(true);
    hit("赞 0");
    paint();
    hit("赞 1", "hover");
    hit("展开", "auxclick");
    hit([...labels.keys()].find((s) => s.startsWith("a"))!);
    expect(events).toEqual(["hover", "auxclick", "click"]);
    hit("展开");
    now.current = 110;
    const mid = paint();
    expect(mid).toBeGreaterThan(initial);
    hit("收起");
    now.current = 330;
    expect(paint()).toBe(initial);
    expect(events).toEqual(["hover", "auxclick", "click"]);
    expect(paint(messageRow(item, options))).toBe(initial);
    expect(labels.has("赞 1")).toBe(true);
    const recalled = toggleRecall(item);
    paint(messageRow(recalled, options));
    expect(labels.has("展开")).toBe(false);
    paint(messageRow(toggleRecall(recalled), options));
    expect(labels.has("赞 1")).toBe(true);
    paint(messageRow({ ...item }, options));
    expect(labels.has("赞 0")).toBe(true);
  } finally {
    restore();
  }
});

test("only real overflow gets a toggle and a width change recalculates it", () => {
  const { ctx, labels } = graphics(600, 600),
    surface = createSurface(ctx);
  const item = { id: 2, mine: true, content: "a".repeat(30) };
  const row = messageRow(item, { maxLines: 1 });
  surface.render(row);
  expect(labels.has("展开")).toBe(false);
  Object.assign(ctx.canvas, { clientWidth: 220 });
  surface.render(row);
  expect(labels.has("展开")).toBe(true);
  for (const node of [
    messageRow(item),
    messageRow(item, { maxLines: Infinity }),
    messageRow({ ...item, content: "abc" }, { maxLines: 1 }),
  ]) {
    labels.clear();
    surface.render(node);
    expect(labels.has("展开")).toBe(false);
  }
});
