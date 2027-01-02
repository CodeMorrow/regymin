import type { DailyEntry } from '@/db/schema';
import { goalProgress, goalSteps, movesTowardGoal, nextMilestone } from '@/lib/goal';
import { reachedSteps } from '@/lib/targets';

describe('how far along the goal bar is', () => {
  it('is the share of the distance from the start to the goal', () => {
    expect(goalProgress(220, 230, 190)).toBe(0.25);
  });

  it('works the same way when the goal is above the start', () => {
    expect(goalProgress(155, 150, 170)).toBe(0.25);
  });

  it('stays on the bar when you are behind the start or past the goal', () => {
    expect(goalProgress(235, 230, 190)).toBe(0);
    expect(goalProgress(185, 230, 190)).toBe(1);
  });

  it('draws nothing without all three numbers, or with nowhere to go', () => {
    expect(goalProgress(null, 230, 190)).toBeNull();
    expect(goalProgress(220, null, 190)).toBeNull();
    expect(goalProgress(220, 230, null)).toBeNull();
    expect(goalProgress(220, 190, 190)).toBeNull();
  });
});

describe('movesTowardGoal', () => {
  it('reads either direction by the distance left', () => {
    expect(movesTowardGoal(228, -1, 180)).toBe(true);
    expect(movesTowardGoal(229, 1, 180)).toBe(false);
    expect(movesTowardGoal(229, 1, 250)).toBe(true);
    // Past a loss goal and still dropping is moving away.
    expect(movesTowardGoal(178, -1, 180)).toBe(false);
  });

  it('says nothing with no goal, no change, or the same distance either side', () => {
    expect(movesTowardGoal(228, -1, null)).toBeNull();
    expect(movesTowardGoal(228, 0, 180)).toBeNull();
    expect(movesTowardGoal(179, -2, 180)).toBeNull();
  });
});

describe('the next milestone on the way down', () => {
  it.each([
    [223.4, 195, 220],
    // Standing on one, the next is the one below it.
    [220, 195, 215],
    // Judged by the tenth on screen, so 220.04 is standing on 220 and 220.05 is not.
    [220.04, 195, 215],
    [220.05, 195, 220],
    [203, 197, 200],
    // A mean that lands just under the half: the screen reads 205.0, so it is standing on 205.
    [205.04999999999998, 195, 200],
  ])('from %s toward %s is %s', (current, goal, next) => {
    expect(nextMilestone(current, goal, 230)).toBe(next);
  });

  it.each([
    // The next step is the goal itself, or past it.
    [199, 195],
    [203, 200],
    // At the goal, or past it.
    [195, 195],
    [192, 195],
    [180, 195],
  ])('from %s toward %s is nothing', (current, goal) => {
    expect(nextMilestone(current, goal, 230)).toBeNull();
  });

  it('is nothing without both numbers', () => {
    expect(nextMilestone(null, 195, 230)).toBeNull();
    expect(nextMilestone(220, null, 230)).toBeNull();
  });
});

describe('the next milestone on the way up', () => {
  it.each([
    [153.4, 170, 155],
    // Standing on one, the next is the one above it.
    [155, 170, 160],
    // Judged by the tenth on screen: 154.95 is still 154.9 or 155.0 as the screen reads it.
    [154.94, 170, 155],
    [154.96, 170, 160],
  ])('from %s toward %s is %s', (current, goal, next) => {
    expect(nextMilestone(current, goal, 150)).toBe(next);
  });

  it.each([
    [166, 170],
    [170, 170],
    [173, 170],
  ])('from %s toward %s is nothing', (current, goal) => {
    expect(nextMilestone(current, goal, 150)).toBeNull();
  });

  it('is read as the way down with no starting weight, or one equal to the goal', () => {
    expect(nextMilestone(183.4, 170, null)).toBe(180);
    expect(nextMilestone(153.4, 170, null)).toBeNull();
    expect(nextMilestone(183.4, 170, 170)).toBe(180);
  });
});

describe('the steps already done', () => {
  // 250 to 210 is 245, 240 ... 215 and then the goal: eight steps.
  it.each([
    [250, 0],
    [245.1, 0],
    [245, 1],
    // Judged by the tenth on screen, as the next milestone is.
    [245.04, 1],
    [245.05, 0],
    [212, 7],
    [210, 8],
    [204, 8],
    // Weight regained past the start is none done, not fewer than none.
    [256, 0],
  ])('from %s on the way from 250 to 210 is %s of 8', (current, done) => {
    expect(goalSteps(current, 210, 250)).toEqual({ done, of: 8 });
  });

  it.each([
    [150, 0],
    [154.9, 0],
    [155, 1],
    [169.9, 3],
    [170, 4],
  ])('from %s on the way up from 150 to 170 is %s of 4', (current, done) => {
    expect(goalSteps(current, 170, 150)).toEqual({ done, of: 4 });
  });

  it('counts neither a start on a multiple of 5 nor the goal twice, and a short way is one step', () => {
    expect(goalSteps(229, 228, 230)).toEqual({ done: 0, of: 1 });
    expect(goalSteps(233, 195, 233)).toEqual({ done: 0, of: 8 });
  });

  it('is nothing without all three numbers, or with nowhere to go', () => {
    expect(goalSteps(null, 210, 250)).toBeNull();
    expect(goalSteps(220, null, 250)).toBeNull();
    expect(goalSteps(220, 210, null)).toBeNull();
    expect(goalSteps(220, 210, 210)).toBeNull();
  });
});

describe('reachedSteps', () => {
  const day = (n: number) => `2026-03-${String(n).padStart(2, '0')}`;
  const weighed = (weights: (number | null)[], from = 1) =>
    weights.map((weight, i) => ({ date: day(from + i), weight }) as DailyEntry);
  const week = (weight: number, from: number) => weighed(Array(7).fill(weight), from);

  // Every count starts from a week at the starting weight.
  const atStart = week(232, 1);

  it('dates each step by the first day the 7-day average passed it', () => {
    const entries = [...atStart, ...week(231, 8), ...week(224, 15), ...week(219, 22)];
    expect(reachedSteps(entries, day(28), 210, 232)).toEqual([
      { lb: 230, date: day(15) },
      { lb: 225, date: day(20) },
      { lb: 220, date: day(27) },
    ]);
  });

  it('keeps a step reached after some weight comes back, and does not move its date', () => {
    const entries = [...atStart, ...week(224, 8), ...week(229, 15), ...week(224, 22)];
    expect(reachedSteps(entries, day(28), 210, 232)).toEqual([
      { lb: 230, date: day(9) },
      { lb: 225, date: day(14) },
    ]);
  });

  it('starts again once the average is back at the starting weight', () => {
    const entries = [...atStart, ...week(224, 8), ...week(232, 15)];
    expect(reachedSteps(entries, day(21), 210, 232)).toEqual([]);
    expect(reachedSteps([...entries, ...week(229, 22)], day(28), 210, 232)).toEqual([{ lb: 230, date: day(26) }]);
  });

  it('counts nothing until the average has been at or behind the start', () => {
    expect(reachedSteps(week(224, 1), day(7), 210, 232)).toEqual([]);
    // A start typed just past where the average ever was, after an earlier goal.
    expect(reachedSteps([...week(240, 1), ...week(200, 8), ...week(180.6, 15)], day(21), 190, 180)).toEqual([]);
    expect(reachedSteps([...week(180, 1), ...week(204.4, 8)], day(14), 185, 205)).toEqual([]);
  });

  it('counts from a single weigh-in at the start, which a first-week average is already under', () => {
    const entries = [...weighed([232, 231, 230, 229, 228, 227, 226]), ...week(224, 8)];
    expect(reachedSteps(entries, day(14), 210, 232)).toEqual([
      { lb: 230, date: day(7) },
      { lb: 225, date: day(12) },
    ]);
  });

  it('starts again at a single weigh-in back at the start', () => {
    const entries = [...atStart, ...week(224, 8), ...weighed([232], 15)];
    // Two days with no weigh-in after it do not count that one again.
    expect(reachedSteps(entries, day(17), 210, 232)).toEqual([{ lb: 230, date: day(15) }]);
  });

  it('reads that weigh-in by the tenth, and the other way round on a gain', () => {
    expect(reachedSteps([...weighed([231.96]), ...week(224, 2)], day(8), 210, 232)).not.toEqual([]);
    expect(reachedSteps([...weighed([148]), ...week(161, 2)], day(8), 160, 148).map((s) => s.lb)).toEqual([150, 155, 160]);
    expect(reachedSteps([...weighed([149]), ...week(161, 2)], day(8), 160, 148)).toEqual([]);
  });

  it('judges the start by the tenth on screen too', () => {
    expect(reachedSteps([...week(231.96, 1), ...week(224, 8)], day(14), 210, 232).map((s) => s.lb)).toEqual([230, 225]);
  });

  it('counts nothing from before a gain that follows a cut', () => {
    const entries = [...week(240, 1), ...week(200, 8), ...week(180, 15)];
    expect(reachedSteps(entries, day(21), 190, 180)).toEqual([]);
  });

  it('counts nothing from before a second cut', () => {
    const entries = [...week(180, 1), ...week(205, 8)];
    expect(reachedSteps(entries, day(14), 185, 205)).toEqual([]);
  });

  it('reads a gain goal upward, the goal itself being the last step', () => {
    expect(reachedSteps([...week(148, 1), ...week(161, 8)], day(14), 160, 148)).toEqual([
      { lb: 150, date: day(9) },
      { lb: 155, date: day(11) },
      { lb: 160, date: day(14) },
    ]);
  });

  it('counts a day with no weigh-in, as the average on screen does, and nothing after today', () => {
    // The 240 leaves the window on the 15th, and no one weighed that day.
    const entries = [...atStart, ...weighed([240], 8), ...weighed([224, 224, 224, 224, 224, 224], 9)];
    expect(reachedSteps(entries, day(15), 210, 232)).toEqual([
      { lb: 230, date: day(11) },
      { lb: 225, date: day(15) },
    ]);
    expect(reachedSteps(entries, day(14), 210, 232)).toEqual([{ lb: 230, date: day(11) }]);
  });

  it('judges by the tenth on screen, in any entry order', () => {
    const entries = [...atStart, ...week(225.04, 8)].reverse();
    expect(reachedSteps(entries, day(14), 210, 232).map((s) => s.lb)).toEqual([230, 225]);
  });

  it('is empty without a start, a goal, a distance or a week of data', () => {
    const entries = [...atStart, ...week(200, 8)];
    expect(reachedSteps(entries, day(14), null, 232)).toEqual([]);
    expect(reachedSteps(entries, day(14), 210, null)).toEqual([]);
    expect(reachedSteps(entries, day(14), 210, 210)).toEqual([]);
    expect(reachedSteps(atStart, day(6), 210, 232)).toEqual([]);
    expect(reachedSteps([], day(7), 210, 232)).toEqual([]);
  });
});
