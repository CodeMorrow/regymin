export interface ExerciseSpec {
  name: string;
  targetSets: number;
  targetReps: string; // display string, e.g. "6-8", "10-12/leg", "40yd", "30-45s"
}

/**
 * The training programs, in the order they are assigned across your chosen days.
 *
 * Three, from the workout catalog. Above three training days a week they simply cycle --
 * nothing needs a fourth. Names are short because they are read on a segmented control
 * between sets; the full description lives on the exercise detail screen.
 */
export const PROGRAMS = ['Full Body', 'Posterior', 'Push/Pull'] as const;
export type ProgramName = (typeof PROGRAMS)[number];

/**
 * Program names written by earlier versions of the app.
 *
 * Kept so weeks logged under the old 4-day upper/lower split still count as trained. Drop
 * these and your training history silently rewrites itself to zero sessions a week.
 */
export const RETIRED_PROGRAMS = ['Upper 1', 'Lower 1', 'Upper 2', 'Lower 2'] as const;

/**
 * Variation A of each program, from the workout catalog.
 *
 * Hand-authored rather than generated: it is one person's routine, and editing a table is
 * cheaper than maintaining a generator that would only ever produce this.
 *
 * Where the catalog offered a choice ("RDL (barbell or DB)"), A picks the implement already
 * in your log so the exercise keeps its history -- see the RDL below, which was previously
 * stored as "DB Romanian Deadlift". Where the catalog named a movement already in the app,
 * the existing name is kept verbatim for the same reason: `exercise_name` is the join key
 * behind "last time", so a renamed movement is a movement with no history.
 */
export const EXERCISES_BY_PROGRAM: Record<ProgramName, ExerciseSpec[]> = {
  'Full Body': [
    { name: 'RDL (DB)', targetSets: 4, targetReps: '6-8' },
    { name: 'Goblet Squat', targetSets: 4, targetReps: '8-10' },
    { name: 'Barbell Bench Press', targetSets: 3, targetReps: '6-8' },
    { name: 'Bent Over DB Row', targetSets: 3, targetReps: '8-10' },
    { name: 'Band Standing Rotation', targetSets: 3, targetReps: '12/side' },
    { name: 'Plank', targetSets: 3, targetReps: '30-45s' },
  ],
  Posterior: [
    { name: 'Barbell Deadlift', targetSets: 4, targetReps: '5-6' },
    { name: 'Walking Lunge w/ DBs', targetSets: 3, targetReps: '10/leg' },
    { name: 'Single Arm DB Row', targetSets: 3, targetReps: '10/side' },
    { name: 'Med Ball Rotational Throw', targetSets: 3, targetReps: '10/side' },
    { name: 'Band Pull-Aparts', targetSets: 3, targetReps: '15' },
    { name: 'Farmer Carry', targetSets: 3, targetReps: '40yd' },
  ],
  'Push/Pull': [
    { name: 'Standing OHP (barbell)', targetSets: 4, targetReps: '6-8' },
    { name: 'Pull-ups', targetSets: 3, targetReps: '8-10' },
    { name: 'DB Chest Fly', targetSets: 3, targetReps: '10-12' },
    { name: 'Med Ball Rotational Slam', targetSets: 3, targetReps: '10/side' },
    { name: 'Hip Mobility Flow', targetSets: 1, targetReps: '10 min' },
  ],
};

/** Exercise renames applied by the v8 migration, so existing sets follow the movement to
 *  its new name instead of being orphaned under a name nothing references any more. */
export const EXERCISE_RENAMES: Readonly<Record<string, string>> = {
  'DB Romanian Deadlift': 'RDL (DB)',
};
