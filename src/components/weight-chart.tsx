import { useMemo } from 'react';
import { differenceInCalendarDays, parseISO, subDays } from 'date-fns';
import { View, type ViewProps } from 'react-native';
import Svg, { Circle, Line, Polyline } from 'react-native-svg';

import { useTheme } from '@/hooks/use-theme';
import { rolling7DayAvg, toDateKey } from '@/lib/calculations';
import type { DailyEntry } from '@/db/schema';

interface WeightChartProps extends ViewProps {
  /**
   * Ascending by date. Should include `windowDays` worth of days to display PLUS a few
   * days of lookback before that, so the trailing 7-day average is accurate even for the
   * leftmost displayed point. See CHART_LOOKBACK_PADDING_DAYS where this is fetched.
   */
  entries: DailyEntry[];
  firstEntryDate: string | null;
  windowDays?: number;
  /** End of the display window (defaults to today). Display window = [asOfDate - windowDays + 1, asOfDate]. */
  asOfDate?: string;
  height?: number;
}

interface ChartData {
  dots: { x: number; y: number }[];
  linePoints: string;
  hasData: boolean;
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

export function computeWeightChartData(
  entries: DailyEntry[],
  firstEntryDate: string | null,
  windowDays: number,
  asOfDate: string | undefined,
  width: number,
  height: number,
  padding: number
): ChartData {
  const { displayStart, endDate, displayEntries, displayAvgSeries, allValues } = getDisplayWindow(
    entries,
    firstEntryDate,
    windowDays,
    asOfDate
  );
  if (allValues.length === 0) {
    return { dots: [], linePoints: '', hasData: false };
  }

  const min = Math.min(...allValues);
  const max = Math.max(...allValues);
  const range = max - min || 1;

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

  return { dots, linePoints, hasData: true };
}

export function WeightChart({
  entries,
  firstEntryDate,
  windowDays = 30,
  asOfDate,
  height = 140,
  style,
  ...rest
}: WeightChartProps) {
  const theme = useTheme();
  const width = 320;
  const padding = 12;

  const { dots, linePoints, hasData } = useMemo(
    () => computeWeightChartData(entries, firstEntryDate, windowDays, asOfDate, width, height, padding),
    [entries, firstEntryDate, windowDays, asOfDate, height]
  );

  if (!hasData) return null;

  return (
    <View style={style} {...rest}>
      <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
        <Line x1={padding} y1={height / 2} x2={width - padding} y2={height / 2} stroke={theme.backgroundSelected} strokeWidth={1} />
        {dots.map((d, i) => (
          <Circle key={i} cx={d.x} cy={d.y} r={2.5} fill={theme.textSecondary} />
        ))}
        {linePoints.length > 0 && (
          <Polyline points={linePoints} fill="none" stroke={theme.accent} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
        )}
      </Svg>
    </View>
  );
}
