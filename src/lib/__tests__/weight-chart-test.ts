import { computeWeightChartData, MIN_CHART_RANGE_LB } from '@/lib/weight-chart';

import { makeEntry } from './fixtures';

const W = 320;
const H = 140;
const PAD = 12;

/** `days` consecutive entries ending on 2026-08-09, with the given weights. */
function series(weights: (number | null)[], startDay = 3) {
  return weights.map((w, i) => makeEntry(`2026-08-${String(startDay + i).padStart(2, '0')}`, { weight: w }));
}

const compute = (entries: ReturnType<typeof series>, opts: { goalWeight?: number | null } = {}) =>
  computeWeightChartData({
    entries,
    firstEntryDate: entries[0]?.date ?? null,
    windowDays: 30,
    asOfDate: '2026-08-09',
    width: W,
    height: H,
    padding: PAD,
    goalWeight: opts.goalWeight ?? null,
  });

describe('computeWeightChartData', () => {
  it('reports no data when nothing is logged', () => {
    expect(compute([]).hasData).toBe(false);
    expect(compute(series([null, null])).hasData).toBe(false);
  });

  it('enforces a minimum y-range so daily noise does not fill the frame', () => {
    // A 0.6 lb spread is water weight. Auto-fitting min-to-max would render it as a
    // dramatic full-height swing, which is exactly the misreading the app exists to avoid.
    const { scale } = compute(series([228.2, 228.5, 228.8, 228.4, 228.6, 228.3, 228.5]));
    expect(scale.max - scale.min).toBeGreaterThanOrEqual(MIN_CHART_RANGE_LB);
  });

  it('keeps every value inside the plotted range', () => {
    const weights = [231, 228.5, 226, 229, 227.5, 230, 228];
    const { scale } = compute(series(weights));
    expect(scale.min).toBeLessThanOrEqual(Math.min(...weights));
    expect(scale.max).toBeGreaterThanOrEqual(Math.max(...weights));
  });

  it('expands the range when the real spread is wider than the minimum', () => {
    const { scale } = compute(series([240, 236, 232, 228, 224, 220, 216]));
    expect(scale.max - scale.min).toBeGreaterThan(MIN_CHART_RANGE_LB);
  });

  it('uses the fixed window just under the minimum spread, and pads the real spread at it', () => {
    // 3.9 lb is still noise: a window of exactly the minimum, centred. 4 lb is a real spread: padded, so wider.
    const under = compute(series([226, 229.9, 227, 228])).scale;
    expect(under.max - under.min).toBeCloseTo(MIN_CHART_RANGE_LB, 9);
    expect((under.min + under.max) / 2).toBeCloseTo(227.95, 5);

    const at = compute(series([226, 230, 227, 228])).scale;
    expect(at.max - at.min).toBeGreaterThan(MIN_CHART_RANGE_LB);
  });

  it('plots one dot per logged weigh-in and skips unlogged days', () => {
    const { dots } = compute(series([228, null, 227.5, null, 227]));
    expect(dots).toHaveLength(3);
  });

  it('draws the average line only once a 7-day average exists', () => {
    // With fewer than 7 days of history there is no trend to draw, and a line through
    // three raw weigh-ins would read as one.
    expect(compute(series([228, 227.5, 227])).linePoints).toBe('');
    expect(compute(series([228, 227.9, 227.8, 227.7, 227.6, 227.5, 227.4])).linePoints).not.toBe('');
  });

  it('positions points by calendar date, not array index', () => {
    // Two entries a week apart must not render adjacent just because they are adjacent
    // in the array -- that would visually compress a logging gap.
    const gapped = [makeEntry('2026-08-03', { weight: 230 }), makeEntry('2026-08-09', { weight: 228 })];
    const { dots } = computeWeightChartData({
      entries: gapped,
      firstEntryDate: '2026-08-03',
      windowDays: 30,
      asOfDate: '2026-08-09',
      width: W,
      height: H,
      padding: PAD,
      goalWeight: null,
    });
    expect(dots).toHaveLength(2);
    // 6 days apart in a 30-day window -> roughly a fifth of the plot width, not the full span.
    const spanFraction = (dots[1].x - dots[0].x) / (W - PAD * 2);
    expect(spanFraction).toBeGreaterThan(0.15);
    expect(spanFraction).toBeLessThan(0.25);
  });

  it('shows the goal line when the goal is within the plotted range', () => {
    const { goalY, scale } = compute(series([222, 221, 220.5, 220, 219.5, 219, 218.5]), { goalWeight: 220 });
    expect(goalY).not.toBeNull();
    expect(scale.min).toBeLessThanOrEqual(220);
  });

  it('hides the goal line when the goal is far off the current range', () => {
    // Goal 210 against a 230 lb month would flatten the trend into a straight line to
    // make room for it. Better to omit it than to destroy the resolution that matters.
    expect(compute(series([231, 230, 229.5, 229, 228.5, 228, 227.5]), { goalWeight: 210 }).goalY).toBeNull();
  });

  it('has no goal line when no goal is set', () => {
    expect(compute(series([231, 230, 229, 228, 227, 226, 225])).goalY).toBeNull();
  });
});
