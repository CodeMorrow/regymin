import { goalProgress } from '@/lib/goal';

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
