import { describe, expect, test } from "bun:test";

import {
  applyAnchorToState,
  clampItemIndex,
  getTargetAnchorForItem,
  readAnchorFromState,
} from "@src/renderer/virtualized/anchor-model";
import { JumpController } from "@src/renderer/virtualized/jump-controller";
import {
  buildJumpPath,
  getAnchorAtDistance,
} from "@src/renderer/virtualized/virtualized-animation";
import { mockPerformanceNow } from "@test/helpers/graphics";

type State = {
  position?: number;
  offset: number;
};

type ScrollMutationSource = "external" | "internal";

function createController(params?: {
  heights?: number[];
  state?: State;
  viewportHeight?: number;
  getBoundaryIndex?: (
    edge: "top" | "bottom",
    itemCount: number,
  ) => number | undefined;
}) {
  let heights = params?.heights ?? [20, 20, 20];
  let state: State = params?.state ?? { position: 0, offset: 0 };
  let externalVersion = 0;
  const viewportHeight = params?.viewportHeight ?? 100;
  const getHeight = (index: number) => heights[index] ?? 0;
  const writeState = (nextState: State, source: ScrollMutationSource) => {
    const positionChanged = !Object.is(state.position, nextState.position);
    const offsetChanged = !Object.is(state.offset, nextState.offset);
    state = nextState;
    if (!positionChanged && !offsetChanged) {
      return;
    }
    if (source === "external") externalVersion++;
  };
  const controller = new JumpController({
    getItemCount: () => heights.length,
    readListState: () => ({ ...state }),
    readExternalScrollVersion: () => externalVersion,
    normalizeListState: (nextState) => ({
      position:
        typeof nextState.position === "number" &&
        Number.isFinite(nextState.position)
          ? Math.min(
              Math.max(Math.trunc(nextState.position), 0),
              heights.length - 1,
            )
          : 0,
      offset: nextState.offset,
    }),
    readAnchor: (normalizedState) =>
      readAnchorFromState(heights.length, normalizedState, "top", getHeight),
    applyAnchor: (anchor) => {
      const nextState = applyAnchorToState(
        heights.length,
        anchor,
        "top",
        getHeight,
      );
      if (nextState != null) {
        writeState(nextState, "internal");
        controller.commit(nextState);
      }
    },
    getDefaultJumpBlock: () => "start",
    getTargetAnchor: (index, block) =>
      getTargetAnchorForItem(
        heights.length,
        index,
        block,
        "top",
        viewportHeight,
        getHeight,
      ),
    clampItemIndex: (index) => clampItemIndex(index, heights.length),
    getItemHeight: getHeight,
    getBoundaryIndex: (edge) =>
      params?.getBoundaryIndex
        ? params.getBoundaryIndex(edge, heights.length)
        : heights.length === 0
          ? undefined
          : edge === "top"
            ? 0
            : heights.length - 1,
  });
  return {
    controller,
    getState: () => ({ ...state }),
    setState(nextState: State, source: ScrollMutationSource = "external") {
      writeState(nextState, source);
    },
    setHeights(nextHeights: number[]) {
      heights = nextHeights;
    },
    recompute(top: boolean, bottom: boolean) {
      return controller.recomputeAutoFollowCapabilities({ top, bottom });
    },
    beginObservation(boundary: "top" | "bottom") {
      controller.beginAutoFollowBoundaryObservation(boundary);
    },
    endObservation(boundary: "top" | "bottom") {
      controller.endAutoFollowBoundaryObservation(boundary);
    },
    invalidateBoundary(boundary?: "top" | "bottom") {
      controller.invalidateAutoFollowBoundary(boundary);
    },
  };
}

describe("jump controller", () => {
  test("sampling skips collapsed rows at exact forward and reverse boundaries", () => {
    const heights = [10, 0, 20, 30];
    const forward = buildJumpPath(4, (i) => heights[i]!, 0, 4);
    const reverse = buildJumpPath(4, (i) => heights[i]!, 4, 0);
    expect(getAnchorAtDistance(forward, 45)).toBe(3.5);
    expect(getAnchorAtDistance(forward, 10)).toBe(2);
    expect(getAnchorAtDistance(reverse, 50)).toBe(1);
    expect(getAnchorAtDistance(reverse, 40)).toBe(2.5);
  });

  test("boundary jumps arm the targeted latch immediately and survive pending recompute", () => {
    const harness = createController({
      heights: [20, 20, 20, 20, 20, 20],
      state: { position: 0, offset: 0 },
      viewportHeight: 40,
    });

    harness.controller.jumpToBoundary("bottom", { duration: 100 });
    expect(harness.controller.getAutoFollowCapabilities()).toEqual({
      top: false,
      bottom: true,
    });

    expect(harness.recompute(false, false)).toEqual({
      top: false,
      bottom: true,
    });
  });

  test("plain boundary-aligned jumps latch after animated completion", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const harness = createController({
        heights: [20, 20, 20, 20],
        state: { position: 0, offset: 0 },
        viewportHeight: 40,
      });

      harness.recompute(true, false);
      harness.controller.jumpTo(3, { block: "end", duration: 100 });

      now.current = 50;
      expect(harness.controller.prepare(now.current)).toBe(true);
      expect(harness.controller.finishFrame(false)).toBe(true);
      expect(harness.controller.getAutoFollowCapabilities()).toEqual({
        top: true,
        bottom: false,
      });

      now.current = 100;
      expect(harness.controller.prepare(now.current)).toBe(false);
      expect(harness.controller.getAutoFollowCapabilities()).toEqual({
        top: true,
        bottom: true,
      });
      expect(harness.controller.finishFrame(false)).toBe(false);
    } finally {
      restoreNow();
    }
  });

  test("prepends and deletions preserve the moving anchor and destination", () => {
    const h = createController({
      heights: [20, 20, 20, 20, 20],
      viewportHeight: 20,
    });
    h.controller.jumpTo(4, { duration: 200 }, 0);
    h.controller.prepare(100);
    expect(h.getState().position).toBe(2);
    h.setHeights([30, 10, 20, 20, 20, 20, 20]);
    h.controller.handleListStateChange(
      { type: "unshift", count: 2, animation: undefined },
      100,
    );
    h.controller.prepare(100);
    expect(h.getState().position).toBe(4);
    h.setHeights([10, 20, 20, 20, 20, 20]);
    h.controller.handleListStateChange(
      { type: "delete-finalize", index: 0, item: {} },
      100,
    );
    h.controller.prepare(100);
    expect(h.getState().position).toBe(3);
    h.controller.prepare(200);
    expect(h.getState().position).toBe(5);
  });

  test("internal scroll-state mutations do not get misclassified as manual scroll", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const harness = createController({
        heights: [41.125, 23.5, 57.375, 28.25],
        state: { position: 0, offset: 0 },
        viewportHeight: 80,
      });

      harness.recompute(true, false);
      harness.controller.jumpTo(3, { block: "end", duration: 200 });

      now.current = 100;
      expect(harness.controller.prepare(now.current)).toBe(true);
      expect(harness.controller.finishFrame(false)).toBe(true);

      const midState = harness.getState();
      harness.setState(
        {
          position: midState.position,
          offset: midState.offset + 12.5,
        },
        "internal",
      );

      now.current = 200;
      expect(harness.controller.prepare(now.current)).toBe(false);
      expect(harness.controller.getAutoFollowCapabilities()).toEqual({
        top: true,
        bottom: true,
      });
      expect(harness.controller.finishFrame(false)).toBe(false);
    } finally {
      restoreNow();
    }
  });

  test("same-direction follow inserts materialize the current animated anchor before retargeting", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const harness = createController({
        heights: [10, 10, 10],
        state: { position: 1, offset: 0 },
        viewportHeight: 10,
      });
      harness.controller.commit(harness.getState());
      harness.recompute(false, true);

      harness.controller.handleListStateChange({
        type: "push",
        count: 1,
        animation: {
          duration: 100,
          follow: true,
        },
      });

      now.current = 50;
      harness.setHeights([10, 10, 10, 10]);
      harness.controller.handleListStateChange({
        type: "push",
        count: 1,
        animation: {
          duration: 100,
          follow: true,
        },
      });

      expect(
        readAnchorFromState(
          4,
          harness.getState() as Required<State>,
          "top",
          (index) => [10, 10, 10, 10][index] ?? 0,
        ),
      ).toBeCloseTo(1.5);
    } finally {
      restoreNow();
    }
  });

  test("external scroll cancels an in-flight manual jump on the next prepare", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const harness = createController({
        heights: [20, 20, 20],
        state: { position: 0, offset: 0 },
      });

      harness.controller.jumpTo(2, { duration: 100 });
      harness.setState({ position: 1, offset: 0 }, "external");
      now.current = 10;

      expect(harness.controller.prepare(now.current)).toBe(false);
      expect(harness.controller.finishFrame(false)).toBe(false);
    } finally {
      restoreNow();
    }
  });

  test("stale latches do not auto-follow inserts after manual scroll before the next frame", () => {
    const harness = createController({
      heights: [20, 20, 20, 20],
      state: { position: 2, offset: 0 },
      viewportHeight: 40,
    });
    harness.controller.commit(harness.getState());
    harness.recompute(false, true);

    harness.setState({ position: 1, offset: 0 }, "external");
    harness.setHeights([20, 20, 20, 20, 20]);
    harness.controller.handleListStateChange({
      type: "push",
      count: 1,
      animation: {
        duration: 220,
        follow: true,
      },
    });

    expect(harness.controller.getAutoFollowCapabilities()).toEqual({
      top: false,
      bottom: true,
    });
    expect(harness.controller.prepare(0)).toBe(false);
    expect(harness.recompute(false, false)).toEqual({
      top: false,
      bottom: false,
    });
  });

  test("rapid follow inserts are not cancelled by internal settle writes", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const harness = createController({
        heights: [20, 20, 20, 20],
        state: { position: 2, offset: 0 },
        viewportHeight: 40,
      });
      harness.controller.commit(harness.getState());
      harness.recompute(false, true);

      harness.setHeights([20, 20, 20, 20, 20]);
      harness.controller.handleListStateChange({
        type: "push",
        count: 1,
        animation: {
          duration: 200,
          follow: true,
        },
      });

      now.current = 80;
      expect(harness.controller.prepare(now.current)).toBe(true);
      expect(harness.controller.finishFrame(false)).toBe(true);

      harness.setState({ position: 3, offset: 7.5 }, "internal");
      harness.setHeights([20, 20, 20, 20, 20, 20]);
      harness.controller.handleListStateChange({
        type: "push",
        count: 1,
        animation: {
          duration: 200,
          follow: true,
        },
      });

      now.current = 200;
      expect(harness.controller.prepare(now.current)).toBe(true);
      expect(harness.controller.finishFrame(false)).toBe(true);
      expect(harness.controller.getAutoFollowCapabilities()).toEqual({
        top: false,
        bottom: true,
      });
    } finally {
      restoreNow();
    }
  });

  test("transition settle preserves a latched follow boundary while starting a corrective snap", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const harness = createController({
        heights: [20, 20, 20, 20],
        state: { position: 2, offset: 0 },
        viewportHeight: 40,
      });
      harness.controller.commit(harness.getState());
      harness.recompute(false, true);

      harness.setState({ position: 2, offset: -5 }, "internal");
      harness.controller.reconcileAutoFollowAfterTransitionSettle();

      expect(harness.recompute(false, false)).toEqual({
        top: false,
        bottom: true,
      });

      now.current = 60;
      expect(harness.controller.prepare(now.current)).toBe(true);
      expect(harness.getState().offset).toBeGreaterThan(-5);
      expect(harness.getState().offset).toBeLessThan(0);
      expect(harness.controller.finishFrame(false)).toBe(true);

      now.current = 120;
      expect(harness.controller.prepare(now.current)).toBe(false);
      expect(harness.getState().offset).toBeCloseTo(0);
      expect(harness.controller.finishFrame(false)).toBe(false);
    } finally {
      restoreNow();
    }
  });

  test("observed overflow to underflow promotes both follow latches without a pending strict recompute", () => {
    const harness = createController({
      heights: [20, 20, 20, 20],
      state: { position: 2, offset: 0 },
      viewportHeight: 40,
    });
    harness.controller.commit(harness.getState());

    expect(harness.recompute(false, true)).toEqual({
      top: false,
      bottom: true,
    });

    expect(harness.recompute(true, true)).toEqual({
      top: true,
      bottom: true,
    });
  });

  test("auto-follow boundary inserts narrow a dual underflow latch to the inserted boundary", () => {
    const harness = createController({
      heights: [20, 20],
      state: { position: 1, offset: 0 },
      viewportHeight: 80,
    });
    harness.controller.commit(harness.getState());

    expect(harness.recompute(true, true)).toEqual({
      top: true,
      bottom: true,
    });

    harness.setHeights([20, 20, 80]);
    harness.controller.handleListStateChange({
      type: "push",
      count: 1,
      animation: {
        duration: 100,
        follow: true,
      },
    });

    expect(harness.controller.getAutoFollowCapabilities()).toEqual({
      top: false,
      bottom: true,
    });
  });

  test("external scroll cancels a corrective settle snap and lets strict recompute clear follow", () => {
    const now = { current: 0 };
    const restoreNow = mockPerformanceNow(now);
    try {
      const harness = createController({
        heights: [20, 20, 20, 20],
        state: { position: 2, offset: 0 },
        viewportHeight: 40,
      });
      harness.controller.commit(harness.getState());
      harness.recompute(false, true);

      harness.setState({ position: 2, offset: -5 }, "internal");
      harness.controller.reconcileAutoFollowAfterTransitionSettle();
      expect(harness.recompute(false, false)).toEqual({
        top: false,
        bottom: true,
      });

      now.current = 60;
      expect(harness.controller.prepare(now.current)).toBe(true);
      expect(harness.controller.finishFrame(false)).toBe(true);

      harness.setState({ position: 1, offset: 3 }, "external");
      now.current = 61;
      expect(harness.controller.prepare(now.current)).toBe(false);
      expect(harness.controller.finishFrame(false)).toBe(false);
      expect(harness.recompute(false, false)).toEqual({
        top: false,
        bottom: false,
      });
    } finally {
      restoreNow();
    }
  });

  test("observed boundaries sync from false to true with rendered capability", () => {
    const harness = createController({
      heights: [20, 20, 20],
      state: { position: 0, offset: 0 },
      viewportHeight: 40,
    });

    expect(harness.recompute(false, false)).toEqual({
      top: false,
      bottom: false,
    });

    harness.beginObservation("top");

    expect(harness.recompute(true, false)).toEqual({
      top: true,
      bottom: false,
    });
  });

  test("observed boundaries sync from true to false with rendered capability", () => {
    const harness = createController({
      heights: [20, 20, 20],
      state: { position: 0, offset: 0 },
      viewportHeight: 40,
    });

    expect(harness.recompute(true, false)).toEqual({
      top: true,
      bottom: false,
    });

    harness.beginObservation("top");

    expect(harness.recompute(false, false)).toEqual({
      top: false,
      bottom: false,
    });
  });

  test("observed boundary ref-counts keep strict sync until the last observer ends", () => {
    const harness = createController({
      heights: [20, 20, 20],
      state: { position: 0, offset: 0 },
      viewportHeight: 40,
    });

    harness.beginObservation("top");
    harness.beginObservation("top");
    expect(harness.recompute(true, false)).toEqual({
      top: true,
      bottom: false,
    });

    harness.endObservation("top");
    expect(harness.recompute(false, false)).toEqual({
      top: false,
      bottom: false,
    });

    harness.endObservation("top");
    expect(harness.recompute(true, false)).toEqual({
      top: false,
      bottom: false,
    });
  });

  test("invalidated boundaries strict-sync on the next recompute only", () => {
    const harness = createController({
      heights: [20, 20, 20],
      state: { position: 0, offset: 0 },
      viewportHeight: 40,
    });

    expect(harness.recompute(false, false)).toEqual({
      top: false,
      bottom: false,
    });

    harness.invalidateBoundary("top");
    expect(harness.recompute(true, false)).toEqual({
      top: true,
      bottom: false,
    });
    expect(harness.recompute(false, false)).toEqual({
      top: true,
      bottom: false,
    });
  });

  test("dual latched follow preserves the most recently armed boundary when settle makes them incompatible", () => {
    const harness = createController({
      heights: [20, 20],
      state: { position: 0, offset: 0 },
      viewportHeight: 80,
    });
    harness.controller.commit(harness.getState());

    expect(harness.recompute(true, true)).toEqual({
      top: true,
      bottom: true,
    });

    harness.controller.jumpToBoundary("bottom", { duration: 0 });
    expect(harness.controller.getAutoFollowCapabilities()).toEqual({
      top: true,
      bottom: true,
    });

    harness.controller.reconcileAutoFollowAfterTransitionSettle();
    expect(harness.recompute(true, false)).toEqual({
      top: false,
      bottom: true,
    });
  });
  test("jumps without an explicit duration complete immediately and run onComplete synchronously", () => {
    const harness = createController({
      heights: [20, 20, 20, 20],
      state: { position: 0, offset: 0 },
      viewportHeight: 20,
    });
    let completed = 0;
    harness.controller.jumpTo(2, {
      onComplete: () => {
        completed += 1;
      },
    });
    expect(harness.getState().position).toBe(2);
    expect(completed).toBe(1);
    expect(harness.controller.prepare(0)).toBe(false);
  });

  test("zero and invalid durations complete immediately while positive durations cap at 420ms", () => {
    for (const duration of [0, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
      const harness = createController({
        heights: [20, 20, 20, 20],
        state: { position: 0, offset: 0 },
        viewportHeight: 20,
      });
      harness.controller.jumpTo(2, { duration });
      expect(harness.getState().position).toBe(2);
      expect(harness.controller.prepare(0)).toBe(false);
    }

    const capped = createController({
      heights: [20, 20, 20, 20],
      state: { position: 0, offset: 0 },
      viewportHeight: 20,
    });
    capped.controller.jumpTo(3, { duration: 1000 }, 0);
    expect(capped.controller.prepare(419)).toBe(true);
    expect(capped.controller.prepare(420)).toBe(false);
    expect(capped.controller.finishFrame(false)).toBe(false);
    expect(capped.getState().position).toBe(3);
  });

  test("deleting the targeted row cancels the jump before exit finalization", () => {
    const harness = createController({
      heights: [20, 20, 20, 20],
      state: { position: 0, offset: 0 },
      viewportHeight: 20,
    });
    let completed = 0;
    harness.controller.jumpTo(
      2,
      {
        duration: 200,
        onComplete: () => {
          completed += 1;
        },
      },
      0,
    );
    harness.controller.handleListStateChange(
      { type: "delete", index: 2, item: {}, animation: undefined },
      10,
    );
    expect(harness.controller.prepare(10)).toBe(false);
    expect(harness.controller.finishFrame(false)).toBe(false);
    expect(completed).toBe(0);
    expect(harness.getState().position).toBe(0);
  });

  test("deleting another row leaves the targeted jump running until finalization", () => {
    const harness = createController({
      heights: [20, 20, 20, 20, 20],
      state: { position: 0, offset: 0 },
      viewportHeight: 20,
    });
    harness.controller.jumpTo(3, { duration: 200 }, 0);
    harness.controller.handleListStateChange(
      { type: "delete", index: 1, item: {}, animation: undefined },
      10,
    );
    expect(harness.controller.prepare(100)).toBe(true);
    harness.setHeights([20, 20, 20, 20]);
    harness.controller.handleListStateChange(
      { type: "delete-finalize", index: 1, item: {} },
      100,
    );
    expect(harness.controller.prepare(200)).toBe(false);
    expect(harness.controller.finishFrame(false)).toBe(false);
    expect(harness.getState().position).toBe(2);
  });

  test("follow inserts with zero duration still snap to the inserted boundary", () => {
    const harness = createController({
      heights: [20, 20],
      state: { position: 0, offset: 0 },
      viewportHeight: 20,
    });
    harness.controller.commit(harness.getState());
    harness.recompute(false, true);

    harness.setHeights([20, 20, 20]);
    harness.controller.handleListStateChange({
      type: "push",
      count: 1,
      animation: { duration: 0, follow: true },
    });

    expect(harness.getState().position).toBe(2);
    expect(harness.controller.getAutoFollowCapabilities()).toEqual({
      top: false,
      bottom: true,
    });
    expect(harness.controller.prepare(0)).toBe(false);
  });

  test("boundary jumps without a live boundary target do not jump to an exit", () => {
    const harness = createController({
      heights: [20, 20, 20],
      state: { position: 1, offset: 0 },
      viewportHeight: 20,
      getBoundaryIndex: () => undefined,
    });
    harness.controller.jumpToBoundary("bottom", { duration: 100 }, 0);
    expect(harness.controller.prepare(50)).toBe(false);
    expect(harness.controller.finishFrame(false)).toBe(false);
    expect(harness.getState().position).toBe(1);
  });
});
