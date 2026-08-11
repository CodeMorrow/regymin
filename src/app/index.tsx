import { useCallback, useMemo, useState } from 'react';
import { subDays } from 'date-fns';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Pressable, StyleSheet } from 'react-native';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { hasWeightChartData, WeightChart } from '@/components/weight-chart';
import { Spacing } from '@/constants/theme';
import { getFirstEntryDate, getSettings, listDailyEntriesInRange } from '@/db/queries';
import type { DailyEntry, Settings } from '@/db/schema';
import { bmi, lbsLost, lbsToGoal, rolling7DayAvg, ROLLING_AVG_WINDOW_DAYS, toDateKey } from '@/lib/calculations';

const CHART_WINDOW_DAYS = 30;
// Extra days of history fetched before the display window so the trailing rolling
// average is accurate even for the leftmost displayed/most-recent point. Derived from
// the shared window constant so it can't silently drift out of sync with it.
const CHART_LOOKBACK_PADDING_DAYS = ROLLING_AVG_WINDOW_DAYS - 1;

export default function DashboardScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [entries, setEntries] = useState<DailyEntry[]>([]);
  const [firstEntryDate, setFirstEntryDate] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        const today = new Date();
        const rangeStart = toDateKey(subDays(today, CHART_WINDOW_DAYS + CHART_LOOKBACK_PADDING_DAYS - 1));
        const [windowEntries, first, s] = await Promise.all([
          listDailyEntriesInRange(db, rangeStart, toDateKey(today)),
          getFirstEntryDate(db),
          getSettings(db),
        ]);
        if (cancelled) return;
        setEntries(windowEntries);
        setFirstEntryDate(first);
        setSettings(s);
      })();
      return () => {
        cancelled = true;
      };
    }, [db])
  );

  const today = toDateKey(new Date());
  const currentAvg = useMemo(() => rolling7DayAvg(entries, today, firstEntryDate), [entries, today, firstEntryDate]);
  const chartHasData = useMemo(
    () => hasWeightChartData(entries, firstEntryDate, CHART_WINDOW_DAYS, today),
    [entries, firstEntryDate, today]
  );
  const toGo = settings ? lbsToGoal(currentAvg, settings.goalWeight) : null;
  const lost = settings ? lbsLost(currentAvg, settings.startWeight) : null;
  const currentBmi = settings?.heightInches && currentAvg ? bmi(currentAvg, settings.heightInches) : null;

  return (
    <Screen>
      <ThemedView style={styles.hero}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          7-DAY AVERAGE
        </ThemedText>
        {currentAvg != null ? (
          <ThemedView style={styles.metricRow}>
            <ThemedText type="metric">{currentAvg.toFixed(1)}</ThemedText>
            <ThemedText type="subtitle" themeColor="textSecondary">
              lb
            </ThemedText>
          </ThemedView>
        ) : (
          <ThemedText themeColor="textSecondary">
            Log your weight for 7 days and your trend line starts here.
          </ThemedText>
        )}
      </ThemedView>

      <ThemedView style={styles.statsRow}>
        <StatTile label="Lost" value={lost != null ? lost.toFixed(1) : EMPTY} unit="lb" />
        <StatTile label="To go" value={toGo != null ? toGo.toFixed(1) : EMPTY} unit="lb" />
        <StatTile label="BMI" value={currentBmi != null ? currentBmi.toFixed(1) : EMPTY} />
      </ThemedView>

      {chartHasData && (
        <Card style={styles.chartCard}>
          <ThemedText type="sectionTitle" themeColor="textSecondary">
            LAST {CHART_WINDOW_DAYS} DAYS
          </ThemedText>
          <WeightChart entries={entries} firstEntryDate={firstEntryDate} windowDays={CHART_WINDOW_DAYS} asOfDate={today} />
        </Card>
      )}

      <Button label="Log today" onPress={() => router.push('/log')} />

      {/* Review is intentionally not a tab: the native tab bar caps at 5 on Android and
          the five existing tabs are the daily-use surfaces. This is a weekly stop. */}
      <Pressable
        onPress={() => router.push('/review')}
        style={({ pressed }) => [styles.reviewLink, pressed && styles.pressed]}
        accessibilityRole="button">
        <ThemedText type="defaultBold" themeColor="accent">
          Weekly review ›
        </ThemedText>
      </Pressable>
    </Screen>
  );
}

const EMPTY = '—';

function StatTile({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <Card style={styles.statTile}>
      <ThemedView style={styles.statValueRow}>
        <ThemedText type="subtitle">{value}</ThemedText>
        {/* Suppressed while empty: "— lb" reads like a broken value, where a bare dash
            reads as "nothing logged yet", which is what it means. */}
        {unit && value !== EMPTY ? (
          <ThemedText type="small" themeColor="textSecondary">
            {unit}
          </ThemedText>
        ) : null}
      </ThemedView>
      <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
        {label}
      </ThemedText>
    </Card>
  );
}

const styles = StyleSheet.create({
  hero: { gap: Spacing.one },
  metricRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: Spacing.two,
  },
  statsRow: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  statTile: {
    flex: 1,
    minWidth: 0,
    gap: Spacing.half,
  },
  statValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: Spacing.half,
    backgroundColor: 'transparent',
  },
  chartCard: { gap: Spacing.two },
  reviewLink: {
    alignItems: 'center',
    minHeight: 44,
    justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
});
