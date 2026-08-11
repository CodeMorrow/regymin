import { differenceInCalendarDays, parseISO, subDays } from 'date-fns';

import type { DailyEntry } from '@/db/schema';
import { rolling7DayAvg, toDateKey } from '@/lib/calculations';

/**
 * Smallest weight span the y-axis will ever show, in lb.
 *
 * Without a floor the axis fits min-to-max, so a week of water-weight noise (half a pound)
 * renders as a dramatic full-height swing. That is precisely the misreading this app exists
 * to prevent, so the chart refuses to zoom in past the point where noise looks like signal.
 */
export const MIN_CHART_RANGE_LB = 4;
/** Headroom above/below the data when the real spread already exceeds the minimum. */
const RANGE_PADDING_FRACTION = 0.1;

export interface ChartGeometry {
  /** One per logged weigh-in. */
  dots: { x: number; y: number }[];
  /** Polyline points for the 7-day rolling average; empty until an average exists. */
  linePoints: string;
  hasData: boolean;
  /** The weight range actually plotted, for axis labels. */
  scale: { min: number; max: number };
  /** y position of the goal line, or null when no goal is set or it is off-range. */
  goalY: number | null;
}

interface DisplayWindow {
  displayStart: string;
  endDate: string;
  displayEntries: DailyEntry[];
  displayAvgSeries: { date: string; avg: number | null }[];
  allValues: number[];
}

/** Shared by hasWeightChartData and computeWeightChartData so a caller that only needs
 *  to know "is there anything to show" (e.g. the dashboard's render gate) isn't forced
 *  to also compute pixel geometry, and can't drift out of sync with what WeightChart
 *  actually ends up displaying. */
function getDisplayWindow(
  entries: DailyEntry[],
  firstEntryDate: string | null,
  windowDays: number,
  asOfDate: string | undefined
): DisplayWindow {
  const endDate = asOfDate ?? toDateKey(new Date());
  const displayStart = toDateKey(subDays(parseISO(endDate), windowDays - 1));

  // Compute the rolling average over the full (padded) history so the window's
  // leftmost days still get a true 7-day lookback, then filter to the display
  // window by calendar date (not array position -- sparse logging can otherwise
  // let lookback-only padding rows leak into what's actually displayed).
  const avgSeries = entries.map((e) => ({
    date: e.date,
    avg: rolling7DayAvg(entries, e.date, firstEntryDate),
  }));

  const displayEntries = entries.filter((e) => e.date >= displayStart && e.date <= endDate);
  const displayAvgSeries = avgSeries.filter((a) => a.date >= displayStart && a.date <= endDate);

  const withWeight = displayEntries.filter((e) => e.weight != null);
  const avgValues = displayAvgSeries.map((a) => a.avg).filter((v): v is number => v != null);
  const allValues = [...withWeight.map((e) => e.weight as number), ...avgValues];

  return { displayStart, endDate, displayEntries, displayAvgSeries, allValues };
}

/** Lightweight "is there anything to show" check -- for callers like the dashboard that
 *  only need to decide whether to render the chart card, without also needing pixel
 *  geometry or WeightChart's own width/height/padding defaults. */
export function hasWeightChartData(
  entries: DailyEntry[],
  firstEntryDate: string | null,
  windowDays: number,
  asOfDate: string | undefined
): boolean {
  return getDisplayWindow(entries, firstEntryDate, windowDays, asOfDate).allValues.length > 0;
}

export interface ChartInput {
  entries: DailyEntry[];
  firstEntryDate: string | null;
  windowDays: number;
  asOfDate: string | undefined;
  width: number;
  height: number;
  padding: number;
  /** Drawn as a reference line, but only when it falls inside the plotted range. */
  goalWeight: number | null;
}

export function computeWeightChartData({
  entries,
  firstEntryDate,
  windowDays,
  asOfDate,
  width,
  height,
  padding,
  goalWeight,
}: ChartInput): ChartGeometry {
  const { displayStart, endDate, displayEntries, displayAvgSeries, allValues } = getDisplayWindow(
    entries,
    firstEntryDate,
    windowDays,
    asOfDate
  );
  if (allValues.length === 0) {
    return { dots: [], linePoints: '', hasData: false, scale: { min: 0, max: 0 }, goalY: null };
  }

  const dataMin = Math.min(...allValues);
  const dataMax = Math.max(...allValues);
  const spread = dataMax - dataMin;

  let min: number;
  let max: number;
  if (spread < MIN_CHART_RANGE_LB) {
    // Centre a fixed window on the data rather than zooming into the noise.
    const mid = (dataMin + dataMax) / 2;
    min = mid - MIN_CHART_RANGE_LB / 2;
    max = mid + MIN_CHART_RANGE_LB / 2;
  } else {
    const pad = spread * RANGE_PADDING_FRACTION;
    min = dataMin - pad;
    max = dataMax + pad;
  }
  const range = max - min;

  // Position by real elapsed days within the display window, not array index --
  // otherwise a gap in logging would visually compress and misrepresent time.
  const displayStartDate = parseISO(displayStart);
  const dayOffset = (date: string) => differenceInCalendarDays(parseISO(date), displayStartDate);
  const totalDays = differenceInCalendarDays(parseISO(endDate), displayStartDate);
  const xFor = (date: string) => padding + (dayOffset(date) / Math.max(totalDays, 1)) * (width - padding * 2);
  const yFor = (v: number) => height - padding - ((v - min) / range) * (height - padding * 2);

  const dots = displayEntries
    .map((e) => (e.weight != null ? { x: xFor(e.date), y: yFor(e.weight) } : null))
    .filter((d): d is { x: number; y: number } => d != null);

  const linePoints = displayAvgSeries
    .map((a) => (a.avg != null ? `${xFor(a.date)},${yFor(a.avg)}` : null))
    .filter((p): p is string => p != null)
    .join(' ');

  // Deliberately not expanded to fit: a 210 goal against a 230 lb month would squash the
  // month's actual movement into a flat line to make room for it, destroying the very
  // resolution the chart is for.
  const goalInRange = goalWeight != null && goalWeight >= min && goalWeight <= max;

  return {
    dots,
    linePoints,
    hasData: true,
    scale: { min, max },
    goalY: goalInRange ? yFor(goalWeight) : null,
  };
}
