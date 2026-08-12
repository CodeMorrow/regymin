import {
  nonNegotiables,
  calculateTargets,
  CALORIE_FLOOR,
  completedWeeks,
  DEFAULT_DEFICIT_CALORIES,
  lowEnergyDayCount,
  lowSleepQualityDayCount,
  proteinAdherencePct,
  suggestCalorieAdjustment,
  weightForTargets,
} from '@/lib/calculations';

import { makeEntry, makeWeek, WEEK_A, WEEK_B, WEEK_C } from './fixtures';

/** The blueprint's own worked example, so drift from the published plan fails the build. */
const BLUEPRINT = { weightLb: 230, heightInches: 74, age: 37, deficitCalories: 500 };

describe('calculateTargets', () => {
  it('reproduces the blueprint numbers', () => {
    const t = calculateTargets(BLUEPRINT)!;
    expect(t.bmr).toBe(2038); // blueprint: ~2,038
    expect(t.tdee).toBe(2955); // blueprint: ~2,955
    expect(t.proteinTarget).toBe(207); // blueprint: 207g
    // The blueprint prints 2,450, but 2955 - 500 = 2455, which rounds to 2460 at the
    // nearest 10. The 10-cal gap is the doc rounding down in prose; the formula is the
    // authority here, so this asserts the computed value rather than the printed one.
    expect(t.calorieTarget).toBe(2460);
    expect(t.fatTarget).toBe(77); // blueprint: 76g, off by one from the 10-cal difference
    expect(t.carbTarget).toBe(235); // blueprint: ~234g
    expect(t.isBelowFloor).toBe(false);
  });

  it('lowers both calories and protein as weight drops', () => {
    const heavy = calculateTargets(BLUEPRINT)!;
    const light = calculateTargets({ ...BLUEPRINT, weightLb: 210 })!;
    expect(light.calorieTarget).toBeLessThan(heavy.calorieTarget);
    expect(light.proteinTarget).toBeLessThan(heavy.proteinTarget);
  });

  it('keeps macro calories consistent with the calorie target', () => {
    const t = calculateTargets(BLUEPRINT)!;
    const fromMacros = t.proteinTarget * 4 + t.carbTarget * 4 + t.fatTarget * 9;
    // Within rounding of the individual gram targets.
    expect(Math.abs(fromMacros - t.calorieTarget)).toBeLessThanOrEqual(10);
  });

  it('returns null instead of a confident wrong number when an input is missing', () => {
    expect(calculateTargets({ ...BLUEPRINT, heightInches: null })).toBeNull();
    expect(calculateTargets({ ...BLUEPRINT, age: null })).toBeNull();
    expect(calculateTargets({ ...BLUEPRINT, weightLb: null })).toBeNull();
  });

  it('rejects nonsense inputs rather than producing a target from them', () => {
    expect(calculateTargets({ ...BLUEPRINT, weightLb: 0 })).toBeNull();
    expect(calculateTargets({ ...BLUEPRINT, heightInches: -5 })).toBeNull();
    expect(calculateTargets({ ...BLUEPRINT, age: 0 })).toBeNull();
  });

  it('falls back to the default deficit when none is set', () => {
    expect(calculateTargets({ ...BLUEPRINT, deficitCalories: null })!.calorieTarget).toBe(
      calculateTargets({ ...BLUEPRINT, deficitCalories: DEFAULT_DEFICIT_CALORIES })!.calorieTarget
    );
  });

  it('flags but does not clamp an aggressive deficit', () => {
    const t = calculateTargets({ ...BLUEPRINT, weightLb: 210, deficitCalories: 900 })!;
    expect(t.isBelowFloor).toBe(true);
    // Still reports the number actually requested -- the warning is the UI's job.
    expect(t.calorieTarget).toBeLessThan(CALORIE_FLOOR);
  });
});

describe('weightForTargets', () => {
  const sevenDays = [225, 226, 224, 227, 225, 223, 224].map((w, i) =>
    makeEntry(`2026-08-0${i + 3}`, { weight: w })
  );

  it('prefers the 7-day rolling average over the latest weigh-in', () => {
    // Guards the whole point of the app: a single noisy morning must not move targets.
    const result = weightForTargets(sevenDays, '2026-08-09', '2026-08-03', 230);
    expect(result).toBeCloseTo(224.857, 2);
    expect(result).not.toBe(224); // not simply the most recent number
  });

  it('falls back to the latest weigh-in before 7 days of history exist', () => {
    const sparse = [makeEntry('2026-08-08', { weight: 231.5 }), makeEntry('2026-08-09', { weight: 225 })];
    expect(weightForTargets(sparse, '2026-08-09', '2026-08-08', 230)).toBe(225);
  });

  it('ignores weigh-ins after the as-of date', () => {
    const entries = [makeEntry('2026-08-05', { weight: 228 }), makeEntry('2026-08-20', { weight: 200 })];
    expect(weightForTargets(entries, '2026-08-09', '2026-08-05', 230)).toBe(228);
  });

  it('falls back to starting weight, then null, when nothing is logged', () => {
    expect(weightForTargets([], '2026-08-09', null, 230)).toBe(230);
    expect(weightForTargets([], '2026-08-09', null, null)).toBeNull();
  });
});

describe('completedWeeks', () => {
  it('excludes the in-progress week', () => {
    // A partial week's average is built from however many days happen to be logged,
    // which reads as a swing that never happened. As of Mon Aug 10, the week starting
    // Aug 10 is the live one; the Aug 3 week (Aug 3-9) has finished and counts.
    const weeks = [makeWeek('2026-08-10', 0), makeWeek(WEEK_C, 0), makeWeek(WEEK_B, 0), makeWeek(WEEK_A, 0)];
    expect(completedWeeks(weeks, '2026-08-10').map((w) => w.weekStart)).toEqual([WEEK_C, WEEK_B, WEEK_A]);
  });

  it('does not treat a week as complete on its own final day', () => {
    expect(completedWeeks([makeWeek(WEEK_C, 0)], '2026-08-09')).toEqual([]);
  });

  it('treats a week as complete the day after it ends', () => {
    expect(completedWeeks([makeWeek(WEEK_C, 0)], '2026-08-10')).toHaveLength(1);
  });
});

describe('proteinAdherencePct', () => {
  it('is denominated by all 7 days, not by days logged', () => {
    // Otherwise logging only your two best days shows 100% adherence.
    const entries = [
      makeEntry(WEEK_C, { protein: 210 }),
      makeEntry('2026-08-04', { protein: 220 }),
    ];
    expect(proteinAdherencePct(entries, WEEK_C, 205)).toBe(29); // 2/7
  });

  it('counts a day exactly on target as a hit', () => {
    expect(proteinAdherencePct([makeEntry(WEEK_C, { protein: 205 })], WEEK_C, 205)).toBe(14);
  });

  it('does not count days under target', () => {
    expect(proteinAdherencePct([makeEntry(WEEK_C, { protein: 204 })], WEEK_C, 205)).toBe(0);
  });

  it('ignores days outside the week', () => {
    const entries = [makeEntry('2026-08-02', { protein: 300 }), makeEntry('2026-08-10', { protein: 300 })];
    expect(proteinAdherencePct(entries, WEEK_C, 205)).toBe(0);
  });

  it('returns null when there is no target to judge against', () => {
    expect(proteinAdherencePct([makeEntry(WEEK_C, { protein: 210 })], WEEK_C, null)).toBeNull();
    expect(proteinAdherencePct([makeEntry(WEEK_C, { protein: 210 })], WEEK_C, 0)).toBeNull();
  });
});

describe('lowEnergyDayCount', () => {
  it('counts only days rated below 3', () => {
    const entries = [
      makeEntry(WEEK_C, { energyRating: 1 }),
      makeEntry('2026-08-04', { energyRating: 2 }),
      makeEntry('2026-08-05', { energyRating: 3 }),
      makeEntry('2026-08-06', { energyRating: 5 }),
    ];
    expect(lowEnergyDayCount(entries, WEEK_C)).toBe(2);
  });

  it('does not treat an unrated day as a low day', () => {
    expect(lowEnergyDayCount([makeEntry(WEEK_C), makeEntry('2026-08-04')], WEEK_C)).toBe(0);
  });

  it('ignores days outside the week', () => {
    expect(lowEnergyDayCount([makeEntry('2026-08-02', { energyRating: 1 })], WEEK_C)).toBe(0);
  });
});

describe('lowSleepQualityDayCount', () => {
  it('counts only nights rated below 3', () => {
    const entries = [
      makeEntry(WEEK_C, { sleepQuality: 1 }),
      makeEntry('2026-08-04', { sleepQuality: 2 }),
      makeEntry('2026-08-05', { sleepQuality: 3 }),
      makeEntry('2026-08-06', { sleepQuality: 5 }),
    ];
    // 3 is the boundary and is NOT low -- it is the middle of the scale, not a bad night.
    expect(lowSleepQualityDayCount(entries, WEEK_C)).toBe(2);
  });

  it('does not treat an unrated night as a bad one', () => {
    // Skipping the rating is the common case; it must never manufacture a hold.
    expect(lowSleepQualityDayCount([makeEntry(WEEK_C), makeEntry('2026-08-04')], WEEK_C)).toBe(0);
  });

  it('does not infer a bad night from short sleep', () => {
    expect(lowSleepQualityDayCount([makeEntry(WEEK_C, { sleepHours: 4 })], WEEK_C)).toBe(0);
  });

  it('ignores nights outside the week', () => {
    expect(lowSleepQualityDayCount([makeEntry('2026-08-02', { sleepQuality: 1 })], WEEK_C)).toBe(0);
  });
});

describe('suggestCalorieAdjustment', () => {
  const FLAT = [makeWeek(WEEK_B, -0.2), makeWeek(WEEK_A, 0.3)];
  const FAST = [makeWeek(WEEK_B, -2.0), makeWeek(WEEK_A, -1.8)];
  const STEADY = [makeWeek(WEEK_B, -1.0), makeWeek(WEEK_A, -1.1)];
  const ctx = (adherencePct: number | null, lowEnergyDays = 0, lowSleepQualityDays = 0) => ({
    adherencePct,
    lowEnergyDays,
    lowSleepQualityDays,
  });

  it('needs two weeks of change before saying anything', () => {
    expect(suggestCalorieAdjustment([makeWeek(WEEK_B, -0.2)], ctx(90)).kind).toBe('insufficient-data');
    expect(suggestCalorieAdjustment([], ctx(90)).kind).toBe('insufficient-data');
  });

  it('ignores weeks with no prior-week comparison', () => {
    expect(suggestCalorieAdjustment([makeWeek(WEEK_B, -0.2), makeWeek(WEEK_A, null)], ctx(90)).kind).toBe(
      'insufficient-data'
    );
  });

  it('suggests a cut when flat for two weeks with solid adherence', () => {
    const s = suggestCalorieAdjustment(FLAT, ctx(90));
    expect(s.kind).toBe('cut');
    expect(s.deltaRange).toEqual([-150, -100]);
  });

  it('holds instead of cutting when adherence was below 5 of 7 days', () => {
    // 4/7 = 57%. The stall is an adherence problem; cutting would be treating the wrong cause.
    const s = suggestCalorieAdjustment(FLAT, ctx(57));
    expect(s.kind).toBe('hold');
    expect(s.deltaRange).toBeNull();
    expect(s.rationale).toMatch(/fewer than 5 of 7/);
  });

  it('accepts exactly 5 of 7 days as solid', () => {
    expect(suggestCalorieAdjustment(FLAT, ctx(71)).kind).toBe('cut');
  });

  it('still cuts when adherence is unknown', () => {
    expect(suggestCalorieAdjustment(FLAT, ctx(null)).kind).toBe('cut');
  });

  it('adds calories back when losing faster than 1.5 lb/week', () => {
    const s = suggestCalorieAdjustment(FAST, ctx(95));
    expect(s.kind).toBe('add');
    expect(s.deltaRange).toEqual([100, 150]);
  });

  it('treats exactly 1.5 lb/week as too fast', () => {
    expect(suggestCalorieAdjustment([makeWeek(WEEK_B, -1.5), makeWeek(WEEK_A, -1.5)], ctx(95)).kind).toBe('add');
  });

  it('holds when losing at a healthy pace', () => {
    const s = suggestCalorieAdjustment(STEADY, ctx(95));
    expect(s.kind).toBe('hold');
    expect(s.deltaRange).toBeNull();
  });

  describe('waist gate', () => {
    // The reason waist is tracked at all: at a high protein intake while lifting, a flat
    // scale with a shrinking waist is recomposition, not a stall. Without this the app
    // would tell you to eat less precisely when the plan is working.
    const FLAT_WAIST_SHRINKING = [makeWeek(WEEK_B, -0.2, -0.5), makeWeek(WEEK_A, 0.3, -0.25)];

    it('holds instead of cutting when weight is flat but the waist is shrinking', () => {
      const s = suggestCalorieAdjustment(FLAT_WAIST_SHRINKING, ctx(100));
      expect(s.kind).toBe('hold');
      expect(s.deltaRange).toBeNull();
      expect(s.rationale).toMatch(/waist/i);
    });

    it('still cuts when the waist is flat too', () => {
      // A real stall: neither number is moving.
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, -0.2, 0), makeWeek(WEEK_A, 0.3, 0)], ctx(100)).kind).toBe(
        'cut'
      );
    });

    it('still cuts when no waist was measured', () => {
      // Waist is optional. Not measuring must not silently disable the cut rule, or
      // skipping the tape measure would quietly change the advice.
      expect(suggestCalorieAdjustment(FLAT, ctx(100)).kind).toBe('cut');
    });

    it('still cuts when the waist grew', () => {
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, -0.2, 0.5), makeWeek(WEEK_A, 0.3, null)], ctx(100)).kind).toBe(
        'cut'
      );
    });

    it('ignores a change too small to distinguish from tape noise', () => {
      // A quarter inch is about the best a tape measure resolves on a soft edge. Anything
      // under that is not evidence of anything.
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, -0.2, -0.1), makeWeek(WEEK_A, 0.3, null)], ctx(100)).kind).toBe(
        'cut'
      );
    });

    it('accepts exactly a quarter inch as real', () => {
      expect(
        suggestCalorieAdjustment([makeWeek(WEEK_B, -0.2, -0.25), makeWeek(WEEK_A, 0.3, null)], ctx(100)).kind
      ).toBe('hold');
    });

    it('reads the waist of the week under review, not an older one', () => {
      // recent[0] is the week being reviewed. A shrinking waist two weeks ago says nothing
      // about the stall being examined now.
      const s = suggestCalorieAdjustment([makeWeek(WEEK_B, -0.2, null), makeWeek(WEEK_A, 0.3, -0.75)], ctx(100));
      expect(s.kind).toBe('cut');
    });

    it('does not fire when weight is not flat', () => {
      // Losing at a healthy pace is already the right answer; waist changes nothing.
      const s = suggestCalorieAdjustment([makeWeek(WEEK_B, -1.0, -0.5), makeWeek(WEEK_A, -1.1, -0.5)], ctx(95));
      expect(s.kind).toBe('hold');
      expect(s.rationale).toMatch(/right where it should be/);
    });

    it('never blocks adding calories back when losing too fast', () => {
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, -2.0, -0.5), makeWeek(WEEK_A, -1.8, -0.5)], ctx(95)).kind).toBe(
        'add'
      );
    });

    it('yields to the low-energy gate, which is more actionable', () => {
      // Both say hold, so the only question is which explanation you get. Wrecked sleep is
      // the thing you can act on tonight.
      const s = suggestCalorieAdjustment(FLAT_WAIST_SHRINKING, ctx(100, 3));
      expect(s.rationale).toMatch(/sleep and stress/);
    });

    it('takes precedence over the adherence gate', () => {
      // Adherence is a process metric; a shrinking waist is the outcome it exists to
      // produce. Evidence of the result outranks evidence of the effort.
      const s = suggestCalorieAdjustment(FLAT_WAIST_SHRINKING, ctx(57));
      expect(s.rationale).toMatch(/waist/i);
    });
  });

  describe('poor-sleep gate', () => {
    // The plan's remedy for a stall alongside low energy is "look at sleep and stress
    // first". A direct sleep rating is better evidence of that than inferring it from
    // energy, so it blocks a cut on the same terms.
    it('blocks a cut after 3 badly-slept nights even with perfect adherence', () => {
      const s = suggestCalorieAdjustment(FLAT, ctx(100, 0, 3));
      expect(s.kind).toBe('hold');
      expect(s.deltaRange).toBeNull();
      expect(s.rationale).toMatch(/slept badly on 3 nights/);
    });

    it('does not trigger on 2 bad nights', () => {
      expect(suggestCalorieAdjustment(FLAT, ctx(100, 0, 2)).kind).toBe('cut');
    });

    it('names both causes when energy and sleep are each bad', () => {
      const s = suggestCalorieAdjustment(FLAT, ctx(100, 3, 3));
      expect(s.rationale).toMatch(/energy was low on 3 days/i);
      expect(s.rationale).toMatch(/slept badly on 3 nights/);
    });

    it('names only the cause that actually fired', () => {
      const s = suggestCalorieAdjustment(FLAT, ctx(100, 3, 0));
      expect(s.rationale).not.toMatch(/slept badly/);
    });

    it('never blocks adding calories back when losing too fast', () => {
      // Losing too fast on broken sleep is exactly when eating more is right.
      expect(suggestCalorieAdjustment(FAST, ctx(100, 0, 5)).kind).toBe('add');
    });

    it('outranks a shrinking waist, which is only the other kind of hold', () => {
      const s = suggestCalorieAdjustment([makeWeek(WEEK_B, -0.2, -0.5), makeWeek(WEEK_A, 0.3, -0.25)], ctx(100, 0, 3));
      expect(s.rationale).toMatch(/sleep and stress/);
    });
  });

  describe('low-energy gate', () => {
    it('blocks a cut after 3 low-energy days even with perfect adherence', () => {
      // Cutting into a sleep problem makes it worse; this is the rule that protects
      // someone running on broken sleep from being told to eat less.
      const s = suggestCalorieAdjustment(FLAT, ctx(100, 3));
      expect(s.kind).toBe('hold');
      expect(s.deltaRange).toBeNull();
      expect(s.rationale).toMatch(/sleep and stress/);
    });

    it('does not trigger on 2 low-energy days', () => {
      expect(suggestCalorieAdjustment(FLAT, ctx(100, 2)).kind).toBe('cut');
    });

    it('never blocks adding calories back when losing too fast', () => {
      // Losing too fast AND wiped out is exactly when eating more is the right answer.
      expect(suggestCalorieAdjustment(FAST, ctx(100, 5)).kind).toBe('add');
    });
  });

  it('always explains itself', () => {
    for (const s of [
      suggestCalorieAdjustment(FLAT, ctx(90)),
      suggestCalorieAdjustment(FAST, ctx(90)),
      suggestCalorieAdjustment(STEADY, ctx(90)),
      suggestCalorieAdjustment(FLAT, ctx(100, 3)),
      suggestCalorieAdjustment([], ctx(90)),
    ]) {
      expect(s.headline.length).toBeGreaterThan(0);
      expect(s.rationale.length).toBeGreaterThan(0);
    }
  });

  it('only ever attaches a delta to an actionable suggestion', () => {
    expect(suggestCalorieAdjustment(STEADY, ctx(90)).deltaRange).toBeNull();
    expect(suggestCalorieAdjustment([], ctx(90)).deltaRange).toBeNull();
    expect(suggestCalorieAdjustment(FLAT, ctx(90)).deltaRange).not.toBeNull();
  });
});

describe('nonNegotiables', () => {
  const TARGETS = { calorieTarget: 2450, proteinTarget: 205 } as const;
  const day = (offset: number, over: Parameters<typeof makeEntry>[1]) => {
    const d = new Date(`${WEEK_C}T00:00:00`);
    d.setDate(d.getDate() + offset);
    return makeEntry(d.toISOString().slice(0, 10), over);
  };
  /** `n` days of the week hitting protein and staying under calories. */
  const compliantDays = (n: number) =>
    Array.from({ length: n }, (_, i) => day(i, { protein: 210, calories: 2400 }));

  it('reports exactly three, in a stable order', () => {
    const items = nonNegotiables([], WEEK_C, TARGETS, []);
    expect(items.map((i) => i.label)).toEqual(['Protein', 'Calories', 'Training']);
  });

  it('counts protein met at 5 of 7 days', () => {
    const items = nonNegotiables(compliantDays(5), WEEK_C, TARGETS, []);
    expect(items[0].met).toBe(true);
  });

  it('counts protein missed at 4 of 7 days', () => {
    expect(nonNegotiables(compliantDays(4), WEEK_C, TARGETS, [])[0].met).toBe(false);
  });

  it('counts a day exactly on the calorie target as compliant', () => {
    // "Under target" has to include hitting it, or a perfect day reads as a miss.
    const days = Array.from({ length: 5 }, (_, i) => day(i, { calories: 2450 }));
    expect(nonNegotiables(days, WEEK_C, TARGETS, [])[1].met).toBe(true);
  });

  it('does not count a day over the calorie target', () => {
    const days = Array.from({ length: 5 }, (_, i) => day(i, { calories: 2451 }));
    expect(nonNegotiables(days, WEEK_C, TARGETS, [])[1].met).toBe(false);
  });

  it('does not count an unlogged day as compliant', () => {
    // Denominated by all 7 days, like protein adherence: a day with nothing logged is not
    // a day you demonstrably hit anything.
    expect(nonNegotiables(compliantDays(7).slice(0, 4), WEEK_C, TARGETS, [])[1].met).toBe(false);
  });

  it('counts training from logged lift dates', () => {
    const liftDates = ['2026-08-03', '2026-08-04', '2026-08-06', '2026-08-07'];
    expect(nonNegotiables([], WEEK_C, TARGETS, liftDates)[2].met).toBe(true);
  });

  it('counts training as missed when a session is skipped', () => {
    expect(nonNegotiables([], WEEK_C, TARGETS, ['2026-08-03', '2026-08-04'])[2].met).toBe(false);
  });

  it('cannot score protein or calories without targets', () => {
    // Unscoreable is not the same as failed -- a missing height/age should not read as
    // three broken promises.
    const items = nonNegotiables(compliantDays(7), WEEK_C, null, []);
    expect(items[0].met).toBeNull();
    expect(items[1].met).toBeNull();
    // Training needs no target, so it still scores.
    expect(items[2].met).toBe(false);
  });

  it('ignores days outside the week', () => {
    const outside = [makeEntry('2026-07-30', { protein: 210, calories: 2400 })];
    expect(nonNegotiables(outside, WEEK_C, TARGETS, [])[0].met).toBe(false);
  });
});
