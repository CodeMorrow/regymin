import { useCallback, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Pressable, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { WeightChart } from '@/components/weight-chart';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { getSettings, listDailyEntries } from '@/db/queries';
import type { DailyEntry, Settings } from '@/db/schema';
import { bmi, lbsLost, lbsToGoal, rolling7DayAvg, toDateKey } from '@/lib/calculations';

const CHART_WINDOW_DAYS = 30;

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
        const [all, s] = await Promise.all([listDailyEntries(db), getSettings(db)]);
        if (cancelled) return;
        setEntries(all);
        setFirstEntryDate(all.length > 0 ? all[all.length - 1].date : null);
        setSettings(s);
      })();
      return () => {
        cancelled = true;
      };
    }, [db])
  );

  const today = toDateKey(new Date());
  const currentAvg = rolling7DayAvg(entries, today, firstEntryDate);
  const toGo = settings ? lbsToGoal(currentAvg, settings.goalWeight) : null;
  const lost = settings ? lbsLost(currentAvg, settings.startWeight) : null;
  const currentBmi = settings?.heightInches && currentAvg ? bmi(currentAvg, settings.heightInches) : null;

  const chartEntries = [...entries]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-CHART_WINDOW_DAYS);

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
            <ThemedView type="backgroundElement" style={styles.emptyState}>
              <ThemedText themeColor="textSecondary">
                Log weight for 7 days to see your rolling average.
              </ThemedText>
            </ThemedView>
          )}

          <ThemedView style={styles.statsRow}>
            <StatTile label="Lost so far" value={lost != null ? `${lost.toFixed(1)} lb` : '—'} />
            <StatTile label="To go" value={toGo != null ? `${toGo.toFixed(1)} lb` : '—'} />
            <StatTile label="BMI" value={currentBmi != null ? currentBmi.toFixed(1) : '—'} />
          </ThemedView>

          {chartEntries.length > 0 && (
            <ThemedView type="backgroundElement" style={styles.chartCard}>
              <ThemedText type="small" themeColor="textSecondary" style={styles.chartLabel}>
                LAST {CHART_WINDOW_DAYS} DAYS
              </ThemedText>
              <WeightChart entries={chartEntries} firstEntryDate={firstEntryDate} />
            </ThemedView>
          )}

          <Pressable onPress={() => router.push('/log')}>
            <ThemedView type="accent" style={styles.logButton}>
              <ThemedText type="subtitle" themeColor="accentText">
                + Log Today
              </ThemedText>
            </ThemedView>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <ThemedView type="backgroundElement" style={styles.statTile}>
      <ThemedText type="smallBold">{value}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {label}
      </ThemedText>
    </ThemedView>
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
    borderRadius: Spacing.three,
  },
  statsRow: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  statTile: {
    flex: 1,
    padding: Spacing.three,
    borderRadius: Spacing.three,
    gap: Spacing.half,
  },
  chartCard: {
    padding: Spacing.three,
    borderRadius: Spacing.three,
    gap: Spacing.two,
  },
  chartLabel: {
    letterSpacing: 1,
  },
  logButton: {
    padding: Spacing.four,
    borderRadius: Spacing.three,
    alignItems: 'center',
    marginTop: Spacing.two,
  },
});
