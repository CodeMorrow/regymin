import { buildWeeklyReview, toDateKey } from '@/lib/calculations';

import { makeEntry, WEEK_A, WEEK_B, WEEK_C } from './fixtures';

const PROFILE = { heightInches: 74, age: 37, deficitCalories: 500, startWeight: 230 };

/** A full Mon-Sun week of identical entries, so weekly averages are predictable. */
function fullWeek(weekStart: string, over: Parameters<typeof makeEntry>[1] = {}) {
  const start = new Date(`${weekStart}T00:00:00`);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    // Local, like the dates it is built from: toISOString() is UTC and slides a day back anywhere ahead of it.
    return makeEntry(toDateKey(d), over);
  });
}

const AS_OF = '2026-08-10'; // Monday: the weeks starting WEEK_A/B/C have all finished

describe('buildWeeklyReview', () => {
  it('returns null until a full week has finished', () => {
    // Only the in-progress week exists, and a partial week must never be reviewed.
    const entries = [makeEntry('2026-08-10', { weight: 228 })];
    expect(buildWeeklyReview(entries, { asOfDate: AS_OF, firstEntryDate: '2026-08-10', ...PROFILE })).toBeNull();
  });

  it('returns null when nothing is logged at all', () => {
    expect(buildWeeklyReview([], { asOfDate: AS_OF, firstEntryDate: null, ...PROFILE })).toBeNull();
  });

  it('reviews the most recent completed week, not the one in progress', () => {
    const entries = [
      ...fullWeek(WEEK_B, { weight: 230 }),
      ...fullWeek(WEEK_C, { weight: 228 }),
      makeEntry('2026-08-10', { weight: 999 }), // in-progress week, must be ignored
    ];
    const review = buildWeeklyReview(entries, { asOfDate: AS_OF, firstEntryDate: WEEK_B, ...PROFILE })!;

    expect(review.week.weekStart).toBe(WEEK_C);
    expect(review.week.avgWeight).toBe(228);
    expect(review.week.changeFromPriorWeek).toBe(-2);
  });

  it('reviews relative to the day it is asked about, not the real clock', () => {
    // Asked about a day far in the future, the week just before it is the one reviewed -- and it
    // is that week's data that is read, not an empty week or the one before.
    const entries = [
      ...fullWeek(WEEK_B, { weight: 230 }),
      ...fullWeek('2098-12-22', { weight: 227 }),
      ...fullWeek('2098-12-29', { weight: 225 }),
      makeEntry('2099-01-05', { weight: 999 }), // in-progress week, must be ignored
    ];
    const review = buildWeeklyReview(entries, { asOfDate: '2099-01-07', firstEntryDate: WEEK_B, ...PROFILE })!;

    expect(review.week.weekStart).toBe('2098-12-29');
    expect(review.week.avgWeight).toBe(225);
    expect(review.week.changeFromPriorWeek).toBe(-2);
  });

  it('does not suggest a cut from a month-old trend when the last two weeks were not weighed', () => {
    // Two flat weeks, then two with no weights. The review is of the week just ended, and it has
    // nothing to say about the scale.
    const entries = [
      ...fullWeek('2026-07-13', { weight: 229.8 }),
      ...fullWeek('2026-07-20', { weight: 230 }),
      ...fullWeek('2026-07-27', { weight: 230.1 }),
      ...fullWeek('2026-08-03', { protein: 200 }),
      ...fullWeek('2026-08-10', { protein: 200 }),
    ];
    const review = buildWeeklyReview(entries, { asOfDate: '2026-08-19', firstEntryDate: '2026-07-13', ...PROFILE })!;

    expect(review.week.weekStart).toBe('2026-08-10');
    expect(review.suggestion.kind).toBe('insufficient-data');
  });

  it('does not tell someone whose weight is rising on a cut that they are on track', () => {
    const entries = [
      ...fullWeek('2026-07-20', { weight: 228 }),
      ...fullWeek('2026-07-27', { weight: 229 }),
      ...fullWeek('2026-08-03', { weight: 230 }),
    ];
    const review = buildWeeklyReview(entries, { asOfDate: '2026-08-12', firstEntryDate: '2026-07-20', ...PROFILE })!;

    expect(review.suggestion.rationale).not.toMatch(/right where it should be/);
    expect(review.suggestion.rationale).toMatch(/up 1\.0 lb\/week/i);
  });

  it('judges protein adherence against the target for that week, not today', () => {
    // The reviewed week averaged 240 lb -> 216g target, so 210g protein misses.
    // Against today's lighter weight the target would be lower and it would pass.
    const entries = [
      ...fullWeek(WEEK_B, { weight: 240, protein: 210 }),
      ...fullWeek(WEEK_C, { weight: 240, protein: 210 }),
    ];
    const review = buildWeeklyReview(entries, { asOfDate: AS_OF, firstEntryDate: WEEK_B, ...PROFILE })!;
    expect(review.adherencePct).toBe(0);
  });

  it('counts adherence when protein clears the target for that week', () => {
    const entries = [
      ...fullWeek(WEEK_B, { weight: 200, protein: 200 }),
      ...fullWeek(WEEK_C, { weight: 200, protein: 200 }),
    ];
    // 200 lb -> 180g target, so all 7 days clear it.
    expect(buildWeeklyReview(entries, { asOfDate: AS_OF, firstEntryDate: WEEK_B, ...PROFILE })!.adherencePct).toBe(100);
  });

  it('surfaces low-energy days and lets them block a cut', () => {
    const flat = [
      ...fullWeek(WEEK_A, { weight: 230 }),
      ...fullWeek(WEEK_B, { weight: 230 }),
      ...fullWeek(WEEK_C, { weight: 230, energyRating: 1, protein: 999 }),
    ];
    const review = buildWeeklyReview(flat, { asOfDate: AS_OF, firstEntryDate: WEEK_A, ...PROFILE })!;
    expect(review.lowEnergyDays).toBe(7);
    expect(review.suggestion.kind).toBe('hold');
    expect(review.suggestion.rationale).toMatch(/sleep and stress/);
  });

  it('suggests a cut on a genuine stall with good adherence and energy', () => {
    const flat = [
      ...fullWeek(WEEK_A, { weight: 230, protein: 999, energyRating: 5 }),
      ...fullWeek(WEEK_B, { weight: 230, protein: 999, energyRating: 5 }),
      ...fullWeek(WEEK_C, { weight: 230, protein: 999, energyRating: 5 }),
    ];
    const review = buildWeeklyReview(flat, { asOfDate: AS_OF, firstEntryDate: WEEK_A, ...PROFILE })!;
    expect(review.suggestion.kind).toBe('cut');
    expect(review.suggestion.deltaRange).toEqual([-150, -100]);
  });

  it('reports workout completion against the days you chose', () => {
    const entries = [
      ...fullWeek(WEEK_B, { weight: 230 }),
      ...fullWeek(WEEK_C, { weight: 229 }).map((e, i) =>
        i < 2 ? { ...e, workoutType: i === 0 ? 'Upper 1' : 'Lower 1' } : e
      ),
    ];
    const review = buildWeeklyReview(entries, { asOfDate: AS_OF, firstEntryDate: WEEK_B, ...PROFILE })!;
    // Planned follows the schedule, which defaults to three days when none is passed.
    expect(review.workouts).toEqual({ logged: 2, planned: 3, pct: 67 });
  });

  it('counts a session logged on the Lifting screen even when the day was never tagged', () => {
    // Logging weights and reps for an exercise IS doing the workout. Counting only the
    // Log tab's workout-type tag reported real sessions as missed, and that number feeds
    // the suggestion engine's adherence picture.
    const entries = [...fullWeek(WEEK_B, { weight: 230 }), ...fullWeek(WEEK_C, { weight: 229 })];
    const review = buildWeeklyReview(entries, {
      asOfDate: AS_OF,
      firstEntryDate: WEEK_B,
      liftDates: [WEEK_C, '2026-08-04', '2026-08-06'],
      ...PROFILE,
    })!;
    expect(review.workouts.logged).toBe(3);
  });

  it('does not double count a day that is both tagged and lifted', () => {
    const entries = [
      ...fullWeek(WEEK_B, { weight: 230 }),
      ...fullWeek(WEEK_C, { weight: 229 }).map((e, i) => (i === 0 ? { ...e, workoutType: 'Upper 1' } : e)),
    ];
    const review = buildWeeklyReview(entries, {
      asOfDate: AS_OF,
      firstEntryDate: WEEK_B,
      liftDates: [WEEK_C],
      ...PROFILE,
    })!;
    expect(review.workouts.logged).toBe(1);
  });

  it('ignores lift dates outside the reviewed week', () => {
    const entries = [...fullWeek(WEEK_B, { weight: 230 }), ...fullWeek(WEEK_C, { weight: 229 })];
    const review = buildWeeklyReview(entries, {
      asOfDate: AS_OF,
      firstEntryDate: WEEK_B,
      liftDates: [WEEK_B, '2026-08-10'],
      ...PROFILE,
    })!;
    expect(review.workouts.logged).toBe(0);
  });

  it('still reviews the week when the profile is incomplete', () => {
    // No height/age means no targets and no adherence, but weight trend still works --
    // the review must not vanish just because the profile was never filled in.
    const entries = [...fullWeek(WEEK_B, { weight: 230 }), ...fullWeek(WEEK_C, { weight: 228 })];
    const review = buildWeeklyReview(entries, {
      asOfDate: AS_OF,
      firstEntryDate: WEEK_B,
      heightInches: null,
      age: null,
      deficitCalories: null,
      startWeight: null,
    })!;

    expect(review).not.toBeNull();
    expect(review.currentTargets).toBeNull();
    expect(review.adherencePct).toBeNull();
    expect(review.week.avgWeight).toBe(228);
  });

  it('computes current targets from the latest trend weight', () => {
    const entries = [...fullWeek(WEEK_B, { weight: 230 }), ...fullWeek(WEEK_C, { weight: 220 })];
    const review = buildWeeklyReview(entries, { asOfDate: AS_OF, firstEntryDate: WEEK_B, ...PROFILE })!;
    expect(review.currentTargets).not.toBeNull();
    // Trend weight is at/below the reviewed week's average, so protein tracks it.
    expect(review.currentTargets!.proteinTarget).toBeLessThanOrEqual(207);
  });

  it('counts the days marked "life happened" in the reviewed week', () => {
    const entries = [
      ...fullWeek(WEEK_B, { weight: 230 }),
      ...fullWeek(WEEK_C, { weight: 228 }).map((e, i) => (i < 2 ? { ...e, lifeHappened: true } : e)),
    ];
    const review = buildWeeklyReview(entries, { asOfDate: AS_OF, firstEntryDate: WEEK_B, ...PROFILE })!;
    expect(review.lifeHappenedDays).toBe(2);
  });

  it('does not count flagged days from another week', () => {
    const entries = [
      ...fullWeek(WEEK_B, { weight: 230, lifeHappened: true }),
      ...fullWeek(WEEK_C, { weight: 228 }),
    ];
    expect(buildWeeklyReview(entries, { asOfDate: AS_OF, firstEntryDate: WEEK_B, ...PROFILE })!.lifeHappenedDays).toBe(0);
  });

  it('does not let a flagged day soften the adherence numbers', () => {
    // The whole point of "context, not an excuse": marking a day changes what you see,
    // never what the percentages say.
    const week = fullWeek(WEEK_C, { weight: 228, protein: 250, calories: 2000 });
    const plain = buildWeeklyReview([...fullWeek(WEEK_B, { weight: 230 }), ...week], {
      asOfDate: AS_OF,
      firstEntryDate: WEEK_B,
      ...PROFILE,
    })!;
    const flagged = buildWeeklyReview(
      [...fullWeek(WEEK_B, { weight: 230 }), ...week.map((e) => ({ ...e, lifeHappened: true }))],
      { asOfDate: AS_OF, firstEntryDate: WEEK_B, ...PROFILE }
    )!;

    expect(flagged.adherencePct).toBe(plain.adherencePct);
    expect(flagged.nonNegotiables.map((n) => n.met)).toEqual(plain.nonNegotiables.map((n) => n.met));
  });
});
