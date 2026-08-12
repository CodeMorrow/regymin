import {
  EXERCISE_LIBRARY,
  EXERCISES_BY_PROGRAM,
  PROGRAMS,
  exerciseByName,
  metricLabel,
  metricPlaceholder,
} from '@/constants/exercises';

describe('exerciseByName', () => {
  it('finds an exercise the programs use', () => {
    expect(exerciseByName('Barbell Deadlift')?.metric).toBe('reps');
  });

  it('returns null for a name it does not know', () => {
    // Retired exercises still sit in your history -- 'DB Overhead Press' among them -- and
    // the detail screen has to survive being opened on one rather than crashing.
    expect(exerciseByName('DB Overhead Press')).toBeNull();
    expect(exerciseByName('')).toBeNull();
  });
});

describe('library integrity', () => {
  const programEntries = PROGRAMS.flatMap((p) => EXERCISES_BY_PROGRAM[p]);

  it('has a library entry for every exercise the programs schedule', () => {
    // The two tables are joined by name, so a typo in either produces an exercise with no
    // instructions and no swap options -- silently, and only on the day you next train.
    const missing = programEntries.filter((e) => exerciseByName(e.name) == null).map((e) => e.name);
    expect(missing).toEqual([]);
  });

  it('gives every exercise real instructions', () => {
    for (const [name, exercise] of Object.entries(EXERCISE_LIBRARY)) {
      expect(exercise.how.length).toBeGreaterThan(20);
      expect(exercise.watch.length).toBeGreaterThan(20);
      // The key and the name must agree, or lookups by name miss entries that exist.
      expect(exercise.name).toBe(name);
    }
  });

  it('schedules a sensible number of exercises per program', () => {
    for (const program of PROGRAMS) {
      expect(EXERCISES_BY_PROGRAM[program].length).toBeGreaterThanOrEqual(5);
      expect(EXERCISES_BY_PROGRAM[program].length).toBeLessThanOrEqual(8);
    }
  });

  it('never schedules the same exercise twice in one program', () => {
    for (const program of PROGRAMS) {
      const names = EXERCISES_BY_PROGRAM[program].map((e) => e.name);
      expect(new Set(names).size).toBe(names.length);
    }
  });
});

describe('metrics', () => {
  it('measures a plank in time, not reps', () => {
    expect(exerciseByName('Plank')?.metric).toBe('time');
  });

  it('measures a carry in distance', () => {
    expect(exerciseByName('Farmer Carry')?.metric).toBe('distance');
  });

  it('does not ask for a load on a mobility flow', () => {
    // A "LB" field on a hip mobility flow is a field that can only ever be left blank.
    expect(exerciseByName('Hip Mobility Flow')?.tracksLoad).toBe(false);
    expect(exerciseByName('Barbell Deadlift')?.tracksLoad).toBe(true);
  });

  it('labels the input for what is being measured', () => {
    expect(metricLabel('reps')).toBe('REPS');
    expect(metricLabel('time')).toBe('TIME');
    expect(metricLabel('distance')).toBe('DISTANCE');
  });

  it('shows a placeholder in the units that metric is written in', () => {
    // The placeholder is the only hint about the format, and "8,8,7,6" on a plank would
    // be actively misleading.
    expect(metricPlaceholder('reps')).toBe('8,8,7,6');
    expect(metricPlaceholder('time')).toBe('45s');
    expect(metricPlaceholder('distance')).toBe('40yd');
  });
});
