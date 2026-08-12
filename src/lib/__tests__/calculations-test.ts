import {
  allWeeklySummaries,
  bmi,
  formatLiftWeight,
  formatWeight,
  getWorkoutTypeForDate,
  lbsLost,
  lbsToGoal,
  parseIntInput,
  parseNumberInput,
  rolling7DayAvg,
  toDateKey,
  toFiniteOrNull,
  weeklySummaryForDate,
  WORKOUT_TYPE_OPTIONS,
} from '@/lib/calculations';

import { liftDayForDate } from '@/constants/exercises';

import { makeEntry, WEEK_A, WEEK_B, WEEK_C } from './fixtures';

describe('input parsing', () => {
  it('rejects NaN and Infinity', () => {
    expect(toFiniteOrNull(NaN)).toBeNull();
    expect(toFiniteOrNull(Infinity)).toBeNull();
    expect(toFiniteOrNull(-Infinity)).toBeNull();
    expect(toFiniteOrNull(0)).toBe(0);
  });

  it('treats empty and partial input as "not entered" rather than zero', () => {
    // These are real intermediate states while typing a decimal; parsing them as 0
    // would silently write a 0 lb weigh-in.
    for (const input of ['', '   ', '.', '-', 'abc']) {
      expect(parseNumberInput(input)).toBeNull();
      expect(parseIntInput(input)).toBeNull();
    }
  });

  it('parses valid numbers', () => {
    expect(parseNumberInput('228.4')).toBe(228.4);
    expect(parseIntInput('2450')).toBe(2450);
    expect(parseIntInput('2450.9')).toBe(2450);
  });

  it('rounds to one decimal so float artifacts never reach the database', () => {
    // 228.8 + 0.4 is 229.20000000000002 in IEEE-754. Anything that arrives already
    // carrying that tail gets cleaned at the boundary rather than stored.
    expect(parseNumberInput('229.20000000000002')).toBe(229.2);
    expect(parseNumberInput('228.44')).toBe(228.4);
    expect(parseNumberInput('228.45')).toBe(228.5);
    expect(parseNumberInput('74.25')).toBe(74.3);
  });

  it('leaves whole numbers whole', () => {
    expect(parseNumberInput('230')).toBe(230);
    expect(parseNumberInput('230.0')).toBe(230);
  });
});

describe('formatWeight', () => {
  it('always renders one decimal', () => {
    expect(formatWeight(229.20000000000002)).toBe('229.2');
    expect(formatWeight(230)).toBe('230.0');
    expect(formatWeight(228.44)).toBe('228.4');
  });

  it('does not round away a meaningful tenth', () => {
    // The suggestion engine calls a week flat within 0.5 lb, so tenths carry signal --
    // rounding display to whole pounds would hide changes the engine acts on.
    expect(formatWeight(228.5)).toBe('228.5');
    expect(formatWeight(229.4)).toBe('229.4');
  });
});

describe('formatLiftWeight', () => {
  it('drops a meaningless trailing .0', () => {
    // Barbell loads are whole numbers in practice; "245.0 lb" is not how anyone writes
    // down a set, and the extra digit is noise on a screen read between sets.
    expect(formatLiftWeight(245)).toBe('245');
    expect(formatLiftWeight(45)).toBe('45');
  });

  it('keeps a real half plate', () => {
    // Microplates and 2.5 lb jumps are the whole point of the progression scheme.
    expect(formatLiftWeight(137.5)).toBe('137.5');
    expect(formatLiftWeight(2.5)).toBe('2.5');
  });

  it('leaves body weight formatting alone', () => {
    // Body weight keeps its tenth: the trend is read at that resolution.
    expect(formatWeight(230)).toBe('230.0');
  });
});

describe('rolling7DayAvg', () => {
  const week = [225, 226, 224, 227, 225, 223, 224].map((w, i) =>
    makeEntry(toDateKey(new Date(2026, 7, 3 + i)), { weight: w })
  );

  it('returns null until 7 calendar days have passed since the first entry', () => {
    // A 2-day "average" is noise presented as a trend, so it is withheld entirely.
    expect(rolling7DayAvg(week, '2026-08-04', '2026-08-03')).toBeNull();
    expect(rolling7DayAvg(week, '2026-08-08', '2026-08-03')).toBeNull();
  });

  it('returns the average once the window is satisfied', () => {
    const avg = rolling7DayAvg(week, '2026-08-09', '2026-08-03');
    expect(avg).toBeCloseTo((225 + 226 + 224 + 227 + 225 + 223 + 224) / 7, 5);
  });

  it('skips missing days instead of interpolating them', () => {
    const sparse = [
      makeEntry('2026-08-03', { weight: 230 }),
      makeEntry('2026-08-06', { weight: null }),
      makeEntry('2026-08-09', { weight: 220 }),
    ];
    // Averages the two real weigh-ins only; the null day contributes nothing.
    expect(rolling7DayAvg(sparse, '2026-08-09', '2026-08-03')).toBe(225);
  });

  it('ignores entries outside the trailing window', () => {
    const entries = [
      makeEntry('2026-08-01', { weight: 300 }), // outside the 7-day window
      makeEntry('2026-08-09', { weight: 220 }),
    ];
    expect(rolling7DayAvg(entries, '2026-08-09', '2026-08-01')).toBe(220);
  });

  it('returns null when nothing has ever been logged', () => {
    expect(rolling7DayAvg([], '2026-08-09', null)).toBeNull();
  });
});

describe('weight-to-goal math', () => {
  it('computes BMI', () => {
    expect(bmi(230, 74)).toBeCloseTo((230 / (74 * 74)) * 703, 5);
  });

  it('guards against missing or zero inputs', () => {
    expect(bmi(0, 74)).toBeNull();
    expect(bmi(230, 0)).toBeNull();
  });

  it('computes remaining and lost pounds', () => {
    expect(lbsToGoal(225, 210)).toBe(15);
    expect(lbsLost(225, 230)).toBe(5);
  });

  it('returns null rather than guessing when a reference weight is unset', () => {
    expect(lbsToGoal(225, null)).toBeNull();
    expect(lbsLost(null, 230)).toBeNull();
  });

  it('reports negative progress honestly when weight went up', () => {
    expect(lbsLost(232, 230)).toBe(-2);
  });
});

describe('workout cycle', () => {
  it('maps weekdays to the split', () => {
    expect(getWorkoutTypeForDate('2026-08-03')).toBe('Upper 1'); // Monday
    expect(getWorkoutTypeForDate('2026-08-04')).toBe('Lower 1'); // Tuesday
    expect(getWorkoutTypeForDate('2026-08-09')).toBe('Golf/Rest'); // Sunday
  });

  it('lists options in Mon-Sun order, not JS numeric-key order', () => {
    // Regression guard: WORKOUT_CYCLE is keyed by integer-like strings, so deriving this
    // list via Object.values would reorder it ascending (0,1,2...) and put Sunday first.
    expect(WORKOUT_TYPE_OPTIONS[0]).toBe('Upper 1');
    expect(WORKOUT_TYPE_OPTIONS[WORKOUT_TYPE_OPTIONS.length - 1]).toBe('Golf/Rest');
  });

  it('de-duplicates repeated labels', () => {
    expect(WORKOUT_TYPE_OPTIONS.filter((o) => o === 'Rest/Walk')).toHaveLength(1);
  });
});

describe('liftDayForDate', () => {
  it('maps each training weekday to its split day', () => {
    expect(liftDayForDate('2026-08-03')).toBe('Upper 1'); // Monday
    expect(liftDayForDate('2026-08-04')).toBe('Lower 1'); // Tuesday
    expect(liftDayForDate('2026-08-06')).toBe('Upper 2'); // Thursday
    expect(liftDayForDate('2026-08-07')).toBe('Lower 2'); // Friday
  });

  it('returns null on rest days rather than inventing a session', () => {
    // Wednesday, Saturday and Sunday are rest/walk/golf in the split. Snapping the
    // picker to some arbitrary day would invite logging under the wrong one.
    expect(liftDayForDate('2026-08-05')).toBeNull();
    expect(liftDayForDate('2026-08-08')).toBeNull();
    expect(liftDayForDate('2026-08-09')).toBeNull();
  });
});

describe('weeklySummaryForDate', () => {
  it('averages only the days that were actually logged', () => {
    const entries = [
      makeEntry(WEEK_C, { weight: 230, calories: 2400, energyRating: 4 }),
      makeEntry('2026-08-04', { weight: 228, calories: null, energyRating: 2 }),
      makeEntry('2026-08-05', { weight: null, calories: 2600, energyRating: null }),
    ];
    const s = weeklySummaryForDate(entries, WEEK_C);

    expect(s.weekStart).toBe(WEEK_C);
    expect(s.avgWeight).toBe(229);
    expect(s.avgCalories).toBe(2500);
    expect(s.avgEnergy).toBe(3); // (4 + 2) / 2 -- the unrated day is skipped, not zero
  });

  it('reports null averages when a metric was never logged', () => {
    const s = weeklySummaryForDate([makeEntry(WEEK_C, { weight: 230 })], WEEK_C);
    expect(s.avgEnergy).toBeNull();
    expect(s.avgSleepHours).toBeNull();
  });

  it('computes change against the prior week', () => {
    const entries = [makeEntry(WEEK_B, { weight: 230 }), makeEntry(WEEK_C, { weight: 228 })];
    expect(weeklySummaryForDate(entries, WEEK_C).changeFromPriorWeek).toBe(-2);
  });

  it('has no change to report when the prior week is empty', () => {
    expect(weeklySummaryForDate([makeEntry(WEEK_C, { weight: 228 })], WEEK_C).changeFromPriorWeek).toBeNull();
  });

  it('averages the sleep-quality ratings given that week', () => {
    const entries = [
      makeEntry(WEEK_C, { sleepQuality: 4 }),
      makeEntry('2026-08-05', { sleepQuality: 2 }),
      makeEntry('2026-08-06', { sleepQuality: null }),
    ];
    // The unrated night is skipped, not counted as zero.
    expect(weeklySummaryForDate(entries, WEEK_C).avgSleepQuality).toBe(3);
  });

  it('has no sleep quality when no night was rated', () => {
    const entries = [makeEntry(WEEK_C, { sleepHours: 7.5 })];
    // Hours slept is not a rating -- logging one must not imply the other.
    expect(weeklySummaryForDate(entries, WEEK_C).avgSleepQuality).toBeNull();
  });

  it('averages the waist measurements taken that week', () => {
    const entries = [
      makeEntry(WEEK_C, { waistInches: 39 }),
      makeEntry('2026-08-05', { waistInches: 38.5 }),
      makeEntry('2026-08-06', { waistInches: null }),
    ];
    expect(weeklySummaryForDate(entries, WEEK_C).avgWaist).toBe(38.75);
  });

  it('reports a single weekly measurement as the waist for that week', () => {
    // Waist is measured weekly, not daily, so one value is the normal case -- an average
    // of one must be that value rather than null.
    const entries = [makeEntry(WEEK_C, { waistInches: 38.5 })];
    expect(weeklySummaryForDate(entries, WEEK_C).avgWaist).toBe(38.5);
  });

  it('has no waist when none was measured', () => {
    expect(weeklySummaryForDate([makeEntry(WEEK_C, { weight: 230 })], WEEK_C).avgWaist).toBeNull();
  });

  it('computes waist change against the prior week', () => {
    const entries = [makeEntry(WEEK_B, { waistInches: 39 }), makeEntry(WEEK_C, { waistInches: 38.5 })];
    expect(weeklySummaryForDate(entries, WEEK_C).waistChangeFromPriorWeek).toBe(-0.5);
  });

  it('has no waist change when only one of the two weeks was measured', () => {
    // Skipping a week is normal and must not read as a change of zero.
    const entries = [makeEntry(WEEK_C, { waistInches: 38.5 })];
    expect(weeklySummaryForDate(entries, WEEK_C).waistChangeFromPriorWeek).toBeNull();
  });

  it('anchors to Monday regardless of which day in the week is passed', () => {
    const entries = [makeEntry('2026-08-06', { weight: 225 })];
    // Thursday and Sunday both resolve to the same Monday-start week.
    expect(weeklySummaryForDate(entries, '2026-08-06').weekStart).toBe(WEEK_C);
    expect(weeklySummaryForDate(entries, '2026-08-09').weekStart).toBe(WEEK_C);
  });
});

describe('allWeeklySummaries', () => {
  const spanningTwoWeeks = [makeEntry(WEEK_A, { weight: 230 }), makeEntry(WEEK_C, { weight: 226 })];

  it('returns most recent first', () => {
    const weeks = allWeeklySummaries(spanningTwoWeeks);
    expect(weeks.length).toBeGreaterThanOrEqual(2);
    expect(weeks[0].weekStart > weeks[weeks.length - 1].weekStart).toBe(true);
  });

  it('is empty when nothing is logged', () => {
    expect(allWeeklySummaries([])).toEqual([]);
  });

  it('includes gap weeks so the timeline has no holes', () => {
    // Two logged weeks two weeks apart -> the untouched week between them still appears.
    expect(allWeeklySummaries(spanningTwoWeeks).map((w) => w.weekStart)).toContain(WEEK_B);
  });
});
