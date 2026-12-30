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
  toDateKey,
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

  describe('at the calorie floor', () => {
    // The Settings screen warns when the target is under CALORIE_FLOOR. A weekly review that then
    // suggests 100-150 fewer calories from a target already near it would be asking for the result
    // the plan avoids, so it holds instead of cutting. Adding calories is protective and never held.
    const at = (calorieTarget: number | null | undefined, weeks = FLAT) =>
      suggestCalorieAdjustment(weeks, { ...ctx(90), calorieTarget });

    it('still suggests the cut while the largest one would stay at or above the floor', () => {
      expect(at(CALORIE_FLOOR + 150).kind).toBe('cut');
      expect(at(CALORIE_FLOOR + 400).kind).toBe('cut');
    });

    it('holds when the largest suggested cut would take the target under the floor', () => {
      for (const target of [CALORIE_FLOOR + 140, CALORIE_FLOOR + 100, CALORIE_FLOOR, CALORIE_FLOOR - 300]) {
        const s = at(target);
        expect(s.kind).toBe('hold');
        expect(s.deltaRange).toBeNull();
      }
    });

    it('says why, with the target and the floor, and what to do instead of eating less', () => {
      const s = at(2250);
      expect(s.headline).toMatch(/floor/i);
      expect(s.rationale).toContain('2250');
      expect(s.rationale).toContain(String(CALORIE_FLOOR));
      expect(s.rationale).not.toMatch(/cut calories|reduce your calories/i);
    });

    it('only claims what is true of the target it is talking about', () => {
      // 2340: a 100 cut lands at 2240, above the floor; only the larger end of the range breaches it.
      const near = at(2340);
      expect(near.headline).toMatch(/near your calorie floor/i);
      expect(near.rationale).toMatch(/up to 150 cal/);
      expect(near.rationale).not.toMatch(/100-150/);
      expect(near.rationale).not.toMatch(/already under/i);

      // Exactly on the floor is not under it.
      expect(at(CALORIE_FLOOR).headline).toMatch(/near your calorie floor/i);

      // 2050: already under the floor, which is what the Settings warning says too.
      const under = at(2050);
      expect(under.headline).toMatch(/under your calorie floor/i);
      expect(under.rationale).toMatch(/already under the 2200 cal floor/);
      expect(under.rationale).not.toMatch(/up to 150/);
    });

    it('does not say the scale is staying put when it is rising', () => {
      const rising = at(2250, [makeWeek(WEEK_B, 0.6), makeWeek(WEEK_A, 0.7)]);
      expect(rising.rationale).toMatch(/keeps rising/);
      expect(rising.rationale).not.toMatch(/stays put/);
      expect(at(2250).rationale).toMatch(/stays put/);
    });

    it('says the review will keep holding, and that the deficit is yours to change', () => {
      expect(at(2250).rationale).toMatch(/keep holding/i);
      expect(at(2250).rationale).toMatch(/Settings/);
    });

    it('does not promise a cut later when the floor means there will not be one', () => {
      // Low adherence at the floor: the adherence advice stands, but "before cutting calories further"
      // would promise a cut the next review will hold anyway.
      const s = suggestCalorieAdjustment(FLAT, { ...ctx(57), calorieTarget: 2250 });
      expect(s.rationale).toMatch(/fewer than 5 of 7/);
      expect(s.rationale).not.toMatch(/before cutting/);
      expect(suggestCalorieAdjustment(FLAT, { ...ctx(57), calorieTarget: 2600 }).rationale).toMatch(/before cutting/);
    });

    it('still speaks of cutting when the largest cut would land exactly on the floor', () => {
      const s = suggestCalorieAdjustment(FLAT, { ...ctx(57), calorieTarget: CALORIE_FLOOR + 150 });
      expect(s.rationale).toMatch(/before cutting/);
    });

    it('holds a rising scale at the floor too, in its own words', () => {
      const rising = [makeWeek(WEEK_B, 0.6), makeWeek(WEEK_A, 0.7)];
      const s = at(2250, rising);
      expect(s.kind).toBe('hold');
      expect(s.headline).toMatch(/floor/i);
    });

    it('does nothing when the target is not known', () => {
      expect(at(null).kind).toBe('cut');
      expect(at(undefined).kind).toBe('cut');
    });

    it('never holds back adding calories, however low the target', () => {
      expect(at(1800, FAST).kind).toBe('add');
    });

    it('leaves the other holds with their own reasons', () => {
      // Poor adherence at a low target: the thing to fix first is still adherence, in its words.
      const s = suggestCalorieAdjustment(FLAT, { ...ctx(57), calorieTarget: 2250 });
      expect(s.rationale).toMatch(/fewer than 5 of 7/);
    });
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

  it('holds and asks for height and age when adherence is unknown, rather than claim it was solid', () => {
    // No height or age means no protein target (so no adherence) and no calorie target (so no floor check).
    // A cut "with solid adherence" from there is two claims the app cannot make.
    const s = suggestCalorieAdjustment(FLAT, ctx(null));
    expect(s.kind).toBe('hold');
    expect(s.deltaRange).toBeNull();
    expect(s.headline).toBe('Hold — add your height and age');
    expect(s.rationale).toMatch(/^Weight is flat/);
    expect(s.rationale).not.toMatch(/solid/);
  });

  it('holds the same way when the weight is rising and adherence is unknown', () => {
    const s = suggestCalorieAdjustment([makeWeek(WEEK_B, 0.6), makeWeek(WEEK_A, 0.8)], ctx(null));
    expect(s.headline).toBe('Hold — add your height and age');
    expect(s.rationale).toMatch(/^Weight is up 0\.7 lb\/week/);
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

  describe('weight going the wrong way while cutting', () => {
    // The scale is the outcome the cut exists to produce. A fortnight of weight going UP must
    // never be described as the plan working, however the other gates then resolve.
    const RISING = [makeWeek(WEEK_B, 1.0), makeWeek(WEEK_A, 1.0)];

    it('does not call rising weight on track', () => {
      const s = suggestCalorieAdjustment(RISING, ctx(95));
      expect(s.headline).not.toBe('Stay the course');
      expect(s.rationale).not.toMatch(/right where it should be/);
    });

    it('says the weight is up, by how much, and suggests the small cut with solid adherence', () => {
      const s = suggestCalorieAdjustment(RISING, ctx(95));
      expect(s.kind).toBe('cut');
      expect(s.deltaRange).toEqual([-150, -100]);
      expect(s.rationale).toMatch(/Up 1\.0 lb\/week/);
    });

    it('holds for adherence first, as a flat stall does, and still says up', () => {
      const s = suggestCalorieAdjustment(RISING, ctx(57));
      expect(s.kind).toBe('hold');
      expect(s.headline).toMatch(/adherence/i);
      expect(s.rationale).toMatch(/up 1\.0 lb\/week/i);
      expect(s.rationale).not.toMatch(/flat/i);
    });

    it('holds while the tape is moving, and does not call that weight flat', () => {
      const s = suggestCalorieAdjustment([makeWeek(WEEK_B, 1.0, -0.5), makeWeek(WEEK_A, 1.0, -0.5)], ctx(95));
      expect(s.kind).toBe('hold');
      expect(s.rationale).toMatch(/waist/i);
      expect(s.rationale).not.toMatch(/weight is flat/i);
      // Says what was measured -- the waist is smaller -- and not what that proves.
      expect(s.rationale).not.toMatch(/fat is still coming off/i);
    });

    it('still lets low energy block the cut, since rising weight does not change what low energy means', () => {
      expect(suggestCalorieAdjustment(RISING, ctx(95, 3)).headline).toMatch(/sleep and stress/);
    });

    it('treats an average rise of exactly half a pound as a rise', () => {
      // 0.7 and 0.3: not flat week by week, and averaging exactly the flat band.
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, 0.7), makeWeek(WEEK_A, 0.3)], ctx(95)).kind).toBe('cut');
    });

    it('does not act on a rise smaller than that, when the weeks disagree', () => {
      // 0.6 and 0.3 average 0.45: inside the band where week-to-week noise lives.
      const s = suggestCalorieAdjustment([makeWeek(WEEK_B, 0.6), makeWeek(WEEK_A, 0.3)], ctx(95));
      expect(s.kind).toBe('hold');
      expect(s.headline).toMatch(/too close to call/i);
    });

    it('holds with the numbers when the weeks disagree, claiming neither on track nor stalled', () => {
      // Up 0.9, then down 0.5: not flat week by week, and averaging up 0.2.
      const s = suggestCalorieAdjustment([makeWeek(WEEK_B, 0.9), makeWeek(WEEK_A, -0.5)], ctx(95));
      expect(s.kind).toBe('hold');
      expect(s.deltaRange).toBeNull();
      expect(s.rationale).not.toMatch(/right where it should be/);
      // Which way each week went is the content of the message, so it is the thing pinned.
      expect(s.rationale).toMatch(
        /^Up 0\.9 lb last week and down 0\.5 lb the week before: average up 0\.20 lb a week, inside the half pound/
      );
    });

    it('shows the average to the hundredth, so a figure near the edge is not the edge', () => {
      // Each week is read as History shows it, to a tenth: 0.6 and 0.3 average 0.45. At one decimal that
      // reads 0.5 -- the very number the sentence says it is inside.
      const s = suggestCalorieAdjustment([makeWeek(WEEK_B, 0.62), makeWeek(WEEK_A, 0.3)], ctx(95));
      expect(s.headline).toMatch(/too close to call/i);
      expect(s.rationale).toMatch(/average up 0\.45 lb a week/);
    });

    it('says no net change when the weeks cancel exactly, not up or down zero', () => {
      const s = suggestCalorieAdjustment([makeWeek(WEEK_B, 0.6), makeWeek(WEEK_A, -0.6)], ctx(95));
      expect(s.rationale).toMatch(/no net change/);
      expect(s.rationale).not.toMatch(/0\.00 lb/);
    });

    it('says no net change for a hair either side of cancelling, not a signed zero', () => {
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, 0.6), makeWeek(WEEK_A, -0.59)], ctx(95)).rationale).toMatch(
        /no net change/
      );
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, 0.59), makeWeek(WEEK_A, -0.6)], ctx(95)).rationale).toMatch(
        /no net change/
      );
    });

    it('says no change for a week that did not move, not up or down zero', () => {
      // 0.7 up and then nothing at all: not flat week by week, averaging 0.35.
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, 0.7), makeWeek(WEEK_A, 0)], ctx(95)).rationale).toMatch(
        /^Up 0\.7 lb last week and no change the week before:/
      );
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, 0), makeWeek(WEEK_A, -0.7)], ctx(95)).rationale).toMatch(
        /^No change last week and down 0\.7 lb the week before:/
      );
      // And one that rounds to nothing at the precision it is shown at.
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, 0.04), makeWeek(WEEK_A, 0.9)], ctx(95)).rationale).toMatch(
        /^No change last week and up 0\.9 lb the week before:/
      );
    });

    it('does not call a slow loss on pace, when the weeks disagree', () => {
      // 0.6 down then 0.3 down averages 0.45 -- under the half pound that counts as moving.
      const s = suggestCalorieAdjustment([makeWeek(WEEK_B, -0.6), makeWeek(WEEK_A, -0.3)], ctx(95));
      expect(s.headline).toMatch(/too close to call/i);
    });

    it('calls a loss of exactly half a pound a week on pace, and says it is down', () => {
      // 0.7 and 0.3 down: not flat week by week, averaging exactly the flat band.
      const s = suggestCalorieAdjustment([makeWeek(WEEK_B, -0.7), makeWeek(WEEK_A, -0.3)], ctx(95));
      expect(s.headline).toBe('Stay the course');
      expect(s.rationale).toMatch(/Down 0\.5 lb\/week/);
    });

    it('says down for a healthy loss, not the unsigned average it used to', () => {
      const s = suggestCalorieAdjustment(STEADY, ctx(95));
      expect(s.rationale).toMatch(/Down 1\.1 lb\/week/);
    });

    it('treats a week at exactly half a pound as flat, in either direction', () => {
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, 0.5), makeWeek(WEEK_A, -0.5)], ctx(95)).kind).toBe('cut');
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, 0.56), makeWeek(WEEK_A, -0.5)], ctx(95)).kind).toBe('hold');
      // 0.54 is shown as 0.5, so it is the same edge.
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, 0.54), makeWeek(WEEK_A, -0.5)], ctx(95)).kind).toBe('cut');
    });

    it.each([
      // One week on the edge of the band and the other inside it is still a stall; only a fortnight that
      // is already losing half a pound a week on average is on pace.
      [-0.5, 0],
      [-0.5, -0.2],
      [-0.5, -0.4],
      [0, 0.5],
      [0.5, 0.4],
      [0.5, 0.5],
    ])('keeps weeks of %s and %s as a stall to cut on, as before', (a, b) => {
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, a), makeWeek(WEEK_A, b)], ctx(95)).kind).toBe('cut');
    });

    it('calls the average at exactly half a pound a week on pace, whatever the two weeks were', () => {
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, -0.55), makeWeek(WEEK_A, -0.45)], ctx(95)).headline).toBe('Stay the course');
    });

    it('is not decided by floating-point noise in the weekly averages', () => {
      // A change is a difference of two averages, so "exactly -0.5" arrives as -0.4999999999999716 or
      // -0.5000000000000284 depending on the weigh-ins. History shows both as -0.5.
      for (const noisy of [-0.4999999999999716, -0.5, -0.5000000000000284]) {
        const s = suggestCalorieAdjustment([makeWeek(WEEK_B, noisy), makeWeek(WEEK_A, noisy)], ctx(95));
        expect(s.headline).toBe('Stay the course');
      }
    });

    it('compares the true mean of two rounded weeks, not its floating-point form', () => {
      // Each week is rounded to a tenth, but -1.4 and +0.4 average to -0.49999999999999994 in floating
      // point. The mean of two tenths is exact to a hundredth, and that is what the boundaries see.
      const pair = (a: number, b: number, phase?: 'cut' | 'maintain' | 'surplus') =>
        suggestCalorieAdjustment([makeWeek(WEEK_B, a), makeWeek(WEEK_A, b)], { ...ctx(95), ...(phase ? { phase } : {}) });
      expect(pair(-1.4, 0.4).headline).toBe('Stay the course');
      expect(pair(1.4, -0.4).rationale).toMatch(/^Up 0\.5 lb\/week/);
      expect(pair(0.7, -0.3, 'surplus').headline).not.toBe('Eat a little more');
      expect(pair(1.4, 0.6, 'surplus').headline).toBe('Gaining faster than you can use');
      expect(pair(-1.4, 0.4, 'maintain').headline).toBe('Eat a little more');
    });

    it('does not let noise push a single week over the edge of the band', () => {
      // -0.5000000000000284 is History's -0.5, so beside a week at -0.2 it is the same stall as ever.
      for (const edge of [-0.5000000000000284, -0.4999999999999716, 0.5000000000000284]) {
        const s = suggestCalorieAdjustment([makeWeek(WEEK_B, edge), makeWeek(WEEK_A, -0.2)], ctx(95));
        expect(s.kind).toBe('cut');
      }
    });

    it('calls two weeks at exactly -0.5 on pace, not a stall to cut on', () => {
      const s = suggestCalorieAdjustment([makeWeek(WEEK_B, -0.5), makeWeek(WEEK_A, -0.5)], ctx(95));
      expect(s.kind).toBe('hold');
      expect(s.headline).toBe('Stay the course');
      expect(s.rationale).toMatch(/Down 0\.5 lb\/week/);
    });

    it('still cuts after two weeks just inside the band', () => {
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, -0.4), makeWeek(WEEK_A, -0.4)], ctx(95)).kind).toBe('cut');
    });

    it('reads each week as History shows it, to a tenth: -0.54 and -0.46 are both -0.5', () => {
      const s = suggestCalorieAdjustment([makeWeek(WEEK_B, -0.54), makeWeek(WEEK_A, -0.46)], ctx(95));
      expect(s.headline).toBe('Stay the course');
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, -0.56), makeWeek(WEEK_A, -0.56)], ctx(95)).headline).toBe('Stay the course');
      expect(suggestCalorieAdjustment([makeWeek(WEEK_B, -0.44), makeWeek(WEEK_A, -0.44)], ctx(95)).kind).toBe('cut');
    });


  });

  describe('which weeks it will read', () => {
    // A suggestion is a statement about the last two weeks. It must not be assembled from older
    // ones because the recent ones are blank, or from weeks too thinly weighed to average.
    const WEEK_0 = '2026-08-10';
    const WEEK_1 = '2026-08-03';
    const WEEK_2 = '2026-07-27';
    const WEEK_3 = '2026-07-20';

    it('does not reach past two weigh-in-less weeks to a month-old trend', () => {
      // The reviewed week and the one before it have no weights; the two before them were flat.
      const s = suggestCalorieAdjustment(
        [makeWeek(WEEK_0, null), makeWeek(WEEK_1, null), makeWeek(WEEK_2, -0.1), makeWeek(WEEK_3, 0.1)],
        ctx(95)
      );
      expect(s.kind).toBe('insufficient-data');
    });

    it('does not skip a blank week in the middle either', () => {
      const s = suggestCalorieAdjustment([makeWeek(WEEK_0, -0.1), makeWeek(WEEK_1, null), makeWeek(WEEK_2, 0.1)], ctx(95));
      expect(s.kind).toBe('insufficient-data');
    });

    it('refuses weeks that are not consecutive, whatever the caller passed', () => {
      // A list with the middle week filtered out: two weeks, a fortnight apart.
      expect(suggestCalorieAdjustment([makeWeek(WEEK_0, -0.1), makeWeek(WEEK_2, 0.1)], ctx(95)).kind).toBe(
        'insufficient-data'
      );
    });

    it('accepts consecutive weeks', () => {
      expect(suggestCalorieAdjustment([makeWeek(WEEK_0, -0.1), makeWeek(WEEK_1, 0.1)], ctx(95)).kind).toBe('cut');
    });

    it('needs at least three weigh-ins in each week it compares, and accepts exactly three', () => {
      expect(suggestCalorieAdjustment([makeWeek(WEEK_0, -0.1, null, 3), makeWeek(WEEK_1, 0.1, null, 3)], ctx(95)).kind).toBe(
        'cut'
      );
      expect(suggestCalorieAdjustment([makeWeek(WEEK_0, -0.1, null, 2), makeWeek(WEEK_1, 0.1, null, 3)], ctx(95)).kind).toBe(
        'insufficient-data'
      );
    });

    it.each([
      ['the week under review', { weighIns: 2 }, {}],
      ['the week before it', { priorWeighIns: 2 }, {}],
      ['the older week', {}, { weighIns: 2 }],
      ['the week before the older one', {}, { priorWeighIns: 2 }],
    ])('refuses a trend when %s was weighed too few times', (_name, first, second) => {
      const s = suggestCalorieAdjustment(
        [{ ...makeWeek(WEEK_0, -0.1), ...first }, { ...makeWeek(WEEK_1, 0.1), ...second }],
        ctx(95)
      );
      expect(s.kind).toBe('insufficient-data');
    });

    it('says it is the weigh-ins that are short, and how many each week had', () => {
      // Not "history": the weeks are there, they are just too thinly weighed to average.
      const s = suggestCalorieAdjustment(
        [{ ...makeWeek(WEEK_0, -0.1), weighIns: 1 }, { ...makeWeek(WEEK_1, 0.1), weighIns: 2, priorWeighIns: 5 }],
        ctx(95)
      );
      expect(s.kind).toBe('insufficient-data');
      expect(s.headline).toBe('Not enough weigh-ins');
      expect(s.rationale).toMatch(/at least 3 weigh-ins/);
      expect(s.rationale).toMatch(/Last week had 1, the week before 2, and the week before that 5/);
    });

    it('still says history, not weigh-ins, when the weeks are simply not there', () => {
      expect(suggestCalorieAdjustment([makeWeek(WEEK_0, -0.1)], ctx(95)).headline).toBe('Not enough history yet');
      expect(suggestCalorieAdjustment([makeWeek(WEEK_0, null), makeWeek(WEEK_1, 0.1)], ctx(95)).headline).toBe(
        'Not enough history yet'
      );
      expect(suggestCalorieAdjustment([makeWeek(WEEK_0, -0.1), makeWeek(WEEK_2, 0.1)], ctx(95)).headline).toBe(
        'Not enough history yet'
      );
    });

    it('does not read weeks passed oldest first, or the same week twice', () => {
      // The caller contract is newest first. A list the other way round would review the older
      // week as though it were the one just ended.
      expect(suggestCalorieAdjustment([makeWeek(WEEK_1, 0.1), makeWeek(WEEK_0, -0.1)], ctx(95)).kind).toBe(
        'insufficient-data'
      );
      expect(suggestCalorieAdjustment([makeWeek(WEEK_0, -0.1), makeWeek(WEEK_0, 0.1)], ctx(95)).kind).toBe(
        'insufficient-data'
      );
    });

    it('holds fast loss to the same sampling as everything else, and says so', () => {
      // A deliberate trade: one weigh-in can show three pounds gone on water alone, and a rule
      // that fires on it would be advising from noise. The cost is that someone who weighs in
      // rarely and is losing too fast is told they need more weigh-ins, not to eat more.
      expect(suggestCalorieAdjustment([makeWeek(WEEK_0, -2.0, null, 1), makeWeek(WEEK_1, -1.8)], ctx(95)).kind).toBe(
        'insufficient-data'
      );
    });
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
    return makeEntry(toDateKey(d), over);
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

describe('the calorie floor flag', () => {
  // The target is rounded to ten, so it can land exactly on the floor. At the floor is not under it.
  const targetsByCalories = () => {
    const found = new Map<number, ReturnType<typeof calculateTargets>>();
    for (let weightLb = 100; weightLb <= 140; weightLb += 0.25) {
      const t = calculateTargets({ weightLb, heightInches: 74, age: 37, deficitCalories: 0 });
      if (t && !found.has(t.calorieTarget)) found.set(t.calorieTarget, t);
    }
    return found;
  };

  it('is not below the floor at exactly 2200, and is at 2190', () => {
    const found = targetsByCalories();
    expect(found.get(2200)?.isBelowFloor).toBe(false);
    expect(found.get(2190)?.isBelowFloor).toBe(true);
    expect(found.get(2210)?.isBelowFloor).toBe(false);
  });
});
