import { EXERCISES_BY_PROGRAM, type ProgramName } from '@/constants/exercises';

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

export function sessionProgress(program: ProgramName, entries: readonly LoggedWork[]): SessionProgress {
  const scheduled = new Set(EXERCISES_BY_PROGRAM[program].map((e) => e.name));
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
    isComplete: done.size === scheduled.size,
  };
}
