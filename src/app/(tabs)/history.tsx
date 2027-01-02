import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { SymbolView } from 'expo-symbols';
import { FlatList, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';

import { Card } from '@/components/card';
import { LoadFailure } from '@/components/load-failure';
import { Screen } from '@/components/screen';
import { SegmentedControl } from '@/components/segmented-control';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, Fonts, MaxContentWidth, Spacing } from '@/constants/theme';
import { SELECTABLE_PROGRAMS } from '@/constants/exercises';
import { useTheme } from '@/hooks/use-theme';
import { getSettings, listAllLiftDates, listDailyEntries, listLiftDays } from '@/db/queries';
import { serializeRead } from '@/db/write-queue';
import type { DailyEntry, Settings } from '@/db/schema';
import {
  allWeeklySummaries,
  formatDuration,
  formatWeight,
  plannedSessionDays,
  runPace,
  workoutCompletion,
  type WeeklySummary,
} from '@/lib/calculations';
import { formatDay } from '@/lib/dates';
import { movesTowardGoal } from '@/lib/goal';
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
  /** Days with a training session (mobility and core left out), for the weekly session count. */
  const [trainingDates, setTrainingDates] = useState<string[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);

  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(
    async (signal: { cancelled: boolean }) => {
      try {
        // Unbounded on purpose: this screen's whole job is showing full history, and
        // allWeeklySummaries needs every entry to honor its "from the first logged
        // entry" contract. At realistic personal-app scale (one row/day, single user)
        // even a decade of daily use is a few thousand small rows -- cheap to load.
        const [all, sessions, trained, stored] = await serializeRead(() =>
          Promise.all([
            listDailyEntries(db),
            listLiftDays(db),
            listAllLiftDates(db),
            getSettings(db),
          ])
        );
        if (signal.cancelled) return;
        setEntries(all);
        setLiftDays(Object.fromEntries(sessions.map((s) => [s.date, s])));
        setTrainingDates(trained);
        setSettings(stored);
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
  ) : undefined;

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

  // shortcut: past weeks are counted against today's schedule; the app stores no schedule history.
  const planned = settings ? plannedSessionDays(settings.trainingDays, settings.runDays) : undefined;
  const goal = settings?.goalWeight ?? null;

  return (
    <Screen
      scroll={false}
      header={
        <>
          <ThemedText type="title">History</ThemedText>
          <SegmentedControl options={MODES} value={mode} onChange={setMode} bold />
        </>
      }>
      {mode === 'Daily' ? (
        <FlatList
          data={days}
          keyExtractor={(item) => item.date}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={failure}
          ListHeaderComponentStyle={styles.dailyHeader}
          ListEmptyComponent={loadFailed ? undefined : <Empty message="Nothing logged yet. Your first entry starts the trend." />}
          renderItem={({ item, index }) => (
            <DayRow
              entry={item}
              session={liftDays[item.date]}
              first={index === 0}
              last={index === days.length - 1}
              onOpenDay={() => router.push({ pathname: '/log', params: { date: item.date } })}
              onOpenSession={(program) => router.push({ pathname: '/lifting', params: { date: item.date, program } })}
            />
          )}
        />
      ) : (
        <FlatList
          data={weeks}
          keyExtractor={(item) => item.weekStart}
          contentContainerStyle={[styles.listContent, styles.weekList]}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={failure}
          ListEmptyComponent={loadFailed ? undefined : <Empty message="Nothing logged yet." />}
          ListFooterComponent={
            goal != null && weeks.length > 0 ? (
              <ThemedText type="small" themeColor="textSecondary">
                Color follows your goal: teal moves toward it, amber moves away, in every phase.
              </ThemedText>
            ) : undefined
          }
          renderItem={({ item }) => {
            const sessions = workoutCompletion(entries, item.weekStart, trainingDates, planned);
            return (
              <Card style={styles.weekCard}>
                <ThemedView style={styles.weekHeading}>
                  <ThemedText type="defaultBold">Week of {formatDay(item.weekStart)}</ThemedText>
                  <WeekChange week={item} goal={goal} />
                </ThemedView>
                <ThemedView style={styles.weekGrid}>
                  <WeekStat label="Weight" value={item.avgWeight != null ? formatWeight(item.avgWeight) : '—'} />
                  <WeekStat
                    label="Calories"
                    value={item.avgCalories != null ? Math.round(item.avgCalories).toLocaleString('en-US') : '—'}
                  />
                  <WeekStat label="Protein" value={item.avgProtein != null ? `${item.avgProtein.toFixed(0)}g` : '—'} />
                  <WeekStat label="Sessions" value={`${sessions.logged}/${sessions.planned}`} />
                </ThemedView>
              </Card>
            );
          }}
        />
      )}
    </Screen>
  );
}

/**
 * One day in the list. The row's button is a sibling behind the content, not its parent, so each
 * session link stays reachable by VoiceOver instead of being swallowed by the row.
 */
function DayRow({
  entry,
  session,
  first,
  last,
  onOpenDay,
  onOpenSession,
}: {
  entry: DailyEntry;
  session: { dayType: string; programs: string[] } | undefined;
  first: boolean;
  last: boolean;
  onOpenDay: () => void;
  onOpenSession: (program: string) => void;
}) {
  const theme = useTheme();
  const day = formatDay(entry.date, { weekday: true });
  const detail = describeDay(entry, session != null);
  // Retired program names still sit in old rows, and the Lifting screen cannot show one, so
  // they are named but not linked.
  const programs = session?.programs ?? [];
  const retired = programs.filter((program) => !canOpenSession(program));
  const spoken = [day, entry.weight != null ? `${formatWeight(entry.weight)} lb` : null, ...retired, detail];

  return (
    <View
      style={[
        styles.row,
        { backgroundColor: theme.backgroundElement },
        first && styles.firstRow,
        last && styles.lastRow,
        !first && { borderTopWidth: 1, borderTopColor: theme.backgroundSelected },
      ]}>
      <Pressable
        onPress={onOpenDay}
        style={({ pressed }) => [StyleSheet.absoluteFill, pressed && { backgroundColor: theme.backgroundSelected }]}
        accessibilityRole="button"
        accessibilityLabel={`Edit ${spoken.filter(Boolean).join(', ')}`}
      />
      <View style={styles.rowLeft} pointerEvents="box-none">
        <Silent>
          <ThemedText type="defaultBold">{day}</ThemedText>
        </Silent>
        {programs.map((program) =>
          canOpenSession(program) ? (
            <Pressable
              key={program}
              onPress={() => onOpenSession(program)}
              style={({ pressed }) => [styles.sessionLink, pressed && styles.pressed]}
              accessibilityRole="link"
              accessibilityLabel={`See the ${program} session on ${day}`}>
              <ThemedText type="small" themeColor="accent">
                {program}
              </ThemedText>
              <SymbolView name="chevron.right" size={11} tintColor={theme.accent} />
            </Pressable>
          ) : (
            <Silent key={program}>
              <ThemedText type="small" themeColor="textSecondary">
                {program}
              </ThemedText>
            </Silent>
          )
        )}
        {detail !== '' && (
          <Silent>
            <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
              {detail}
            </ThemedText>
          </Silent>
        )}
      </View>
      <Silent style={styles.rowRight}>
        <ThemedText type="defaultBold" style={styles.number}>
          {entry.weight != null ? formatWeight(entry.weight) : '—'}
        </ThemedText>
        <SymbolView name="chevron.right" size={14} tintColor={theme.textSecondary} />
      </Silent>
    </View>
  );
}

/** Text the row's button already speaks: taps fall through to it, and VoiceOver skips it. */
function Silent({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return (
    <View style={style} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {children}
    </View>
  );
}

/** The week's change in average weight, coloured by whether it moved toward the goal. Nothing
 *  when there is no prior week to measure against. */
function WeekChange({ week, goal }: { week: WeeklySummary; goal: number | null }) {
  const theme = useTheme();
  if (week.changeFromPriorWeek == null || week.avgWeight == null) return null;
  // Read at the tenth it is shown at, so "0.0" never carries an arrow or a colour.
  const change = Number(week.changeFromPriorWeek.toFixed(1));
  const toward = movesTowardGoal(week.avgWeight, change, goal);
  return (
    <ThemedView type="backgroundSelected" style={styles.pill}>
      <ThemedText
        type="smallBold"
        style={{ color: toward == null ? theme.textSecondary : toward ? theme.accent : theme.goal }}>
        {change > 0 ? '↑ ' : change < 0 ? '↓ ' : ''}
        {Math.abs(change).toFixed(1)} lb
      </ThemedText>
    </ThemedView>
  );
}

/** Whether the Lifting screen can show the session logged on a day. */
function canOpenSession(program: string | undefined): program is string {
  return program != null && (SELECTABLE_PROGRAMS as readonly string[]).includes(program);
}

/**
 * What the day held besides its lifting sessions, which are listed above this line.
 *
 * With sets logged, the workout label is dropped: the label is a plan and the sets are a fact --
 * a Monday session done on Tuesday is labelled Rest and is still a session.
 */
function describeDay(entry: DailyEntry, lifted: boolean): string {
  const parts: string[] = [];
  const ran = entry.runDistanceMi != null || entry.runDurationSec != null;
  if (!lifted && entry.workoutType && !(ran && entry.workoutType === 'Run')) parts.push(entry.workoutType);

  if (ran) {
    const pace = runPace(entry.runDistanceMi, entry.runDurationSec);
    const distance = entry.runDistanceMi != null ? `${entry.runDistanceMi} mi` : null;
    const time = entry.runDurationSec != null ? formatDuration(entry.runDurationSec) : null;
    parts.push(`Run, ${pace ? `${distance} at ${pace}` : [distance, time].filter(Boolean).join(', ')}`);
  }
  if (entry.finisher) parts.push(entry.finisher);

  return parts.join(' · ');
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
    <ThemedView style={styles.weekStat} accessible accessibilityLabel={`${label} ${value === '—' ? 'unknown' : value}`}>
      <ThemedText type="defaultBold" style={styles.number} numberOfLines={1}>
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
  },
  emptyText: {
    textAlign: 'center',
    paddingTop: Spacing.five,
    paddingHorizontal: Spacing.four,
  },
  pressed: { opacity: 0.7 },
  weekList: { gap: Spacing.two },
  dailyHeader: { marginBottom: Spacing.two },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 56,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    overflow: 'hidden',
  },
  firstRow: { borderTopLeftRadius: Spacing.four, borderTopRightRadius: Spacing.four },
  lastRow: { borderBottomLeftRadius: Spacing.four, borderBottomRightRadius: Spacing.four },
  rowLeft: { flex: 1, minWidth: 0 },
  // Sized to its text so the rest of the row still opens the day.
  sessionLink: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: Spacing.one,
    minHeight: 44,
    minWidth: 44,
    paddingRight: Spacing.three,
  },
  rowRight: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  number: { fontFamily: Fonts.rounded, fontVariant: ['tabular-nums'] },
  pill: { borderRadius: Spacing.three, paddingHorizontal: Spacing.two, paddingVertical: Spacing.half },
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
  weekStat: { flexBasis: '25%', minWidth: 0, gap: Spacing.half, backgroundColor: 'transparent' },
});
