import { goalProgress, movesTowardGoal, nextMilestone } from '@/lib/goal';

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
