import {
  allWeeklySummaries,
  bmi,
  formatLiftWeight,
  formatWeight,
  lbsLost,
  lbsToGoal,
  parseIntInput,
  numberProblem,
  parseDurationInput,
  parseNumberInput,
  rolling7DayAvg,
  roundMeasurement,
  toDateKey,
  toFiniteOrNull,
  weeklySummaryForDate,
  WORKOUT_TYPE_OPTIONS,
  workoutTypeForDate,
} from '@/lib/calculations';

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
    // Zero is a value, not an absence. The effort rating writes 0 for a set taken to
    // failure, and a parser that folded it into null would silently unrate that session.
    expect(parseIntInput('0')).toBe(0);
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
  it('names the scheduled program for a weekday', () => {
    expect(workoutTypeForDate('2026-08-03', [1, 3, 5])).toBe('Full Body'); // Monday
    expect(workoutTypeForDate('2026-08-05', [1, 3, 5])).toBe('Posterior'); // Wednesday
  });

  it('offers every program, run and extras included, plus the rest labels', () => {
    // Run sits with the scheduled programs rather than the extras, because it counts
    // toward the week the way a lift does and Mobility deliberately does not.
    expect(WORKOUT_TYPE_OPTIONS).toEqual([
      'Full Body',
      'Posterior',
      'Push/Pull',
      'Run',
      'Mobility',
      'Core',
      'Rest/Walk',
      'Golf/Rest',
    ]);
  });

  it('has no duplicate labels', () => {
    expect(new Set(WORKOUT_TYPE_OPTIONS).size).toBe(WORKOUT_TYPE_OPTIONS.length);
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

describe('roundMeasurement', () => {
  it('rounds to the one decimal every measurement is stored at', () => {
    expect(roundMeasurement(3.14)).toBe(3.1);
    expect(roundMeasurement(3.16)).toBe(3.2);
    expect(roundMeasurement(229.20000000000002)).toBe(229.2);
  });

  it('agrees with what parsing typed input stores, so a figure shown can be the figure saved', () => {
    for (const value of [0.04, 3.106856, 5.05, 12.25]) {
      expect(roundMeasurement(value)).toBe(parseNumberInput(String(value)));
    }
  });
});

describe('weeklySummaryForDate weigh-in counts', () => {
  // The suggestion engine will not read a week averaged from one stray weigh-in, so the summary
  // says how many weigh-ins each average stands on -- and for the week before it as well.
  const entries = [
    makeEntry(WEEK_A, { weight: 230 }),
    makeEntry('2026-07-21', { weight: 229 }),
    makeEntry('2026-07-22', { calories: 2000 }),
    makeEntry(WEEK_B, { weight: 228 }),
  ];

  it('counts days with a weight, not days logged', () => {
    const week = weeklySummaryForDate(entries, WEEK_A);
    expect(week.weighIns).toBe(2);
    expect(week.daysLogged).toBe(3);
  });

  it('counts the week before as well', () => {
    expect(weeklySummaryForDate(entries, WEEK_B).priorWeighIns).toBe(2);
    expect(weeklySummaryForDate(entries, WEEK_B).weighIns).toBe(1);
  });

  it('is zero, not null, for a week with no weights', () => {
    expect(weeklySummaryForDate(entries, WEEK_C)).toMatchObject({ weighIns: 0, priorWeighIns: 1 });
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

  describe('as of a given day', () => {
    it('runs from the first entry to the week containing that day, newest first', () => {
      // Exact, so a reversed or truncated list cannot pass.
      const weeks = allWeeklySummaries(spanningTwoWeeks, '2026-08-05');
      expect(weeks.map((w) => w.weekStart)).toEqual([WEEK_C, WEEK_B, WEEK_A]);
    });

    it('stops at the first week when that is where the day falls', () => {
      expect(allWeeklySummaries(spanningTwoWeeks, '2026-07-22').map((w) => w.weekStart)).toEqual([WEEK_A]);
    });

    it('is not bounded by the real clock, in either direction', () => {
      // A day long after today must still produce the weeks up to it, not stop at now.
      const weeks = allWeeklySummaries(spanningTwoWeeks, '2099-01-07');
      expect(weeks[0].weekStart).toBe('2099-01-05');
      expect(weeks[weeks.length - 1].weekStart).toBe(WEEK_A);
    });

    it('includes the week that begins on that very day', () => {
      // A Monday is the first day of its own week, not the last of the one before.
      expect(allWeeklySummaries(spanningTwoWeeks, WEEK_C)[0].weekStart).toBe(WEEK_C);
    });

    it('has no weeks before the first entry', () => {
      expect(allWeeklySummaries(spanningTwoWeeks, '2026-07-01')).toEqual([]);
    });
  });
});

describe('a comma as the decimal mark (item 45)', () => {
  it.each([['228,5', 228.5], [' 228,45 ', 228.5], [',5', 0.5]])('reads %j as %d', (text, value) => {
    expect(parseNumberInput(text)).toBe(value);
  });

  it('reads a run time of "28,5" minutes', () => {
    expect(parseDurationInput('28,5')).toBe(1710);
  });
});

describe('numberProblem (item 45)', () => {
  it.each([
    ['weight', 70, 600],
    ['startWeight', 70, 600],
    ['goalWeight', 70, 600],
    ['waistInches', 15, 80],
    ['heightInches', 36, 96],
    ['age', 13, 120],
  ] as const)('holds %s to %d..%d, ends included', (field, min, max) => {
    expect(numberProblem(field, String(min))).toBeNull();
    expect(numberProblem(field, String(max))).toBeNull();
    expect(numberProblem(field, String(min - 1))).toMatch(`between ${min} and ${max}`);
    expect(numberProblem(field, String(max + 1))).toMatch(`between ${min} and ${max}`);
  });

  it('lets a blank through, since blank is how a value is cleared', () => {
    expect(numberProblem('weight', '  ')).toBeNull();
  });

  it.each(['.', '22..8', '228.5.1', '-228', '228lb', '0x64'])('refuses %j as a weight rather than half-reading it', (text) => {
    expect(numberProblem('weight', text)).not.toBeNull();
  });

  it.each(['228.', '228,5'])('accepts %j as a weight', (text) => {
    expect(numberProblem('weight', text)).toBeNull();
  });

  it.each([
    ['weight', '1,500'],
    ['water', '1,500'],
    ['calories', '2,450'],
    ['calories', '1,5'],
    ['steps', '10,000'],
    ['runDuration', '1,500'],
  ] as const)('refuses the comma in %s %j', (field, text) => {
    expect(numberProblem(field, text)).toMatch('comma');
  });

  it.each([['water', '64,5'], ['sleepHours', '7,5'], ['runDistance', '3,1']] as const)(
    'accepts a decimal comma in %s %j',
    (field, text) => {
      expect(numberProblem(field, text)).toBeNull();
    }
  );
});
