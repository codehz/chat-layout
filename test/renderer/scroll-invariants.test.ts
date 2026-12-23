import { expect, test } from "bun:test";

import {
  applyAnchorToState,
  readAnchorFromState,
} from "../../src/renderer/virtualized/anchor-model";
import {
  resolveListLayoutOptions,
  resolveVisibleWindow,
  type VisibleListState,
} from "../../src/renderer/virtualized/solver";

for (const anchorMode of ["top", "bottom"] as const) {
  for (const underflowAlign of ["top", "bottom"] as const) {
    test(`${anchorMode} anchor, ${underflowAlign} underflow agrees with absolute pixel scrolling`, () => {
      const layout = resolveListLayoutOptions({
        anchorMode,
        underflowAlign,
        padding: { top: 7, bottom: 13 },
      });
      for (const heights of [
        [0, 0],
        [0, 20, 0, 40, 0],
        [100, 20, 20],
        [20, 0, 80, 0],
        [11.5, 160, 0, 7.25, 39, 0, 60],
      ]) {
        const heightAt = (i: number) => heights[i]!;
        const total = heights.reduce((sum, h) => sum + h, 0);
        const limit = Math.max(0, total - 100);
        let scroll = anchorMode === "top" ? 0 : limit;
        let state: VisibleListState = { offset: 0 };
        for (const delta of [
          0, -110, 10, 500, -12.5, 12.5, -500, 0, 21, -21, 500,
        ]) {
          scroll = Math.min(limit, Math.max(0, scroll - delta));
          let y =
            (underflowAlign === "bottom" ? Math.max(0, 100 - total) : 0) -
            scroll;
          const expected: number[][] = [];
          for (const [i, h] of heights.entries()) {
            if (h > 0 && y < 100 && y + h > 0) expected.push([i, y]);
            y += h;
          }
          const solve = (input: VisibleListState) => {
            const { window, normalizedState } = resolveVisibleWindow(
              heights,
              input,
              120,
              (height) => ({ height, value: height }),
              layout,
            );
            const visible = window.drawList
              .map(({ index, offset, height }) => ({
                index,
                top: offset + window.shift,
                height,
              }))
              .filter(
                ({ top, height }) =>
                  height > 0 && top < 100 - 1e-8 && top + height > 1e-8,
              )
              .sort((a, b) => a.index - b.index);
            expect(visible.map((row) => row.index)).toEqual(
              expected.map((row) => row[0]),
            );
            visible.forEach((row, i) =>
              expect(row.top).toBeCloseTo(expected[i]![1]!, 7),
            );
            expect(normalizedState.position).toBeGreaterThanOrEqual(0);
            expect(normalizedState.position).toBeLessThan(heights.length);
            return normalizedState;
          };
          const result = solve({ ...state, offset: state.offset + delta });
          solve(result);
          const anchor = readAnchorFromState(
            heights.length,
            result,
            anchorMode,
            heightAt,
          );
          solve(
            applyAnchorToState(heights.length, anchor, anchorMode, heightAt)!,
          );
          state = result;
        }
      }
    });
  }
}
