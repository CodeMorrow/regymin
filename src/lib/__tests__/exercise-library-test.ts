import {
  EXERCISE_LIBRARY,
  exercisesFor,
  PROGRAMS,
  VARIATIONS,
  WARM_UPS,
  exerciseByName,
  loadLabel,
  loadPlaceholder,
  metricLabel,
  metricPlaceholder,
  warmUpFor,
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
  const programEntries = PROGRAMS.flatMap((p) => exercisesFor(p, 'A'));

  it('has a library entry for every exercise the programs schedule', () => {
    // The two tables are joined by name, so a typo in either produces an exercise with no
    // instructions and no swap options -- silently, and only on the day you next train.
    const missing = programEntries.filter((e) => exerciseByName(e.name) == null).map((e) => e.name);
    expect(missing).toEqual([]);
  });

  it('spells out every abbreviation somewhere', () => {
    // Short names on the Lifting list are only defensible because tapping one explains it.
    // Any name carrying an abbreviation must therefore have a fullName that differs.
    const ABBREVIATIONS = /\bDB\b|\bDBs\b|\bOHP\b|\bRDL\b|w\//;
    for (const exercise of Object.values(EXERCISE_LIBRARY)) {
      expect(exercise.fullName.length).toBeGreaterThan(0);
      if (ABBREVIATIONS.test(exercise.name)) {
        expect(exercise.fullName).not.toBe(exercise.name);
        expect(ABBREVIATIONS.test(exercise.fullName)).toBe(false);
      }
    }
  });

  it('gives every exercise real instructions', () => {
    for (const [name, exercise] of Object.entries(EXERCISE_LIBRARY)) {
      expect(exercise.how.length).toBeGreaterThan(20);
      // The key and the name must agree, or lookups by name miss entries that exist.
      expect(exercise.name).toBe(name);
    }
  });

  it('gives every exercise two or three things to watch for', () => {
    // Two or three, not one and not a list: one cue leaves the other common faults
    // unmentioned, and a screen of eight is one nobody reads between sets. Each is a
    // separate fault with its own fix, which is why they are separate strings rather than
    // a paragraph -- a paragraph gets skimmed to its first sentence.
    for (const exercise of Object.values(EXERCISE_LIBRARY)) {
      expect(exercise.cues.length).toBeGreaterThanOrEqual(2);
      expect(exercise.cues.length).toBeLessThanOrEqual(3);
      for (const cue of exercise.cues) {
        expect(cue.length).toBeGreaterThan(20);
        expect(cue.trim()).toBe(cue);
      }
      // A cue repeated within an entry is a padded list rather than a longer one.
      expect(new Set(exercise.cues).size).toBe(exercise.cues.length);
    }
  });

  it('schedules a sensible number of exercises per program', () => {
    for (const program of PROGRAMS) {
      expect(exercisesFor(program, 'A').length).toBeGreaterThanOrEqual(5);
      expect(exercisesFor(program, 'A').length).toBeLessThanOrEqual(8);
    }
  });

  it('never schedules the same exercise twice in one program', () => {
    for (const program of PROGRAMS) {
      const names = exercisesFor(program, 'A').map((e) => e.name);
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
    // A load field on a hip mobility flow is a field that can only ever be left blank.
    expect(exerciseByName('Hip Mobility Flow')?.load).toBe('none');
    expect(exerciseByName('Barbell Deadlift')?.load).toBe('lb');
  });

  it('records bands as a label, not a weight', () => {
    // A band is a colour or a level. Forced into the numeric weight column it would be
    // averaged, formatted with a decimal and compared against a dumbbell.
    expect(exerciseByName('Band Pull-Aparts')?.load).toBe('band');
    expect(exerciseByName('Band Standing Rotation')?.load).toBe('band');
  });

  it('records med balls in pounds, because that is how they are sold', () => {
    expect(exerciseByName('Med Ball Rotational Throw')?.load).toBe('lb');
    expect(exerciseByName('Med Ball Rotational Slam')?.load).toBe('lb');
  });

  it('logs pull-ups as reps only, with an assisted flag', () => {
    const pullups = exerciseByName('Pull-ups')!;
    expect(pullups.load).toBe('none');
    expect(pullups.canBeAssisted).toBe(true);
  });

  it('does not offer an assisted toggle on a loaded barbell lift', () => {
    // Assistance is not a thing you do to a deadlift; the toggle would be noise.
    expect(exerciseByName('Barbell Deadlift')?.canBeAssisted).toBeFalsy();
  });

  it('labels the load input for how that load is expressed', () => {
    expect(loadLabel('lb')).toBe('LB');
    expect(loadLabel('band')).toBe('BAND');
    // Null rather than an empty string: the caller must decide not to render the column.
    expect(loadLabel('none')).toBeNull();
  });

  it('hints a band colour rather than a number', () => {
    expect(loadPlaceholder('band')).toBe('Green');
    expect(loadPlaceholder('lb')).toBe('—');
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

describe('the warm-up', () => {
  it('names movements the library actually has', () => {
    // These render as links to a detail screen. A name with no entry behind it is a dead
    // tap and a warm-up you cannot look up.
    for (const program of PROGRAMS) {
      for (const movement of WARM_UPS[program]) {
        expect(EXERCISE_LIBRARY[movement]).toBeDefined();
      }
    }
  });

  it('asks for a few movements, not a session', () => {
    // This is what you do before the first working set. A ten-minute list is one that gets
    // skipped, which is how the Posterior day ended up opening on a cold deadlift.
    for (const program of PROGRAMS) {
      expect(WARM_UPS[program].length).toBeGreaterThanOrEqual(3);
      expect(WARM_UPS[program].length).toBeLessThanOrEqual(5);
    }
  });

  it('warms up with movements that need no kit', () => {
    // The warm-up cannot depend on equipment the session itself might have been swapped
    // away from, and it happens before anything is loaded.
    for (const program of PROGRAMS) {
      for (const movement of WARM_UPS[program]) {
        const exercise = EXERCISE_LIBRARY[movement];
        expect(exercise.equipment.filter((kit) => kit !== 'bands')).toEqual([]);
      }
    }
  });

  it('ramps up to the first loaded lift of the session', () => {
    for (const program of PROGRAMS) {
      for (const variation of VARIATIONS) {
        const warmUp = warmUpFor(program, variation)!;
        const scheduled = exercisesFor(program, variation);
        const firstLoaded = scheduled.find((e) => EXERCISE_LIBRARY[e.name]?.load === 'lb');
        expect(warmUp.rampFor).toBe(firstLoaded?.name ?? null);
      }
    }
  });

  it('has nothing to add to Mobility or Core', () => {
    // Those sessions are the warm-up. Prefixing one with another is busywork.
    expect(warmUpFor('Mobility')).toBeNull();
    expect(warmUpFor('Core')).toBeNull();
  });
});
