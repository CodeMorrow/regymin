import { addDays, parseISO, startOfWeek, subWeeks } from 'date-fns';

import type { ProgramEntry } from '@/constants/exercises';
import {
  DELOAD_EVERY_WEEKS,
  HARD_WEEK_MIN_LIFT_DAYS,
  deloadDates,
  deloadPlan,
  deloadReps,
  deloadSets,
  deloadStatus,
  deloadedExercises,
} from '@/lib/deload';
import { toDateKey } from '@/lib/calculations';

const TODAY = '2026-08-14'; // A Friday, so the current week is well under way.
const THIS_WEEK_START = startOfWeek(parseISO(TODAY), { weekStartsOn: 1 });

/** Lifting dates in the week `n` weeks before the current one. Mon/Wed/Fri by default. */
function week(n: number, sessions = 3): string[] {
  const start = subWeeks(THIS_WEEK_START, n);
  return [0, 2, 4].slice(0, sessions).map((offset) => toDateKey(addDays(start, offset)));
}

/** `n` consecutive trained weeks, the most recent of them being last week. */
function trainedWeeks(n: number, sessions = 3): string[] {
  return Array.from({ length: n }, (_, i) => week(i + 1, sessions)).flat();
}

describe('deloadStatus', () => {
  it('starts at week one with nothing logged', () => {
    const status = deloadStatus([], TODAY);
    expect(status.weekInCycle).toBe(1);
    expect(status.isDeloadWeek).toBe(false);
  });

  it('calls this week a deload after four hard weeks', () => {
    const status = deloadStatus(trainedWeeks(DELOAD_EVERY_WEEKS - 1), TODAY);
    expect(status.weekInCycle).toBe(DELOAD_EVERY_WEEKS);
    expect(status.isDeloadWeek).toBe(true);
    expect(status.weeksUntilDeload).toBe(0);
  });

  it('does not call it early', () => {
    const status = deloadStatus(trainedWeeks(3), TODAY);
    expect(status.weekInCycle).toBe(4);
    expect(status.isDeloadWeek).toBe(false);
    expect(status.weeksUntilDeload).toBe(1);
  });

  it('reads the cycle from the weeks behind you, not the one you are in', () => {
    // The point of announcing a deload is that you know before you load the bar. If the
    // current week's own sessions counted, the week could only be identified once it was
    // half over -- and on Monday morning, when the decision is actually made, it would
    // still read as an ordinary week.
    const monday = toDateKey(THIS_WEEK_START);
    const wednesday = toDateKey(addDays(THIS_WEEK_START, 2));
    const status = deloadStatus([...trainedWeeks(DELOAD_EVERY_WEEKS - 1), monday, wednesday], TODAY);
    expect(status.isDeloadWeek).toBe(true);
  });

  it('starts the cycle over after the deload week itself', () => {
    // The deload week is still a week you trained, so the count keeps running rather than
    // needing a stored "I deloaded" flag that could disagree with the sets.
    const status = deloadStatus(trainedWeeks(DELOAD_EVERY_WEEKS), TODAY);
    expect(status.weekInCycle).toBe(1);
    expect(status.isDeloadWeek).toBe(false);
  });

  it('keeps cycling through a long unbroken run of training', () => {
    expect(deloadStatus(trainedWeeks(DELOAD_EVERY_WEEKS * 2 - 1), TODAY).isDeloadWeek).toBe(true);
    expect(deloadStatus(trainedWeeks(DELOAD_EVERY_WEEKS * 2), TODAY).weekInCycle).toBe(1);
  });

  it('treats a week off as the deload it already was', () => {
    // Four hard weeks, then a week with nothing logged. Recommending a lighter week now
    // would prescribe recovery that has already happened -- and it would read as the app
    // holding a missed week against you.
    const status = deloadStatus(trainedWeeks(5).filter((d) => !week(1).includes(d)), TODAY);
    expect(status.weekInCycle).toBe(1);
    expect(status.isDeloadWeek).toBe(false);
  });

  it('does not count a single-session week as a hard one', () => {
    // One session is most of the way to a light week already. Counting it would stack a
    // prescribed deload on top of an accidental one.
    const light = week(1, 1);
    const status = deloadStatus([...trainedWeeks(5).filter((d) => !week(1).includes(d)), ...light], TODAY);
    expect(status.weekInCycle).toBe(1);
  });

  it('counts a week trained twice as a hard week', () => {
    expect(deloadStatus(trainedWeeks(DELOAD_EVERY_WEEKS - 1, 2), TODAY).isDeloadWeek).toBe(true);
  });

  it('cuts the week where the weekly review cuts it', () => {
    // Monday-start, like every other week in the app. Under Sunday-start weeks a Saturday
    // and Sunday pair splits across two buckets, and each of those weeks reads as a single
    // session -- so the cycle would drift out of step with the review that reports it.
    const weekend = (n: number) => {
      const start = subWeeks(THIS_WEEK_START, n);
      return [toDateKey(addDays(start, 5)), toDateKey(addDays(start, 6))];
    };
    const dates = Array.from({ length: DELOAD_EVERY_WEEKS - 1 }, (_, i) => weekend(i + 1)).flat();
    expect(deloadStatus(dates, TODAY).isDeloadWeek).toBe(true);
  });

  it('counts a date logged twice as one day', () => {
    const doubled = trainedWeeks(DELOAD_EVERY_WEEKS - 1, 1).flatMap((d) => [d, d]);
    expect(deloadStatus(doubled, TODAY).weekInCycle).toBe(1);
  });

  it('does not care what order the dates arrive in', () => {
    const shuffled = [...trainedWeeks(DELOAD_EVERY_WEEKS - 1)].reverse();
    expect(deloadStatus(shuffled, TODAY).isDeloadWeek).toBe(true);
  });

  it('reports how many hard weeks are behind the current one', () => {
    expect(deloadStatus(trainedWeeks(DELOAD_EVERY_WEEKS - 1), TODAY).hardWeeks).toBe(DELOAD_EVERY_WEEKS - 1);
  });
});

describe('deloadSets', () => {
  it('takes roughly a third of the volume off', () => {
    expect(deloadSets(3)).toBe(2);
    expect(deloadSets(4)).toBe(3);
  });

  it('never reduces a lift to no sets at all', () => {
    // A deload is a lighter week, not a week off: the movement still gets done.
    expect(deloadSets(1)).toBe(1);
    expect(deloadSets(2)).toBe(1);
  });
});

describe('deloadReps', () => {
  it('leaves an ordinary rep range alone', () => {
    // Volume is the lever, not the rep target. Same weight and same reps for fewer sets
    // keeps the movement pattern sharp while the total work drops.
    expect(deloadReps('6-8')).toBe('6-8');
    expect(deloadReps('10/side')).toBe('10/side');
  });

  it('leaves a hold or a carry alone', () => {
    expect(deloadReps('30-45s')).toBe('30-45s');
    expect(deloadReps('40yd')).toBe('40yd');
  });

  it('bounds an AMRAP set, which is a maximal effort by definition', () => {
    // "As many as possible" is the one prescription that contradicts a deload outright.
    const bounded = deloadReps('AMRAP');
    expect(bounded).not.toBe('AMRAP');
    expect(bounded).toMatch(/short|reserve|leave/i);
  });

  it('recognises it however it is written', () => {
    // The library only writes it one way today, but a target that quietly stays maximal
    // because of its capitalisation is the kind of thing nobody would look for.
    expect(deloadReps('amrap')).toBe(deloadReps('AMRAP'));
    expect(deloadReps(' AMRAP ')).toBe(deloadReps('AMRAP'));
  });
});

describe('deloadedExercises', () => {
  const fullBody: ProgramEntry[] = [
    { name: 'RDL (DB)', targetSets: 4, targetReps: '6-8' },
    { name: 'Pull-ups', targetSets: 3, targetReps: 'AMRAP' },
  ];

  it('cuts the sets of a lifting session', () => {
    const [rdl, pullups] = deloadedExercises('Full Body', fullBody);
    expect(rdl.targetSets).toBe(3);
    expect(rdl.targetReps).toBe('6-8');
    expect(pullups.targetSets).toBe(2);
    expect(pullups.targetReps).not.toBe('AMRAP');
  });

  it('leaves the names alone, so history still joins', () => {
    expect(deloadedExercises('Full Body', fullBody).map((e) => e.name)).toEqual(fullBody.map((e) => e.name));
  });

  it('leaves Mobility and Core untouched', () => {
    // Neither is what accumulates the fatigue, and half a mobility flow is not a
    // recovery week -- it is just a shorter stretch.
    const mobility: ProgramEntry[] = [{ name: 'Cat-Cow', targetSets: 2, targetReps: '60s' }];
    expect(deloadedExercises('Mobility', mobility)).toEqual(mobility);
    expect(deloadedExercises('Core', mobility)).toEqual(mobility);
  });
});

describe('deloadPlan', () => {
  const onDeload = () => deloadPlan(deloadStatus(trainedWeeks(DELOAD_EVERY_WEEKS - 1), TODAY))!;

  it('says nothing during an ordinary week', () => {
    expect(deloadPlan(deloadStatus(trainedWeeks(2), TODAY))).toBeNull();
  });

  it('says what to change', () => {
    const plan = onDeload();
    expect(plan.headline).toMatch(/deload/i);
    expect(plan.changes.join(' ')).toMatch(/sets/i);
    expect(plan.changes.join(' ')).toMatch(/weight/i);
  });

  it('says the running does not change', () => {
    // The obvious question the moment a lighter week is announced, and the answer is no:
    // the fatigue a deload clears comes from loaded lifting, not from easy miles.
    expect(onDeload().changes.join(' ')).toMatch(/run/i);
  });

  it('explains why rather than just instructing', () => {
    expect(onDeload().rationale.length).toBeGreaterThan(40);
  });

  it('carries no guilt', () => {
    // Same rule the reminder copy is held to: this is a week the plan asked for, not a
    // week you are being let off. Anything that reads as an excuse or an accusation turns
    // a scheduled lighter week into a failure.
    const plan = onDeload();
    const copy = [plan.headline, plan.rationale, ...plan.changes].join(' ');
    expect(copy).not.toMatch(/failed|missed|behind|slacking|earned|deserve|excuse/i);
  });
});

describe('the cadence', () => {
  it('is five weeks, four hard and one light', () => {
    expect(DELOAD_EVERY_WEEKS).toBe(5);
  });

  it('needs more than one session for a week to count as hard', () => {
    expect(HARD_WEEK_MIN_LIFT_DAYS).toBeGreaterThanOrEqual(2);
  });
});

describe('deloadDates', () => {
  it('marks the fifth week of a run and nothing else', () => {
    // Five consecutive trained weeks: the last of them is the deload.
    const dates = trainedWeeks(DELOAD_EVERY_WEEKS);
    const marked = deloadDates(dates);
    for (const date of week(1)) expect(marked.has(date)).toBe(true);
    for (const date of week(2)) expect(marked.has(date)).toBe(false);
    for (const date of week(DELOAD_EVERY_WEEKS)) expect(marked.has(date)).toBe(false);
  });

  it('marks nothing before a full run has happened', () => {
    expect(deloadDates(trainedWeeks(DELOAD_EVERY_WEEKS - 1)).size).toBe(0);
  });

  it('agrees with deloadStatus about which week is the deload', () => {
    // The two read the same history and must not disagree: the week deloadStatus announces
    // is the week whose sessions the strength trend has to ignore.
    const before = trainedWeeks(DELOAD_EVERY_WEEKS - 1);
    expect(deloadStatus(before, TODAY).isDeloadWeek).toBe(true);
    const withThisWeek = [...before, ...week(0)];
    for (const date of week(0)) expect(deloadDates(withThisWeek).has(date)).toBe(true);
  });

  it('counts a week of exactly two lift days as hard, as deloadStatus does', () => {
    const before = trainedWeeks(DELOAD_EVERY_WEEKS - 1, 2);
    expect(deloadStatus(before, TODAY).isDeloadWeek).toBe(true);
    const marked = deloadDates([...before, ...week(0)]);
    for (const date of week(0)) expect(marked.has(date)).toBe(true);
  });

  it('starts the run again after a week off', () => {
    // Weeks 9..6 trained, week 5 missed, weeks 4..1 trained. The run that reaches five was
    // broken, so nothing is a deload.
    const dates = trainedWeeks(9).filter((d) => !week(5).includes(d));
    expect(deloadDates(dates).size).toBe(0);
  });

  it('counts a run from the week after a gap, not from before it', () => {
    // Weeks 8, 7, 6 hard, week 5 missed, weeks 4 and 3 hard. Counting on through the gap would make
    // week 3 the fifth hard week; the missed week was the recovery, so the run began again at 4.
    const history = [8, 7, 6, 4, 3].flatMap((n) => week(n));

    expect(deloadDates(history).size).toBe(0);
  });

  it('does not let a light week continue a run', () => {
    // Six weeks with a single-session week in the middle. The run before it is three long
    // and the run after is two: if the light week merely failed to increment rather than
    // resetting, those would add up to five and prescribe a deload that is not due.
    const light = week(3, 1);
    const dates = [...trainedWeeks(DELOAD_EVERY_WEEKS + 1).filter((d) => !week(3).includes(d)), ...light];
    expect(deloadDates(dates).size).toBe(0);
  });

  it('marks every fifth week of a long run', () => {
    const marked = deloadDates(trainedWeeks(DELOAD_EVERY_WEEKS * 2));
    // Counting forwards from the oldest: weeks 10..1 ago, so the 5th and 10th of the run
    // are 6 and 1 weeks ago.
    expect(marked.has(week(6)[0])).toBe(true);
    expect(marked.has(week(1)[0])).toBe(true);
    expect(marked.has(week(5)[0])).toBe(false);
  });

  it('marks a deload week trained on a single day, because deloadStatus calls it one', () => {
    // Four hard weeks behind, then one light session in the week the app said to go easy. It is
    // lighter by instruction, so it must not read as strength drifting down.
    const before = trainedWeeks(DELOAD_EVERY_WEEKS - 1);
    expect(deloadStatus(before, TODAY).isDeloadWeek).toBe(true);
    const onlyOne = week(0, 1);

    const marked = deloadDates([...before, ...onlyOne]);

    expect(marked.has(onlyOne[0])).toBe(true);
    // And the week behind it is still a hard one, not caught up in the marking.
    for (const date of week(1)) expect(marked.has(date)).toBe(false);
  });

  it('marks a light deload week in the middle of history, and only that week', () => {
    // Weeks 9..6 hard, week 5 is the deload and has one session, weeks 4..1 hard again.
    const history = [
      ...[9, 8, 7, 6].flatMap((n) => week(n)),
      ...week(5, 1),
      ...[4, 3, 2, 1].flatMap((n) => week(n)),
    ];

    expect([...deloadDates(history)]).toEqual(week(5, 1));
  });

  it('does not make the week after a light deload week a deload as well', () => {
    // Four hard weeks, a deload week trained on a single day, then a single session: the light deload
    // reset the cycle, so the week after it has no hard weeks behind it and is not a deload.
    const history = [...[5, 4, 3, 2].flatMap((n) => week(n)), ...week(1, 1), ...week(0, 1)];

    expect([...deloadDates(history)]).toEqual(week(1, 1));
  });

  it('has nothing to say about an empty history', () => {
    expect(deloadDates([]).size).toBe(0);
  });
});
