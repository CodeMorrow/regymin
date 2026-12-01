import { useCallback, useMemo, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { FlatList, Pressable, StyleSheet } from 'react-native';

import { Card } from '@/components/card';
import { LoadFailure } from '@/components/load-failure';
import { Screen } from '@/components/screen';
import { SegmentedControl } from '@/components/segmented-control';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { SELECTABLE_PROGRAMS } from '@/constants/exercises';
import { listDailyEntries, listLiftDays } from '@/db/queries';
import type { DailyEntry } from '@/db/schema';
import { allWeeklySummaries, formatDuration, formatWeight, runPace, type WeeklySummary } from '@/lib/calculations';
import { formatDay } from '@/lib/dates';
import { blankDailyEntry } from '@/lib/log-form';

type Mode = 'Daily' | 'Weekly';
const MODES: Mode[] = ['Daily', 'Weekly'];

export default function HistoryScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('Daily');
  const [entries, setEntries] = useState<DailyEntry[]>([]);
  /** Which days have a session on them, and under which program, so a day can open the
   *  lifts it belongs to rather than only the numbers logged against it. */
  const [liftDays, setLiftDays] = useState<Record<string, { dayType: string; programs: string[] }>>({});

  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(
    async (signal: { cancelled: boolean }) => {
      try {
        // Unbounded on purpose: this screen's whole job is showing full history, and
        // allWeeklySummaries needs every entry to honor its "from the first logged
        // entry" contract. At realistic personal-app scale (one row/day, single user)
        // even a decade of daily use is a few thousand small rows -- cheap to load.
        const [all, sessions] = await Promise.all([listDailyEntries(db), listLiftDays(db)]);
        if (signal.cancelled) return;
        setEntries(all);
        setLiftDays(Object.fromEntries(sessions.map((s) => [s.date, s])));
        setLoadFailed(false);
      } catch (error) {
        console.error('Failed to load history:', error);
        if (!signal.cancelled) setLoadFailed(true);
      }
    },
    [db]
  );

  useFocusEffect(
    useCallback(() => {
      const signal = { cancelled: false };
      load(signal);
      return () => {
        signal.cancelled = true;
      };
    }, [load])
  );

  /** Shown above either list. Not "nothing logged yet": that would be a claim about rows
   *  this screen could not read. */
  const failure = loadFailed ? (
    <LoadFailure what="your history" savingPaused={false} onRetry={() => load({ cancelled: false })} />
  ) : null;

  /** Lifting writes no daily row, so a day with only sets on it gets a blank one here (item 42).
   *  Daily list only: the weekly numbers come from what was logged, and a blank row adds none. */
  const days = useMemo(() => {
    const logged = new Set(entries.map((e) => e.date));
    const blanks = Object.keys(liftDays)
      .filter((date) => !logged.has(date))
      .map(blankDailyEntry);
    return [...entries, ...blanks].sort((a, b) => b.date.localeCompare(a.date));
  }, [entries, liftDays]);

  const weeks: WeeklySummary[] = useMemo(
    () => (mode === 'Weekly' ? allWeeklySummaries(entries) : []),
    [mode, entries]
  );

  return (
    <Screen scroll={false} header={<SegmentedControl options={MODES} value={mode} onChange={setMode} bold />}>
      {mode === 'Daily' ? (
        <FlatList
          data={days}
          keyExtractor={(item) => item.date}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={failure}
          ListEmptyComponent={loadFailed ? null : <Empty message="Nothing logged yet. Your first entry starts the trend." />}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => router.push({ pathname: '/log', params: { date: item.date } })}
              style={({ pressed }) => pressed && styles.pressed}
              accessibilityRole="button"
              accessibilityLabel={`Edit ${item.date}`}>
              <Card style={styles.row}>
                <ThemedView style={styles.rowLeft}>
                  <ThemedText type="defaultBold">{formatDay(item.date, { weekday: true })}</ThemedText>
                  {/* What you actually did, not just what the day was labelled. The run and
                      the finisher were recorded and then never appeared again anywhere. */}
                  <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                    {describeDay(item, liftDays[item.date]?.dayType)}
                  </ThemedText>
                  {/* Retired program names still sit in old rows, and the Lifting screen
                      cannot show one -- linking there would open the right date under the
                      wrong session. */}
                  {(liftDays[item.date]?.programs ?? []).filter(canOpenSession).map((program, _, openable) => (
                    <Pressable
                      key={program}
                      onPress={() => router.push({ pathname: '/lifting', params: { date: item.date, program } })}
                      hitSlop={8}
                      accessibilityRole="link"
                      accessibilityLabel={`See the ${program} session on ${item.date}`}>
                      <ThemedText type="small" themeColor="accent">
                        {openable.length > 1 ? `See ${program}` : 'See the session'}
                      </ThemedText>
                    </Pressable>
                  ))}
                </ThemedView>
                <ThemedView style={styles.rowRight}>
                  <ThemedText type="defaultBold" numberOfLines={1}>
                    {item.weight != null ? formatWeight(item.weight) : '—'}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {item.weight != null ? 'lb' : ''}
                  </ThemedText>
                </ThemedView>
              </Card>
            </Pressable>
          )}
        />
      ) : (
        <FlatList
          data={weeks}
          keyExtractor={(item) => item.weekStart}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={failure}
          ListEmptyComponent={loadFailed ? null : <Empty message="Nothing logged yet." />}
          renderItem={({ item }) => (
            <Card style={styles.weekCard}>
              <ThemedView style={styles.weekHeading}>
                <ThemedText type="defaultBold">Week of {formatDay(item.weekStart, { weekday: true })}</ThemedText>
                <ThemedText
                  type="smallBold"
                  themeColor={
                    item.changeFromPriorWeek == null ? 'textSecondary' : item.changeFromPriorWeek > 0 ? 'danger' : 'accent'
                  }>
                  {item.changeFromPriorWeek != null
                    ? `${item.changeFromPriorWeek > 0 ? '+' : ''}${item.changeFromPriorWeek.toFixed(1)} lb`
                    : '—'}
                </ThemedText>
              </ThemedView>
              <ThemedView style={styles.weekGrid}>
                <WeekStat label="Avg weight" value={item.avgWeight != null ? formatWeight(item.avgWeight) : '—'} />
                <WeekStat label="Avg cal" value={item.avgCalories != null ? item.avgCalories.toFixed(0) : '—'} />
                <WeekStat label="Protein" value={item.avgProtein != null ? `${item.avgProtein.toFixed(0)}g` : '—'} />
                <WeekStat label="Water" value={item.avgWater != null ? `${item.avgWater.toFixed(0)}oz` : '—'} />
                <WeekStat label="Sleep" value={item.avgSleepHours != null ? `${item.avgSleepHours.toFixed(1)}h` : '—'} />
                <WeekStat label="Energy" value={item.avgEnergy != null ? `${item.avgEnergy.toFixed(1)}/5` : '—'} />
              </ThemedView>
            </Card>
          )}
        />
      )}
    </Screen>
  );
}

/** Whether the Lifting screen can show the session logged on a day. */
function canOpenSession(program: string | undefined): program is string {
  return program != null && (SELECTABLE_PROGRAMS as readonly string[]).includes(program);
}

/**
 * The one line under the date: what the day held, in the order it matters.
 *
 * The program comes from the sets actually logged rather than the workout label, because
 * the label is a plan and the sets are a fact -- a Monday session done on Tuesday is
 * labelled Rest and is still a session.
 */
function describeDay(entry: DailyEntry, program: string | undefined): string {
  const parts: string[] = [];
  if (program) parts.push(program);
  else if (entry.workoutType) parts.push(entry.workoutType);

  if (entry.runDistanceMi != null || entry.runDurationSec != null) {
    const pace = runPace(entry.runDistanceMi, entry.runDurationSec);
    const distance = entry.runDistanceMi != null ? `${entry.runDistanceMi} mi` : null;
    const time = entry.runDurationSec != null ? formatDuration(entry.runDurationSec) : null;
    parts.push([distance, time, pace].filter(Boolean).join(' · '));
  }
  if (entry.finisher) parts.push(entry.finisher);

  return parts.length > 0 ? parts.join(' · ') : 'No workout logged';
}

function Empty({ message }: { message: string }) {
  return (
    <ThemedText themeColor="textSecondary" style={styles.emptyText}>
      {message}
    </ThemedText>
  );
}

function WeekStat({ label, value }: { label: string; value: string }) {
  return (
    <ThemedView style={styles.weekStat}>
      <ThemedText type="defaultBold" numberOfLines={1}>
        {value}
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
        {label}
      </ThemedText>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  listContent: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.four,
    paddingBottom: BottomTabInset + Spacing.five,
    gap: Spacing.two,
  },
  emptyText: {
    textAlign: 'center',
    paddingTop: Spacing.five,
    paddingHorizontal: Spacing.four,
  },
  pressed: { opacity: 0.7 },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 60,
  },
  // Shrinkable so a long workout label truncates rather than pushing the weight off-row.
  rowLeft: { gap: Spacing.half, flexShrink: 1, minWidth: 0, backgroundColor: 'transparent' },
  rowRight: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: Spacing.half,
    flexShrink: 0,
    backgroundColor: 'transparent',
  },
  weekCard: { gap: Spacing.three },
  weekHeading: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  // A wrapping grid instead of fixed rows: three across on a phone, and it reflows
  // rather than overflowing when a value runs long.
  weekGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: Spacing.three,
    backgroundColor: 'transparent',
  },
  weekStat: { flexBasis: '33%', minWidth: 0, gap: Spacing.half, backgroundColor: 'transparent' },
});
