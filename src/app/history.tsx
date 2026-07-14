import { useCallback, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { FlatList, Pressable, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { listDailyEntries } from '@/db/queries';
import type { DailyEntry } from '@/db/schema';
import { allWeeklySummaries, type WeeklySummary } from '@/lib/calculations';

type Mode = 'daily' | 'weekly';

export default function HistoryScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('daily');
  const [entries, setEntries] = useState<DailyEntry[]>([]);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        const all = await listDailyEntries(db);
        if (!cancelled) setEntries(all);
      })();
      return () => {
        cancelled = true;
      };
    }, [db])
  );

  const weeks: WeeklySummary[] = mode === 'weekly' ? allWeeklySummaries(entries) : [];

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <ThemedView style={styles.header}>
          <SegmentButton label="Daily" active={mode === 'daily'} onPress={() => setMode('daily')} />
          <SegmentButton label="Weekly" active={mode === 'weekly'} onPress={() => setMode('weekly')} />
        </ThemedView>

        {mode === 'daily' ? (
          <FlatList
            data={entries}
            keyExtractor={(item) => item.date}
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <ThemedText themeColor="textSecondary" style={styles.emptyText}>
                No entries logged yet.
              </ThemedText>
            }
            renderItem={({ item }) => (
              <Pressable onPress={() => router.push({ pathname: '/log', params: { date: item.date } })}>
                <ThemedView type="backgroundElement" style={styles.row}>
                  <ThemedView style={styles.rowLeft}>
                    <ThemedText type="smallBold">{item.date}</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {item.workoutType ?? '—'}
                    </ThemedText>
                  </ThemedView>
                  <ThemedText type="subtitle">{item.weight != null ? `${item.weight} lb` : '—'}</ThemedText>
                </ThemedView>
              </Pressable>
            )}
          />
        ) : (
          <FlatList
            data={weeks}
            keyExtractor={(item) => item.weekStart}
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <ThemedText themeColor="textSecondary" style={styles.emptyText}>
                No entries logged yet.
              </ThemedText>
            }
            renderItem={({ item }) => (
              <ThemedView type="backgroundElement" style={styles.weekRow}>
                <ThemedText type="smallBold">Week of {item.weekStart}</ThemedText>
                <ThemedView style={styles.weekStatsRow}>
                  <WeekStat label="Avg weight" value={item.avgWeight != null ? `${item.avgWeight.toFixed(1)} lb` : '—'} />
                  <WeekStat
                    label="Change"
                    value={
                      item.changeFromPriorWeek != null
                        ? `${item.changeFromPriorWeek > 0 ? '+' : ''}${item.changeFromPriorWeek.toFixed(1)} lb`
                        : '—'
                    }
                  />
                </ThemedView>
                <ThemedView style={styles.weekStatsRow}>
                  <WeekStat label="Avg cal" value={item.avgCalories != null ? item.avgCalories.toFixed(0) : '—'} />
                  <WeekStat label="Avg protein" value={item.avgProtein != null ? `${item.avgProtein.toFixed(0)}g` : '—'} />
                </ThemedView>
                <ThemedView style={styles.weekStatsRow}>
                  <WeekStat label="Avg water" value={item.avgWater != null ? `${item.avgWater.toFixed(0)}oz` : '—'} />
                  <WeekStat label="Avg sleep" value={item.avgSleepHours != null ? `${item.avgSleepHours.toFixed(1)}h` : '—'} />
                  <WeekStat label="Avg steps" value={item.avgSteps != null ? item.avgSteps.toFixed(0) : '—'} />
                </ThemedView>
              </ThemedView>
            )}
          />
        )}
      </SafeAreaView>
    </ThemedView>
  );
}

function SegmentButton({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.segmentPressable}>
      <ThemedView type={active ? 'backgroundSelected' : 'backgroundElement'} style={styles.segment}>
        <ThemedText type="smallBold" themeColor={active ? 'text' : 'textSecondary'}>
          {label}
        </ThemedText>
      </ThemedView>
    </Pressable>
  );
}

function WeekStat({ label, value }: { label: string; value: string }) {
  return (
    <ThemedView style={styles.weekStat}>
      <ThemedText type="small">{value}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {label}
      </ThemedText>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: { flex: 1, alignItems: 'center', width: '100%' },
  header: {
    flexDirection: 'row',
    gap: Spacing.two,
    width: '100%',
    maxWidth: MaxContentWidth,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.three,
    paddingBottom: Spacing.two,
  },
  segmentPressable: { flex: 1 },
  segment: {
    paddingVertical: Spacing.two,
    borderRadius: Spacing.three,
    alignItems: 'center',
  },
  listContent: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.four,
    paddingBottom: BottomTabInset + Spacing.four,
    gap: Spacing.two,
  },
  emptyText: {
    textAlign: 'center',
    paddingTop: Spacing.five,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: Spacing.three,
    borderRadius: Spacing.three,
  },
  rowLeft: { gap: Spacing.half },
  weekRow: {
    padding: Spacing.three,
    borderRadius: Spacing.three,
    gap: Spacing.two,
  },
  weekStatsRow: {
    flexDirection: 'row',
    gap: Spacing.four,
  },
  weekStat: { gap: Spacing.half },
});
