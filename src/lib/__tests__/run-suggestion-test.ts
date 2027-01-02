import type { DailyEntry } from '@/db/schema';
import { deloadStatus } from '@/lib/deload';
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

const weeksOf = (perWeek: number, miles: number) =>
  ['03-02', '03-09', '03-16', '03-23'].flatMap((monday) =>
    Array.from({ length: perWeek }, (_, i) => run(`2026-${monday.slice(0, 3)}${String(Number(monday.slice(3)) + i).padStart(2, '0')}`, miles))
  );

it('never suggests a run over 1.2 times the average run', () => {
  const many = weeksOf(7, 2);
  expect(ask(TUE, { runDays: [2, 6] }, many)).toEqual({ miles: 2.4, long: false });
  expect(ask(SAT, { runDays: [2, 6] }, many)).toEqual({ miles: 2.4, long: false });

  const steady = weeksOf(2, 3);
  expect(ask(TUE, { runDays: [2, 6] }, steady)).toEqual({ miles: 2.6, long: false });
  expect(ask(SAT, { runDays: [2, 6] }, steady)).toEqual({ miles: 3.6, long: true });
});

it('keeps a capped run shorter in a deload week', () => {
  expect(ask(SAT, { runDays: [2, 6], deload: true }, weeksOf(7, 2))).toEqual({ miles: 1.5, long: false });
});

it('says nothing once today’s run has a time, and is not stopped by a zero', () => {
  expect(ask(TUE, {}, [...FOUR_WEEKS, { ...run(TUE, null), runDurationSec: 1200 }])).toBeNull();
  expect(ask(TUE, {}, [...FOUR_WEEKS, run(TUE, 0)])).toEqual({ miles: 3.1, long: false });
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
  return Array.from({ length: weeks }, (_, w) => {
    let miles = 0;
    let deload = false;
    for (let day = 0; day < 7; day++) {
      const today = key((w + 4) * 7 + day);
      deload = deloadStatus(liftDates, today).isDeloadWeek;
      const next = suggestedRun(entries, today, { runDays, liftDates, recordsFrom: '2026-03-02', deload });
      if (!next) continue;
      entries.push(run(today, next.miles));
      miles += next.miles;
    }
    return { miles, deload };
  });
}

it.each([[[2, 6]], [[2, 4, 6]]])('does not shrink for someone who follows it through deload weeks (run days %p)', (runDays) => {
  const weeks = follow(30, runDays);
  expect(weeks.some((w) => w.deload)).toBe(true);
  const normal = weeks.filter((w) => !w.deload).map((w) => w.miles);
  normal.slice(1).forEach((miles, i) => expect(miles).toBeGreaterThanOrEqual(normal[i] - 0.31));
  expect(normal.at(-1)!).toBeGreaterThan(normal[0]);
});

it('rounds the cap down, never up past 1.2 times', () => {
  expect(ask(TUE, { runDays: [2, 6] }, weeksOf(7, 2.06))).toEqual({ miles: 2.4, long: false });
});
