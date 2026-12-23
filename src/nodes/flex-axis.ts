import { createRect } from "../layout";
import type {
  Axis,
  CrossAxisAlignment,
  FlexContainerOptions,
  LayoutConstraints,
} from "../types";

export function getMainSize(
  axis: Axis,
  box: { width: number; height: number },
): number {
  return axis === "row" ? box.width : box.height;
}

export function getCrossSize(
  axis: Axis,
  box: { width: number; height: number },
): number {
  return axis === "row" ? box.height : box.width;
}

export function getMinMain(
  axis: Axis,
  constraints?: LayoutConstraints,
): number | undefined {
  return axis === "row" ? constraints?.minWidth : constraints?.minHeight;
}

export function getMaxMain(
  axis: Axis,
  constraints?: LayoutConstraints,
): number | undefined {
  return axis === "row" ? constraints?.maxWidth : constraints?.maxHeight;
}

export function getMinCross(
  axis: Axis,
  constraints?: LayoutConstraints,
): number | undefined {
  return axis === "row" ? constraints?.minHeight : constraints?.minWidth;
}

export function getMaxCross(
  axis: Axis,
  constraints?: LayoutConstraints,
): number | undefined {
  return axis === "row" ? constraints?.maxHeight : constraints?.maxWidth;
}

export function createAxisConstraints(
  axis: Axis,
  constraints: LayoutConstraints | undefined,
  main: { min?: number; max?: number },
  cross: { min?: number; max?: number } = {},
): LayoutConstraints | undefined {
  if (
    constraints == null &&
    main.min == null &&
    main.max == null &&
    cross.min == null &&
    cross.max == null
  ) {
    return undefined;
  }

  const next: LayoutConstraints = { ...constraints };
  if (axis === "row") {
    next.minWidth = main.min;
    next.maxWidth = main.max;
    next.minHeight = cross.min;
    next.maxHeight = cross.max;
  } else {
    next.minHeight = main.min;
    next.maxHeight = main.max;
    next.minWidth = cross.min;
    next.maxWidth = cross.max;
  }
  return next;
}

export function clampToConstraints(
  value: number,
  min?: number,
  max?: number,
): number {
  let result = value;
  if (min != null) result = Math.max(result, min);
  if (max != null) result = Math.min(result, max);
  return result;
}

export function constraintsEqual(
  left: LayoutConstraints | undefined,
  right: LayoutConstraints | undefined,
): boolean {
  if (left === right) return true;
  if (left == null || right == null) return left == null && right == null;
  return (
    left.minWidth === right.minWidth &&
    left.maxWidth === right.maxWidth &&
    left.minHeight === right.minHeight &&
    left.maxHeight === right.maxHeight
  );
}

export function getCrossAlignment(
  alignSelf: CrossAxisAlignment | "auto" | undefined,
  alignItems: CrossAxisAlignment,
): CrossAxisAlignment {
  return alignSelf == null || alignSelf === "auto" ? alignItems : alignSelf;
}

export function getJustifySpacing(
  justifyContent: NonNullable<FlexContainerOptions["justifyContent"]>,
  freeSpace: number,
  itemCount: number,
  gap: number,
): { leading: number; between: number } {
  switch (justifyContent) {
    case "center":
      return { leading: freeSpace / 2, between: gap };
    case "end":
      return { leading: freeSpace, between: gap };
    case "space-between":
      return {
        leading: 0,
        between: itemCount > 1 ? gap + freeSpace / (itemCount - 1) : gap,
      };
    case "space-around":
      return {
        leading: itemCount > 0 ? freeSpace / itemCount / 2 : 0,
        between: itemCount > 0 ? gap + freeSpace / itemCount : gap,
      };
    case "space-evenly":
      return {
        leading: itemCount > 0 ? freeSpace / (itemCount + 1) : 0,
        between: itemCount > 0 ? gap + freeSpace / (itemCount + 1) : gap,
      };
    case "start":
    default:
      return { leading: 0, between: gap };
  }
}

export function getCrossOffset(
  align: CrossAxisAlignment,
  frameCross: number,
  contentCross: number,
): number {
  switch (align) {
    case "center":
      return (frameCross - contentCross) / 2;
    case "end":
      return frameCross - contentCross;
    case "stretch":
    case "start":
    default:
      return 0;
  }
}

export function createRectFromAxis(
  axis: Axis,
  main: number,
  cross: number,
  mainSize: number,
  crossSize: number,
) {
  return axis === "row"
    ? createRect(main, cross, mainSize, crossSize)
    : createRect(cross, main, crossSize, mainSize);
}
