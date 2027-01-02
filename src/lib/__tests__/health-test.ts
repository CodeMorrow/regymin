import {
  buildAuthRequest,
  describeHealthCheck,
  describeUnreadable,
  distanceInMiles,
  durationInSeconds,
  HEALTH_READ_TYPES,
  latestQuantity,
  sleepWindowFor,
  mergeHealthIntoEntry,
  keptRuns,
  runFromWorkouts,
  sumQuantity,
  totalSleepHours,
  type HealthDay,
  type QuantitySample,
  type RunWorkout,
  clipToWindow,
} from '@/lib/health';

import { makeEntry } from './fixtures';

const EMPTY_HEALTH: HealthDay = {
  weightLb: null,
  steps: null,
  sleepHours: null,
  calories: null,
  proteinG: null,
  waterOz: null,
  runDistanceMi: null,
  runDurationSec: null,
};

describe('buildAuthRequest', () => {
  it('is a named struct, not a bare array', () => {
    // Regression guard for a crash, not a thrown error: the native side expects
    // { toShare?, toRead? }, and handing it an array took the whole app down.
    const request = buildAuthRequest();
    expect(Array.isArray(request)).toBe(false);
    expect(Array.isArray(request.toRead)).toBe(true);
  });

  it('asks to write water and nothing else', () => {
    // A second writer makes duplicates, so the one exception is a drink confirmed by a tap.
    expect(buildAuthRequest().toShare).toEqual(['HKQuantityTypeIdentifierDietaryWater']);
  });

  it('requests exactly the types the Log screen fills', () => {
    expect([...HEALTH_READ_TYPES]).toEqual([
      'HKQuantityTypeIdentifierBodyMass',
      'HKQuantityTypeIdentifierStepCount',
      'HKQuantityTypeIdentifierDietaryEnergyConsumed',
      'HKQuantityTypeIdentifierDietaryProtein',
      'HKQuantityTypeIdentifierDietaryWater',
      'HKCategoryTypeIdentifierSleepAnalysis',
      'HKWorkoutTypeIdentifier',
      'HKQuantityTypeIdentifierDistanceWalkingRunning',
    ]);
  });
});

/** A sample from one source over a window of the day. Hours are local-naive so the test
 *  reads as a timeline rather than as timezone arithmetic. */
function sample(quantity: number, fromHour: number, toHour: number, source = 'phone'): QuantitySample {
  return {
    quantity,
    start: `2026-08-10T${String(fromHour).padStart(2, '0')}:00:00.000Z`,
    end: `2026-08-10T${String(toHour).padStart(2, '0')}:00:00.000Z`,
    source,
    fromWatch: source === 'watch',
  };
}

/** Like `sample`, but to the minute: `span(3000, '08:00', '09:00', 'phone')`. */
function span(quantity: number, from: string, to: string, source = 'phone'): QuantitySample {
  return {
    quantity,
    start: `2026-08-10T${from}:00.000Z`,
    end: `2026-08-10T${to}:00.000Z`,
    source,
    fromWatch: source === 'watch',
  };
}

describe('sumQuantity', () => {
  it('adds every sample in the day', () => {
    // Steps and nutrition arrive as many samples, not one daily total.
    expect(sumQuantity([sample(2100, 8, 9), sample(3400, 12, 13), sample(900, 18, 19)])).toBe(6400);
  });

  it('returns null for no samples rather than zero', () => {
    // "No data" and "genuinely zero" must stay distinguishable: a null leaves the field
    // blank for you to fill, where a 0 would look like a logged day of eating nothing.
    expect(sumQuantity([])).toBeNull();
  });

  it('keeps a real zero', () => {
    expect(sumQuantity([sample(0, 8, 9)])).toBe(0);
  });

  it('does not count the same walk twice when a watch and a phone both saw it', () => {
    // The bug this exists to prevent: wearing a Watch and carrying the phone records the
    // same steps twice, and a naive sum reported 15,405 for a day Health showed as 8,206.
    // The same rule totalSleepHours already applies to overlapping sleep samples.
    expect(
      sumQuantity([
        sample(4000, 8, 9, 'watch'),
        sample(3800, 8, 9, 'phone'),
        sample(2000, 14, 15, 'watch'),
        sample(1900, 14, 15, 'phone'),
      ])
    ).toBe(6000);
  });

  it('prefers the watch, which is the one actually on you', () => {
    expect(sumQuantity([sample(3800, 8, 9, 'phone'), sample(4000, 8, 9, 'watch')])).toBe(4000);
  });

  it('still counts a stretch only the phone saw', () => {
    // Watch on the charger for an hour. Those steps are real and must not be dropped
    // along with the duplicates.
    expect(
      sumQuantity([sample(4000, 8, 9, 'watch'), sample(4000, 8, 9, 'phone'), sample(1200, 20, 21, 'phone')])
    ).toBe(5200);
  });

  it('counts only the part of a sample that the preferred source does not already cover', () => {
    // Sources rarely align exactly. The Watch has 8-10 and the phone 9-11: the hour they share is
    // the Watch's, and the phone's other hour is steps only it saw. Dropping the whole phone sample
    // for brushing the Watch's would lose them; adding both would count the shared hour twice.
    expect(sumQuantity([sample(4000, 8, 10, 'watch'), sample(3800, 9, 11, 'phone')])).toBe(4000 + 1900);
  });

  it('does not lose most of a long sample to a short one inside it', () => {
    // 3000 steps over an hour from the phone, and 150 from the Watch for 15 minutes of it. The
    // total was 150: the whole phone sample was dropped for overlapping at all. Three quarters of
    // that hour has only the phone in it.
    expect(sumQuantity([span(3000, '08:00', '09:00', 'phone'), span(150, '08:30', '08:45', 'watch')])).toBe(2400);
  });

  it('counts nothing of a sample that lies entirely inside a preferred one', () => {
    expect(sumQuantity([sample(4000, 8, 10, 'watch'), span(900, '08:30', '09:00', 'phone')])).toBe(4000);
  });

  it('counts a stretch once however many sources cover it, each yielding to the one before', () => {
    // Watch 8-9; phone 8:30-9:30 adds only 9:00-9:30; a third source 9-10 adds only 9:30-10. Each
    // later sample is judged against everything already counted, not only against the first.
    expect(
      sumQuantity([
        span(1000, '08:00', '09:00', 'watch'),
        span(2000, '08:30', '09:30', 'phone'),
        span(1000, '09:00', '10:00', 'zzz'),
      ])
    ).toBe(1000 + 1000 + 500);
  });

  it('judges each sample against everything already counted, not just the last', () => {
    // Watch 8-9 and phone 9-10 do not touch. A third source's 8:30-9:30 is covered by both: half by
    // the Watch, half by the phone, so none of it is new. Judged against the phone alone it would add half.
    expect(
      sumQuantity([
        span(1000, '08:00', '09:00', 'watch'),
        span(1000, '09:00', '10:00', 'phone'),
        span(1000, '08:30', '09:30', 'zzz'),
      ])
    ).toBe(2000);
  });

  it('never takes anything away for a sample that lies inside stretches that overlap each other', () => {
    // Watch 8-9 and phone 8:30-9:30 overlap one another; a third source's 8:30-9:00 is inside both.
    // The shared half hour has to be counted as covered once, or the third sample would be judged
    // twice covered and subtract from the day.
    expect(
      sumQuantity([
        span(1000, '08:00', '09:00', 'watch'),
        span(2000, '08:30', '09:30', 'phone'),
        span(600, '08:30', '09:00', 'zzz'),
      ])
    ).toBe(1000 + 1000);
  });

  it('gives the same total whatever order the samples arrive in', () => {
    const samples = [
      span(1000, '08:00', '09:00', 'watch'),
      span(2000, '08:30', '09:30', 'phone'),
      span(1000, '09:00', '10:00', 'zzz'),
    ];
    expect(sumQuantity([...samples].reverse())).toBe(sumQuantity(samples));
    expect(sumQuantity([samples[1], samples[2], samples[0]])).toBe(sumQuantity(samples));
  });

  it('never counts more than the samples held, however they overlap', () => {
    const samples = [span(1000, '08:00', '10:00', 'watch'), span(1000, '08:00', '10:00', 'phone'), span(1000, '09:00', '11:00', 'zzz')];
    const total = sumQuantity(samples)!;
    expect(total).toBeLessThanOrEqual(3000);
    expect(total).toBeGreaterThanOrEqual(1000);
  });

  it('drops a single reading that falls inside a preferred sample, and keeps one outside it', () => {
    // A reading with no duration cannot be shared out, so it is all or nothing: its instant is
    // either covered by a preferred sample or it is not.
    expect(sumQuantity([sample(4000, 8, 10, 'watch'), span(300, '09:00', '09:00', 'mfp')])).toBe(4000);
    expect(sumQuantity([sample(4000, 8, 10, 'watch'), span(300, '11:00', '11:00', 'mfp')])).toBe(4300);
  });

  it('keeps a single reading at the very start or end of a preferred sample, which is not inside it', () => {
    expect(sumQuantity([sample(4000, 8, 10, 'watch'), span(300, '08:00', '08:00', 'mfp')])).toBe(4300);
    expect(sumQuantity([sample(4000, 8, 10, 'watch'), span(300, '10:00', '10:00', 'mfp')])).toBe(4300);
  });

  it('treats a single reading at the join of two touching stretches as inside them', () => {
    // Watch 8-9 and phone 9-10 meet at 9:00, and together they cover 8-10. A reading at 9:00 is inside
    // that, so it is dropped; judged against each stretch alone it would sit on both their edges and
    // be kept. (Stretches that touch have to be treated as one.)
    expect(
      sumQuantity([
        span(1000, '08:00', '09:00', 'watch'),
        span(1000, '09:00', '10:00', 'phone'),
        span(300, '09:00', '09:00', 'zzz'),
      ])
    ).toBe(2000);
  });

  it('treats touching stretches as joined whichever of them was counted first', () => {
    // The same join as above, but the stretch counted second lies earlier in time: source 'a' has
    // 9-10 and is judged first, then 'b' has 8-9, then a reading at the 9:00 where they meet.
    expect(
      sumQuantity([
        span(1000, '09:00', '10:00', 'a'),
        span(1000, '08:00', '09:00', 'b'),
        span(300, '09:00', '09:00', 'c'),
      ])
    ).toBe(2000);
  });

  it('judges the shorter window first when one source has two samples starting together', () => {
    // Equal quantities, so only the end can decide. Shorter first: 1000, then the longer adds the
    // half of its window the shorter did not cover.
    const short = span(1000, '08:00', '09:00', 'phone');
    const long = span(1000, '08:00', '10:00', 'phone');
    expect(sumQuantity([short, long])).toBe(1500);
    expect(sumQuantity([long, short])).toBe(1500);
  });

  it('judges the larger quantity first when one source has two samples over the same window', () => {
    // Same source, same window, different quantities: only the quantity can decide, and the larger is
    // the one kept, so that a duplicate with a smaller figure never replaces it.
    const small = span(1000, '08:00', '09:00', 'phone');
    const large = span(3000, '08:00', '09:00', 'phone');
    expect(sumQuantity([small, large])).toBe(3000);
    expect(sumQuantity([large, small])).toBe(3000);
  });

  it('is the same whichever order samples arrive in, even from one source with the same start', () => {
    // One source, two samples starting together with different windows: the order they arrive in must
    // not decide which is judged first, or the day's total would change between reads.
    const short = span(1000, '08:00', '09:00', 'phone');
    const long = span(3000, '08:00', '10:00', 'phone');
    expect(sumQuantity([short, long])).toBe(sumQuantity([long, short]));
  });

  it('keeps a sample whose times it cannot read, whole', () => {
    expect(sumQuantity([{ ...sample(500, 8, 9, 'phone'), start: 'not a time' }, sample(4000, 8, 9, 'watch')])).toBe(4500);
  });

  it('keeps samples that merely touch end to end', () => {
    // 8-9 and 9-10 are consecutive, not overlapping. Treating a shared boundary as an
    // overlap would silently halve a day recorded as back-to-back hours.
    expect(sumQuantity([sample(1000, 8, 9, 'watch'), sample(1000, 9, 10, 'phone')])).toBe(2000);
  });

  it('adds nutrition from two apps logged at different times', () => {
    // Not everything with several sources is a duplicate: two meals logged an hour apart
    // by different apps are two meals.
    expect(sumQuantity([sample(600, 12, 12, 'mfp'), sample(800, 18, 18, 'other')])).toBe(1400);
  });

  it('is deterministic when neither source is a watch', () => {
    // Two phones, or two apps recording the same window. Something has to win, and it must
    // be the same something every time or the daily total would flicker between reads.
    const first = sumQuantity([sample(500, 8, 9, 'a'), sample(700, 8, 9, 'b')]);
    const second = sumQuantity([sample(700, 8, 9, 'b'), sample(500, 8, 9, 'a')]);
    expect(first).toBe(second);
  });
});

describe('latestQuantity', () => {
  it('takes the most recent sample, not a sum or average', () => {
    // Weighing twice in a morning should read as the last value, not their total.
    const samples = [
      { quantity: 229.4, date: '2026-08-10T06:10:00Z' },
      { quantity: 228.6, date: '2026-08-10T07:30:00Z' },
      { quantity: 229.0, date: '2026-08-10T06:50:00Z' },
    ];
    expect(latestQuantity(samples)).toBe(228.6);
  });

  it('returns null with no samples', () => {
    expect(latestQuantity([])).toBeNull();
  });
});

describe('totalSleepHours', () => {
  it('counts only asleep samples, not time in bed', () => {
    // HealthKit records "in bed" alongside the asleep stages. Counting both would inflate
    // sleep by however long you read before falling asleep.
    const samples = [
      { start: '2026-08-09T22:00:00Z', end: '2026-08-10T06:00:00Z', asleep: false }, // in bed
      { start: '2026-08-09T22:30:00Z', end: '2026-08-10T05:30:00Z', asleep: true },
    ];
    expect(totalSleepHours(samples)).toBe(7);
  });

  it('merges overlapping samples instead of double counting', () => {
    // An Apple Watch and an iPhone both writing sleep for the same night is normal, and
    // naive summing would report 12 hours for a 7 hour night.
    const samples = [
      { start: '2026-08-09T22:30:00Z', end: '2026-08-10T03:00:00Z', asleep: true },
      { start: '2026-08-09T23:00:00Z', end: '2026-08-10T05:30:00Z', asleep: true },
    ];
    expect(totalSleepHours(samples)).toBe(7);
  });

  it('adds genuinely separate stretches', () => {
    // Waking in the night splits sleep into segments that should still total correctly.
    const samples = [
      { start: '2026-08-09T22:00:00Z', end: '2026-08-10T01:00:00Z', asleep: true },
      { start: '2026-08-10T02:00:00Z', end: '2026-08-10T06:00:00Z', asleep: true },
    ];
    expect(totalSleepHours(samples)).toBe(7);
  });

  it('rounds to one decimal', () => {
    const samples = [{ start: '2026-08-09T22:00:00Z', end: '2026-08-10T05:20:00Z', asleep: true }];
    expect(totalSleepHours(samples)).toBe(7.3);
  });

  it('returns null when nothing was recorded', () => {
    expect(totalSleepHours([])).toBeNull();
    expect(totalSleepHours([{ start: '2026-08-09T22:00:00Z', end: '2026-08-10T06:00:00Z', asleep: false }])).toBeNull();
  });
});

describe('sleepWindowFor', () => {
  it('spans the night before the wake date, not the calendar day', () => {
    // You fall asleep the evening before you wake. A midnight-to-midnight window would
    // miss most of the night, which is why sleep is read noon to noon instead.
    const { from, to } = sleepWindowFor('2026-08-11');
    expect(from.getDate()).toBe(10);
    expect(from.getHours()).toBe(12);
    expect(to.getDate()).toBe(11);
    expect(to.getHours()).toBe(12);
  });

  it('covers a full 24 hours', () => {
    const { from, to } = sleepWindowFor('2026-08-11');
    expect(to.getTime() - from.getTime()).toBe(24 * 60 * 60 * 1000);
  });

  it('handles a month boundary', () => {
    const { from } = sleepWindowFor('2026-09-01');
    expect(from.getMonth()).toBe(7); // August, zero-indexed
    expect(from.getDate()).toBe(31);
  });
});

describe('mergeHealthIntoEntry', () => {
  const health: HealthDay = {
    weightLb: 228.6,
    steps: 9100,
    sleepHours: 7.2,
    calories: 2380,
    proteinG: 198,
    waterOz: 96,
    runDistanceMi: 3.1,
    runDurationSec: 1620,
  };

  it('fills fields you have not entered', () => {
    const merged = mergeHealthIntoEntry(makeEntry('2026-08-10'), health);
    expect(merged).toMatchObject({ weight: 228.6, steps: 9100, sleepHours: 7.2, calories: 2380, protein: 198, water: 96 });
  });

  it('fills the run you did not type in', () => {
    const merged = mergeHealthIntoEntry(makeEntry('2026-08-10'), health);
    expect(merged).toMatchObject({ runDistanceMi: 3.1, runDurationSec: 1620 });
  });

  it('never overwrites a run you typed, a field at a time', () => {
    // You timed it on a different watch, or corrected the distance: what you typed stands, and
    // the field you left blank still fills.
    const merged = mergeHealthIntoEntry(makeEntry('2026-08-10', { runDistanceMi: 4 }), health);
    expect(merged.runDistanceMi).toBe(4);
    expect(merged.runDurationSec).toBe(1620);
  });

  it('never overwrites a time you typed either, and still fills the distance', () => {
    const merged = mergeHealthIntoEntry(makeEntry('2026-08-10', { runDurationSec: 1500 }), health);
    expect(merged.runDurationSec).toBe(1500);
    expect(merged.runDistanceMi).toBe(3.1);
  });

  it('treats a typed zero-mile run as an entry, not a blank', () => {
    expect(mergeHealthIntoEntry(makeEntry('2026-08-10', { runDistanceMi: 0 }), health).runDistanceMi).toBe(0);
  });

  it('never overwrites a value you entered', () => {
    // The whole point of being able to type a number is that it wins. Health is a
    // convenience, not an authority -- if you corrected a bad scale reading, it stands.
    const stored = makeEntry('2026-08-10', { weight: 231, calories: 2600 });
    const merged = mergeHealthIntoEntry(stored, health);
    expect(merged.weight).toBe(231);
    expect(merged.calories).toBe(2600);
    // Untouched fields still fill in.
    expect(merged.steps).toBe(9100);
  });

  it('treats a stored zero as a real entry, not a blank', () => {
    // Zero water logged is a statement; it must not be replaced by Health's number.
    const merged = mergeHealthIntoEntry(makeEntry('2026-08-10', { water: 0 }), health);
    expect(merged.water).toBe(0);
  });

  it('leaves the entry untouched when Health has nothing', () => {
    const stored = makeEntry('2026-08-10', { weight: 230 });
    expect(mergeHealthIntoEntry(stored, EMPTY_HEALTH)).toEqual(stored);
  });

  it('never touches fields Health does not provide', () => {
    // Energy rating, workout type and notes only ever come from you.
    const stored = makeEntry('2026-08-10', { energyRating: 4, workoutType: 'Upper 1', notes: 'felt strong' });
    const merged = mergeHealthIntoEntry(stored, health);
    expect(merged).toMatchObject({ energyRating: 4, workoutType: 'Upper 1', notes: 'felt strong' });
  });

  it('keeps the date it was given', () => {
    expect(mergeHealthIntoEntry(makeEntry('2026-08-10'), health).date).toBe('2026-08-10');
  });
});

/** A run from one source, in local-naive hours like `sample`. */
function run(distanceMi: number | null, durationSec: number | null, fromHour: number, toHour: number, source = 'watch'): RunWorkout {
  return {
    distanceMi,
    durationSec,
    start: `2026-08-10T${String(fromHour).padStart(2, '0')}:00:00.000Z`,
    end: `2026-08-10T${String(toHour).padStart(2, '0')}:00:00.000Z`,
    source,
    fromWatch: source === 'watch',
  };
}

describe('runFromWorkouts', () => {
  it('is null for both when there was no run, rather than zero', () => {
    // A day with no run is a day with no run; a 0 would read as a run you logged.
    expect(runFromWorkouts([])).toEqual({ distanceMi: null, durationSec: null });
  });

  it('reads one run as it is', () => {
    expect(runFromWorkouts([run(3.1, 1620, 7, 8)])).toEqual({ distanceMi: 3.1, durationSec: 1620 });
  });

  it('adds every run in the day, which is the volume', () => {
    expect(runFromWorkouts([run(3, 1500, 7, 8), run(2, 1000, 18, 19)])).toEqual({
      distanceMi: 5,
      durationSec: 2500,
    });
  });

  it('counts consecutive runs as two, not as one overlapping pair', () => {
    // 7-8 and 8-9 touch; only a genuine overlap is a duplicate.
    expect(runFromWorkouts([run(3, 1500, 7, 8), run(2, 1000, 8, 9)])).toEqual({ distanceMi: 5, durationSec: 2500 });
  });

  it('counts a run once when the Watch and another app both recorded it, and the Watch wins', () => {
    // Strava writing a copy of the same run back to Health. The numbers differ so the
    // assertion says which one was kept.
    const day = runFromWorkouts([run(3.2, 1650, 7, 8, 'strava'), run(3.1, 1620, 7, 8, 'watch')]);
    expect(day).toEqual({ distanceMi: 3.1, durationSec: 1620 });
  });

  it('does not depend on the order the samples arrive in', () => {
    const a = run(3, 1500, 7, 8);
    const b = run(2, 1000, 18, 19);
    const dupe = run(3.3, 1700, 7, 8, 'strava');
    expect(runFromWorkouts([a, b, dupe])).toEqual(runFromWorkouts([dupe, b, a]));
  });

  it('leaves distance blank for a treadmill run that recorded none, and keeps the time', () => {
    // Null is not zero: no distance was measured, which is not a zero-mile run.
    expect(runFromWorkouts([run(null, 1800, 7, 8)])).toEqual({ distanceMi: null, durationSec: 1800 });
  });

  it('gives no distance when only some runs measured one, since the sum would be short', () => {
    // 3 mi next to the time of two runs reads as half the real pace, and Save keeps it.
    expect(runFromWorkouts([run(3, 1500, 7, 8), run(null, 1200, 18, 19)])).toEqual({
      distanceMi: null,
      durationSec: 2700,
    });
  });

  it('gives no time when only some runs measured one, for the same reason', () => {
    expect(runFromWorkouts([run(3, 1500, 7, 8), run(2, null, 18, 19)])).toEqual({
      distanceMi: 5,
      durationSec: null,
    });
  });

  describe('two copies of one run with different figures', () => {
    // Same source, same window: nothing about when or who separates them, so the order Health returned
    // them in used to decide which was kept. The most complete copy wins whatever the order.
    const both = (a: ReturnType<typeof run>, b: ReturnType<typeof run>) => [runFromWorkouts([a, b]), runFromWorkouts([b, a])];

    it('prefers the copy that has a distance', () => {
      const [x, y] = both(run(null, 1700, 7, 8, 'strava'), run(3, 1500, 7, 8, 'strava'));
      expect(x).toEqual({ distanceMi: 3, durationSec: 1500 });
      expect(y).toEqual(x);
    });

    it('then the longer one', () => {
      const [x, y] = both(run(3, 1500, 7, 8, 'strava'), run(3.3, 1600, 7, 8, 'strava'));
      expect(x).toEqual({ distanceMi: 3.3, durationSec: 1600 });
      expect(y).toEqual(x);
    });

    it('does not let a recorded zero count as having a distance', () => {
      // A statistic that summed to 0 is not a distance; it must not beat a copy that has 3.1 miles.
      const [x, y] = both(run(0, 1700, 7, 8, 'strava'), run(3.1, 1500, 7, 8, 'strava'));
      expect(x).toEqual({ distanceMi: 3.1, durationSec: 1500 });
      expect(y).toEqual(x);
    });

    it('settles a tie between a copy whose distance could not be read and one that has none', () => {
      // Same figures, so the order Health returned them in must not change what the day reports.
      const unreadable = { ...run(null, 1700, 7, 8, 'strava'), distanceUnreadable: true };
      const plain = run(null, 1700, 7, 8, 'strava');
      expect(keptRuns([unreadable, plain])).toEqual(keptRuns([plain, unreadable]));
      expect(keptRuns([plain, unreadable])[0].distanceUnreadable).toBe(true);
    });

    it('puts the longer copy ahead of the further one', () => {
      // Duration comes before distance, so the order of the two rules is pinned.
      const [x, y] = both(run(3.3, 1500, 7, 8, 'strava'), run(3, 1600, 7, 8, 'strava'));
      expect(x).toEqual({ distanceMi: 3, durationSec: 1600 });
      expect(y).toEqual(x);
    });

    it('then the further one, when they ran the same time', () => {
      const [x, y] = both(run(3, 1500, 7, 8, 'strava'), run(3.2, 1500, 7, 8, 'strava'));
      expect(x).toEqual({ distanceMi: 3.2, durationSec: 1500 });
      expect(y).toEqual(x);
    });
  });

  it('does not let an empty copy of a run displace the real one', () => {
    // The Watch's copy recorded nothing and overlaps a phone copy that has the run. Choosing the
    // preferred copy first kept the empty one and then dropped it, and the day came out blank.
    expect(runFromWorkouts([run(0, 0, 7, 8, 'watch'), run(3.1, 1620, 7, 8, 'strava')])).toEqual({
      distanceMi: 3.1,
      durationSec: 1620,
    });
  });

  it('gives no totals when a run could not be read at all, rather than treating it as no run', () => {
    // Neither value came through: a run we cannot see, not one that recorded nothing, and the other
    // run's figures alone would be the day's short total. HealthKit always sends a duration in seconds,
    // so no real read gets here today; this is the guard if one ever does.
    expect(runFromWorkouts([run(3, 1500, 7, 8), run(null, null, 18, 19)])).toEqual({
      distanceMi: null,
      durationSec: null,
    });
    expect(runFromWorkouts([run(3, 1500, 7, 8), run(NaN, Infinity, 18, 19)])).toEqual({
      distanceMi: null,
      durationSec: null,
    });
  });

  it('keeps a run with a time and a distance of zero, which an indoor run can report', () => {
    // A statistic that sums to 0 is still a run with a time. Dropping it would show the other run's
    // figures alone as the day, short, and Save would keep them.
    expect(runFromWorkouts([run(3, 1500, 7, 8), run(0, 1800, 18, 19)])).toEqual({
      distanceMi: null,
      durationSec: 3300,
    });
    expect(runFromWorkouts([run(0, 1800, 7, 8)])).toEqual({ distanceMi: null, durationSec: 1800 });
  });

  it('keeps a run with a distance and a time of zero', () => {
    expect(runFromWorkouts([run(3, 1500, 7, 8), run(2, 0, 18, 19)])).toEqual({ distanceMi: 5, durationSec: null });
  });

  it('still drops a run that recorded a zero, with the time unmeasured', () => {
    expect(runFromWorkouts([run(3, 1500, 7, 8), run(null, 0, 18, 19)])).toEqual({ distanceMi: 3, durationSec: 1500 });
    expect(runFromWorkouts([run(3, 1500, 7, 8), run(0, null, 18, 19)])).toEqual({ distanceMi: 3, durationSec: 1500 });
  });

  it('does not let a run that recorded nothing at all blank the day', () => {
    // Stopped the moment it began: neither a distance nor a time, so it was not a run.
    expect(runFromWorkouts([run(3, 1500, 7, 8), run(0, 0, 18, 19)])).toEqual({ distanceMi: 3, durationSec: 1500 });
  });

  it('does not read an empty or broken measurement as a real value', () => {
    // A workout stopped the moment it started records 0; NaN is a read that failed. Neither
    // is a run you did, and neither may pull the other field down or become a typed zero.
    expect(runFromWorkouts([run(0, 0, 7, 8)])).toEqual({ distanceMi: null, durationSec: null });
    expect(runFromWorkouts([run(NaN, Infinity, 7, 8)])).toEqual({ distanceMi: null, durationSec: null });
    expect(runFromWorkouts([run(-1, -5, 7, 8)])).toEqual({ distanceMi: null, durationSec: null });
  });

  it('rounds to what the rest of the app stores: tenths of a mile, whole seconds', () => {
    // HealthKit reports 3.1068... miles and 1620.4 seconds. The entry keeps one decimal like every
    // other measurement -- the Log screen rounds to it on save, so anything finer would show one
    // number and save another.
    expect(runFromWorkouts([run(3.106856, 1620.4, 7, 8)])).toEqual({ distanceMi: 3.1, durationSec: 1620 });
  });

  it('rounds the total, not each run, so a day of short runs is not skewed', () => {
    // 0.04 + 0.04 rounds to 0.1 together but to 0 apart.
    expect(runFromWorkouts([run(0.04, 60, 7, 8), run(0.04, 60, 18, 19)]).distanceMi).toBe(0.1);
  });

  it('rounds distance to the nearest tenth, not up and not down', () => {
    expect(runFromWorkouts([run(3.14, 1500, 7, 8)]).distanceMi).toBe(3.1);
    expect(runFromWorkouts([run(3.16, 1500, 7, 8)]).distanceMi).toBe(3.2);
  });

  it('rounds time to the nearest second, not up and not down', () => {
    expect(runFromWorkouts([run(3, 1620.4, 7, 8)]).durationSec).toBe(1620);
    expect(runFromWorkouts([run(3, 1620.6, 7, 8)]).durationSec).toBe(1621);
  });

  it('breaks a tie between equal sources by name, so the answer does not flicker between reads', () => {
    // Neither is a Watch: the one whose source sorts first is kept, whichever arrives first.
    const first = run(2, 1000, 7, 8, 'com.a.app');
    const second = run(5, 2000, 7, 8, 'com.z.app');
    expect(runFromWorkouts([second, first])).toEqual({ distanceMi: 2, durationSec: 1000 });
    expect(runFromWorkouts([first, second])).toEqual({ distanceMi: 2, durationSec: 1000 });
  });

  it('breaks a tie within one source by the earlier start', () => {
    // 7-9 and 8-10 overlap, both from the same source: the earlier one is the one kept.
    const earlier = run(3, 1500, 7, 9, 'com.a.app');
    const later = run(2, 1000, 8, 10, 'com.a.app');
    expect(runFromWorkouts([later, earlier])).toEqual({ distanceMi: 3, durationSec: 1500 });
  });

  it('treats runs that overlap at all as one run, keeping the preferred even if only part overlaps', () => {
    // Not how steps are treated, which are shared out where they partly overlap: a run is one item
    // and cannot be divided. A deliberate trade: telling a copy from a second run by how much they
    // overlap would be a guess, and one runner rarely has two runs overlapping. The cost is that a
    // genuine run overlapping another by a few minutes is dropped.
    expect(runFromWorkouts([run(3, 2400, 7, 9), run(2, 1800, 8, 10)])).toEqual({ distanceMi: 3, durationSec: 2400 });
  });

  it('keeps the preferred copy whole, even when another copy measured something it did not', () => {
    // The Watch run has no distance and the other app's copy does. Mixing the Watch's time with
    // the copy's distance would describe a run neither of them recorded, so the distance stays
    // blank for you to fill.
    expect(runFromWorkouts([run(null, 1620, 7, 8, 'watch'), run(3.1, 1650, 7, 8, 'strava')])).toEqual({
      distanceMi: null,
      durationSec: 1620,
    });
  });

  it('does not let a duplicate with no distance hide the real one', () => {
    // The Watch run is kept whole, so its distance is not lost to a second copy that had none.
    expect(runFromWorkouts([run(null, 1650, 7, 8, 'strava'), run(3.1, 1620, 7, 8, 'watch')])).toEqual({
      distanceMi: 3.1,
      durationSec: 1620,
    });
  });
});

describe('distanceInMiles', () => {
  it('converts the meters HealthKit reports a workout in', () => {
    // 5 km, the common race, is 3.1069 miles.
    expect(distanceInMiles({ unit: 'meters', quantity: 5000 })).toBeCloseTo(3.1069, 4);
  });

  it('accepts the short form of meters', () => {
    expect(distanceInMiles({ unit: 'm', quantity: 1609.344 })).toBeCloseTo(1, 6);
  });

  it('takes miles as they are', () => {
    expect(distanceInMiles({ unit: 'mi', quantity: 3.1 })).toBe(3.1);
  });

  it('does not guess at a unit it does not know', () => {
    // A wrong unit would put a wrong distance in the entry with no way to tell. Blank is
    // honest: you can type the number, and nothing was invented.
    expect(distanceInMiles({ unit: 'furlongs', quantity: 5000 })).toBeNull();
  });

  it('is null when there is nothing there', () => {
    expect(distanceInMiles(undefined)).toBeNull();
    expect(distanceInMiles(null)).toBeNull();
  });

  it('is null for a measurement that is not a number', () => {
    expect(distanceInMiles({ unit: 'meters', quantity: NaN })).toBeNull();
  });
});

describe('durationInSeconds', () => {
  it('takes the seconds HealthKit reports a workout in', () => {
    expect(durationInSeconds({ unit: 's', quantity: 1620 })).toBe(1620);
  });

  it('converts minutes', () => {
    expect(durationInSeconds({ unit: 'min', quantity: 27 })).toBe(1620);
  });

  it('does not guess at a unit it does not know, nor at nothing', () => {
    expect(durationInSeconds({ unit: 'fortnights', quantity: 1 })).toBeNull();
    expect(durationInSeconds(undefined)).toBeNull();
    expect(durationInSeconds({ unit: 's', quantity: NaN })).toBeNull();
  });
});

describe('describeUnreadable', () => {
  it('names one part', () => {
    expect(describeUnreadable(['steps'])).toBe('steps');
  });

  it('joins two with "and"', () => {
    expect(describeUnreadable(['steps', 'sleep'])).toBe('steps and sleep');
  });

  it('lists three or more with commas and a last "and"', () => {
    expect(describeUnreadable(['weight', 'steps', 'sleep'])).toBe('weight, steps and sleep');
    expect(describeUnreadable(['weight', 'steps', 'calories', 'sleep'])).toBe('weight, steps, calories and sleep');
  });

  it('is empty for nothing, so there is nothing to say', () => {
    expect(describeUnreadable([])).toBe('');
  });
});

describe('describeHealthCheck', () => {
  const NOTHING: HealthDay = {
    weightLb: null,
    steps: null,
    sleepHours: null,
    calories: null,
    proteinG: null,
    waterOz: null,
    runDistanceMi: null,
    runDurationSec: null,
  };

  it('lists what Health returned, in the order the Log screen shows it', () => {
    const day = {
      weightLb: 200,
      steps: 5000,
      sleepHours: 7.5,
      calories: 2100,
      proteinG: 150,
      waterOz: 64,
      runDistanceMi: 3.1,
      runDurationSec: 1800,
    };
    expect(describeHealthCheck(day)).toBe(
      'Today: weight 200, steps 5000, sleep 7.5, cal 2100, protein 150, water 64, run mi 3.1, run sec 1800'
    );
  });

  it('counts a zero as something Health returned', () => {
    // Zero steps is a reading; only null is the absence of one.
    expect(describeHealthCheck({ ...NOTHING, steps: 0 })).toBe('Today: steps 0');
  });

  it('says so when Health returned nothing', () => {
    expect(describeHealthCheck(NOTHING)).toBe('Today: Health returned nothing');
  });

  it('treats an empty unreadable list as nothing unreadable', () => {
    expect(describeHealthCheck({ ...NOTHING, unreadable: [] })).toBe('Today: Health returned nothing');
  });

  it('adds what could not be read after what was found', () => {
    expect(describeHealthCheck({ ...NOTHING, weightLb: 200, unreadable: ['steps', 'sleep'] })).toBe(
      'Today: weight 200. Could not read steps and sleep'
    );
  });

  it('says what could not be read, and not that Health was empty, when nothing was found', () => {
    // A failed read looks like an empty day; the sentence must not claim Health had nothing.
    expect(describeHealthCheck({ ...NOTHING, unreadable: ['weight'] })).toBe('Today: could not read weight');
    expect(describeHealthCheck({ ...NOTHING, unreadable: ['weight', 'steps', 'runs'] })).toBe(
      'Today: could not read weight, steps and runs'
    );
  });
});

it('leaves a sample with an unreadable window for sumQuantity to count whole', () => {
  const sample = { quantity: 12, date: '2026-03-10T12:00:00.000Z', start: '', end: '', source: 'x', fromWatch: false };
  expect(clipToWindow([sample], new Date(2026, 2, 10), new Date(2026, 2, 11))).toEqual([sample]);
});
