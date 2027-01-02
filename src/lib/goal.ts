import { formatWeight } from '@/lib/measure';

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

const MILESTONE_LB = 5;

/** A goal above the starting weight is one to climb to. With no starting weight it is read as a cut. */
export function isGainGoal(start: number | null, goal: number | null): boolean {
  return start != null && goal != null && goal > start;
}

/**
 * The next round 5 lb past the current average on the way to the goal: below it on a cut, above it
 * on a gain. Null when that step is the goal or beyond it. Judged by the tenth on screen.
 */
export function nextMilestone(current: number | null, goal: number | null, start: number | null): number | null {
  if (current == null || goal == null) return null;
  const steps = Number(formatWeight(current)) / MILESTONE_LB;
  if (isGainGoal(start, goal)) {
    const above = (Math.floor(steps) + 1) * MILESTONE_LB;
    return above < goal ? above : null;
  }
  const below = (Math.ceil(steps) - 1) * MILESTONE_LB;
  return below > goal ? below : null;
}

/** Every step on the way, nearest the start first: each round 5 lb strictly between, then the goal. */
export function stepWeights(goal: number, start: number): number[] {
  const steps: number[] = [];
  for (let m = (Math.floor(Math.min(start, goal) / MILESTONE_LB) + 1) * MILESTONE_LB; m < Math.max(start, goal); m += MILESTONE_LB) {
    steps.push(m);
  }
  if (goal < start) steps.reverse();
  return [...steps, goal];
}

/**
 * How many steps to the goal the current average has passed: every round 5 lb strictly between the
 * start and the goal, then the goal itself. A count of where you are now, so regained weight lowers it.
 */
export function goalSteps(current: number | null, goal: number | null, start: number | null): { done: number; of: number } | null {
  if (current == null || goal == null || start == null || start === goal) return null;
  const up = goal > start;
  const steps = stepWeights(goal, start);
  const shown = Number(formatWeight(current));
  return { done: steps.filter((m) => (up ? shown >= m : shown <= m)).length, of: steps.length };
}
