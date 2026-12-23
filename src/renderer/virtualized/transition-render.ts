import type { Node } from "../../types";
import type { ResolvedItem } from "./solver";
import type {
  ActiveItemTransition,
  LayerAnimation,
  SampledItemTransition,
  SampledLayer,
  ScalarAnimation,
  TransitionRenderAdapter,
} from "./transition-runtime";
import type { TransitionStore } from "./transition-store";
import { clamp, interpolate } from "./virtualized-animation";
import {
  ALPHA_EPSILON,
  type VirtualizedResolvedItem,
} from "./virtualized-types";

export type CurrentVisualState<C extends CanvasRenderingContext2D> = {
  node: Node<C>;
  alpha: number;
  height: number;
  translateY: number;
};

export function sampleScalarAnimation(
  animation: ScalarAnimation,
  now: number,
): number {
  return interpolate(
    animation.from,
    animation.to,
    animation.startTime,
    animation.duration,
    now,
  );
}

export function sampleLayerAnimation<C extends CanvasRenderingContext2D>(
  layer: LayerAnimation<C>,
  now: number,
): SampledLayer<C> | undefined {
  const alpha = sampleScalarAnimation(layer.alpha, now);
  if (alpha <= ALPHA_EPSILON) {
    return undefined;
  }
  return {
    alpha,
    node: layer.node,
    translateY: sampleScalarAnimation(layer.translateY, now),
  };
}

export function sampleActiveTransition<C extends CanvasRenderingContext2D>(
  transition: ActiveItemTransition<C>,
  now: number,
): SampledItemTransition<C> {
  const layers: SampledLayer<C>[] = [];
  for (const layer of transition.layers) {
    const sampled = sampleLayerAnimation(layer, now);
    if (sampled != null) layers.push(sampled);
  }
  return {
    kind: transition.kind,
    slotHeight: sampleScalarAnimation(transition.height, now),
    layers,
    retention: transition.retention,
  };
}

export function drawSampledLayers<
  C extends CanvasRenderingContext2D,
  T extends {},
>(
  sampled: SampledItemTransition<C>,
  y: number,
  adapter: Pick<TransitionRenderAdapter<C, T>, "drawNode" | "graphics">,
): boolean {
  if (sampled.slotHeight <= 0) {
    return false;
  }

  let result = false;
  for (const layer of sampled.layers) {
    const alpha = clamp(layer.alpha, 0, 1);
    if (alpha <= ALPHA_EPSILON) {
      continue;
    }
    adapter.graphics.save();
    try {
      if (sampled.kind === "insert") {
        adapter.graphics.beginPath();
        adapter.graphics.rect(
          0,
          y,
          adapter.graphics.canvas.clientWidth,
          sampled.slotHeight,
        );
        adapter.graphics.clip();
      }
      if (typeof adapter.graphics.globalAlpha === "number") {
        adapter.graphics.globalAlpha *= alpha;
      }
      if (adapter.drawNode(layer.node, 0, y + layer.translateY)) {
        result = true;
      }
    } finally {
      adapter.graphics.restore();
    }
  }
  return result;
}

function readRenderableTransition<
  C extends CanvasRenderingContext2D,
  T extends {},
>(
  item: T,
  now: number,
  store: TransitionStore<C, T>,
): ActiveItemTransition<C> | undefined {
  const active = store.readActive(item, now);
  if (active != null) return active;
  const stored = store.readStored(item);
  return stored?.kind === "delete" ? stored : undefined;
}

export function getTargetItemHeight<
  C extends CanvasRenderingContext2D,
  T extends {},
>(
  item: T,
  now: number,
  store: TransitionStore<C, T>,
  adapter: Pick<TransitionRenderAdapter<C, T>, "renderItem" | "measureNode">,
): number {
  const stored = store.readStored(item);
  if (stored != null && stored.kind !== "delete") {
    return stored.height.to;
  }
  return getTransitionedItemHeight(item, now, store, adapter);
}

export function getTransitionedItemHeight<
  C extends CanvasRenderingContext2D,
  T extends {},
>(
  item: T,
  now: number,
  store: TransitionStore<C, T>,
  adapter: Pick<TransitionRenderAdapter<C, T>, "renderItem" | "measureNode">,
): number {
  const transition = store.readActive(item, now);
  if (transition != null) {
    return sampleScalarAnimation(transition.height, now);
  }
  // Settlement reads the old anchor before remapping deleted intervals.
  // Use the original slot height without rebuilding a discarded row node.
  const stored = store.readStored(item);
  if (stored?.kind === "delete") return stored.height.from;
  const node = adapter.renderItem(item);
  return adapter.measureNode(node).height;
}

export function resolveTransitionedItem<
  C extends CanvasRenderingContext2D,
  T extends {},
>(
  item: T,
  now: number,
  store: TransitionStore<C, T>,
  adapter: TransitionRenderAdapter<C, T>,
): ResolvedItem<VirtualizedResolvedItem> {
  const transition = readRenderableTransition(item, now, store);
  if (transition == null) {
    const node = adapter.renderItem(item);
    return {
      value: {
        draw: (y) => adapter.drawNode(node, 0, y),
        hittest: (test, y) =>
          adapter.hittestNode(node, { ...test, y: test.y - y }),
      },
      height: adapter.measureNode(node).height,
    };
  }

  const sampled = sampleActiveTransition(transition, now);
  return {
    value: {
      draw: (y) => drawSampledLayers(sampled, y, adapter),
      hittest: () => false,
    },
    height: sampled.slotHeight,
    deferred: sampled.kind === "insert" && sampled.slotHeight <= Number.EPSILON,
  };
}

export function readCurrentVisualState<
  C extends CanvasRenderingContext2D,
  T extends {},
>(
  item: T,
  now: number,
  store: TransitionStore<C, T>,
  adapter: Pick<TransitionRenderAdapter<C, T>, "renderItem" | "measureNode">,
): CurrentVisualState<C> {
  const transition = readRenderableTransition(item, now, store);
  if (transition != null && transition.layers.length > 0) {
    const primaryLayer = transition.layers[transition.layers.length - 1]!;
    return {
      node: primaryLayer.node,
      alpha: sampleScalarAnimation(primaryLayer.alpha, now),
      height: sampleScalarAnimation(transition.height, now),
      translateY: sampleScalarAnimation(primaryLayer.translateY, now),
    };
  }

  const node = adapter.renderItem(item);
  return {
    node,
    alpha: 1,
    height: adapter.measureNode(node).height,
    translateY: 0,
  };
}
