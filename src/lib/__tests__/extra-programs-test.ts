import {
  EXERCISES_BY_PROGRAM,
  EXTRA_PROGRAMS,
  PROGRAMS,
  SELECTABLE_PROGRAMS,
  exerciseByName,
} from '@/constants/exercises';
import { isTrainingProgram, programForDate, workoutCompletion } from '@/lib/calculations';

import { makeEntry, WEEK_C } from './fixtures';

describe('extra programs', () => {
  it('offers Mobility and Core alongside the three that cycle', () => {
    expect([...EXTRA_PROGRAMS]).toEqual(['Mobility', 'Core']);
    expect([...SELECTABLE_PROGRAMS]).toEqual([...PROGRAMS, ...EXTRA_PROGRAMS]);
  });

  it('never schedules one on a training day', () => {
    // The whole distinction: these are always available, never auto-assigned. If they
    // entered the cycle a stretching session would start landing on Thursdays as though
    // it were a lifting day.
    for (const day of ['2026-08-03', '2026-08-05', '2026-08-07']) {
      expect(PROGRAMS).toContain(programForDate(day, [1, 3, 5]));
    }
  });

  it('cycles only the three lifting programs however many days you train', () => {
    const everyDay = [0, 1, 2, 3, 4, 5, 6];
    const assigned = ['2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07', '2026-08-08', '2026-08-09']
      .map((d) => programForDate(d, everyDay));
    for (const program of assigned) {
      expect(EXTRA_PROGRAMS).not.toContain(program);
    }
  });

  it('does not count as one of your training sessions', () => {
    // Ten minutes of stretching is not one of your three training days. Counting it would
    // make a Tuesday mobility session read 4 of 3 and the Training non-negotiable stop
    // meaning anything.
    expect(isTrainingProgram('Mobility')).toBe(false);
    expect(isTrainingProgram('Core')).toBe(false);
    const entries = [makeEntry('2026-08-04', { workoutType: 'Mobility' })];
    expect(workoutCompletion(entries, WEEK_C, [], 3).logged).toBe(0);
  });

  it('still counts a real session logged in the same week', () => {
    const entries = [
      makeEntry('2026-08-03', { workoutType: 'Full Body' }),
      makeEntry('2026-08-04', { workoutType: 'Mobility' }),
    ];
    expect(workoutCompletion(entries, WEEK_C, [], 3).logged).toBe(1);
  });

  it('has exercises for each extra program', () => {
    for (const program of EXTRA_PROGRAMS) {
      const entries = EXERCISES_BY_PROGRAM[program];
      expect(entries.length).toBeGreaterThanOrEqual(4);
      for (const entry of entries) {
        expect(exerciseByName(entry.name)).not.toBeNull();
      }
    }
  });

  it('builds mobility from movements that need no equipment', () => {
    // The point of a mobility session is that you can do it anywhere, including the day
    // you have nothing with you.
    for (const entry of EXERCISES_BY_PROGRAM.Mobility) {
      expect(exerciseByName(entry.name)!.load).toBe('none');
    }
  });

  it('measures mobility holds in time rather than reps', () => {
    const metrics = EXERCISES_BY_PROGRAM.Mobility.map((e) => exerciseByName(e.name)!.metric);
    expect(metrics).toContain('time');
  });
});
