import { goalProgress, movesTowardGoal } from '@/lib/goal';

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
