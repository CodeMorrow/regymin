import { parseISO, subDays } from 'date-fns';
import { useMemo } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';
import Svg, { Circle, Line, Polyline } from 'react-native-svg';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { formatWeight, toDateKey } from '@/lib/calculations';
import { formatDay } from '@/lib/dates';
import { computeWeightChartData } from '@/lib/weight-chart';
import type { DailyEntry } from '@/db/schema';

export { hasWeightChartData } from '@/lib/weight-chart';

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
  /** Drawn as a dashed reference line when it falls inside the plotted range. */
  goalWeight?: number | null;
  /** The average line alone, for a headline card: no axes, dots or legend. */
  compact?: boolean;
}

export function WeightChart({
  entries,
  firstEntryDate,
  windowDays = 30,
  asOfDate,
  height = 150,
  goalWeight = null,
  compact = false,
  style,
  ...rest
}: WeightChartProps) {
  const theme = useTheme();
  const width = 320;
  const padding = 12;

  const { dots, linePoints, hasData, scale, goalY } = useMemo(
    () =>
      computeWeightChartData({
        entries,
        firstEntryDate,
        windowDays,
        asOfDate,
        width,
        height,
        padding,
        goalWeight,
      }),
    [entries, firstEntryDate, windowDays, asOfDate, height, goalWeight]
  );

  if (!hasData) return null;

  if (compact) {
    if (!linePoints) return null;
    return (
      <View
        style={style}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`Seven day average weight, ${windowDays} days to ${formatDay(asOfDate ?? toDateKey(new Date()))}, between ${formatWeight(scale.min)} and ${formatWeight(scale.max)} pounds.`}
        {...rest}>
        <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
          {/* A single averaged day makes no line, so it is drawn as a point. */}
          {!linePoints.includes(' ') ? (
            <Circle cx={Number(linePoints.split(',')[0])} cy={Number(linePoints.split(',')[1])} r={3} fill={theme.accent} />
          ) : null}
          <Polyline
            points={linePoints}
            fill="none"
            stroke={theme.accent}
            strokeWidth={3.5}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </Svg>
      </View>
    );
  }

  const startLabel = formatDay(toDateKey(subDays(parseISO(asOfDate ?? toDateKey(new Date())), windowDays - 1)));

  return (
    <View style={style} {...rest}>
      {/* Axis labels live outside the SVG so they scale with the OS text size rather than
          with the viewBox, which would shrink them on a narrow phone. */}
      {/* An SVG is opaque to a screen reader -- it announces nothing at all. Grouping the
          plot and giving it a spoken summary is the only way this conveys anything without
          sight. The legend and axis text below stay readable separately. */}
      <ThemedView
        style={styles.plotRow}
        accessible
        accessibilityRole="image"
        accessibilityLabel={describeChart({ windowDays, dots: dots.length, scale, hasLine: linePoints.length > 0 })}>
        <ThemedView style={styles.axis}>
          <ThemedText type="small" themeColor="textSecondary">
            {formatWeight(scale.max)}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {formatWeight(scale.min)}
          </ThemedText>
        </ThemedView>

        <ThemedView style={styles.plot}>
          <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
            {/* Bounds of the plotted range. The old chart drew a single line at half the
                pixel height, which looked like a reference value but marked nothing. */}
            <Line x1={padding} y1={padding} x2={width - padding} y2={padding} stroke={theme.border} strokeWidth={1} />
            <Line
              x1={padding}
              y1={height - padding}
              x2={width - padding}
              y2={height - padding}
              stroke={theme.border}
              strokeWidth={1}
            />

            {goalY != null && (
              <Line
                x1={padding}
                y1={goalY}
                x2={width - padding}
                y2={goalY}
                stroke={theme.textSecondary}
                strokeWidth={1}
                strokeDasharray="4 4"
              />
            )}

            {dots.map((d, i) => (
              <Circle key={i} cx={d.x} cy={d.y} r={2.5} fill={theme.textMuted} />
            ))}

            {linePoints.length > 0 && (
              <Polyline
                points={linePoints}
                fill="none"
                stroke={theme.accent}
                strokeWidth={2.5}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}
          </Svg>
        </ThemedView>
      </ThemedView>

      <ThemedView style={styles.footer}>
        <ThemedText type="small" themeColor="textSecondary">
          {startLabel}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Today
        </ThemedText>
      </ThemedView>

      {/* Without this the dots and the line are unlabelled, and the chart reads as one
          noisy series rather than "your weigh-ins, and the trend through them". */}
      <ThemedView style={styles.legend}>
        <ThemedView style={styles.legendItem}>
          <ThemedView style={[styles.swatchDot, { backgroundColor: theme.textMuted }]} />
          <ThemedText type="small" themeColor="textSecondary">
            Daily weigh-in
          </ThemedText>
        </ThemedView>
        <ThemedView style={styles.legendItem}>
          <ThemedView style={[styles.swatchLine, { backgroundColor: theme.accent }]} />
          <ThemedText type="small" themeColor="textSecondary">
            7-day average
          </ThemedText>
        </ThemedView>
        {goalY != null && (
          <ThemedView style={styles.legendItem}>
            <ThemedView style={[styles.swatchLine, { backgroundColor: theme.textSecondary }]} />
            <ThemedText type="small" themeColor="textSecondary">
              Goal
            </ThemedText>
          </ThemedView>
        )}
      </ThemedView>
    </View>
  );
}

/** Spoken description of the plot for VoiceOver, since the SVG itself conveys nothing. */
function describeChart({
  windowDays,
  dots,
  scale,
  hasLine,
}: {
  windowDays: number;
  dots: number;
  scale: { min: number; max: number };
  hasLine: boolean;
}): string {
  const trend = hasLine
    ? 'with a seven day average line'
    : 'no seven day average yet, log for a full week to see the trend';
  return `Weight chart, last ${windowDays} days. ${dots} ${dots === 1 ? 'weigh-in' : 'weigh-ins'} plotted between ${formatWeight(
    scale.min
  )} and ${formatWeight(scale.max)} pounds, ${trend}.`;
}

const styles = StyleSheet.create({
  plotRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  axis: {
    justifyContent: 'space-between',
    paddingVertical: Spacing.one,
    backgroundColor: 'transparent',
  },
  plot: { flex: 1, minWidth: 0, backgroundColor: 'transparent' },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: Spacing.half,
    backgroundColor: 'transparent',
  },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.three,
    marginTop: Spacing.two,
    backgroundColor: 'transparent',
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    backgroundColor: 'transparent',
  },
  swatchDot: { width: 6, height: 6, borderRadius: 3 },
  swatchLine: { width: 14, height: 2.5, borderRadius: 2 },
});
