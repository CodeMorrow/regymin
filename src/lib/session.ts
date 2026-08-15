import { exercisesFor, type ProgramName, type Variation } from '@/constants/exercises';

/** The slice of a lift this cares about. Structural rather than `LiftEntry`, so the
 *  Lifting screen can pass what is currently on screen -- the button should react as you
 *  type, not only after a save. */
export interface LoggedWork {
  exerciseName: string;
  reps: string | null;
}

/**
 * Whether the session you are on is finished, derived rather than stored.
 *
 * There is deliberately no "complete" column. Completion is a fact about the sets that
 * have been logged, and a stored flag could contradict them -- you would be able to mark a
 * session done, delete half its sets, and have the app still claim it was finished. This
 * cannot drift because there is nothing to drift from.
 */

export interface SessionProgress {
  /** Scheduled exercises with work recorded against them. */
  logged: number;
  /** Exercises this program schedules. */
  total: number;
  isComplete: boolean;
}

/**
 * True when an entry represents work actually done.
 *
 * Reps is the universal signal, and the only one: it carries a rep list ("8,8,7"), a time
 * ("45s") or a distance ("40yd") depending on the exercise. Weight cannot stand in for it,
 * because a timed hold has no weight and a band set has a label instead of a number -- and
 * because a weight typed with no reps is the state the screen is in halfway through entry.
 * Treating that as done would let a session complete itself while you were still typing.
 */
export function hasLoggedWork(entry: LoggedWork): boolean {
  return (entry.reps ?? '').trim() !== '';
}

/**
 * Whether a run has been recorded for the day.
 *
 * Either number on its own is enough, deliberately: a run you timed but never measured is
 * still a run, and so is one you measured on a watch that lost the clock. Requiring both
 * would make the wheel unreachable after a perfectly real session.
 *
 * This is the run's equivalent of `sessionProgress().isComplete` -- what the finisher
 * offer waits for, so it is offered after the work rather than instead of it.
 */
export function hasLoggedRun(distanceMi: number | null, durationSec: number | null): boolean {
  return (distanceMi != null && distanceMi > 0) || (durationSec != null && durationSec > 0);
}

export function sessionProgress(
  program: ProgramName,
  variation: Variation,
  entries: readonly LoggedWork[]
): SessionProgress {
  // The variation decides which exercises count. Without it a session run as B would be
  // measured against A's list and could never complete.
  return progressAgainst(
    exercisesFor(program, variation).map((e) => e.name),
    entries
  );
}

/**
 * The same count against an explicit list.
 *
 * Exists because a session on screen is not always the program's list: an exercise swapped
 * for today replaces one of them, and measuring against the unswapped list would leave the
 * session permanently one short.
 */
export function progressAgainst(
  scheduledNames: readonly string[],
  entries: readonly LoggedWork[]
): SessionProgress {
  const scheduled = new Set(scheduledNames);
  // A Set of names rather than a count: an exercise logged twice is still one exercise,
  // and an entry under a name this program no longer schedules must not push the count
  // past the total and report a session complete that is not.
  const done = new Set<string>();
  for (const entry of entries) {
    if (scheduled.has(entry.exerciseName) && hasLoggedWork(entry)) done.add(entry.exerciseName);
  }
  return {
    logged: done.size,
    total: scheduled.size,
    // An empty session is not a finished one: 0 of 0 reported as complete would offer a
    // finisher for a workout nobody did.
    isComplete: scheduled.size > 0 && done.size === scheduled.size,
  };
}
