import { totalLoad } from '@/lib/weekly';

import { makeEntry as entry } from './fixtures';

// Reviewed week starts Monday 3 August 2026; the four weeks before it start 6 July.
const WEEK = '2026-08-03';
const BEFORE = ['2026-07-06', '2026-07-13', '2026-07-20', '2026-07-27'];
const SINCE = '2026-07-06';
const run = { runDistanceMi: 3, runEffort: 'Easy' as const };

it('counts lift days, run days, miles, hard runs and finishers in the week', () => {
  const { week } = totalLoad(
    [
      entry(WEEK, { runDistanceMi: 3.1, runEffort: 'Hard', finisher: 'Ladder' }),
      entry('2026-08-05', { workoutType: 'Posterior' }),
      entry('2026-08-09', { runDistanceMi: 4.2, runEffort: 'Easy' }),
      entry('2026-08-10', { runDistanceMi: 9, finisher: 'Ladder' }),
    ],
    WEEK,
    // One on the labelled day (counted once), one more, one outside the week.
    ['2026-08-05', '2026-08-07', '2026-08-10'],
    SINCE
  );
  expect(week).toEqual({ lifts: 2, runs: 2, miles: 7.3, hard: 1, finishers: 1 });
});

it('counts a Run label as a run and not as a lift', () => {
  const { week } = totalLoad([entry(WEEK, { workoutType: 'Run' })], WEEK, [], SINCE);
  expect(week).toEqual({ lifts: 0, runs: 1, miles: null, hard: null, finishers: 0 });
});

it.each([
  ['timed only', { runDurationSec: 1800, runEffort: 'Easy' as const }, { miles: null, hard: 0 }],
  ['typed as zero miles but timed', { runDistanceMi: 0, runDurationSec: 1800, runEffort: 'Easy' as const }, { miles: null, hard: 0 }],
  ['unrated', { runDistanceMi: 3 }, { miles: 6, hard: null }],
])('gives no figure a run leaves unread (%s)', (_, over, expected) => {
  const { week } = totalLoad([entry(WEEK, run), entry('2026-08-04', over)], WEEK, [], SINCE);
  expect(week).toMatchObject({ runs: 2, ...expected });
});

it('counts a day that only has an effort rating as a run without a distance', () => {
  const { week } = totalLoad([entry(WEEK, { runEffort: 'Hard' })], WEEK, [], SINCE);
  expect(week).toMatchObject({ runs: 1, miles: null, hard: 1 });
});

it('reads a week with no run as zero miles and no hard runs', () => {
  expect(totalLoad([], WEEK, [], SINCE).week).toEqual({ lifts: 0, runs: 0, miles: 0, hard: 0, finishers: 0 });
});

it('averages the four weeks before, counting a quiet week as zero', () => {
  const entries = [
    entry(BEFORE[0], { ...run, finisher: 'Ladder' }),
    entry(BEFORE[1], { runDistanceMi: 5, runEffort: 'Hard' }),
    entry(BEFORE[3], run),
    // Older than four weeks, and the reviewed week itself: neither is averaged.
    entry('2026-07-05', run),
    entry(WEEK, run),
  ];
  const lifts = ['2026-07-07', '2026-07-09', '2026-07-28'];
  expect(totalLoad(entries, WEEK, lifts, SINCE).average).toEqual({
    lifts: 0.75,
    runs: 0.75,
    miles: 2.75,
    hard: 0.25,
    finishers: 0.25,
  });
});

it('gives no average for a figure that one of the four weeks leaves unread', () => {
  const entries = [entry(BEFORE[2], { runDurationSec: 1800 })];
  expect(totalLoad(entries, WEEK, [], SINCE).average).toEqual({
    lifts: 0,
    runs: 0.25,
    miles: null,
    hard: null,
    finishers: 0,
  });
});

it('gives no average until records cover all four weeks', () => {
  const none = { lifts: null, runs: null, miles: null, hard: null, finishers: null };
  expect(totalLoad([], WEEK, [], '2026-07-07').average).toEqual(none);
  expect(totalLoad([], WEEK, [], null).average).toEqual(none);
  // Lifting writes no daily entry, so an early lift counts as a record too.
  expect(totalLoad([], WEEK, ['2026-07-06'], '2026-07-07').average.lifts).toBe(0.25);
});
