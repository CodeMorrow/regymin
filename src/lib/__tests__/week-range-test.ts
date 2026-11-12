import { suggestCalorieAdjustment } from '@/lib/suggestion';
import { calorieAdherencePct, entriesInWeek, weekEndOf } from '@/lib/weekly';
import { makeEntry, makeWeek } from './fixtures';

describe('weekEndOf', () => {
  it('is the Sunday six days after a Monday', () => {
    expect(weekEndOf('2026-11-09')).toBe('2026-11-15');
  });

  it('crosses a month and a year', () => {
    expect(weekEndOf('2026-10-26')).toBe('2026-11-01');
    expect(weekEndOf('2026-12-28')).toBe('2027-01-03');
  });

  it('counts the leap day', () => {
    expect(weekEndOf('2028-02-28')).toBe('2028-03-05');
  });
});

describe('entriesInWeek', () => {
  const entry = (date: string) => ({ date, tag: `on ${date}` });
  const all = ['2026-11-08', '2026-11-09', '2026-11-12', '2026-11-15', '2026-11-16'].map(entry);

  it('keeps the first and last day of the week and drops the days either side', () => {
    expect(entriesInWeek(all, '2026-11-09').map((e) => e.date)).toEqual(['2026-11-09', '2026-11-12', '2026-11-15']);
  });

  it('hands back the same entries, in order, with everything else on them', () => {
    const [first] = entriesInWeek(all, '2026-11-09');
    expect(first).toBe(all[1]);
    expect(first.tag).toBe('on 2026-11-09');
  });

  it('is empty when nothing falls in the week', () => {
    expect(entriesInWeek(all, '2026-11-23')).toEqual([]);
    expect(entriesInWeek([], '2026-11-09')).toEqual([]);
  });
});

// Call sites of the helpers that no other test pins: dropping the week filter from
// calorieAdherencePct, or the capital letter on the hold rationale, passed the whole suite.
describe('calorieAdherencePct only counts the week it was asked about', () => {
  it('ignores days on either side of the week', () => {
    const entries = ['2026-11-08', '2026-11-09', '2026-11-15', '2026-11-16'].map((d) => makeEntry(d, { calories: 1900 }));
    // Two of the seven days, not four.
    expect(calorieAdherencePct(entries, '2026-11-09', 2000)).toBe(29);
  });
});

describe('the sleep-and-stress hold', () => {
  it('starts its rationale with a capital letter', () => {
    const weeks = [makeWeek('2026-11-09', -0.2), makeWeek('2026-11-02', -0.3)];
    const s = suggestCalorieAdjustment(weeks, { adherencePct: 100, lowEnergyDays: 3, lowSleepQualityDays: 0 });
    expect(s.rationale).toMatch(/^Energy was low on 3 days this week\./);
  });
});
