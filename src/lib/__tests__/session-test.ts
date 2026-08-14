import { EXERCISES_BY_PROGRAM } from '@/constants/exercises';
import type { LiftEntry } from '@/db/schema';
import { hasLoggedWork, sessionProgress } from '@/lib/session';

function entryFor(exerciseName: string, over: Partial<LiftEntry> = {}): LiftEntry {
  return {
    id: 1,
    date: '2026-08-10',
    dayType: 'Full Body',
    exerciseName,
    weight: 185,
    loadLabel: null,
    reps: '8,8,7',
    assisted: false,
    ...over,
  };
}

const FULL_BODY = EXERCISES_BY_PROGRAM['Full Body'].map((e) => e.name);

describe('hasLoggedWork', () => {
  it('counts a set with reps', () => {
    expect(hasLoggedWork(entryFor('Goblet Squat'))).toBe(true);
  });

  it('counts a timed hold, which has no weight at all', () => {
    // Plank is measured in time and loaded by nothing. Requiring a weight would make
    // every mobility and core exercise permanently unfinished.
    expect(hasLoggedWork(entryFor('Plank', { weight: null, reps: '45s' }))).toBe(true);
  });

  it('counts a band set, which has a label instead of a number', () => {
    expect(hasLoggedWork(entryFor('Band Pull-Aparts', { weight: null, loadLabel: 'Green', reps: '15,15' }))).toBe(
      true
    );
  });

  it('does not count a weight typed with no reps', () => {
    // Loading the bar is not doing the set. This is the state the screen is in halfway
    // through entry, and treating it as done would let the session complete itself while
    // you were still typing.
    expect(hasLoggedWork(entryFor('Goblet Squat', { reps: null }))).toBe(false);
    expect(hasLoggedWork(entryFor('Goblet Squat', { reps: '' }))).toBe(false);
  });

  it('does not count whitespace as reps', () => {
    expect(hasLoggedWork(entryFor('Goblet Squat', { reps: '   ' }))).toBe(false);
  });
});

describe('sessionProgress', () => {
  it('counts every exercise the program schedules', () => {
    expect(sessionProgress('Full Body', []).total).toBe(FULL_BODY.length);
  });

  it('is not complete when nothing is logged', () => {
    expect(sessionProgress('Full Body', [])).toMatchObject({ logged: 0, isComplete: false });
  });

  it('counts what has been logged so far', () => {
    const entries = FULL_BODY.slice(0, 2).map((name) => entryFor(name));
    expect(sessionProgress('Full Body', entries)).toMatchObject({ logged: 2, isComplete: false });
  });

  it('is complete once every scheduled exercise has work against it', () => {
    const entries = FULL_BODY.map((name) => entryFor(name));
    expect(sessionProgress('Full Body', entries)).toMatchObject({
      logged: FULL_BODY.length,
      total: FULL_BODY.length,
      isComplete: true,
    });
  });

  it('ignores an exercise that is not in this program', () => {
    // Programs get edited. A lift logged under a name the program no longer schedules must
    // not push the count past the total and report a session complete that is not.
    const entries = [...FULL_BODY.slice(0, 2).map((name) => entryFor(name)), entryFor('Barbell Deadlift')];
    expect(sessionProgress('Full Body', entries)).toMatchObject({ logged: 2, isComplete: false });
  });

  it('counts an exercise once even if it appears twice', () => {
    // (date, exercise_name) is unique in the database, but the function must not depend
    // on a caller having deduplicated for it.
    const entries = [entryFor(FULL_BODY[0]), entryFor(FULL_BODY[0])];
    expect(sessionProgress('Full Body', entries).logged).toBe(1);
  });

  it('does not count an exercise that was started but not logged', () => {
    const entries = FULL_BODY.map((name, i) => entryFor(name, i === 0 ? { reps: null } : {}));
    expect(sessionProgress('Full Body', entries)).toMatchObject({
      logged: FULL_BODY.length - 1,
      isComplete: false,
    });
  });

  it('works for every program, including the extras', () => {
    // Mobility and Core are selectable sessions too, and a finisher after ten minutes of
    // mobility is a legitimate thing to want.
    for (const program of ['Full Body', 'Posterior', 'Push/Pull', 'Mobility', 'Core'] as const) {
      const names = EXERCISES_BY_PROGRAM[program].map((e) => e.name);
      expect(sessionProgress(program, names.map((n) => entryFor(n))).isComplete).toBe(true);
    }
  });
});
