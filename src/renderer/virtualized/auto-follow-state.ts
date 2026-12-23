import type {
  AutoFollowBoundary,
  AutoFollowCapabilities,
} from "./virtualized-types";

const boundaries = ["top", "bottom"] as const;

class BoundaryState {
  latched = false;
  observers = 0;
  invalidated = false;
  recompute = true;
}

export type AutoFollowUpdateOptions = {
  /** Edge owned by an in-flight boundary jump; external sync must not clear it. */
  protectedBoundary?: AutoFollowBoundary;
  /** A jump target takes precedence over a pending settle correction. */
  allowReconcile?: boolean;
};

/** Follow intent persists across frames even when the rendered edge moves. */
export class AutoFollowState {
  readonly #edges = { top: new BoundaryState(), bottom: new BoundaryState() };
  #bothRendered = false;
  #lastArmed: AutoFollowBoundary | undefined;
  reconcileAfterSettle = false;

  capabilities(): AutoFollowCapabilities {
    return { top: this.#edges.top.latched, bottom: this.#edges.bottom.latched };
  }

  needsSync(boundary: AutoFollowBoundary): boolean {
    const edge = this.#edges[boundary];
    return edge.recompute || edge.invalidated || edge.observers > 0;
  }

  arm(boundary: AutoFollowBoundary): void {
    if (!this.#bothRendered) {
      this.#edges[boundary === "top" ? "bottom" : "top"].latched = false;
    }
    const edge = this.#edges[boundary];
    edge.latched = true;
    edge.recompute = false;
    edge.invalidated = false;
    this.#lastArmed = boundary;
  }

  /** Drops a latch whose jump target is no longer the list boundary. */
  disarm(boundary: AutoFollowBoundary): void {
    const edge = this.#edges[boundary];
    edge.latched = false;
    edge.invalidated = true;
    if (this.#lastArmed === boundary) {
      const otherBoundary = boundary === "top" ? "bottom" : "top";
      this.#lastArmed = this.#edges[otherBoundary].latched
        ? otherBoundary
        : undefined;
    }
  }

  requestRecompute(): void {
    this.reconcileAfterSettle = false;
    for (const boundary of boundaries) this.#edges[boundary].recompute = true;
  }

  reset(): void {
    this.#bothRendered = false;
    this.#lastArmed = undefined;
    for (const boundary of boundaries) {
      const edge = this.#edges[boundary];
      edge.latched = false;
      edge.observers = 0;
      edge.invalidated = false;
    }
    this.requestRecompute();
  }

  beginObservation(boundary: AutoFollowBoundary): void {
    this.#edges[boundary].observers++;
  }

  endObservation(boundary: AutoFollowBoundary): void {
    const edge = this.#edges[boundary];
    edge.observers = Math.max(0, edge.observers - 1);
  }

  invalidate(boundary: AutoFollowBoundary | undefined): void {
    if (boundary == null) {
      this.#edges.top.invalidated = this.#edges.bottom.invalidated = true;
    } else {
      this.#edges[boundary].invalidated = true;
    }
  }

  followInsert(boundary: AutoFollowBoundary): boolean {
    if (!this.#edges[boundary].latched) return false;
    const other = this.#edges[boundary === "top" ? "bottom" : "top"];
    if (this.#bothRendered && other.latched) {
      other.latched = false;
      this.#lastArmed = boundary;
    }
    return true;
  }

  /** Returns the edge needing a corrective jump, not the set of latched edges. */
  update(
    rendered: AutoFollowCapabilities,
    options: AutoFollowUpdateOptions = {},
  ): AutoFollowBoundary | undefined {
    const both = rendered.top && rendered.bottom;
    // Only promote on entry: a short list may already have narrowed to one edge.
    const promote = both && !this.#bothRendered;
    // Leaving underflow invalidates latches that only existed because both
    // edges were visible; otherwise a non-follow layout change leaves a stale
    // edge armed while its boundary is offscreen. A pending reconcile keeps
    // its explicitly armed boundary preference instead.
    const demote =
      !both &&
      this.#bothRendered &&
      (!this.reconcileAfterSettle || options.allowReconcile === false);
    this.#bothRendered = both;
    for (const boundary of boundaries) {
      if (boundary === options.protectedBoundary) continue;
      const edge = this.#edges[boundary];
      if (promote || demote || this.needsSync(boundary)) {
        edge.latched = rendered[boundary];
        edge.invalidated = false;
        edge.recompute = false;
      }
    }

    // A pending recompute can see the departure edge during a long jump.
    const target = options.protectedBoundary;
    if (!both && target && this.#edges[target].latched) {
      this.#edges[target === "top" ? "bottom" : "top"].latched = false;
    }
    const { top, bottom } = this.#edges;
    if (top.latched !== bottom.latched)
      this.#lastArmed = top.latched ? "top" : "bottom";
    if (!this.reconcileAfterSettle) return;
    this.reconcileAfterSettle = false;
    if (options.allowReconcile === false) return;
    if (!top.latched && !bottom.latched) return;
    if (top.latched && bottom.latched && both) return;

    const preferred = this.#lastArmed ?? (rendered.top ? "top" : "bottom");
    this.#edges[preferred === "top" ? "bottom" : "top"].latched = false;
    this.#lastArmed = preferred;
    return rendered[preferred] ? undefined : preferred;
  }
}
