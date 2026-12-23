import { expect, test } from "bun:test";

import {
  box,
  component,
  createComponentState,
  createSurface,
  custom,
  fixed,
  type Node,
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

test("shared paint timeline wakes each surface without relayout on interpolated frames", () =>
  timed((now) => {
    const state = createComponentState<boolean>(false, Number);
    let builds = 0,
      measures = 0,
      requests = 0;
    const samples: number[] = [];
    const hosts = [0, 1].map(() => {
      const g = Object.assign(createGraphics(100), { fill() {} });
      const surface = createSurface(g, {
        requestRender() {
          requests++;
        },
      });
      const node = component({
        state,
        build(scope) {
          builds++;
          return box(
            custom({
              measure() {
                measures++;
                return { width: 20, height: 20 };
              },
            }),
            {
              fill() {
                samples.push(scope.sample);
                return "red";
              },
            },
          );
        },
      });
      surface.render(node);
      return () => surface.render(node);
    });
    samples.length = 0;
    state.set(true, { duration: 100 });
    state.set(true);
    expect(requests).toBe(2);
    for (const t of [0, 50, 100]) {
      now.current = t;
      for (const draw of hosts) expect(draw()).toBe(t < 100);
    }
    expect(samples).toEqual([0, 0, 0.5, 0.5, 1, 1]);
    expect([builds, measures]).toEqual([4, 4]);
  }));

test("reverse from interpolated value, keep trajectory across equivalent targets and snap invalid durations", () =>
  timed((now) => {
    const state = createComponentState(0, Math.abs);
    const surface = createSurface(createGraphics(120));
    const node = component({
      state,
      animation: "layout",
      build: (s) => fixed(20, 100 * s.sample),
    });
    const height = () => surface.measure(node).height;
    state.set(1, { duration: 100 });
    now.current = 25;
    state.set(-1);
    now.current = 50;
    expect(height()).toBe(50);
    state.set(0, { duration: 100 });
    now.current = 100;
    expect(height()).toBe(25);
    now.current = 150;
    expect(height()).toBe(0);
    for (const duration of [undefined, -1, NaN, Infinity]) {
      state.set(1, { duration });
      expect(height()).toBe(100);
      state.set(0);
    }
    expect(() => state.set(NaN)).toThrow(RangeError);
    expect(state.value).toBe(0);
  }));

test("failed scheduling retries, failed draw preserves subscriptions and replacement drops them", () => {
  const state = createComponentState(0);
  let a = 0,
    b = 0;
  const first = createSurface(createGraphics(100), {
    requestRender() {
      if (++a === 1) throw Error("schedule");
    },
  });
  const second = createSurface(createGraphics(100), {
    requestRender() {
      b++;
    },
  });
  const node = component({ state, build: () => fixed(10, 20) });
  first.render(node);
  second.render(node);
  expect(() => state.set(1)).toThrow("schedule");
  expect([a, b, state.value]).toEqual([1, 1, 1]);
  second.render(fixed(1, 1));
  expect(() =>
    first.render(
      custom({
        measure: () => ({ width: 1, height: 1 }),
        paint() {
          throw Error("paint");
        },
      }),
    ),
  ).toThrow("paint");
  state.set(2);
  expect([a, b]).toEqual([2, 1]);
});

test("guard unlocks after build, measure, paint, projection and notification failures", () => {
  const state = createComponentState(0);
  const write = () => state.set(state.value + 1);
  const surface = createSurface(createGraphics(100), { requestRender: write });
  for (const node of [
    component({
      state,
      build() {
        write();
        return fixed(1, 1);
      },
    }),
    custom({
      measure() {
        write();
        return { width: 1, height: 1 };
      },
    }),
    custom({ measure: () => ({ width: 1, height: 1 }), paint: write }),
  ]) {
    expect(() => surface.render(node)).toThrow("Cannot change component state");
    write();
  }
  expect(() =>
    createComponentState(1, () => {
      write();
      return 1;
    }),
  ).toThrow("Cannot change component state");
  surface.render(component({ state, build: () => fixed(1, 1) }));
  expect(write).toThrow("Cannot change component state");
  expect(state.value).toBe(4);
});

test("failed replacement preserves ownership, retry releases previous root", () => {
  const surface = createSurface(createGraphics(100)),
    state = createComponentState(false);
  const old = fixed(1, 1);
  let next: Node = fixed(2, 2);
  box(next, {});
  const node = component({ state, build: () => (state.value ? next : old) });
  surface.render(node);
  state.set(true);
  expect(() => surface.measure(node)).toThrow("one parent");
  expect(() => box(old, {})).toThrow("one parent");
  next = node;
  expect(() => surface.measure(node)).toThrow("itself");
  next = fixed(3, 3);
  expect(surface.measure(node).height).toBe(3);
  expect(surface.measure(box(old, {})).height).toBe(1);
});
