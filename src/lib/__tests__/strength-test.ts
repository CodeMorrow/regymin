import type { LiftEntry } from '@/db/schema';
import {
  E1RM_REP_CEILING,
  MEANINGFUL_STRENGTH_CHANGE_PCT,
  MIN_TREND_SESSIONS,
  bestSetE1RM,
  estimate1RM,
  parseRepList,
  regressingLifts,
  shownTrend,
  strengthSignal,
  strengthTrends,
  type LiftTrend,
  newBests,
  type StrengthSet,
} from '@/lib/strength';
import type { TrainingPhase } from '@/lib/targets';

function lift(over: Partial<LiftEntry> & { date: string }): LiftEntry {
  return {
    id: 1,
    dayType: 'Full Body',
    exerciseName: 'Barbell Bench Press',
    weight: 185,
    loadLabel: null,
    reps: '8,8,7',
    variation: 'A',
    assisted: false,
    rir: null,
    ...over,
  };
}

/** Sessions for one exercise, oldest first, at the given weights. */
function sessions(weights: number[], reps = '5,5,5'): LiftEntry[] {
  return weights.map((weight, i) =>
    lift({ date: `2026-0${Math.floor(i / 28) + 6}-${String((i % 28) + 1).padStart(2, '0')}`, weight, reps })
  );
}

/** The warning as read on the day of the latest session in the trends, so a fixture is always recent. */
function signalAsOfLast(trends: LiftTrend[], phase: TrainingPhase) {
  const last = trends.map((t) => t.lastDate).sort().at(-1) ?? '2026-01-01';
  return strengthSignal(trends, phase, last);
}

describe('parseRepList', () => {
  it('reads a comma-separated set list', () => {
    expect(parseRepList('8,8,7,6')).toEqual([8, 8, 7, 6]);
  });

  it('tolerates spaces', () => {
    expect(parseRepList('8, 8, 7')).toEqual([8, 8, 7]);
  });

  it('reads a single set', () => {
    expect(parseRepList('5')).toEqual([5]);
  });

  it('refuses a time, which is not a rep count', () => {
    // "45s" parses to 45 under any lenient reader, and 45 reps would produce an estimated
    // 1RM of two and a half times the working weight.
    expect(parseRepList('45s')).toBeNull();
    expect(parseRepList('40yd')).toBeNull();
  });

  it('refuses anything that is not whole reps', () => {
    expect(parseRepList('')).toBeNull();
    expect(parseRepList('8,x,7')).toBeNull();
    expect(parseRepList('8.5')).toBeNull();
    expect(parseRepList('AMRAP')).toBeNull();
  });

  it('drops a zero-rep set rather than counting it', () => {
    expect(parseRepList('8,0,7')).toEqual([8, 7]);
    expect(parseRepList('0')).toBeNull();
  });
});

describe('estimate1RM', () => {
  it('returns the weight itself for a single', () => {
    expect(estimate1RM(225, 1)).toBe(225);
  });

  it('scales with reps', () => {
    // Epley: w x (1 + reps/30). 185 for 8 is 185 x 1.2667.
    expect(estimate1RM(185, 8)).toBeCloseTo(234.3, 1);
  });

  it('refuses a rep count too high to estimate from', () => {
    // The formula is fitted to low-rep sets and drifts badly above about a dozen. A set of
    // twenty says a lot about endurance and almost nothing about a one-rep max.
    expect(estimate1RM(135, E1RM_REP_CEILING)).not.toBeNull();
    expect(estimate1RM(135, E1RM_REP_CEILING + 1)).toBeNull();
  });

  it('refuses a weight that is not one', () => {
    expect(estimate1RM(0, 5)).toBeNull();
    expect(estimate1RM(-100, 5)).toBeNull();
    expect(estimate1RM(NaN, 5)).toBeNull();
  });

  it('refuses a rep count that is not one', () => {
    expect(estimate1RM(135, 0)).toBeNull();
    expect(estimate1RM(135, -3)).toBeNull();
  });
});

describe('bestSetE1RM', () => {
  it('takes the best set of the session', () => {
    // Every set that day carries the same weight, so the most reps is the strongest set.
    expect(bestSetE1RM(lift({ date: '2026-08-10', weight: 185, reps: '6,8,7' }))).toBeCloseTo(
      estimate1RM(185, 8)!,
      5
    );
  });

  it('ignores an assisted set', () => {
    // A chair under a pull-up makes the number meaningless, and an assisted rep in the
    // series would drag the whole trend around depending on how much help was used.
    expect(bestSetE1RM(lift({ date: '2026-08-10', assisted: true }))).toBeNull();
  });

  it('ignores a band, which has no number to estimate from', () => {
    expect(bestSetE1RM(lift({ date: '2026-08-10', weight: null, loadLabel: 'Green', reps: '15,15' }))).toBeNull();
  });

  it('ignores a bodyweight movement', () => {
    expect(bestSetE1RM(lift({ date: '2026-08-10', weight: null, reps: '12,10' }))).toBeNull();
  });

  it('ignores a timed hold', () => {
    expect(bestSetE1RM(lift({ date: '2026-08-10', weight: null, reps: '45s' }))).toBeNull();
  });

  it('ignores a set logged with no reps at all', () => {
    expect(bestSetE1RM(lift({ date: '2026-08-10', reps: null }))).toBeNull();
  });

  it('ignores a set whose reps are all too high to estimate from', () => {
    expect(bestSetE1RM(lift({ date: '2026-08-10', weight: 95, reps: '20,20' }))).toBeNull();
  });
});

describe('effort, where it is recorded', () => {
  it('estimates from what you could have done, not what you did', () => {
    // Epley answers "what is your max" from a set taken to failure. A set with reps left in
    // the tank is not that set: 185 x 8 with two more available is the same evidence as
    // 185 x 10 to failure, and reading it as an 8 understates the lift.
    const rated = lift({ date: '2026-08-10', weight: 185, reps: '8', rir: 2 });
    expect(bestSetE1RM(rated)).toBeCloseTo(estimate1RM(185, 10)!, 5);
  });

  it('reads a set taken to failure exactly as before', () => {
    // Zero is the claim "I could not have done another rep", which is what the estimate has
    // always assumed of every set. Rating one as such must not move its number.
    const failed = lift({ date: '2026-08-10', weight: 185, reps: '8', rir: 0 });
    const unrated = lift({ date: '2026-08-10', weight: 185, reps: '8', rir: null });
    expect(bestSetE1RM(failed)).toBe(bestSetE1RM(unrated));
  });

  it('leaves five months of unrated history alone', () => {
    // Null is not zero and is not four. Every set logged before this column existed makes no
    // claim about effort, and backfilling one would rewrite estimates you never earned.
    const unrated = lift({ date: '2026-08-10', weight: 185, reps: '6,6,5', rir: null });
    expect(bestSetE1RM(unrated)).toBeCloseTo(estimate1RM(185, 6)!, 5);
  });

  it('rates the last set, which is the one you had reps left in', () => {
    // "How many did you have left" describes where you stopped. Applying the rating to the
    // best set instead would credit the first set with reserve it did not have -- by the
    // third set of 185 the first set's spare reps are long gone.
    const entry = lift({ date: '2026-08-10', weight: 185, reps: '8,8,6', rir: 2 });
    expect(bestSetE1RM(entry)).toBeCloseTo(estimate1RM(185, 8)!, 5);
  });

  describe('a rating never lowers a session below what was done', () => {
    // The reserve is credited to the last set only, but a rating that is itself a claim about the
    // last set must not make the session read as weaker than its own best set. Otherwise rating a
    // session would be penalised, and the estimate would mean less the more it was filled in.
    const at = (reps: string, rir: number | null) => bestSetE1RM(lift({ date: '2026-08-10', weight: 185, reps, rir }));

    it('reads falling sets taken to failure exactly as unrated', () => {
      expect(at('8,8,6', 0)).toBe(at('8,8,6', null));
    });

    it('keeps the best set when the last set plus its reserve is lower', () => {
      expect(at('10,8,6', 1)).toBeCloseTo(estimate1RM(185, 10)!, 5);
    });

    it('credits the reserve to the last set only, not to the best one', () => {
      // Best set plus reserve would be twelve; the last set plus reserve is eight; the session did ten.
      expect(at('10,8,6', 2)).toBeCloseTo(estimate1RM(185, 10)!, 5);
      expect(at('6,6,8', 2)).toBeCloseTo(estimate1RM(185, 10)!, 5);
    });

    it('still ignores a set above the formula ceiling when a rating is present', () => {
      expect(at('13,5', 0)).toBeCloseTo(estimate1RM(185, 5)!, 5);
      expect(at('13,5', 0)).toBe(at('13,5', null));
    });
  });

  it('caps a reserve that takes the estimate past where the formula holds, rather than dropping it', () => {
    // Ten reps with four left is fourteen effective, past where the formula holds. It reads as twelve,
    // "at least this", so that more reserve is never a lower number than less.
    expect(bestSetE1RM(lift({ date: '2026-08-10', weight: 135, reps: '10', rir: 4 }))).toBeCloseTo(
      estimate1RM(135, 12)!,
      5
    );
  });

  it('does not invent an estimate for a last set the formula refuses, whatever the rating', () => {
    // Twenty reps says almost nothing about a one-rep max, rated or not. The cap is a lower bound on
    // a count the formula can read, not a way to make one up for a set it cannot.
    for (const reps of ['20', '13', '15', '8,20']) {
      for (const rir of [0, 1, 4]) {
        expect(
          bestSetE1RM(lift({ date: '2026-08-10', weight: 50, reps, rir }))
        ).toBe(bestSetE1RM(lift({ date: '2026-08-10', weight: 50, reps, rir: null })));
      }
    }
  });

  it('does not turn a light high-rep day into a falling trend by rating it', () => {
    // Three 50 x 10 days, then a 30 x 20 pump day. Unrated, the pump day makes no estimate and the
    // lift is flat. Rating it "to failure" must not change that: filling the rating in is not a
    // reason to be told strength is drifting down in a cut.
    const history = (pumpRir: number | null) => [
      ...[1, 2, 3].map((d) => lift({ date: `2026-08-0${d}`, weight: 50, reps: '10,10,10', rir: 0 })),
      lift({ date: '2026-08-04', weight: 30, reps: '20', rir: pumpRir }),
    ];

    const unrated = strengthTrends(history(null));
    const rated = strengthTrends(history(0));

    expect(rated).toEqual(unrated);
    expect(signalAsOfLast(rated, 'cut')).toBeNull();
  });

  it('never goes down as the reserve goes up', () => {
    // Dropping a credited count above the ceiling made nine reps with four left (the nine done) score
    // below nine with three left (twelve), so an easier session read as a weaker one -- and through
    // the weekly trend, as strength drifting down.
    for (const reps of ['9', '10,10,10', '8,6,5', '12', '6,6,8', '13,5']) {
      let previous = -Infinity;
      for (const rir of [0, 1, 2, 3, 4]) {
        const now = bestSetE1RM(lift({ date: '2026-08-10', weight: 185, reps, rir }))!;
        expect(now).toBeGreaterThanOrEqual(previous);
        previous = now;
      }
    }
  });

  it('ignores a rating that is not a count of reps', () => {
    // Nothing in the app writes these, but a hand-edited row should degrade to "unrated"
    // rather than move the number by a negative amount.
    const bad = lift({ date: '2026-08-10', weight: 185, reps: '8', rir: -2 });
    expect(bestSetE1RM(bad)).toBe(bestSetE1RM(lift({ date: '2026-08-10', weight: 185, reps: '8', rir: null })));
  });

  it('reads a rating above the scale as unrated, not as a reserve of eleven reps', () => {
    // The screen offers 0 to 4. A hand-edited row or a restored backup with 11 left must not turn
    // 8 reps into an estimate from 12 (1.4 x the weight).
    const rated = (rir: number) => bestSetE1RM(lift({ date: '2026-08-10', weight: 185, reps: '8', rir }));
    const unrated = bestSetE1RM(lift({ date: '2026-08-10', weight: 185, reps: '8', rir: null }));
    expect(rated(5)).toBe(unrated);
    expect(rated(11)).toBe(unrated);
    // The top of the scale still counts.
    expect(rated(4)).toBeCloseTo(estimate1RM(185, 12)!, 5);
  });

  it('still refuses a band or a bodyweight set, however it was rated', () => {
    expect(bestSetE1RM(lift({ date: '2026-08-10', weight: null, loadLabel: 'Green', reps: '15', rir: 1 }))).toBeNull();
    expect(bestSetE1RM(lift({ date: '2026-08-10', weight: null, reps: '12', rir: 1 }))).toBeNull();
  });

  it('makes two sessions comparable that were not', () => {
    // The whole point. Same weight, same reps, different effort: without the rating these
    // are one flat line, and the second is the one that says the lift is getting easier.
    const hard = bestSetE1RM(lift({ date: '2026-08-03', weight: 185, reps: '8', rir: 0 }))!;
    const easy = bestSetE1RM(lift({ date: '2026-08-10', weight: 185, reps: '8', rir: 3 }))!;
    expect(easy).toBeGreaterThan(hard);
  });
});

describe('a window that mixes rated and unrated sessions', () => {
  // The trend compares the first session with the last, and a rating that credits a reserve makes a
  // session read higher than the same sets unrated. Rate only the first and identical sets read as a
  // drop. In such a window the warning goes by the weights and reps as logged, so filling in a rating,
  // or not, can neither raise a warning nor hide a real one. The trend itself still says what it measured.
  const three = (rirs: (number | null)[]) =>
    rirs.map((rir, i) => lift({ date: `2026-08-0${i + 1}`, weight: 100, reps: '8', rir }));
  const falling = (rirs: (number | null)[]) =>
    [225, 215, 205, 195].map((weight, i) => lift({ date: `2026-08-0${i + 1}`, weight, reps: '5', rir: rirs[i] }));
  const warns = (entries: LiftEntry[]) => signalAsOfLast(strengthTrends(entries), 'cut') !== null;

  it('reads the same sets as a drop in the trend, as it always has', () => {
    const [trend] = strengthTrends(three([2, null, null]));
    expect(trend.direction).toBe('down');
    expect(trend.rated).toBe(1);
  });

  it('does not warn that strength is drifting down on identical sets', () => {
    expect(warns(three([2, null, null]))).toBe(false);
    expect(warns(three([2, 2, null]))).toBe(false);
  });

  it('warns about a real fall whether or not every session was rated', () => {
    expect(warns(falling([null, null, null, null]))).toBe(true);
    expect(warns(falling([2, 2, 2, 2]))).toBe(true);
    // One rating skipped must not switch a real warning off.
    expect(warns(falling([2, 2, null, 2]))).toBe(true);
    // And rating today's session must not switch off one that was already showing.
    expect(warns(falling([null, null, null, 2]))).toBe(true);
  });

  it('does not let a rating of zero hide a real fall', () => {
    // Zero reads as taken to failure, which is what an unrated session reads as, so it changes no
    // number; it must not switch a real warning off (a window with one rating in it is mixed, and the
    // sets as logged fall).
    expect(warns(falling([0, null, null, null]))).toBe(true);
    expect(warns(falling([null, null, null, 0]))).toBe(true);
  });

  it('reads the sets as logged from the first session in the window, not a later one', () => {
    // 110, 100, 100 at the same reps is a fall of 9% as logged, whichever session happens to be rated.
    const entries = [110, 100, 100].map((weight, i) =>
      lift({ date: `2026-08-0${i + 1}`, weight, reps: '8', rir: [null, 2, null][i] })
    );

    expect(strengthTrends(entries)[0].loggedDirection).toBe('down');
    expect(signalAsOfLast(strengthTrends(entries), 'cut')).not.toBeNull();
  });

  it('shows a mixed window by the sets as logged, and any other by its own reading', () => {
    const mixed = strengthTrends(three([2, null, null]))[0];
    expect(shownTrend(mixed)).toMatchObject({ direction: 'flat', changePct: 0, current: mixed.loggedCurrent, best: mixed.loggedBest });
    // The line on the exercise screen goes by the same reading as the number.
    expect(shownTrend(mixed).series).toEqual(mixed.loggedSeries);
    expect(mixed.loggedSeries).toHaveLength(mixed.sessions);
    expect(mixed.series).not.toEqual(mixed.loggedSeries);
    // The rated first session reads higher than the same sets as logged, so the best differs.
    expect(shownTrend(mixed).best).toBeLessThan(mixed.best);

    const allRated = strengthTrends(three([4, 2, 0]))[0];
    expect(shownTrend(allRated)).toMatchObject({ direction: 'down', current: allRated.current, best: allRated.best });
    const none = strengthTrends(three([null, null, null]))[0];
    expect(shownTrend(none)).toMatchObject({ direction: none.direction, current: none.current });
  });

  it('does not warn on ratings alone, in an all-rated window either', () => {
    // Same weight, a little less in the tank each time: the ratings read it as getting harder, and the
    // trend still says so, but a reserve is a guess that is commonly a rep or two off, and the warning
    // asks the sets as logged. Rating the last session, or not, cannot raise or hide it.
    expect(strengthTrends(three([4, 2, 0]))[0].direction).toBe('down');
    expect(warns(three([4, 2, 0]))).toBe(false);
    expect(warns(three([2, 2, 0]))).toBe(false);
    expect(warns(three([2, 2, null]))).toBe(false);
    expect(warns(three([2, 2, 2]))).toBe(false);
  });

  it('gives the same answer for the same sets however many were rated', () => {
    for (const entries of [falling, three]) {
      const answers = [[null, null, null, null], [2, null, null, null], [2, 2, 2, null], [2, 2, 2, 2], [0, 4, 0, 4]].map(
        (rirs) => warns(entries(rirs))
      );
      expect(new Set(answers).size).toBe(1);
    }
  });

  it('goes by the sets as logged for every way of leaving some ratings out', () => {
    // Every assignment of "nothing", "went to failure" and "three left" across four sessions. Any window
    // with at least one session left unrated is judged by the sets alone: a real fall always warns and
    // identical sets never do, whatever was rated and whichever way round.
    const choices: (number | null)[] = [null, 0, 3];
    let checked = 0;
    for (const a of choices) for (const b of choices) for (const c of choices) for (const d of choices) {
      const ratings = [a, b, c, d];
      if (ratings.every((r) => r !== null)) continue;
      checked++;
      expect(warns(falling(ratings))).toBe(true);
      expect(warns([100, 100, 100, 100].map((weight, i) => lift({ date: `2026-08-0${i + 1}`, weight, reps: '8', rir: ratings[i] })))).toBe(false);
    }
    expect(checked).toBe(3 ** 4 - 2 ** 4);
  });

  it('counts only ratings it can read as rated', () => {
    // A hand-edited or restored row can carry a rating that is not a count of reps; it is read as
    // unrated, so it must not be counted as rated either.
    expect(strengthTrends(three([-1, 1.5, 2]))[0].rated).toBe(1);
    expect(warns(three([-1, 1.5, 2]))).toBe(false);
  });
});

describe('strengthTrends', () => {
  it('says nothing from too few sessions', () => {
    // Two points is a line through noise. Day-to-day estimates move a few per cent on
    // sleep and caffeine alone.
    expect(strengthTrends(sessions([185, 190]))).toEqual([]);
    expect(strengthTrends(sessions(Array(MIN_TREND_SESSIONS).fill(185)))).toHaveLength(1);
  });

  it('reads a climbing lift as climbing', () => {
    const [trend] = strengthTrends(sessions([185, 195, 205, 215]));
    expect(trend.direction).toBe('up');
    expect(trend.changePct).toBeGreaterThan(0);
  });

  it('reads a falling lift as falling', () => {
    const [trend] = strengthTrends(sessions([225, 215, 205, 195]));
    expect(trend.direction).toBe('down');
    expect(trend.changePct).toBeLessThan(0);
  });

  it('calls exactly the meaningful change a rise or a fall, and a hair less nothing', () => {
    // Single reps, so the estimate is the weight itself and the percentages are exact. The
    // threshold is where "noise" stops: at it the lift has moved, just under it has not.
    const up = (to: number) => strengthTrends(sessions([100, 100, to], '1'))[0];
    expect(up(100 + MEANINGFUL_STRENGTH_CHANGE_PCT).direction).toBe('up');
    expect(up(100 + MEANINGFUL_STRENGTH_CHANGE_PCT - 0.1).direction).toBe('flat');
    expect(up(100 - MEANINGFUL_STRENGTH_CHANGE_PCT).direction).toBe('down');
    expect(up(100 - MEANINGFUL_STRENGTH_CHANGE_PCT + 0.1).direction).toBe('flat');
  });

  it('reads a lift going nowhere as flat', () => {
    const [trend] = strengthTrends(sessions([200, 200, 200, 200]));
    expect(trend.direction).toBe('flat');
  });

  it('does not call ordinary noise a decline', () => {
    // A couple of pounds either way is sleep, caffeine and how the bar felt. Flagging that
    // would mean flagging something most weeks, and a warning that always fires is ignored.
    const [trend] = strengthTrends(sessions([200, 202, 198, 199]));
    expect(trend.direction).toBe('flat');
  });

  it('measures from the start of the window to the latest session', () => {
    const [trend] = strengthTrends(sessions([200, 210, 220, 230]));
    expect(trend.sessions).toBe(4);
    expect(trend.current).toBeCloseTo(estimate1RM(230, 5)!, 5);
    expect(trend.best).toBeCloseTo(estimate1RM(230, 5)!, 5);
  });

  it('remembers the best even after it has been lost', () => {
    // The gap between best and current is the thing worth seeing during a cut.
    const [trend] = strengthTrends(sessions([200, 240, 210, 205]));
    expect(trend.best).toBeCloseTo(estimate1RM(240, 5)!, 5);
    expect(trend.current).toBeCloseTo(estimate1RM(205, 5)!, 5);
  });

  it('groups by exercise rather than mixing them into one number', () => {
    const bench = sessions([185, 190, 195, 200]);
    const squat = sessions([225, 235, 245, 255]).map((e) => ({ ...e, exerciseName: 'Goblet Squat' }));
    const trends = strengthTrends([...bench, ...squat]);
    expect(trends.map((t) => t.exerciseName).sort()).toEqual(['Barbell Bench Press', 'Goblet Squat']);
  });

  it('skips exercises it cannot estimate at all', () => {
    // Bodyweight and band movements are most of the library, and a trend list padded with
    // nulls would be a list nobody reads.
    const bodyweight = sessions([0, 0, 0, 0]).map((e) => ({
      ...e,
      exerciseName: 'Push-ups',
      weight: null,
      reps: '12,10,9',
    }));
    expect(strengthTrends(bodyweight)).toEqual([]);
  });

  it('puts the falling lifts first, because those are the ones to act on', () => {
    const bench = sessions([225, 215, 205, 195]);
    const squat = sessions([185, 195, 205, 215]).map((e) => ({ ...e, exerciseName: 'Goblet Squat' }));
    expect(strengthTrends([...squat, ...bench])[0].direction).toBe('down');
  });

  it('does not care what order it was given the sessions in', () => {
    const rising = sessions([185, 195, 205, 215]);
    expect(strengthTrends([...rising].reverse())[0].direction).toBe('up');
  });

  it('uses only the most recent sessions, not your whole history', () => {
    // A lift that fell for a month and has been climbing since is climbing. Averaged over
    // a year it would read as flat forever.
    const long = sessions([300, 280, 260, 185, 195, 205, 215]);
    expect(strengthTrends(long, { window: 4 })[0].direction).toBe('up');
  });
});

describe('excluded sessions', () => {
  it('leaves a deload session out of the trend', () => {
    // The deload prescribes the same weight for fewer sets, stopping short of failure, so
    // the estimate drops by about 5% -- past the 3% that means "strength is drifting down".
    // Counting it would have the app warn about the consequences of its own instruction,
    // in the same words it would use if the deficit really had gone too far.
    const hard = sessions([200, 200, 200, 200], '5,5,5');
    const deload = lift({ date: '2026-07-20', weight: 200, reps: '3,3' });
    const withDeload = [...hard, deload];

    expect(strengthTrends(withDeload)[0].direction).toBe('down');
    expect(strengthTrends(withDeload, { excludeDates: new Set([deload.date]) })[0].direction).toBe('flat');
  });

  it('does not count an excluded session toward the minimum', () => {
    // Otherwise a lift trained only during a deload week would report a trend drawn from
    // sessions that were all thrown away.
    const all = sessions([200, 200, 200]);
    const excluded = new Set(all.map((e) => e.date));
    expect(strengthTrends(all, { excludeDates: excluded })).toEqual([]);
  });

  it('reports how many sessions in the window were rated', () => {
    // The screen says which reading the number came from, and it has to describe the
    // sessions the trend actually used rather than every session on file.
    const sessionsList = sessions([200, 200, 200, 200]);
    const rated = sessionsList.map((entry, i) => (i >= 2 ? { ...entry, rir: 2 } : entry));
    expect(strengthTrends(rated)[0].rated).toBe(2);
    expect(strengthTrends(sessionsList)[0].rated).toBe(0);
  });

  it('changes nothing when the set is empty', () => {
    const rising = sessions([185, 195, 205, 215]);
    expect(strengthTrends(rising, { excludeDates: new Set() })).toEqual(strengthTrends(rising));
  });
});

describe('regressingLifts', () => {
  it('picks out only the ones going backwards', () => {
    const trends = strengthTrends([
      ...sessions([225, 215, 205, 195]),
      ...sessions([185, 195, 205, 215]).map((e) => ({ ...e, exerciseName: 'Goblet Squat' })),
    ]);
    expect(regressingLifts(trends).map((t) => t.exerciseName)).toEqual(['Barbell Bench Press']);
  });

  it('is empty when everything is holding', () => {
    expect(regressingLifts(strengthTrends(sessions([200, 200, 200, 200])))).toEqual([]);
  });
});

describe('strengthSignal', () => {
  const falling = () => strengthTrends(sessions([225, 215, 205, 195]));

  describe('a lift you have stopped doing', () => {
    // The trend reads the last five sessions however old, so a lift rotated out in January was still
    // named in November. Only lifts done in the last four weeks are named.
    const LAST = '2026-06-04'; // the last of `falling()`'s sessions

    it('is named up to four weeks after its last session', () => {
      expect(strengthSignal(falling(), 'cut', '2026-07-02')!.lifts).toEqual(['Barbell Bench Press']);
    });

    it('is not named once more than four weeks have passed', () => {
      expect(strengthSignal(falling(), 'cut', '2026-07-03')).toBeNull();
      expect(strengthSignal(falling(), 'cut', '2026-11-30')).toBeNull();
    });

    it('drops out of a warning that still names a lift you are doing', () => {
      const current = sessions([225, 215, 205, 195]).map((e) => ({ ...e, exerciseName: 'Dumbbell Press', date: e.date.replace('2026-06', '2026-07') }));
      const signal = strengthSignal(strengthTrends([...sessions([225, 215, 205, 195]), ...current]), 'cut', '2026-07-20')!;
      expect(signal.lifts).toEqual(['Dumbbell Press']);
      expect(signal.rationale).toMatch(/^Dumbbell Press is below/);
    });

    it('goes by the latest session even when the sessions arrive newest first, as the query returns them', () => {
      const newestFirst = sessions([225, 215, 205, 195]).reverse();
      expect(strengthTrends(newestFirst)[0].lastDate).toBe(LAST);
      expect(strengthSignal(strengthTrends(newestFirst), 'cut', '2026-07-02')!.lifts).toEqual(['Barbell Bench Press']);
    });

    it('still shows its trend, which is a record and not a warning', () => {
      const [trend] = falling();
      expect(trend.direction).toBe('down');
      expect(trend.lastDate).toBe(LAST);
    });
  });
  const holding = () => strengthTrends(sessions([200, 202, 198, 199]));

  it('says nothing when nothing is wrong', () => {
    expect(signalAsOfLast(holding(), 'cut')).toBeNull();
    expect(signalAsOfLast([], 'cut')).toBeNull();
  });

  it('reads a falling lift during a cut as the deficit biting', () => {
    // The whole reason this exists. Strength is the earliest readout of whether muscle is
    // being kept, and it moves before the scale can tell you anything -- weight is
    // confounded by water and glycogen for weeks at a time.
    const signal = signalAsOfLast(falling(), 'cut')!;
    expect(signal.headline).toMatch(/strength/i);
    // Deficit specifically, not the looser "recovery" the maintenance message also uses --
    // otherwise both branches satisfy the same assertion and the phase could be ignored
    // entirely without a test noticing.
    expect(signal.rationale).toMatch(/deficit/i);
    expect(signal.rationale).toMatch(/protein/i);
    expect(signal.lifts).toEqual(['Barbell Bench Press']);
  });

  it('reads a falling lift at maintenance as a training problem, not a food one', () => {
    // At maintenance the calories are not the suspect, so pointing at them would send you
    // to fix the wrong thing.
    const signal = signalAsOfLast(falling(), 'maintain')!;
    expect(signal.rationale).not.toMatch(/deficit/i);
    expect(signal.rationale).toMatch(/recovery|sleep|deload|volume/i);
  });

  it('names every lift that is falling, not just the first', () => {
    const trends = strengthTrends([
      ...sessions([225, 215, 205, 195]),
      ...sessions([315, 300, 290, 275]).map((e) => ({ ...e, exerciseName: 'Barbell Deadlift' })),
    ]);
    expect(signalAsOfLast(trends, 'cut')!.lifts).toHaveLength(2);
  });
});

describe('the thresholds', () => {
  it('needs a change bigger than day-to-day noise before it says anything', () => {
    expect(MEANINGFUL_STRENGTH_CHANGE_PCT).toBeGreaterThanOrEqual(2);
    expect(MEANINGFUL_STRENGTH_CHANGE_PCT).toBeLessThanOrEqual(6);
  });

  it('needs enough sessions to draw a line through', () => {
    expect(MIN_TREND_SESSIONS).toBeGreaterThanOrEqual(3);
  });
});

describe('two programs on one date (item 30a)', () => {
  const on = (date: string, weight: number, rir: number | null = null) => lift({ date, weight, reps: '5', rir });
  const days = ['2026-06-01', '2026-06-03', '2026-06-05'];

  it('counts the date once, by its strongest row, whichever comes first', () => {
    const strong = days.map((date) => on(date, 200));
    const light = days.map((date) => on(date, 100));
    const [alone] = strengthTrends(strong);

    expect(strengthTrends([...strong, ...light])).toEqual([alone]);
    expect(strengthTrends([...light, ...strong])).toEqual([alone]);
  });

  // Each case is [weight, reps in reserve] for the two rows of every date.
  it.each([
    ['a weaker rated row first', [100, 1], [200, null], 0],
    ['a weaker rated row last', [200, null], [100, 1], 0],
    ['a stronger rated row last', [100, null], [200, 1], 3],
    ['a tie, rated last', [200, null], [200, 0], 3],
    ['a tie, rated first', [200, 0], [200, null], 3],
  ] as const)('counts a date as rated by its strongest row: %s', (_name, a, b, rated) => {
    const rows = days.flatMap((date) => [on(date, a[0], a[1]), on(date, b[0], b[1])]);

    expect(strengthTrends(rows)[0].rated).toBe(rated);
  });

  it('takes the sets as logged from the heaviest row, even when a lighter rated row reads higher', () => {
    const rows = days.flatMap((date) => [on(date, 105, 3), on(date, 110)]);
    const [trend] = strengthTrends(rows);

    expect(trend.sessions).toBe(3);
    expect(trend.current).toBeCloseTo(105 * (1 + 8 / 30));
    expect(trend.loggedCurrent).toBeCloseTo(110 * (1 + 5 / 30));
    expect(trend.rated).toBe(3);
  });
});

describe('newBests', () => {
  const set = (date: string, weight: number | null, over: Partial<StrengthSet> = {}): StrengthSet => ({
    date,
    exerciseName: 'Deadlift',
    weight,
    loadLabel: null,
    reps: '1',
    assisted: false,
    rir: null,
    ...over,
  });

  it('dates each session that beat everything before it, the first being only a starting point', () => {
    const lifts = [set('2026-03-01', 200), set('2026-03-08', 210), set('2026-03-15', 205), set('2026-03-22', 220)];
    expect(newBests(lifts)).toEqual([
      { date: '2026-03-08', exerciseName: 'Deadlift', lb: 210 },
      { date: '2026-03-22', exerciseName: 'Deadlift', lb: 220 },
    ]);
  });

  it('is not one for matching the best, or for a fraction of a pound', () => {
    const lifts = [set('2026-03-01', 200), set('2026-03-08', 200), set('2026-03-15', 200.4)];
    expect(newBests(lifts)).toEqual([]);
  });

  it('reads the sets as logged, whatever was said to be left in the tank', () => {
    const lifts = [set('2026-03-01', 200, { reps: '5' }), set('2026-03-08', 200, { reps: '5', rir: 3 })];
    expect(newBests(lifts)).toEqual([]);
  });

  it('keeps each exercise to itself, takes a day once, and puts the biggest jump of a day last', () => {
    const bench = { exerciseName: 'Bench' };
    const lifts = [
      set('2026-03-08', 150, bench),
      set('2026-03-08', 230),
      set('2026-03-08', 240),
      set('2026-03-08', 225),
      set('2026-03-01', 100, bench),
      set('2026-03-01', 200),
    ];
    expect(newBests(lifts)).toEqual([
      { date: '2026-03-08', exerciseName: 'Deadlift', lb: 240 },
      { date: '2026-03-08', exerciseName: 'Bench', lb: 150 },
    ]);
  });

  it('measures against the best so far, not the last session', () => {
    const lifts = [set('2026-03-01', 200), set('2026-03-08', 220), set('2026-03-15', 205), set('2026-03-22', 210)];
    expect(newBests(lifts).map((b) => b.lb)).toEqual([220]);
  });

  it('leaves out what cannot be estimated', () => {
    const lifts = [set('2026-03-01', 200), set('2026-03-08', 300, { assisted: true }), set('2026-03-15', null)];
    expect(newBests(lifts)).toEqual([]);
  });
});
