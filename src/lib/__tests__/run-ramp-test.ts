import type { DailyEntry } from '@/db/schema';
import { buildWeeklyReview } from '@/lib/suggestion';
import { nextRunCeiling, runRamp } from '@/lib/weekly';

import { makeEntry as entry } from './fixtures';

// Reviewed week starts Monday 3 August 2026; the four weeks before it start 6 July.
const WEEK = '2026-08-03';
const BEFORE = ['2026-07-06', '2026-07-13', '2026-07-20', '2026-07-27'];
const run = (date: string, miles: number | null, over: Partial<DailyEntry> = {}) =>
  entry(date, { runDistanceMi: miles, ...over });
const prior = (...miles: number[]) => miles.map((m, i) => run(BEFORE[i], m));

it('reports a week more than 30% above the average of the four before it', () => {
  expect(runRamp([...prior(6, 6, 6, 6), run(WEEK, 5), run('2026-08-09', 4)], WEEK, [], null)).toEqual({ miles: 9, average: 6 });
});

it('says nothing at exactly 30% above, and speaks just past it', () => {
  // 0.4 + 7.4 is a hair over 7.8 in floating point; noise must not decide the boundary.
  expect(runRamp([...prior(5.9, 6.1), run(WEEK, 0.4), run('2026-08-04', 7.4)], WEEK, [], null)).toBeNull();
  expect(runRamp([...prior(5.9, 6.1), run(WEEK, 7.81)], WEEK, [], null)).not.toBeNull();
});

it('needs two earlier weeks with a run distance', () => {
  expect(runRamp([...prior(6), run(WEEK, 20)], WEEK, [], null)).toBeNull();
  // With no records date or lifts, the two weeks without a run predate records and are left out.
  expect(runRamp([...prior(6, 8), run(WEEK, 10)], WEEK, [], null)).toEqual({ miles: 10, average: 7 });
});

it('looks back four weeks and no further', () => {
  const older = run('2026-06-29', 100);
  expect(runRamp([older, ...prior(6, 6), run(WEEK, 9)], WEEK, [], null)).toEqual({ miles: 9, average: 6 });
  expect(runRamp([older, run(BEFORE[0], 6), run(WEEK, 9)], WEEK, [], null)).toBeNull();
});

it.each([
  ['timed only', { runDurationSec: 1800 }],
  ['labelled Run only', { workoutType: 'Run' }],
  ['rated only', { runEffort: 'Hard' as const }],
  ['typed as zero miles but timed', { runDistanceMi: 0, runDurationSec: 1800 }],
])('says nothing when a run this week has no distance (%s)', (_, over) => {
  expect(runRamp([...prior(6, 6), run(WEEK, 9), run('2026-08-04', null, over)], WEEK, [], null)).toBeNull();
});

it('leaves an earlier week with an unmeasured run out of the average', () => {
  const entries = [...prior(6, 6, 2), run('2026-07-21', null, { runDurationSec: 1800 }), run(WEEK, 9)];
  expect(runRamp(entries, WEEK, [], null)).toEqual({ miles: 9, average: 6 });
});

it('says nothing about a week with no run', () => {
  expect(runRamp([...prior(6, 6), entry(WEEK, { weight: 224 })], WEEK, [], null)).toBeNull();
});

describe('runRamp after time off', () => {
  const two = [run(BEFORE[0], 10), run(BEFORE[1], 10)];
  const ramp = { miles: 8, average: 5 };

  it('counts weeks with nothing logged as zero once records have begun', () => {
    expect(runRamp([...two, run(WEEK, 8)], WEEK, [], BEFORE[0])).toEqual(ramp);
  });

  it('counts a logged week with no run as zero', () => {
    const rest = [entry(BEFORE[2], { weight: 224 }), entry(BEFORE[3], { weight: 224 })];
    expect(runRamp([...two, ...rest, run(WEEK, 8)], WEEK, [], BEFORE[0])).toEqual(ramp);
  });

  it('takes a lift as a record', () => {
    expect(runRamp([...two, run(WEEK, 8)], WEEK, [BEFORE[0]], null)).toEqual(ramp);
  });

  it('leaves out weeks from before records began', () => {
    const later = [run(BEFORE[2], 10), run(BEFORE[3], 10), run(WEEK, 14)];
    expect(runRamp(later, WEEK, [], BEFORE[2])).toEqual({ miles: 14, average: 10 });
  });

  it('still needs two earlier weeks with a distance', () => {
    expect(runRamp([run(BEFORE[0], 10), run(WEEK, 20)], WEEK, [], BEFORE[0])).toBeNull();
  });
});

it.each([
  ['first entry', { firstEntryDate: BEFORE[0] }],
  ['lifts', { firstEntryDate: null, liftDates: [BEFORE[0]] }],
])('the review counts blank weeks once the %s says records have begun', (_, over) => {
  const inputs = { asOfDate: '2026-08-10', heightInches: null, age: null, deficitCalories: null, startWeight: null };
  const entries = [run(BEFORE[0], 10), run(BEFORE[1], 10), run(WEEK, 8)];
  expect(buildWeeklyReview(entries, { ...inputs, ...over })!.runRamp).toEqual({ miles: 8, average: 5 });
});

describe('nextRunCeiling', () => {
  it('is 10% above the average of the reviewed week and the three before it', () => {
    // 6, 6, 8 and 10 average 7.5; the older fifth week is not counted.
    expect(nextRunCeiling([run('2026-07-06', 100), ...prior(100, 6, 6, 8).slice(1), run(WEEK, 10)], WEEK, [], null)).toBeCloseTo(8.25);
  });

  it('needs two weeks with a complete distance, and leaves the others out', () => {
    expect(nextRunCeiling([run(WEEK, 6)], WEEK, [], null)).toBeNull();
    expect(nextRunCeiling([...prior(6), run('2026-07-27', null, { runDurationSec: 1800 }), run(WEEK, 8)], WEEK, [], '2026-07-06')).toBeNull();
    expect(nextRunCeiling([run('2026-07-27', 6), run(WEEK, 8)], WEEK, [], null)).toBeCloseTo(7.7);
  });
});

describe('nextRunCeiling after time off', () => {
  const rest = (date: string) => entry(date, { weight: 224 });

  it('counts a logged week with no run as zero', () => {
    // 10, 10, 0, 0 average 5.
    expect(nextRunCeiling([...prior(0, 10, 10).slice(1), rest('2026-07-27'), rest(WEEK)], WEEK, [], '2026-07-13')).toBeCloseTo(5.5);
  });

  it('leaves a week with an unmeasured run out rather than counting it as zero', () => {
    const timed = run('2026-07-20', null, { runDurationSec: 1800 });
    expect(nextRunCeiling([timed, run('2026-07-27', 6), run(WEEK, 8)], WEEK, [], '2026-07-20')).toBeCloseTo(7.7);
  });

  it('still needs two weeks with a distance', () => {
    expect(nextRunCeiling([run('2026-07-20', 10), rest('2026-07-27'), rest(WEEK)], WEEK, [], '2026-07-20')).toBeNull();
  });
});

describe('nextRunCeiling with nothing logged in a week', () => {
  const two = [run('2026-07-06', 10), run('2026-07-13', 10)];
  // Reviewed week is 27 July, so the four counted weeks are the four in BEFORE.
  const LAST = '2026-07-27';

  it('counts it as zero once records have begun', () => {
    expect(nextRunCeiling(two, LAST, [], '2026-07-06')).toBeCloseTo(5.5);
  });

  it('leaves out weeks from before the first entry or lift', () => {
    const later = [run('2026-07-20', 10), run(LAST, 10)];
    expect(nextRunCeiling(later, LAST, [], '2026-07-20')).toBeCloseTo(11);
    expect(nextRunCeiling(later, LAST, ['2026-07-27'], '2026-07-20')).toBeCloseTo(11);
  });

  it('takes a lift as a record, up to the last day of the week', () => {
    const later = [run('2026-07-20', 10), run(LAST, 10)];
    // Sunday 19 July: that week is in (0, 10, 10), the one before it is not.
    expect(nextRunCeiling(later, LAST, ['2026-07-19'], '2026-07-20')).toBeCloseTo(22 / 3);
  });

  it('counts a week whose first entry is its last day', () => {
    // Records start Sunday 12 July, so that week is in: (0, 10, 10, 0).
    const later = [entry('2026-07-12', { weight: 224 }), run('2026-07-13', 10), run('2026-07-20', 10)];
    expect(nextRunCeiling(later, LAST, [], '2026-07-12')).toBeCloseTo(5.5);
  });
});
