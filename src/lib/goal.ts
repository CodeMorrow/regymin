/**
 * The share of the way from the starting weight to the goal, 0 to 1, in either direction. Null when
 * there is no distance to draw.
 */
export function goalProgress(current: number | null, start: number | null, goal: number | null): number | null {
  if (current == null || start == null || goal == null || start === goal) return null;
  return Math.min(1, Math.max(0, (start - current) / (start - goal)));
}

/**
 * Whether a week-on-week change ending at `avg` closed the distance to the goal, whichever side of
 * it you are on. Null when there is no goal, or the distance did not change.
 */
export function movesTowardGoal(avg: number, change: number, goal: number | null): boolean | null {
  if (goal == null) return null;
  const moved = Math.abs(avg - goal) - Math.abs(avg - change - goal);
  return moved === 0 ? null : moved < 0;
}
