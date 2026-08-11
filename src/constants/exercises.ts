import type { DayType } from '@/db/schema';

export interface ExerciseSpec {
  name: string;
  targetSets: number;
  targetReps: string; // display string, e.g. "6-8" or "10-12/leg"
}

export const EXERCISES_BY_DAY: Record<DayType, ExerciseSpec[]> = {
  'Upper 1': [
    { name: 'Barbell Bench Press', targetSets: 4, targetReps: '6-8' },
    { name: 'Bent Over DB Row', targetSets: 4, targetReps: '8-10' },
    { name: 'DB Overhead Press', targetSets: 3, targetReps: '8-10' },
    { name: 'Band Lat Pulldown', targetSets: 3, targetReps: '12-15' },
    { name: 'DB Curl', targetSets: 3, targetReps: '10-12' },
  ],
  'Lower 1': [
    { name: 'Barbell Squat', targetSets: 4, targetReps: '6-10' },
    { name: 'DB Romanian Deadlift', targetSets: 3, targetReps: '8-10' },
    { name: 'Bulgarian Split Squat', targetSets: 3, targetReps: '10-12/leg' },
    { name: 'Band Leg Curl', targetSets: 3, targetReps: '15-20' },
    { name: 'Standing DB Calf Raise', targetSets: 4, targetReps: '15-20' },
  ],
  'Upper 2': [
    { name: 'Incline DB Press', targetSets: 4, targetReps: '8-10' },
    { name: 'Single Arm DB Row', targetSets: 4, targetReps: '10-12/side' },
    { name: 'DB Lateral Raise', targetSets: 4, targetReps: '12-15' },
    { name: 'Band/DB Tricep Extension', targetSets: 3, targetReps: '12-15' },
    { name: 'Hammer Curl', targetSets: 3, targetReps: '10-12' },
  ],
  'Lower 2': [
    { name: 'Barbell Deadlift', targetSets: 4, targetReps: '5-8' },
    { name: 'Walking Lunge w/ DBs', targetSets: 3, targetReps: '10/leg' },
    { name: 'Band Leg Extension', targetSets: 3, targetReps: '15-20' },
    { name: 'DB Hip Thrust', targetSets: 3, targetReps: '10-12' },
    { name: 'Hanging/Lying Knee Raise', targetSets: 3, targetReps: '12-15' },
  ],
};

export const DAY_TYPES: DayType[] = ['Upper 1', 'Lower 1', 'Upper 2', 'Lower 2'];

/** Weekday -> the split day scheduled for it, mirroring WORKOUT_CYCLE in calculations.ts.
 *  Rest days have no lifting day, so the Lifting screen keeps whatever was last selected
 *  rather than jumping to an arbitrary one. */
const LIFT_DAY_BY_WEEKDAY: Partial<Record<number, DayType>> = {
  1: 'Upper 1', // Monday
  2: 'Lower 1', // Tuesday
  4: 'Upper 2', // Thursday
  5: 'Lower 2', // Friday
};

/** The split day scheduled for `date`, or null on a rest day. */
export function liftDayForDate(date: string): DayType | null {
  return LIFT_DAY_BY_WEEKDAY[new Date(`${date}T00:00:00`).getDay()] ?? null;
}
