import type { DailyEntry } from '@/db/schema';
import { suggestedRun } from '@/lib/weekly';

// 2026-03-02 is a Monday. The week under test starts 2026-03-30.
const run = (date: string, miles: number | null) => ({ date, runDistanceMi: miles, runDurationSec: null, runEffort: null, workoutType: null }) as DailyEntry;
const FOUR_WEEKS = ['2026-03-03', '2026-03-10', '2026-03-17', '2026-03-24'].map((date) => run(date, 10));
const TUE = '2026-03-31';
const THU = '2026-04-02';
const SAT = '2026-04-04';
const ask = (today: string, over: Partial<Parameters<typeof suggestedRun>[2]> = {}, entries = FOUR_WEEKS) =>
  suggestedRun(entries, today, { runDays: [2, 4, 6], liftDates: [], recordsFrom: '2026-03-02', deload: false, ...over });

it('splits the ceiling across the run days, the last one longer', () => {
  expect(ask(TUE)).toEqual({ miles: 3.1, long: false });
  expect(ask(THU)).toEqual({ miles: 3.1, long: false });
  expect(ask(SAT)).toEqual({ miles: 4.7, long: true });
});

it('keeps the longer run longer with two run days', () => {
  expect(ask(TUE, { runDays: [2, 6] })).toEqual({ miles: 4.4, long: false });
  expect(ask(SAT, { runDays: [2, 6] })).toEqual({ miles: 6.6, long: true });
});

it('counts Sunday as the end of the week', () => {
  expect(ask('2026-04-05', { runDays: [0, 2] })).toEqual({ miles: 6.6, long: true });
  expect(ask(TUE, { runDays: [0, 2] })).toEqual({ miles: 4.4, long: false });
});

it('cuts to 70% of the recent average in a deload week', () => {
  expect(ask(TUE, { deload: true })).toEqual({ miles: 2, long: false });
  expect(ask(SAT, { deload: true })).toEqual({ miles: 3, long: true });
});

it('does not move with what has been run this week', () => {
  expect(ask(SAT, {}, [...FOUR_WEEKS, run(TUE, 12)])).toEqual({ miles: 4.7, long: true });
});

it('says nothing once today’s run has a distance', () => {
  expect(ask(TUE, {}, [...FOUR_WEEKS, run(TUE, 3)])).toBeNull();
});

it('says nothing off a run day, with one run day, or with under two measured weeks', () => {
  expect(ask('2026-04-01')).toBeNull();
  expect(ask(TUE, { runDays: [2] })).toBeNull();
  expect(ask(TUE, {}, [run('2026-03-24', 10)])).toBeNull();
});
