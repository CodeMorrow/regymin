import { exerciseByName, hasVariations, type ProgramEntry, type ProgramName, type Variation } from '@/constants/exercises';
import type { LiftEntry } from '@/db/schema';
import { parseIntInput, parseNumberInput } from '@/lib/calculations';

/** What is typed or tapped against one exercise on the Lifting screen. */
export type ExerciseInput = { weight: string; reps: string; assisted: boolean; rir: string };

/** An exercise with nothing entered against it. Shared so the swap path and the save path
 *  cannot disagree about what "empty" is. */
export const BLANK_INPUT: ExerciseInput = { weight: '', reps: '', assisted: false, rir: '' };

/** A stored row as the screen's fields show it. */
export function inputFor(row: Omit<LiftEntry, 'id'>): ExerciseInput {
  return {
    // One field on screen: a numeric weight and a band label are the same input,
    // and which one it is comes from the exercise, not the stored row.
    weight: row.weight?.toString() ?? row.loadLabel ?? '',
    reps: row.reps ?? '',
    assisted: row.assisted,
    // Empty string is "not rated", which is not the same chip as 0.
    rir: row.rir?.toString() ?? '',
  };
}

/**
 * The row Save writes for one exercise, or null when it has nothing logged and its row
 * should be deleted.
 *
 * `input` is undefined for a swapped-in exercise nobody has typed into: `inputs` is keyed by
 * the scheduled names, and indexing it directly threw, which rolled back the whole session.
 */
export function liftRowFor(args: {
  date: string;
  dayType: ProgramName;
  variation: Variation;
  exerciseName: string;
  input: ExerciseInput | undefined;
}): Omit<LiftEntry, 'id'> | null {
  const { date, dayType, variation, exerciseName } = args;
  const { weight, reps, assisted, rir } = args.input ?? BLANK_INPUT;
  // A rating on its own is deliberately not enough to keep the row. Reps are
  // the signal that work happened; an effort chip with nothing beside it is a
  // tap, and writing it would put an exercise in your history you never did.
  if (!weight && !reps && !assisted) return null;
  const kind = exerciseByName(exerciseName)?.load ?? 'lb';
  return {
    date,
    dayType,
    exerciseName,
    // A band goes to the label column, never to the numeric one -- parsing
    // "Green" as a number would silently store null and lose it.
    weight: kind === 'band' ? null : parseNumberInput(weight),
    loadLabel: kind === 'band' ? weight || null : null,
    reps: reps || null,
    variation: hasVariations(dayType) ? variation : null,
    assisted,
    // Empty means unrated, and unrated is not zero: zero is the claim that the
    // set went to failure, which the estimate reads as a maximal effort.
    rir: parseIntInput(rir),
  };
}

/**
 * Puts saved swaps back from a day's stored rows: swaps are not stored, but their sets are, under a
 * name the cut does not list. One logged under this cut takes the place of the first unlogged
 * exercise of its movement pattern. Anything else stays unplaced and is listed after the session.
 */
export function storedSwaps(
  exercises: readonly ProgramEntry[],
  rows: readonly Pick<LiftEntry, 'exerciseName' | 'variation'>[],
  variation: Variation
): Record<string, string> {
  const logged = new Set(rows.map((row) => row.exerciseName));
  const swaps: Record<string, string> = {};
  for (const row of rows) {
    if (exercises.some((ex) => ex.name === row.exerciseName)) continue;
    const pattern = exerciseByName(row.exerciseName)?.pattern;
    if (!pattern || (row.variation != null && row.variation !== variation)) continue;
    const slot = exercises.find(
      (ex) => !logged.has(ex.name) && !swaps[ex.name] && exerciseByName(ex.name)?.pattern === pattern
    );
    if (slot) swaps[slot.name] = row.exerciseName;
  }
  return swaps;
}

/** The cut to show a stored day in: `current` if anything was logged under it, else the cut it was logged under. */
export function storedCut(rows: readonly Pick<LiftEntry, 'variation'>[], current: Variation): Variation {
  if (rows.some((row) => row.variation === current)) return current;
  return rows.find((row) => row.variation)?.variation ?? current;
}
