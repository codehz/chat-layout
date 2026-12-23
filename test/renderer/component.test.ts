import { expect, test } from "bun:test";

import {
  box,
  component,
  createComponentState,
  createList,
  createSurface,
  custom,
  fixed,
} from "@src";
import { createGraphics, mockPerformanceNow } from "@test/helpers/graphics";
function timed(run: (now: { current: number }) => void) {
  const now = { current: 0 };
  const restore = mockPerformanceNow(now);
  try {
    run(now);
  } finally {
    restore();
  }
}

function fixture(count = 2, bottom = false, cacheSize?: number) {
  const state = createComponentState<boolean>(false, Number);
  const hits: number[] = [],
    tops: number[] = [];
  let requests = 0;
  const items = Array.from({ length: count }, (_, id) => ({ id }));
  const renderItem = ({ id }: { id: number }) =>
    id === (bottom ? count - 1 : 0)
      ? component({
          state,
          animation: "layout",
          build(scope) {
            return box(
              custom({
                measure: () => ({ width: 80, height: 20 + 40 * scope.sample }),
                paint(_, x, y) {
                  tops[id] = y;
                },
              }),
              {
                onHit() {
                  hits.push(id);
                  scope.set(!scope.value, { duration: 100 });
                  return true;
                },
              },
            );
          },
        })
      : custom({
          measure: () => ({ width: 80, height: 20 }),
          paint(_, x, y) {
            tops[id] = y;
          },
          hit() {
            hits.push(id);
            return true;
          },
        });
  const list = createList(createGraphics(120), {
    items,
    cacheSize,
    key: (item) => item.id,
    renderItem,
    anchorMode: bottom ? "bottom" : "top",
    underflowAlign: "top",
    requestRender() {
      requests++;
    },
  });
  return {
    state,
    hits,
    tops,
    list,
    renderItem,
    get requests() {
      return requests;
    },
  };
}
const click = { x: 10, y: 10, type: "click" } as const;
test("layout frames move following rows and hit boundaries without rewriting feedback", () =>
  timed((now) => {
    const { list, tops, hits, state } = fixture();
    list.render();
    state.set(true, { duration: 100 });
    expect(list.render().needsRender).toBe(true);
    expect(tops[1]).toBe(20);
    now.current = 50;
    const frame = list.render(),
      snapshot = { ...frame };
    expect(tops[1]).toBe(40);
    list.hitTest({ ...click, y: 40 });
    list.hitTest({ ...click, y: 39 });
    expect(hits).toEqual([1, 0]);
    expect(frame).toEqual(snapshot);
    expect(state.value).toBe(false);
    now.current = 150;
    expect(list.render().needsRender).toBe(false);
    expect(tops[1]).toBe(20);
    state.set(true, { duration: 100 });
    now.current = 250;
    expect(list.render().needsRender).toBe(false);
    expect(tops[1]).toBe(60);
  }));
test("before-first-frame hit wakes once and list mutations coalesce with state changes", () => {
  const f = fixture();
  expect(f.list.hitTest(click)).toBe(true);
  expect(f.requests).toBe(1);
  f.list.render();
  f.state.set(false);
  f.list.append([{ id: 2 }]);
  expect(f.requests).toBe(2);
});
test("bottom anchor follows the last row through layout animation", () =>
  timed((now) => {
    const { state, list, tops } = fixture(10, true);
    list.render();
    state.set(true, { duration: 100 });
    for (const t of [0, 50, 100]) {
      now.current = t;
      list.render();
      expect(tops[9]).toBe(100 - t * 0.4);
    }
  }));
test("scrolling away drops requests but returning reads current cached state", () =>
  timed((now) => {
    const f = fixture(30);
    f.list.render();
    f.state.set(true, { duration: 100 });
    f.list.render();
    now.current = 30;
    f.list.scrollTo({ edge: "bottom" });
    expect(f.list.render().needsRender).toBe(false);
    const requests = f.requests;
    f.state.set(false);
    f.state.set(true, { duration: 100 });
    expect(f.requests).toBe(requests);
    now.current = 200;
    f.list.scrollTo({ edge: "top" });
    expect(f.list.render().needsRender).toBe(false);
    expect(f.tops[1]).toBe(60);
  }));
for (const cache of [0, 256])
  test("replacement preserves timeline, cache=" + cache, () =>
    timed((now) => {
      const { state, list, renderItem, tops } = fixture(2, false, cache);
      list.render();
      state.set(true, { duration: 100 });
      list.render();
      now.current = 50;
      list.configure({ renderItem: (item) => renderItem(item) });
      expect(list.render().needsRender).toBe(true);
      expect(tops[1]).toBe(40);
      now.current = 100;
      expect(list.render().needsRender).toBe(false);
      expect(tops[1]).toBe(60);
      list.update(0, { id: 0 }, { duration: 100 });
      now.current = 150;
      list.render();
      expect(list.hitTest(click)).toBe(false);
      now.current = 200;
      list.render();
      expect(list.hitTest(click)).toBe(true);
    }),
  );
test("measure-only probes share a sample and expire on the next pass", () =>
  timed((now) => {
    const surface = createSurface(createGraphics(120)),
      state = createComponentState(0, Number);
    let builds = 0;
    const node = box(
      component({
        state,
        animation: "layout",
        build(s) {
          builds++;
          return fixed(80, 20 + s.sample * 40);
        },
      }),
      {},
    );
    state.set(1, { duration: 100 });
    now.current = 50;
    for (const maxWidth of [100, 200])
      expect(surface.measure(node, { maxWidth }).height).toBe(40);
    expect(builds).toBe(1);
    now.current = 100;
    expect(surface.measure(node, { maxWidth: 100 }).height).toBe(60);
  }));
