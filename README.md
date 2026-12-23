# chat-layout

Canvas-based layout primitives for chat and timeline UIs.

Use `createList` for virtualized lists, or `createSurface` for a single root. Compose nodes with `row`, `column`, `flexItem`, `place`, `shrinkWrap`, `box`, `fixed`, `text`, `paragraph` and `custom`.

## Quick example

Given a sized canvas context `ctx`, the host schedules the first draw and subsequent animation frames:

```ts
const list = createList(ctx, {
  items: [{ id: 1, content: "Hello" }],
  key: (message) => message.id,
  renderItem: (message) =>
    place(
      shrinkWrap(
        box(
          paragraph(message.content, {
            lineHeight: 20,
            font: "16px system-ui",
            color: "black",
          }),
          { padding: 10, radius: 8, fill: "#ccc" },
        ),
      ),
    ),
  requestRender: requestDraw,
});
let scheduled = false;
function requestDraw() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    if (list.render().needsRender) requestDraw();
  });
}
requestDraw();
```

Run `bun run example` to open the [interactive console](http://localhost:3000). Try short and 10,000-message lists, adjust anchoring and typography, and inspect the visible range. Click a row to recall or restore it; right-click to delete it. See [example/chat.ts](./example/chat.ts) for the host loop and [example/messages.ts](./example/messages.ts) for the bubble layout.

## List insert animation

Pass an explicit positive `duration` in milliseconds to animate eligible insertions. The default is immediate.

```ts
list.append([nextMessage], { duration: 220 });
list.prepend([olderMessage], { duration: 220 });
```

`follow: true` follows the insertion edge when pinned there **before** the insertion. A pending `scrollBy` or viewport resize is taken into account even if you haven't rendered yet. An explicit `scrollTo({ edge })` selects that edge immediately, so incoming messages can retarget the jump while it animates. `replace` starts a fresh follow decision using the replacement list's scroll position.

```ts
list.append([nextMessage], { follow: true, duration: 220 });
```

## Layout notes

- `row` and `column` shrink-wrap on the cross axis unless you opt into stretch behavior.
- `maxWidth` / `maxHeight` limit measurement, but do not automatically make children fill the cross axis.
- Use `alignItems: "stretch"` or `alignSelf: "stretch"` when a child should fill the computed cross size.
- `place` aligns a child at `start`, `center`, or `end`.
- `shrinkWrap` searches for the narrowest width that preserves height.
- Use `align` for logical alignment or `physicalAlign` for left/right alignment.
- `text` and `paragraph` default to `whiteSpace: "normal"`.
- Use `whiteSpace: "pre-wrap"` when blank lines, hard breaks, or edge spaces must stay visible.
- `text` and `paragraph` default to `overflowWrap: "break-word"`.
- Use `overflowWrap: "anywhere"` when long unspaced strings should contribute grapheme-level breakpoints to min-content sizing.
- `text` and `paragraph` accept plain strings or readonly arrays of `InlineSpan`.

## Text ellipsis

`text` supports start, middle and end ellipsis at finite widths:

```ts
const title = text(
  [
    { text: "Extremely long " },
    { text: "thread title", font: "700 16px system-ui", color: "#0f766e" },
    { text: " that should not blow out the row" },
  ],
  {
    lineHeight: 20,
    font: "16px system-ui",
    color: "#111",
    overflow: "ellipsis",
    ellipsisPosition: "middle",
  },
);
```

`paragraph` can truncate the last visible line:

```ts
const preview = paragraph(reply.content, {
  lineHeight: 16,
  font: "13px system-ui",
  color: "#444",
  align: "start",
  overflowWrap: "anywhere",
  overflow: "ellipsis",
  maxLines: 2,
});
```

Notes:

- Ellipsis is only inserted when the node is measured under a finite `maxWidth` and content actually overflows that constraint.
- Only `text` accepts `ellipsisPosition`.
- `maxLines` defaults to unlimited, and values below `1` are clamped to `1`.
- `overflowWrap: "break-word"` keeps the current min-content behavior; `overflowWrap: "anywhere"` lets long unspaced strings shrink inside flex layouts such as chat bubbles.
- Current `measureMinContent()` behavior stays compatibility-first: ellipsis affects constrained measurement/drawing, but does not lower the min-content shrink floor by itself.

## Text justification

Justification is a draw-only option for `paragraph`:

```ts
const justified = paragraph(content, {
  lineHeight: 20,
  font: "16px system-ui",
  color: "#111",
  align: "start",
  justify: true, // or "inter-word" | "inter-character"
  justifyLastLine: false, // default: last line uses normal alignment
  justifyGapThreshold: 2.0, // max gap ratio before fallback
});
```

Notes:

- `justify: true` is equivalent to `"inter-word"` mode, which expands spaces between words via `ctx.wordSpacing`.
- `"inter-character"` mode distributes extra space after every character via `ctx.letterSpacing`.
- Requires browser support for `CanvasRenderingContext2D.wordSpacing` / `letterSpacing`. When unsupported, justify is silently disabled.
- Lines that exceed `justifyGapThreshold`, have no expandable gaps, or are the last line (unless `justifyLastLine: true`) fall back to `align` / `physicalAlign`.
- `overflow: "ellipsis"` truncated lines are never justified.
- `measure()` and `measureMinContent()` are not affected by justify options.
- Works with both plain text and `InlineSpan[]` rich text.

## Shrink behavior

- `FlexItemOptions.shrink` defaults to `0`, so old layouts keep their previous behavior unless you opt in.
- Shrink only applies when there is a finite main-axis constraint and total content size overflows it.
- Overflow is redistributed by `shrink * basis`; today `basis` is internal-only and always `"auto"`.
- `custom` can supply `minContent` for better shrink results.
- Column shrink does not clip paragraph drawing.

## Ownership and updates

- Each node has one parent. Text borrows its spans and options. Replace the node to change them; dynamic colors resolve on each draw.
- `Context` and `ctx.constraints` are borrowed for synchronous use only. Do not retain or mutate them. Use `ctx.measureNode`, `ctx.measureMinContentNode`, `ctx.drawNode` and `ctx.hittestNode` for children. Pass constraints last; omit for unconstrained calls or pass `ctx.constraints` to inherit.
- Use unique stable string or finite numeric keys. Writes are synchronous. Batch arrays can be reused; replace immutable items via `update(key, next)`. `remove(key)` immediately excludes a row from reads and hits even during an animated exit.
- Read via `length`, `at(index)`, `get(key)`, `indexOfKey(key)` or iteration. `replace(rows)` clears scroll unless passed `{ preserveScroll: true }`.
- `scrollBy(delta)` moves down for negative values. `scrollTo` takes `{ key }`, `{ index }` or `{ edge: "bottom" }` / `{ edge: "top" }`.
- `configure` changes layout or the row factory. Keep `renderItem` pure. `cacheSize` defaults to 256; zero disables row reuse. Active transitions may hold additional nodes.
- `requestRender` only schedules work. Never render or hit-test recursively. Copy the reusable frame with `{ ...list.render() }` to keep history.

## Development

Install dependencies:

```bash
bun install
```

Type-check:

```bash
bun check --no-script
```

Run tests:

```bash
bun test
```

Run tests with coverage:

```bash
bun test --coverage
```

Run the local verification bundle:

```bash
bun check --no-script && bun test
```

Build distributable files:

```bash
bun run dist
```

Run the chat example:

```bash
bun run example
```

This starts Bun's built-in HTML dev server at `http://localhost:3000` (set `PORT` to override).

文本性能观测基线见 `docs/text-performance.md`。
