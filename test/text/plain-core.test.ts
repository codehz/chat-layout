import { describe, expect, test } from "bun:test";

import { forEachAtomInRange } from "@src/text/inline-ranges";
import {
  getPreparedUnits,
  joinUnitText,
  measurePreparedMinContentWidth,
  readPreparedFirstLine,
  readPreparedText,
} from "@src/text/plain-core";
import { withOffscreenMeasureCounter } from "@test/helpers/graphics";
import { createMeasuredContext } from "@test/helpers/text-fixtures";

describe("plain-core helpers", () => {
  test("unique runs evict stale widths without displacing common letters", () => {
    const font = "16px run-eviction";
    withOffscreenMeasureCounter((counter) => {
      readPreparedText("aaaa", font, "normal", "normal");
      const words = Array.from(
        { length: 300 },
        (_, i) =>
          `a${String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26))}`,
      );
      readPreparedText(words.join(" "), font, "normal", "normal");
      const before = counter.count;
      const result = readPreparedText("aaaa", font, "pre-wrap", "normal");
      expect(result.units[0]?.width).toBe(32);
      expect(counter.count - before).toBe(1);
    });
  });

  test("a range spanning units includes only the requested prefix of the last word", () => {
    const prepared = readPreparedText(
      "hello world",
      "16px sans-serif",
      "normal",
      "normal",
    );
    let text = "";
    forEachAtomInRange(
      prepared,
      { chunkIndex: 0, unitIndex: 0, atomIndex: 2 },
      { chunkIndex: 0, unitIndex: 2, atomIndex: 3 },
      (atom) => {
        text += atom.text;
      },
    );
    expect(text).toBe("llo wor");
  });

  test("readPreparedFirstLine returns undefined for empty and collapsed-whitespace plain text", () => {
    const ctx = createMeasuredContext("16px sans-serif");

    expect(readPreparedFirstLine(ctx, "", "normal", "normal")).toBeUndefined();
    expect(
      readPreparedFirstLine(ctx, "   ", "normal", "normal"),
    ).toBeUndefined();
  });

  test("readPreparedFirstLine collapses normal whitespace but preserves pre-wrap leading spaces", () => {
    const ctx = createMeasuredContext("16px sans-serif");

    expect(
      readPreparedFirstLine(ctx, "  hi  there", "normal", "normal")?.text,
    ).toBe("hi there");
    expect(
      readPreparedFirstLine(ctx, "  hi\n there", "pre-wrap", "normal")?.text,
    ).toBe("  hi");
    expect(
      readPreparedFirstLine(ctx, " \n  hi", "pre-wrap", "normal")?.text,
    ).toBe(" ");
  });

  test("measurePreparedMinContentWidth distinguishes break-word and anywhere semantics", () => {
    const prepared = readPreparedText(
      "abc",
      "16px sans-serif",
      "normal",
      "normal",
    );

    expect(measurePreparedMinContentWidth(prepared, "break-word")).toBe(24);
    expect(measurePreparedMinContentWidth(prepared, "anywhere")).toBe(8);
  });

  test("prepared units and joinUnitText preserve grouped whitespace fragments", () => {
    const prepared = readPreparedText(
      "  hi",
      "16px sans-serif",
      "pre-wrap",
      "normal",
    );
    const units = getPreparedUnits(prepared);

    expect(units).toEqual([
      { text: "  ", width: 16 },
      { text: "h", width: 8 },
      { text: "i", width: 8 },
    ]);
    expect(joinUnitText(units, 0, units.length)).toBe("  hi");
    expect(joinUnitText(units, 1, units.length)).toBe("hi");
  });
});
