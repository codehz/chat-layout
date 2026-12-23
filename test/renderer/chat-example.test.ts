import { expect, test } from "bun:test";

import {
  DebugRenderer,
  initRenderFeedback,
  ListRenderer,
  ListState,
  memoRenderItem,
} from "@src";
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
  const renderer = new DebugRenderer(ctx, {});
  const item: Message = {
    id: 1,
    mine: true,
    content: [{ text: "hello" }, { text: "world", color: "blue" }],
    quote: "previous",
  };
  const recalled = toggleRecall(item);
  renderer.draw(messageRow(recalled));
  expect(text.join("")).toContain("撤回");
  expect(text.join("")).not.toContain("previous");
  text.length = 0;
  renderer.draw(messageRow(toggleRecall(recalled)));
  expect(text.join("")).toContain("previous");
  expect(text.join("")).toContain("helloworld");
});

test("narrowing the viewport reflows a cached long token without losing the bottom hit target", () => {
  const { ctx } = graphics(600, 260);
  const list = new ListState(samples(8));
  const last: Message = { id: 9, mine: true, content: "a".repeat(140) };
  list.push(last);
  const hits: number[] = [];
  const renderer = new ListRenderer(ctx, {
    list,
    anchorMode: "bottom",
    renderItem: memoRenderItem((item: Message) =>
      messageRow(item, { onHit: () => hits.push(item.id) }),
    ),
  });
  const feedback = initRenderFeedback();
  renderer.render(feedback);
  const wideMin = feedback.min;
  Object.assign(ctx.canvas, { clientWidth: 220 });
  renderer.render(feedback);
  expect(feedback.min).toBeGreaterThan(wideMin);
  expect(feedback.maxIdx).toBe(8);
  expect(renderer.hittest({ type: "click", x: 110, y: 228 })).toBe(true);
  expect(hits).toEqual([9]);
  list.reset();
  renderer.render(feedback);
  expect(feedback.maxIdx).toBeNaN();
  expect(renderer.hittest({ type: "click", x: 110, y: 228 })).toBe(false);
});

test("a large history jumps to a middle row without constructing every bubble", () => {
  const { ctx } = graphics(360, 400);
  const list = new ListState(samples(10000));
  const built = new Set<Message>();
  const renderer = new ListRenderer(ctx, {
    list,
    renderItem: memoRenderItem((item: Message) => {
      built.add(item);
      return messageRow(item);
    }),
  });
  const feedback = initRenderFeedback();
  renderer.render(feedback);
  list.scrollTo(5000, { animated: false, block: "center" });
  renderer.render(feedback);
  expect(feedback.minIdx).toBeLessThanOrEqual(5000);
  expect(feedback.maxIdx).toBeGreaterThanOrEqual(5000);
  expect(built.size).toBeLessThan(100);
});
