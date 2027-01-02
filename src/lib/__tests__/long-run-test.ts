import { hardRunBeforeDeadlifts, longRunBeforeDeadlifts } from '@/lib/weekly';
import { makeEntry } from './fixtures';

// 2026-11-10 is a Tuesday: the second of Mon/Tue/Fri, so Posterior.
const TODAY = '2026-11-10';
const DAYS = [1, 2, 5];
const run = (date: string, runDistanceMi: number | null) => makeEntry(date, { runDistanceMi });
const EARLIER = [run('2026-10-20', 3), run('2026-10-27', 3), run('2026-11-03', 3)];
const notice = (entries: ReturnType<typeof run>[], today = TODAY, days = DAYS) =>
  longRunBeforeDeadlifts(entries, today, days);

describe('a long run the day before Posterior', () => {
  it('gives yesterday beside the average of the runs in the 28 days before it', () => {
    expect(notice([...EARLIER, run('2026-11-09', 4)])).toEqual({ miles: 4, average: 3 });
  });

  it('wants more than 30% over, not 30%', () => {
    expect(notice([...EARLIER, run('2026-11-09', 3.9)])).toBeNull();
    expect(notice([...EARLIER, run('2026-11-09', 4)])).not.toBeNull();
  });

  it('counts the 28 days before yesterday and no further', () => {
    const edge = [run('2026-10-12', 3), ...EARLIER.slice(1), run('2026-11-09', 4)];
    expect(notice(edge)).not.toBeNull();
    const outside = [run('2026-10-11', 3), ...EARLIER.slice(2), run('2026-11-09', 4)];
    expect(notice(outside)).toBeNull();
  });

  it('needs two earlier runs with a distance, never counting an unmeasured one as zero', () => {
    expect(notice([...EARLIER.slice(1), run('2026-11-09', 6)])).toEqual({ miles: 6, average: 3 });
    expect(notice([...EARLIER.slice(2), run('2026-10-27', null), run('2026-11-09', 6)])).toBeNull();
  });

  it('averages however many runs there are, leaving a saved 0 out', () => {
    const entries = [...EARLIER, run('2026-10-13', 5), run('2026-10-21', 0), run('2026-11-09', 6)];
    expect(notice(entries)).toEqual({ miles: 6, average: 3.5 });
  });

  it('is about yesterday only', () => {
    expect(notice([...EARLIER, run('2026-11-08', 9)])).toBeNull();
    expect(notice([...EARLIER, run(TODAY, 9)])).toBeNull();
    expect(notice([...EARLIER, run('2026-11-09', null)])).toBeNull();
  });

  it('speaks only on a day Posterior is scheduled', () => {
    const entries = [...EARLIER, run('2026-11-09', 4)];
    // Full Body, then no training day at all.
    expect(notice(entries, TODAY, [2])).toBeNull();
    expect(notice(entries, TODAY, [1, 5])).toBeNull();
  });
});

describe('a run marked hard the day before Posterior', () => {
  const hard = (date: string, extra = {}) => makeEntry(date, { runEffort: 'Hard', ...extra });

  it('is read from yesterday, with or without a distance or earlier runs', () => {
    expect(hardRunBeforeDeadlifts([hard('2026-11-09')], TODAY, DAYS)).toBe(true);
  });

  it.each([
    ['an easy run', [makeEntry('2026-11-09', { runEffort: 'Easy' })]],
    ['an unmarked run', [run('2026-11-09', 3)]],
    ['a hard run two days ago', [hard('2026-11-08')]],
    ['a hard run today', [hard(TODAY)]],
  ])('is not %s', (_, entries) => {
    expect(hardRunBeforeDeadlifts(entries, TODAY, DAYS)).toBe(false);
  });

  it('says nothing on a day without Posterior', () => {
    expect(hardRunBeforeDeadlifts([hard('2026-11-08')], '2026-11-09', DAYS)).toBe(false);
  });
});
