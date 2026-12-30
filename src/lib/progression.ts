import { parseRepList, validRir, type StrengthSet } from '@/lib/strength';

/**
 * The route off the chair.
 *
 * The training review's complaint about vertical pulling was not only that there was too
 * little of it. It was that the one exercise carrying the pattern was prescribed at a rep
 * count that may not be reachable at the current weight, the assisted flag existed, and *nothing said
 * how you stop needing it*. A weekly encounter with a target you cannot hit and no stated
 * way out is worse than either problem alone.
 *
 * So this is the ladder, said out loud: build the assisted version to a real number, spend
 * your fresh reps unassisted, then stop reaching for the help. It applies to every movement
 * the library marks as assistable, not only the bar -- push-ups off a bench and dips off a
 * chair are the same problem.
 */

/** Assisted reps to build to before the first unassisted attempt is worth making. */
export const ASSISTED_TARGET_REPS = 8;

/** Unassisted reps at which the help has stopped being part of the exercise. */
export const UNASSISTED_TARGET_REPS = 5;

/**
 * Sessions the ladder reads.
 *
 * Recent, not all-time: eight assisted reps last spring says nothing about this week, and a
 * ladder that remembers your best day forever would park you on a rung you have fallen off.
 * Three is enough to survive one bad session without being a memory.
 */
export const PROGRESSION_WINDOW = 3;

export interface ProgressionStep {
  headline: string;
  detail: string;
}

/**
 * Reps the session is worth, counting what was left in the tank.
 *
 * The same reading the estimated max uses (`bestSetE1RM`): five reps with two to spare is
 * evidence of seven, and without it someone stopping short every session would never be told
 * they are ready. The reserve describes where the session stopped, so it is credited to the
 * last set -- crediting it to the best set would claim you were as fresh at the end as at the
 * start -- and the session is worth the better of that and its best set as logged, so that
 * rating a session can add to it but never take from it. An unrated session makes no claim
 * about a reserve and is read at face value.
 */
export function effectiveReps(entry: StrengthSet): number {
  const reps = parseRepList(entry.reps);
  if (!reps) return 0;
  const rir = validRir(entry.rir);
  const best = Math.max(...reps);
  return rir != null ? Math.max(best, reps[reps.length - 1] + rir) : best;
}

/**
 * Which rung you are on, and what to do about it.
 *
 * Null for an exercise that cannot be assisted, where there is no ladder to be on.
 */
export function assistedProgression(
  history: readonly StrengthSet[],
  canBeAssisted: boolean,
  options: { window?: number } = {}
): ProgressionStep | null {
  // Passed rather than defaulted, and required rather than optional: the library marks the
  // handful of movements that can be scaled by assistance and leaves the flag off
  // everywhere else, so a default of "yes" would offer a route off the chair for a barbell
  // deadlift.
  if (!canBeAssisted) return null;

  const window = options.window ?? PROGRESSION_WINDOW;
  // The window counts dates, not rows: a lift logged under two programs in a day is one session.
  const logged = history.filter((entry) => parseRepList(entry.reps) != null);
  const dates = new Set([...new Set(logged.map((entry) => entry.date))].sort().slice(-window));
  const recent = logged.filter((entry) => dates.has(entry.date));

  if (recent.length === 0) {
    return {
      headline: 'Start where you are',
      detail: `A foot on a chair or a box under the bar is the exercise, not a lesser version of it. Log the set with Assisted on, and build from there.`,
    };
  }

  const bestOf = (assisted: boolean) =>
    recent.filter((entry) => entry.assisted === assisted).reduce((best, entry) => Math.max(best, effectiveReps(entry)), 0);
  const unassisted = bestOf(false);
  const assisted = bestOf(true);

  if (unassisted >= UNASSISTED_TARGET_REPS) {
    return {
      headline: 'You are off the assistance',
      detail: `About ${UNASSISTED_TARGET_REPS} reps, counting what you had left, is where the help stops being part of this. Keep adding one rep at a time, and leave Assisted off.`,
    };
  }

  if (unassisted > 0) {
    return {
      headline: 'Start unassisted, finish assisted',
      detail: `Spend your first reps clean while you are fresh, then bring the chair in for the rest of the set. Log it assisted — most of it was.`,
    };
  }

  if (assisted >= ASSISTED_TARGET_REPS) {
    return {
      headline: 'Try one unassisted',
      detail: `${ASSISTED_TARGET_REPS} assisted reps is the point where a single clean one is usually there. Take it first, before anything else, then finish the set assisted.`,
    };
  }

  return {
    headline: `Build to ${ASSISTED_TARGET_REPS} assisted`,
    detail: `Same sets, one more rep when it is there. Taking less weight off the chair counts too — that is the same ladder from underneath.`,
  };
}
