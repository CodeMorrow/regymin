import {
  buildWeeklyReview,
  DEFAULT_DEFICIT_CALORIES,
  hasReachedGoal,
  suggestCalorieAdjustment,
  trainingPhase,
  type WeeklySummary,
} from '@/lib/calculations';

import { makeEntry, makeWeek } from './fixtures';

/** Two completed weeks with the given weekly change, newest first -- the shape the
 *  suggestion engine expects. */
function weeks(...changes: number[]): WeeklySummary[] {
  // Mondays, each a week before the last, so the list really is newest first.
  return changes.map((change, i) =>
    makeWeek(new Date(Date.UTC(2026, 7, 10 - i * 7)).toISOString().slice(0, 10), change)
  );
}

const CLEAN = { adherencePct: 90, lowEnergyDays: 0, lowSleepQualityDays: 0 };

describe('trainingPhase', () => {
  it('reads the calorie knob rather than storing a phase of its own', () => {
    // Derived, like the targets and the pace. A stored phase could disagree with the
    // deficit it is supposed to describe, and nothing would say which was right.
    expect(trainingPhase(DEFAULT_DEFICIT_CALORIES)).toBe('cut');
    expect(trainingPhase(0)).toBe('maintain');
    expect(trainingPhase(-300)).toBe('surplus');
  });

  it('treats a deficit too small to matter as maintenance', () => {
    // 50 calories is inside the error bars of the TDEE estimate itself. Calling that a cut
    // would have the app chasing a trend it has no ability to produce.
    expect(trainingPhase(50)).toBe('maintain');
    expect(trainingPhase(-50)).toBe('maintain');
  });

  it('defaults to cutting when nothing is set', () => {
    // The deficit column is backfilled to 500 for every install, so null only happens
    // before settings have loaded.
    expect(trainingPhase(null)).toBe('cut');
  });
});

describe('hasReachedGoal', () => {
  it('is true at or below the goal', () => {
    expect(hasReachedGoal(195, 195, 230)).toBe(true);
    expect(hasReachedGoal(193.4, 195, 230)).toBe(true);
  });

  it('is false above it', () => {
    expect(hasReachedGoal(196, 195, 230)).toBe(false);
  });

  it('has no answer without both numbers', () => {
    expect(hasReachedGoal(null, 195, 230)).toBe(false);
    expect(hasReachedGoal(195, null, 230)).toBe(false);
  });

  it('waits for the average to climb to a goal above the starting weight', () => {
    expect(hasReachedGoal(155, 170, 150)).toBe(false);
    expect(hasReachedGoal(170, 170, 150)).toBe(true);
    expect(hasReachedGoal(171, 170, 150)).toBe(true);
  });

  it('reads as the way down with no starting weight, or one equal to the goal', () => {
    expect(hasReachedGoal(155, 170, null)).toBe(true);
    expect(hasReachedGoal(155, 170, 170)).toBe(true);
    expect(hasReachedGoal(175, 170, 170)).toBe(false);
  });
});

describe('suggestCalorieAdjustment while cutting', () => {
  it('still says to cut on a flat fortnight', () => {
    const result = suggestCalorieAdjustment(weeks(-0.2, -0.1), { ...CLEAN, phase: 'cut' });
    expect(result.kind).toBe('cut');
  });

  it('still says to eat more when the scale falls too fast', () => {
    expect(suggestCalorieAdjustment(weeks(-2, -1.8), { ...CLEAN, phase: 'cut' }).kind).toBe('add');
  });

  it('behaves as it always did when no phase is given', () => {
    // Every existing caller passes three fields. Adding the phase must not move any of them.
    expect(suggestCalorieAdjustment(weeks(-0.2, -0.1), CLEAN).kind).toBe('cut');
  });
});

describe('the edges of the maintenance and surplus bands', () => {
  const at = (phase: 'maintain' | 'surplus', change: number) =>
    suggestCalorieAdjustment(weeks(change, change), { ...CLEAN, phase }).kind;

  it('adds calories at exactly half a pound a week down at maintenance', () => {
    expect(at('maintain', -0.5)).toBe('add');
  });

  it('trims at exactly half a pound a week up at maintenance', () => {
    expect(at('maintain', 0.5)).toBe('cut');
  });

  it('trims at exactly a pound a week up on a surplus', () => {
    expect(at('surplus', 1)).toBe('cut');
  });

  it('holds just inside each of those edges', () => {
    expect(at('maintain', -0.4)).toBe('hold');
    expect(at('maintain', 0.4)).toBe('hold');
    expect(at('surplus', 0.9)).toBe('hold');
  });
});

describe('the calorie floor outside the cut phase', () => {
  // The same rule as while cutting: a trim that would take the target under the floor is held, with the
  // largest trim on offer here being 200 cal. Adding calories is never held.
  const at = (calorieTarget: number | null | undefined, phase: 'maintain' | 'surplus', ...changes: number[]) =>
    suggestCalorieAdjustment(weeks(...changes), { ...CLEAN, phase, calorieTarget });

  it('holds a maintenance trim that would take the target under the floor', () => {
    for (const target of [2200 + 199, 2250, 2200, 2000]) {
      const s = at(target, 'maintain', 0.9, 0.8);
      expect(s.kind).toBe('hold');
      expect(s.deltaRange).toBeNull();
      expect(s.headline).toMatch(/calorie floor/i);
      expect(s.rationale).toContain(String(target));
    }
  });

  it('still trims at maintenance when the largest trim keeps the target at or above the floor', () => {
    expect(at(2400, 'maintain', 0.9, 0.8).kind).toBe('cut');
    expect(at(2400, 'maintain', 0.9, 0.8).deltaRange).toEqual([-200, -100]);
    expect(at(null, 'maintain', 0.9, 0.8).kind).toBe('cut');
    expect(at(undefined, 'maintain', 0.9, 0.8).kind).toBe('cut');
  });

  it('holds the surplus trim too, in the same words', () => {
    const s = at(2300, 'surplus', 1.2, 1.3);
    expect(s.kind).toBe('hold');
    expect(s.headline).toMatch(/calorie floor/i);
    expect(at(2500, 'surplus', 1.2, 1.3).kind).toBe('cut');
  });

  it('never holds back adding calories, however low the target', () => {
    expect(at(1800, 'maintain', -0.9, -0.8).kind).toBe('add');
    expect(at(1800, 'surplus', 0, 0.1).kind).toBe('add');
  });

  it('says why, and does not offer a range', () => {
    const s = at(2300, 'maintain', 0.9, 0.8);
    expect(s.rationale).toMatch(/a trim of up to 200 cal/);
    expect(s.rationale).not.toMatch(/a cut of/);
    // The cut phase still talks about a cut.
    expect(suggestCalorieAdjustment(weeks(-0.2, -0.1), { ...CLEAN, phase: 'cut', calorieTarget: 2300 }).rationale).toMatch(
      /a cut of up to 150 cal/
    );
    expect(s.rationale).toMatch(/Settings/);
  });

  it('passes the review its target, so a real maintenance review holds', () => {
    // A small frame at maintenance (150 lb, 64 in, age 55) has a target under the floor, unlike the 230 lb
    // used elsewhere in this file, whose maintenance target is near 2950.
    const light = buildWeeklyReview(
      Array.from({ length: 21 }, (_, i) => {
        const date = new Date(Date.UTC(2026, 6, 20 + i)).toISOString().slice(0, 10);
        return makeEntry(date, { weight: 150 + Math.floor(i / 7) * 0.9, protein: 150 });
      }),
      { asOfDate: '2026-08-10', firstEntryDate: '2026-07-20', heightInches: 64, age: 55, startWeight: 150, deficitCalories: 0 }
    )!;
    expect(light.currentTargets!.calorieTarget).toBeLessThan(2200);
    expect(light.suggestion.kind).toBe('hold');
    expect(light.suggestion.headline).toMatch(/calorie floor/i);
  });
});

describe('suggestCalorieAdjustment while maintaining', () => {
  it('calls a flat fortnight a success rather than a stall', () => {
    // The bug this exists to fix: at maintenance a flat scale is the plan working, and the
    // engine used to answer "consider a small cut" -- correct during a deficit and simply
    // wrong here.
    const result = suggestCalorieAdjustment(weeks(-0.2, 0.1), { ...CLEAN, phase: 'maintain' });
    expect(result.kind).toBe('hold');
    expect(result.deltaRange).toBeNull();
    expect(result.headline).toMatch(/holding/i);
  });

  it('says to eat more when you are still drifting down', () => {
    // Losing at maintenance means the target is set too low, however modest the rate.
    const result = suggestCalorieAdjustment(weeks(-0.9, -0.8), { ...CLEAN, phase: 'maintain' });
    expect(result.kind).toBe('add');
    expect(result.rationale).toMatch(/maintenance/i);
  });

  it('says to trim when you are drifting up', () => {
    const result = suggestCalorieAdjustment(weeks(0.9, 0.8), { ...CLEAN, phase: 'maintain' });
    expect(result.kind).toBe('cut');
  });

  it('does not read a single wobble as drift', () => {
    // One heavy week and one light one average to nothing. Reacting to that is how you end
    // up chasing water weight around maintenance forever.
    expect(suggestCalorieAdjustment(weeks(0.9, -0.9), { ...CLEAN, phase: 'maintain' }).kind).toBe('hold');
  });

  it('still refuses to change anything on a bad-sleep week', () => {
    // The gate is about recovery, not about direction, so it applies in every phase.
    const result = suggestCalorieAdjustment(weeks(0.9, 0.8), {
      ...CLEAN,
      phase: 'maintain',
      lowSleepQualityDays: 4,
    });
    expect(result.kind).toBe('hold');
    expect(result.rationale).toMatch(/sleep/i);
  });

  it('needs two weeks before it says anything, like every other phase', () => {
    expect(suggestCalorieAdjustment(weeks(0.2), { ...CLEAN, phase: 'maintain' }).kind).toBe('insufficient-data');
  });
});

describe('suggestCalorieAdjustment while gaining', () => {
  it('treats a slow climb as the plan rather than a problem', () => {
    const result = suggestCalorieAdjustment(weeks(0.4, 0.3), { ...CLEAN, phase: 'surplus' });
    expect(result.kind).toBe('hold');
  });

  it('says to eat more when nothing is happening', () => {
    expect(suggestCalorieAdjustment(weeks(0, 0.05), { ...CLEAN, phase: 'surplus' }).kind).toBe('add');
  });

  it('calls exactly a fifth of a pound a week a climb, and a little less nothing', () => {
    // 0.2 is where a surplus starts being one: below it the scale is not really moving.
    expect(suggestCalorieAdjustment(weeks(0.2, 0.2), { ...CLEAN, phase: 'surplus' }).kind).toBe('hold');
    expect(suggestCalorieAdjustment(weeks(0.14, 0.14), { ...CLEAN, phase: 'surplus' }).kind).toBe('add');
  });

  it('says to trim when it is climbing faster than muscle can be built', () => {
    // Past about a pound a week the extra is mostly fat, whatever the training looks like.
    // The ceiling is deliberately lower than the cutting one: 1.5 lb/week off is a fast but
    // survivable cut, where 1.5 lb/week on is mostly fat going straight back.
    expect(suggestCalorieAdjustment(weeks(1.6, 1.7), { ...CLEAN, phase: 'surplus' }).kind).toBe('cut');
    expect(suggestCalorieAdjustment(weeks(1.2, 1.1), { ...CLEAN, phase: 'surplus' }).kind).toBe('cut');
  });
});

describe('the review follows the phase you are in', () => {
  const PROFILE = { heightInches: 74, age: 37, startWeight: 230 };

  /** A fortnight of identical days, so the weekly change is exactly `change`. */
  function fortnight(change: number) {
    return Array.from({ length: 21 }, (_, i) => {
      const date = new Date(Date.UTC(2026, 6, 20 + i)).toISOString().slice(0, 10);
      // Week 0 at 230, then each week `change` lighter.
      // Protein logged above target every day: without it the adherence gate fires first
      // and both phases come back as "tighten adherence", which tests nothing about phase.
      return makeEntry(date, { weight: 230 + Math.floor(i / 7) * change, protein: 210 });
    });
  }

  it('does not tell someone at maintenance to cut', () => {
    // The whole point of the phase reaching this far. Before it did, a flat fortnight at
    // maintenance came back as "consider a small cut".
    const review = buildWeeklyReview(fortnight(0), {
      asOfDate: '2026-08-10',
      firstEntryDate: '2026-07-20',
      ...PROFILE,
      deficitCalories: 0,
    })!;
    expect(review.suggestion.kind).not.toBe('cut');
  });

  it('still tells someone cutting to cut', () => {
    const review = buildWeeklyReview(fortnight(0), {
      asOfDate: '2026-08-10',
      firstEntryDate: '2026-07-20',
      ...PROFILE,
      deficitCalories: 500,
    })!;
    expect(review.suggestion.kind).toBe('cut');
  });

  it('does not tell someone already near the calorie floor to cut further', () => {
    // 230 lb on a 900 deficit is a target around 2050, under the 2200 floor the Settings screen
    // warns about. A flat fortnight there is a reason to look elsewhere, not to cut again.
    const review = buildWeeklyReview(fortnight(0), {
      asOfDate: '2026-08-10',
      firstEntryDate: '2026-07-20',
      ...PROFILE,
      deficitCalories: 900,
    })!;
    expect(review.currentTargets!.calorieTarget).toBeLessThan(2200);
    expect(review.suggestion.kind).toBe('hold');
    expect(review.suggestion.headline).toMatch(/floor/i);
  });
});

describe('the phase boundary', () => {
  it('switches at the same place the setting describes', () => {
    // The Settings hint tells you to set the deficit to 0 to maintain. That has to be the
    // actual boundary, or the instruction is wrong.
    expect(trainingPhase(0)).toBe('maintain');
    expect(trainingPhase(101)).toBe('cut');
    expect(trainingPhase(-101)).toBe('surplus');
  });

  it('does not flip phase on a value inside the band', () => {
    for (const deficit of [-100, -1, 0, 1, 100]) {
      expect(trainingPhase(deficit)).toBe('maintain');
    }
  });
});

describe('exactly -0.5 lb a week, from real weigh-ins', () => {
  // Three weeks of one-decimal weigh-ins whose weekly averages each fall by exactly 0.50 lb, which History
  // shows as -0.5 twice. The change is a difference of two floating-point averages and came out as
  // -0.4999999999999716, so the review read it as a stall and suggested a cut.
  const WEEKS = [
    ['2026-07-20', [183.7, 181.9, 183.2, 183.8, 183.6, 183, 181.7]],
    ['2026-07-27', [183.4, 181.2, 182.5, 183.5, 183.4, 182.2, 181.2]],
    ['2026-08-03', [182.6, 181, 181.8, 183.2, 182.6, 182, 180.7]],
  ] as const;
  const entries = WEEKS.flatMap(([monday, weights]) =>
    weights.map((weight, i) => {
      const date = new Date(Date.UTC(+monday.slice(0, 4), +monday.slice(5, 7) - 1, +monday.slice(8, 10) + i))
        .toISOString()
        .slice(0, 10);
      return makeEntry(date, { weight, protein: 210 });
    })
  );

  it('is on pace, not a stall to cut on', () => {
    const review = buildWeeklyReview(entries, {
      asOfDate: '2026-08-10',
      firstEntryDate: '2026-07-20',
      heightInches: 74,
      age: 37,
      startWeight: 183,
      deficitCalories: 200,
    })!;
    expect(review.suggestion.headline).toBe('Stay the course');
  });
});
