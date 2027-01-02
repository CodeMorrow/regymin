import type { DailyEntry } from '@/db/schema';
import { deloadStatus } from '@/lib/deload';
import * as schedule from '@/lib/schedule';
import { longRunBeforeDeadlifts, suggestedRun } from '@/lib/weekly';

// 2026-03-02 is a Monday. The week under test starts 2026-03-30.
const run = (date: string, miles: number | null) => ({ date, runDistanceMi: miles, runDurationSec: null, runEffort: null, workoutType: null }) as DailyEntry;
const ONE_A_WEEK = ['2026-03-03', '2026-03-10', '2026-03-17', '2026-03-24'].map((date) => run(date, 10));
// Two 5 mi runs a week.
const FOUR_WEEKS = [...ONE_A_WEEK, ...ONE_A_WEEK].map((e, i) => run(i < 4 ? e.date : e.date.replace(/..$/, (d) => String(Number(d) + 2).padStart(2, '0')), 5));
const TUE = '2026-03-31';
const THU = '2026-04-02';
const SAT = '2026-04-04';
const ask = (today: string, over: Partial<Parameters<typeof suggestedRun>[2]> = {}, entries = FOUR_WEEKS) =>
  suggestedRun(entries, today, { runDays: [2, 6], liftDates: [], recordsFrom: '2026-03-02', deload: false, ...over });

it('splits the ceiling across the run days, the last one longer', () => {
  expect(ask(TUE)).toEqual({ miles: 5, long: false });
  expect(ask(SAT)).toEqual({ miles: 6, long: true });
  expect([TUE, THU, SAT].map((day) => ask(day, { runDays: [2, 4, 6] }))).toEqual(Array(3).fill({ miles: 5, long: false }));
});

it('counts Sunday as the end of the week', () => {
  expect(ask('2026-04-05', { runDays: [0, 2] })).toEqual({ miles: 6, long: true });
  expect(ask(TUE, { runDays: [0, 2] })).toEqual({ miles: 5, long: false });
});

it('cuts to about 70% in a deload week', () => {
  expect(ask(TUE, { deload: true })).toEqual({ miles: 3.5, long: false });
  expect(ask(SAT, { deload: true })).toEqual({ miles: 3.8, long: true });
});

it('does not move with what has been run this week', () => {
  expect(ask(SAT, {}, [...FOUR_WEEKS, run(TUE, 12)])).toEqual({ miles: 6, long: true });
});

it('says nothing once today’s run has a distance', () => {
  expect(ask(TUE, {}, [...FOUR_WEEKS, run(TUE, 3)])).toBeNull();
});

it('says nothing off a run day, with one run day, or with under two measured weeks', () => {
  expect(ask('2026-04-01')).toBeNull();
  expect(ask(TUE, { runDays: [2] })).toBeNull();
  expect(ask(TUE, {}, [run('2026-03-24', 10)])).toBeNull();
});

const weeksOf = (perWeek: number, miles: number) =>
  ['03-02', '03-09', '03-16', '03-23'].flatMap((monday) =>
    Array.from({ length: perWeek }, (_, i) => run(`2026-${monday.slice(0, 3)}${String(Number(monday.slice(3)) + i).padStart(2, '0')}`, miles))
  );

it('never suggests a run over 1.2 times the average run', () => {
  const many = weeksOf(7, 2);
  expect(ask(TUE, { runDays: [2, 6] }, many)).toEqual({ miles: 2.4, long: false });
  expect(ask(SAT, { runDays: [2, 6] }, many)).toEqual({ miles: 2.4, long: false });

  const steady = weeksOf(2, 3);
  expect(ask(TUE, { runDays: [2, 6] }, steady)).toEqual({ miles: 3, long: false });
  expect(ask(SAT, { runDays: [2, 6] }, steady)).toEqual({ miles: 3.6, long: true });
});

it('keeps a capped run shorter in a deload week', () => {
  expect(ask(SAT, { runDays: [2, 6], deload: true }, weeksOf(7, 2))).toEqual({ miles: 1.5, long: false });
});

it('says nothing once today’s run has a time, and is not stopped by a zero', () => {
  expect(ask(TUE, {}, [...FOUR_WEEKS, { ...run(TUE, null), runDurationSec: 1200 }])).toBeNull();
  expect(ask(TUE, {}, [...FOUR_WEEKS, run(TUE, 0)])).toEqual({ miles: 5, long: false });
});

it('says nothing rather than zero miles', () => {
  expect(ask(TUE, {}, weeksOf(1, 0.04))).toBeNull();
});

it('says the longer one only when it is longer', () => {
  expect(ask(SAT, { runDays: [2, 6] }, weeksOf(7, 2))).toEqual({ miles: 2.4, long: false });
});

it('takes the average from the four weeks before only, not older ones or this one', () => {
  const steady = weeksOf(2, 3);
  expect(ask(SAT, { runDays: [2, 6] }, [...steady, run('2026-02-24', 20), run(TUE, 20)])).toEqual({ miles: 3.6, long: true });
});

/** Runs exactly what is suggested for `weeks` weeks, lifting twice a week, and returns each week's miles. */
function follow(weeks: number, runDays: number[]) {
  const key = (n: number) => new Date(Date.UTC(2026, 2, 2 + n)).toISOString().slice(0, 10);
  const entries = weeksOf(2, 3);
  const liftDates = Array.from({ length: weeks + 4 }, (_, w) => [key(w * 7), key(w * 7 + 2)]).flat();
  // Posterior after every run is the worst case for the long-run warning.
  jest.spyOn(schedule, 'programForDate').mockReturnValue('Posterior');
  return Array.from({ length: weeks }, (_, w) => {
    let miles = 0;
    let warned = 0;
    let deload = false;
    for (let day = 0; day < 7; day++) {
      const today = key((w + 4) * 7 + day);
      deload = deloadStatus(liftDates, today).isDeloadWeek;
      const next = suggestedRun(entries, today, { runDays, liftDates, recordsFrom: '2026-03-02', deload });
      if (!next) continue;
      entries.push(run(today, next.miles));
      miles += next.miles;
      if (longRunBeforeDeadlifts(entries, key((w + 4) * 7 + day + 1), [], liftDates)) warned++;
    }
    return { miles, deload, warned };
  });
}

it.each([[[2, 6]], [[2, 4, 6]]])('does not shrink for someone who follows it through deload weeks (run days %p)', (runDays) => {
  const weeks = follow(30, runDays);
  expect(weeks.some((w) => w.deload)).toBe(true);
  const normal = weeks.filter((w) => !w.deload).map((w) => w.miles);
  normal.slice(1).forEach((miles, i) => expect(miles).toBeGreaterThanOrEqual(normal[i] - 0.31));
  expect(normal.at(-1)!).toBeGreaterThan(normal[0]);
  expect(weeks.reduce((sum, w) => sum + w.warned, 0)).toBe(0);
});

it('rounds the cap down, never up past 1.2 times', () => {
  expect(ask(TUE, { runDays: [2, 6] }, weeksOf(7, 2.06))).toEqual({ miles: 2.4, long: false });
});

it('still warns about a long run, and about one run in a deload week', () => {
  jest.spyOn(schedule, 'programForDate').mockReturnValue('Posterior');
  // Lifting twice a week from 2 March puts the deload in the week of 30 March.
  const liftDates = ['02', '09', '16', '23'].flatMap((d) => [`2026-03-${d}`, `2026-03-${Number(d) + 2 < 10 ? '0' : ''}${Number(d) + 2}`]);
  const steady = [run('2026-03-10', 3), run('2026-03-17', 3), run('2026-03-24', 3)];
  expect(longRunBeforeDeadlifts([...steady, run('2026-04-01', 5)], '2026-04-02', [], liftDates)).toEqual({ miles: 5, average: 3 });
});

it('does not count deload-week runs in the usual distance', () => {
  jest.spyOn(schedule, 'programForDate').mockReturnValue('Posterior');
  const liftDates = ['02', '09', '16', '23'].flatMap((d) => [`2026-03-${d}`, `2026-03-${Number(d) + 2 < 10 ? '0' : ''}${Number(d) + 2}`]);
  const entries = [run('2026-03-18', 3), run('2026-03-20', 3), run('2026-03-25', 3), run('2026-03-31', 1), run('2026-04-02', 1), run('2026-04-07', 3.6)];
  expect(longRunBeforeDeadlifts(entries, '2026-04-08', [], liftDates)).toBeNull();
});

// 2 mi on Tuesdays and 3 mi on Saturdays for four weeks, but the Tuesday run skipped every other week.
const SKIPPED = ['2026-03-07', '2026-03-10', '2026-03-14', '2026-03-21', '2026-03-24', '2026-03-28'].map((date) => run(date, 3));

it('never suggests less than your average run', () => {
  // Average run 3, week 4.5: the split alone would give 2.0 and 3.0.
  expect(ask(TUE, { runDays: [2, 6] }, SKIPPED)).toEqual({ miles: 3, long: false });
});

it('keeps the floored week within 1.5 times the average week', () => {
  // One 10 mi run a week with three run days: 5 each, not 10 each.
  expect([TUE, THU, SAT].map((day) => ask(day, { runDays: [2, 4, 6] }, ONE_A_WEEK)?.miles)).toEqual([5, 5, 5]);
});

it('lowers the floor to 70% in a deload week', () => {
  expect(ask(TUE, { runDays: [2, 6], deload: true }, SKIPPED)).toEqual({ miles: 2.1, long: false });
});

it('does not shrink when the shorter run is skipped every other week', () => {
  const entries = weeksOf(2, 3);
  const key = (n: number) => new Date(Date.UTC(2026, 2, 30 + n)).toISOString().slice(0, 10);
  let last = 0;
  for (let w = 0; w < 20; w++) {
    for (const day of w % 2 ? [1, 5] : [5]) {
      const today = key(w * 7 + day);
      const next = suggestedRun(entries, today, { runDays: [2, 6], liftDates: [], recordsFrom: '2026-03-02', deload: false })!;
      entries.push(run(today, next.miles));
      last = next.miles;
    }
  }
  expect(last).toBeGreaterThanOrEqual(3);
});

afterEach(() => jest.restoreAllMocks());

it('rounds the floor down', () => {
  // Average run 3.06: the floor is 3.0, not 3.1.
  expect(ask(TUE, {}, weeksOf(2, 3.06))).toEqual({ miles: 3, long: false });
});
