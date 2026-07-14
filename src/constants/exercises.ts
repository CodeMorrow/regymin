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
