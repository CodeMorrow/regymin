/**
 * The share of the way from the starting weight to the goal, 0 to 1, in either direction. Null when
 * there is no distance to draw.
 */
export function goalProgress(current: number | null, start: number | null, goal: number | null): number | null {
  if (current == null || start == null || goal == null || start === goal) return null;
  return Math.min(1, Math.max(0, (start - current) / (start - goal)));
}
