import { useCallback, useMemo, useState } from 'react';
import { subDays } from 'date-fns';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Pressable, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { hasWeightChartData, WeightChart } from '@/components/weight-chart';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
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
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
          <ThemedText type="small" themeColor="textSecondary" style={styles.eyebrow}>
            7-DAY AVERAGE
          </ThemedText>
          {currentAvg != null ? (
            <ThemedText type="title" style={styles.bigNumber}>
              {currentAvg.toFixed(1)}
              <ThemedText type="subtitle" themeColor="textSecondary">
                {' '}
                lb
              </ThemedText>
            </ThemedText>
          ) : (
            <Card style={styles.emptyState}>
              <ThemedText themeColor="textSecondary">
                Log weight for 7 days to see your rolling average.
              </ThemedText>
            </Card>
          )}

          <ThemedView style={styles.statsRow}>
            <StatTile label="Lost so far" value={lost != null ? `${lost.toFixed(1)} lb` : '—'} />
            <StatTile label="To go" value={toGo != null ? `${toGo.toFixed(1)} lb` : '—'} />
            <StatTile label="BMI" value={currentBmi != null ? currentBmi.toFixed(1) : '—'} />
          </ThemedView>

          {chartHasData && (
            <Card style={styles.chartCard}>
              <ThemedText type="small" themeColor="textSecondary" style={styles.chartLabel}>
                LAST {CHART_WINDOW_DAYS} DAYS
              </ThemedText>
              <WeightChart
                entries={entries}
                firstEntryDate={firstEntryDate}
                windowDays={CHART_WINDOW_DAYS}
                asOfDate={today}
              />
            </Card>
          )}

          <Button label="+ Log Today" onPress={() => router.push('/log')} />
          {/* Review is intentionally not a tab: Android's native tab bar caps at 5, and
              the five existing tabs are the daily-use surfaces. This is a weekly stop. */}
          <Pressable onPress={() => router.push('/review')} style={styles.reviewLink}>
            <ThemedText type="small" themeColor="accent">
              Weekly Review ›
            </ThemedText>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <Card style={styles.statTile}>
      <ThemedText type="smallBold">{value}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {label}
      </ThemedText>
    </Card>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
    alignItems: 'center',
  },
  scroll: {
    width: '100%',
    maxWidth: MaxContentWidth,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.four,
    paddingBottom: BottomTabInset + Spacing.four,
    gap: Spacing.three,
  },
  eyebrow: {
    letterSpacing: 1,
  },
  bigNumber: {
    fontSize: 64,
    lineHeight: 68,
  },
  emptyState: {
    padding: Spacing.four,
  },
  statsRow: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  statTile: {
    flex: 1,
    gap: Spacing.half,
  },
  chartCard: {
    gap: Spacing.two,
  },
  chartLabel: {
    letterSpacing: 1,
  },
  reviewLink: {
    alignItems: 'center',
    paddingVertical: Spacing.two,
  },
});
