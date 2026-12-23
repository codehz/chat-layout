import { describe, expect, test } from "bun:test";

import { createList, type ListView } from "@src";
import { ListState } from "@src/renderer/list-state";
import { VirtualizedRenderer } from "@src/renderer/virtualized/base";
import {
  type NormalizedListState,
  normalizeVisibleState,
  type ResolvedListLayoutOptions,
  type VisibleListState,
  type VisibleWindowResult,
} from "@src/renderer/virtualized/solver";
import type { VirtualizedResolvedItem } from "@src/renderer/virtualized/virtualized-types";
import { createGraphics } from "@test/helpers/graphics";
import { createHitNode } from "@test/helpers/renderer-fixtures";

type C = CanvasRenderingContext2D;

class PipelineProbeRenderer extends VirtualizedRenderer<C, number, number> {
  readonly calls = {
    resolve: 0,
    capture: 0,
    prune: 0,
  };
  shouldPrune = true;
  readonly #layout: ResolvedListLayoutOptions = {
    anchorMode: "top",
    underflowAlign: "top",
    padding: { top: 0, bottom: 0 },
  };

  protected _getLayoutOptions(): ResolvedListLayoutOptions {
    return this.#layout;
  }

  protected _normalizeListState(state: VisibleListState): NormalizedListState {
    return normalizeVisibleState(this.list.length, state, this.#layout);
  }

  protected _resolveVisibleWindowForState(
    state: VisibleListState,
    now: number,
  ): VisibleWindowResult<VirtualizedResolvedItem> {
    void now;
    this.calls.resolve += 1;
    const normalizedState = this._normalizeListState(state);
    const drawList = Array.from(this.list.live, (item, idx) => {
      const resolved = this._resolveItem(item, idx, now);
      return {
        index: idx,
        value: resolved.value,
        offset: idx * 20,
        height: 20,
      };
    });
    return {
      normalizedState,
      resolutionPath: Array.from(this.list.live, (_, idx) => idx),
      window: {
        drawList,
        shift: 0,
      },
    };
  }

  protected _readAnchor(
    state: NormalizedListState,
    _readItemHeight: (index: number) => number,
  ): number {
    return state.position;
  }

  protected _applyAnchor(anchor: number): void {
    this._commitListState({
      position: Math.max(0, Math.min(this.list.length - 1, Math.trunc(anchor))),
      offset: 0,
    });
  }

  protected _getDefaultJumpBlock(): "start" {
    return "start";
  }

  protected _getTargetAnchor(index: number): number {
    return index;
  }

  protected _captureVisibleItemSnapshot(
    solution: VisibleWindowResult<unknown>,
  ): void {
    this.calls.capture += 1;
    super._captureVisibleItemSnapshot(solution);
  }

  protected _pruneTransitionAnimations(
    _window?: unknown,
    _now?: number,
  ): boolean {
    this.calls.prune += 1;
    if (!this.shouldPrune) {
      return false;
    }
    this.shouldPrune = false;
    return true;
  }
}

function createRenderer(): PipelineProbeRenderer {
  const hits: Array<{ x: number; y: number }> = [];
  const list = new ListState((item: number) => item, [0, 1]);
  return new PipelineProbeRenderer(createGraphics(100), {
    list,
    renderItem: () => createHitNode(20, hits),
  });
}

describe("frame pipeline", () => {
  test("render and hittest both rerun the shared frame session after prune requests a settle pass", () => {
    const renderRenderer = createRenderer();
    renderRenderer.render();
    expect(renderRenderer.calls).toEqual({
      resolve: 2,
      capture: 2,
      prune: 1,
    });

    const hittestRenderer = createRenderer();
    expect(hittestRenderer.hittest({ x: 10, y: 10, type: "click" })).toBe(true);
    expect(hittestRenderer.calls).toEqual({
      resolve: 2,
      capture: 2,
      prune: 1,
    });
  });

  test("reentrant rendering inside draw throws and the next frame renders normally", () => {
    let renderer!: ListView<number, number>;
    let reentryError: unknown;
    let drawCalls = 0;
    let hitCalls = 0;
    renderer = createList(createGraphics(100), {
      items: [0],
      key: (item) => item,
      renderItem: () => ({
        measure() {
          return { width: 320, height: 20 };
        },
        draw() {
          drawCalls += 1;
          if (drawCalls === 1) {
            try {
              renderer.render();
            } catch (error) {
              reentryError = error;
            }
          }
          return false;
        },
        hittest() {
          hitCalls += 1;
          return true;
        },
      }),
    });

    renderer.render();
    expect(reentryError).toBeInstanceOf(Error);
    expect((reentryError as Error).message).toBe(
      "List frame is already active.",
    );
    expect(drawCalls).toBe(1);

    renderer.render();
    expect(drawCalls).toBe(2);
    expect(renderer.hitTest({ x: 10, y: 10, type: "click" })).toBe(true);
    expect(hitCalls).toBe(1);
  });
});
