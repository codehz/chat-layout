# Repository Guidelines

## Project Overview

`chat-layout` is a TypeScript library for Canvas 2D chat and timeline UIs. It combines constraint-based layout, plain and rich text, and virtualized scrolling without runtime dependencies.

## Architecture & Data Flow

- The host owns the frame loop. Inject the canvas context, `ListState`, and `renderItem(item)` into `ListRenderer`. Keep frame work synchronous: `render()` returns whether another frame is needed.
- `ListState` queues mutations and scroll requests. The renderer consumes them, resolves the visible window from the anchor and item heights, then draws item nodes. Keep viewport math in `solver.ts` and jump or transition logic in the respective controllers.
- `BaseRenderer` supplies `Context<C>` and caches measurements. Measure children through `ctx.measureNode(child, constraints)` rather than calling `child.measure()` directly. Containers cache child geometry during measurement; `draw()` and `hittest()` must use the same geometry.

## Key Directories

- `src/nodes/`: compose `Flex`, `FlexItem`, `Place`, `ShrinkWrap`, and text nodes. `FlexItem.shrink` defaults to `0`; shrinking requires a finite main-axis constraint.
- `src/text/`: plain and rich text share line breaking in `inline-engine.ts`. Keep justification draw-only so it does not affect intrinsic or minimum widths.
- `src/renderer/virtualized/`: frame processing, visible-window selection, jumps, and animated list changes.

## Development Commands

```sh
bun install
bun check --no-script && bun test  # local verification
bun test --coverage               # optional report
bun fmt --staged                  # Husky pre-commit hook; no separate lint script
bun run example                   # http://localhost:3000 (override with PORT)
bun run dist                      # deletes and regenerates dist/
```

## Code Conventions & Common Patterns

- Use PascalCase for classes and interfaces, camelCase for functions, and kebab-case for multiword files. Use extensionless imports and `import type`. `bunfig.toml` specifies sorted imports, double quotes, semicolons, and trailing commas.
- Use relative paths for local imports outside `test/`. In `test/`, use `@src` for the public API, `@src/*` for source modules, and `@test/*` for shared test utilities. Same-directory imports may use `./`.
- Give each node one parent. Preserve unique object references in `ListState`; use `memoRenderItem` for object identity and `memoRenderItemBy(keyOf, renderItem)` for primitive keys.
- Match list mutation errors: throw `TypeError` for unsupported item types and `Error` for invalid membership or duplicate references. A hit-test miss returns `false`.

## Important Files

- `src/index.ts` exports nodes, renderers, and types; root `index.ts` re-exports it. Keep `src/internal/node-registry.ts` private. Check `src/types.ts` for node and context contracts.
- `example/chat.ts` shows end-to-end usage. Import from `".."` in examples: `scripts/dist.ts` rewrites that specifier for publishing and derives the package version from Git tags.

## Runtime/Tooling Preferences

Use Bun and `bun.lock` for development. `tsconfig.json` uses strict ESNext modules, DOM types, bundler resolution, and no emit. `.github/workflows/npm.yaml` builds with latest Bun and uses Node 24 for npm publishing. CI does not run the local type check or tests.

## Testing & QA

- Add `bun:test` cases under `test/<area>/*.test.ts`. Reuse `test/helpers/` for deterministic canvas metrics and clocks. Check real font rendering in the browser example.
- Update `test/public-api.test.ts` for export or type changes. Run both verification steps: runtime tests alone miss `@ts-expect-error` assertions. No numeric coverage threshold is configured.
- For text changes, run `bun test test/text test/renderer/text-layout-cache.test.ts`. For performance work, follow `docs/text-performance.md` to compare cold and warm timings and count both canvas and offscreen `measureText()` calls.
