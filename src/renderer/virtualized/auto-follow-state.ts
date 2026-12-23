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

/** Follow intent persists across frames even when the rendered edge moves. */
export class AutoFollowState {
  readonly #edges = { top: new BoundaryState(), bottom: new BoundaryState() };
  #bothRendered = false;
  #lastArmed: AutoFollowBoundary | undefined;
  reconcileAfterSettle = false;

  capabilities(): AutoFollowCapabilities {
    return { top: this.#edges.top.latched, bottom: this.#edges.bottom.latched };
  }

  arm(boundary: AutoFollowBoundary): void {
    const edge = this.#edges[boundary];
    edge.latched = true;
    edge.recompute = false;
    this.#lastArmed = boundary;
  }

  requestRecompute(): void {
    this.reconcileAfterSettle = false;
    for (const boundary of boundaries) this.#edges[boundary].recompute = true;
  }

  resetObservations(): void {
    for (const boundary of boundaries) {
      const edge = this.#edges[boundary];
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
  update(rendered: AutoFollowCapabilities): AutoFollowBoundary | undefined {
    const both = rendered.top && rendered.bottom;
    // Only promote on entry: a short list may already have narrowed to one edge.
    const promote = both && !this.#bothRendered;
    this.#bothRendered = both;
    for (const boundary of boundaries) {
      const edge = this.#edges[boundary];
      if (promote || edge.observers > 0 || edge.invalidated || edge.recompute) {
        edge.latched = rendered[boundary];
        edge.invalidated = false;
        edge.recompute = false;
      }
    }

    const { top, bottom } = this.#edges;
    if (top.latched !== bottom.latched)
      this.#lastArmed = top.latched ? "top" : "bottom";
    if (!this.reconcileAfterSettle) return;
    this.reconcileAfterSettle = false;
    if (!top.latched && !bottom.latched) return;
    if (top.latched && bottom.latched && both) return;

    const preferred = this.#lastArmed ?? (rendered.top ? "top" : "bottom");
    this.#edges[preferred === "top" ? "bottom" : "top"].latched = false;
    this.#lastArmed = preferred;
    return rendered[preferred] ? undefined : preferred;
  }
}
