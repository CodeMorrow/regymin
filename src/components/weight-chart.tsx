import { useMemo } from 'react';
import { View, type ViewProps } from 'react-native';
import Svg, { Circle, Line, Polyline } from 'react-native-svg';

import { useTheme } from '@/hooks/use-theme';
import { rolling7DayAvg } from '@/lib/calculations';
import type { DailyEntry } from '@/db/schema';

interface WeightChartProps extends ViewProps {
  entries: DailyEntry[]; // ascending by date, already limited to the display window
  firstEntryDate: string | null;
  height?: number;
}

export function WeightChart({ entries, firstEntryDate, height = 140, style, ...rest }: WeightChartProps) {
  const theme = useTheme();
  const width = 320;
  const padding = 12;

  const { dots, linePoints, hasData } = useMemo(() => {
    const withWeight = entries.filter((e) => e.weight != null);
    if (withWeight.length === 0) {
      return { dots: [] as { x: number; y: number }[], linePoints: '', hasData: false };
    }

    const weights = withWeight.map((e) => e.weight as number);
    const avgSeries = entries.map((e) => ({
      date: e.date,
      avg: rolling7DayAvg(entries, e.date, firstEntryDate),
    }));
    const avgValues = avgSeries.map((a) => a.avg).filter((v): v is number => v != null);

    const allValues = [...weights, ...avgValues];
    const min = Math.min(...allValues);
    const max = Math.max(...allValues);
    const range = max - min || 1;

    const n = entries.length;
    const xFor = (i: number) => padding + (i / Math.max(n - 1, 1)) * (width - padding * 2);
    const yFor = (v: number) => height - padding - ((v - min) / range) * (height - padding * 2);

    const dots = entries
      .map((e, i) => (e.weight != null ? { x: xFor(i), y: yFor(e.weight) } : null))
      .filter((d): d is { x: number; y: number } => d != null);

    const linePoints = avgSeries
      .map((a, i) => (a.avg != null ? `${xFor(i)},${yFor(a.avg)}` : null))
      .filter((p): p is string => p != null)
      .join(' ');

    return { dots, linePoints, hasData: true };
  }, [entries, firstEntryDate, height]);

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
