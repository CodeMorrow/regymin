import { PROGRAMS } from '@/constants/exercises';
import {
  DEFAULT_TRAINING_DAYS,
  isTrainingProgram,
  parseTrainingDays,
  programForDate,
  serializeTrainingDays,
  suggestedTrainingDays,
  workoutCompletion,
  workoutTypeForDate,
  REST_LABEL,
  GOLF_LABEL,
} from '@/lib/calculations';

import { makeEntry, WEEK_C } from './fixtures';

// WEEK_C is Monday 2026-08-03, so these run Mon..Sun through one week.
const MON = '2026-08-03';
const TUE = '2026-08-04';
const WED = '2026-08-05';
const THU = '2026-08-06';
const FRI = '2026-08-07';
const SAT = '2026-08-08';
const SUN = '2026-08-09';

describe('suggestedTrainingDays', () => {
  it('defaults to Mon/Wed/Fri, which is what the calorie math assumes', () => {
    expect(DEFAULT_TRAINING_DAYS).toEqual([1, 3, 5]);
    expect(suggestedTrainingDays(3)).toEqual([1, 3, 5]);
  });

  it('spreads fewer days out rather than bunching them', () => {
    // Two sessions on Mon and Tue would waste most of the week's recovery.
    expect(suggestedTrainingDays(1)).toEqual([3]);
    expect(suggestedTrainingDays(2)).toEqual([1, 4]);
  });

  it('fills the working week before touching the weekend', () => {
    expect(suggestedTrainingDays(4)).toEqual([1, 2, 4, 5]);
    expect(suggestedTrainingDays(5)).toEqual([1, 2, 3, 4, 5]);
    expect(suggestedTrainingDays(6)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('uses every day at seven', () => {
    expect(suggestedTrainingDays(7)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('clamps nonsense counts instead of returning an empty week', () => {
    expect(suggestedTrainingDays(0)).toEqual([3]);
    expect(suggestedTrainingDays(99)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});

describe('programForDate', () => {
  it('assigns the programs in week order across the chosen days', () => {
    expect(programForDate(MON, [1, 3, 5])).toBe('Full Body');
    expect(programForDate(WED, [1, 3, 5])).toBe('Posterior');
    expect(programForDate(FRI, [1, 3, 5])).toBe('Push/Pull');
  });

  it('has nothing scheduled on a day you did not pick', () => {
    expect(programForDate(TUE, [1, 3, 5])).toBeNull();
    expect(programForDate(SAT, [1, 3, 5])).toBeNull();
  });

  it('cycles the three programs when you train more than three days', () => {
    const week = [1, 2, 3, 4, 5];
    expect(programForDate(MON, week)).toBe('Full Body');
    expect(programForDate(TUE, week)).toBe('Posterior');
    expect(programForDate(WED, week)).toBe('Push/Pull');
    expect(programForDate(THU, week)).toBe('Full Body');
    expect(programForDate(FRI, week)).toBe('Posterior');
  });

  it('counts the week from Monday, not Sunday', () => {
    // JS numbers Sunday 0, which would otherwise make Sunday the first training day of
    // the week and shift every program by one.
    expect(programForDate(SUN, [0, 1])).toBe('Posterior');
    expect(programForDate(MON, [0, 1])).toBe('Full Body');
  });

  it('ignores the order the days were stored in', () => {
    expect(programForDate(MON, [5, 1, 3])).toBe('Full Body');
    expect(programForDate(FRI, [5, 1, 3])).toBe('Push/Pull');
  });

  it('schedules nothing when no days are chosen', () => {
    expect(programForDate(MON, [])).toBeNull();
  });
});

describe('workoutTypeForDate', () => {
  it('names the scheduled program on a training day', () => {
    expect(workoutTypeForDate(MON, [1, 3, 5])).toBe('Full Body');
  });

  it('falls back to rest on a day off', () => {
    expect(workoutTypeForDate(TUE, [1, 3, 5])).toBe(REST_LABEL);
  });

  it('keeps Sunday as golf when it is not a training day', () => {
    expect(workoutTypeForDate(SUN, [1, 3, 5])).toBe(GOLF_LABEL);
  });

  it('lets a training day win over the Sunday default', () => {
    expect(workoutTypeForDate(SUN, [0])).toBe('Full Body');
  });
});

describe('isTrainingProgram', () => {
  it('recognises every current program', () => {
    for (const p of PROGRAMS) expect(isTrainingProgram(p)).toBe(true);
  });

  it('still recognises the retired upper/lower split', () => {
    // Weeks logged before the split changed must keep counting as trained, or your
    // history silently rewrites itself.
    expect(isTrainingProgram('Upper 1')).toBe(true);
    expect(isTrainingProgram('Lower 2')).toBe(true);
  });

  it('does not count rest days', () => {
    expect(isTrainingProgram(REST_LABEL)).toBe(false);
    expect(isTrainingProgram(GOLF_LABEL)).toBe(false);
    expect(isTrainingProgram('Something else')).toBe(false);
  });
});

describe('workoutCompletion', () => {
  it('counts against the days you chose, not a fixed number', () => {
    const entries = [makeEntry(MON, { workoutType: 'Full Body' })];
    expect(workoutCompletion(entries, WEEK_C, [], 3)).toMatchObject({ logged: 1, planned: 3 });
    expect(workoutCompletion(entries, WEEK_C, [], 5)).toMatchObject({ logged: 1, planned: 5 });
  });

  it('counts a session logged on an unscheduled day', () => {
    // Monday did not happen, you lifted Tuesday. That is still a session.
    const entries = [makeEntry(TUE, { workoutType: 'Full Body' })];
    expect(workoutCompletion(entries, WEEK_C, [], 3).logged).toBe(1);
  });

  it('counts a day that has lifts logged but no workout tag', () => {
    expect(workoutCompletion([], WEEK_C, [THU], 3).logged).toBe(1);
  });

  it('counts a day once when it is both tagged and lifted', () => {
    const entries = [makeEntry(MON, { workoutType: 'Full Body' })];
    expect(workoutCompletion(entries, WEEK_C, [MON], 3).logged).toBe(1);
  });

  it('still counts sessions logged under the retired split', () => {
    const entries = [makeEntry(MON, { workoutType: 'Upper 1' })];
    expect(workoutCompletion(entries, WEEK_C, [], 3).logged).toBe(1);
  });

  it('does not count rest days as training', () => {
    const entries = [makeEntry(MON, { workoutType: REST_LABEL }), makeEntry(SUN, { workoutType: GOLF_LABEL })];
    expect(workoutCompletion(entries, WEEK_C, [], 3).logged).toBe(0);
  });

  it('caps the percentage at 100 when you train more than planned', () => {
    const entries = [MON, TUE, WED, THU].map((d) => makeEntry(d, { workoutType: 'Full Body' }));
    const result = workoutCompletion(entries, WEEK_C, [], 3);
    expect(result.logged).toBe(4);
    expect(result.pct).toBe(100);
  });

  it('reports 0 of 0 rather than dividing by zero', () => {
    expect(workoutCompletion([], WEEK_C, [], 0)).toMatchObject({ logged: 0, planned: 0, pct: 0 });
  });

  it('ignores days outside the week', () => {
    expect(workoutCompletion([makeEntry('2026-07-30', { workoutType: 'Full Body' })], WEEK_C, [], 3).logged).toBe(0);
  });
});

describe('training day storage', () => {
  it('round-trips through the stored string', () => {
    expect(parseTrainingDays(serializeTrainingDays([1, 3, 5]))).toEqual([1, 3, 5]);
  });

  it('stores days in week order regardless of input order', () => {
    expect(serializeTrainingDays([5, 1, 3])).toBe('1,3,5');
  });

  it('falls back to the default rather than an empty week', () => {
    // An empty schedule would make every week 0 of 0 and the Training non-negotiable
    // meaningless, so a blank or corrupt value reverts to Mon/Wed/Fri.
    expect(parseTrainingDays(null)).toEqual(DEFAULT_TRAINING_DAYS);
    expect(parseTrainingDays('')).toEqual(DEFAULT_TRAINING_DAYS);
    expect(parseTrainingDays('nonsense')).toEqual(DEFAULT_TRAINING_DAYS);
  });

  it('drops values that are not weekdays', () => {
    expect(parseTrainingDays('1,9,3,-2,5')).toEqual([1, 3, 5]);
  });

  it('de-duplicates repeated days', () => {
    expect(parseTrainingDays('1,1,3')).toEqual([1, 3]);
  });

  it('never resolves to an empty week', () => {
    // The schedule runs 1-7 days, so zero is not a choice you can make. Anything that
    // would leave no training days at all reverts to the default rather than making
    // every week 0 of 0 and the Training non-negotiable meaningless.
    expect(parseTrainingDays('8,9')).toEqual(DEFAULT_TRAINING_DAYS);
    expect(serializeTrainingDays([])).toBe('');
    expect(parseTrainingDays(serializeTrainingDays([]))).toEqual(DEFAULT_TRAINING_DAYS);
  });
});
