export function normalizeDuration(duration?: number): number {
  return duration !== undefined && Number.isFinite(duration) && duration > 0
    ? duration
    : 0;
}
