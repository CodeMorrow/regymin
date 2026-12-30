import { useCallback, useMemo, useState } from 'react';
import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Polyline } from 'react-native-svg';

import { Card } from '@/components/card';
import { LoadFailure } from '@/components/load-failure';
import { DisclosureRow, RowList } from '@/components/log-rows';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { exerciseByName } from '@/constants/exercises';
import { useTheme } from '@/hooks/use-theme';
import { listAllLiftDates, listLiftEntriesForExercise } from '@/db/queries';
import { serializeRead } from '@/db/write-queue';
import type { LiftEntry } from '@/db/schema';
import { formatDay } from '@/lib/dates';
import { describeEffort, describeLiftSession } from '@/lib/lift-format';
import { isMixedWindow, shownTrend, strengthTrends, type LiftTrend } from '@/lib/strength';
import { deloadDates } from '@/lib/deload';
import { assistedProgression } from '@/lib/progression';

/**
 * How to perform one exercise, plus every set of it you have logged.
 *
 * Reached by tapping an exercise on the Lifting screen. A screen rather than an expanding
 * panel: a list you are working through mid-session should not reflow under your thumb.
 *
 * The name arrives as a query parameter rather than a path segment, because exercise names
 * contain slashes ("Walking Lunge w/ DBs") and a path would split on them.
 */
export default function ExerciseScreen() {
  const db = useSQLiteContext();
  const { name } = useLocalSearchParams<{ name?: string }>();
  const exerciseName = name ?? '';
  const exercise = exerciseByName(exerciseName);
  const [history, setHistory] = useState<LiftEntry[]>([]);
  /** Every date with a lift on it, only to work out which weeks were deloads. */
  const [liftDates, setLiftDates] = useState<string[]>([]);

  const [loadFailed, setLoadFailed] = useState(false);
  const [howOpen, setHowOpen] = useState(false);
  const [cuesOpen, setCuesOpen] = useState(false);

  const load = useCallback(
    async (signal: { cancelled: boolean }) => {
      try {
        const [rows, dates] = await serializeRead(() =>
          Promise.all([
            listLiftEntriesForExercise(db, exerciseName),
            listAllLiftDates(db),
          ])
        );
        if (signal.cancelled) return;
        setHistory(rows);
        setLiftDates(dates);
        setLoadFailed(false);
      } catch (error) {
        console.error('Failed to load exercise history:', error);
        if (!signal.cancelled) setLoadFailed(true);
      }
    },
    [db, exerciseName]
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

  // Only ever one exercise here, so the grouping in strengthTrends collapses to one entry
  // -- or to none, for the bodyweight and band movements it cannot estimate from. Deload
  // sessions are excluded: they are lighter because the app said so, not because you are.
  const deloaded = useMemo(() => deloadDates(liftDates), [liftDates]);
  const trend = useMemo(
    () => strengthTrends(history, { excludeDates: deloaded })[0] ?? null,
    [history, deloaded]
  );
  // What the card shows: the sets as logged when only some sessions were rated, the trend's own
  // reading otherwise. The dashboard warning always goes by the sets as logged.
  const shown = useMemo(() => (trend ? shownTrend(trend) : null), [trend]);
  // The stated route off the chair, for the movements that have one. Deload sessions are
  // not excluded here: a lighter week is still a rung you were standing on.
  const progression = useMemo(
    () => assistedProgression(history, exercise?.canBeAssisted === true),
    [history, exercise?.canBeAssisted]
  );

  const theme = useTheme();

  return (
    <Screen topInset={false}>
      <Stack.Screen options={{ title: exerciseName || 'Exercise' }} />

      {/* Only when it adds something. The short name is already in the header, so
          repeating an identical full name is just the title twice. */}
      {exercise && exercise.fullName !== exercise.name ? (
        <ThemedText themeColor="textSecondary">{exercise.fullName}</ThemedText>
      ) : null}

      {exercise ? null : (
        // Retired exercises still sit in your history and can be opened from it. Their sets
        // are worth showing even though the library no longer describes the movement.
        <Card style={styles.card}>
          <ThemedText themeColor="textSecondary">
            This exercise is not in the current programs, so there are no instructions for it —
            but everything you logged is below.
          </ThemedText>
        </Card>
      )}

      {trend && shown ? (
        <Card style={styles.card}>
          <ThemedText type="sectionTitle" themeColor="textSecondary">
            Estimated max
          </ThemedText>
          <ThemedView style={styles.trendRow}>
            <ThemedText type="metric">{Math.round(shown.current)}</ThemedText>
            <ThemedText type="subtitle" themeColor="textSecondary">
              lb
            </ThemedText>
          </ThemedView>
          <ThemedText type="defaultBold" themeColor={directionColor(shown.direction)}>
            {describeTrend(shown, trend.sessions)}
          </ThemedText>
          <Sparkline series={shown.series} />
          {ratingsMakeItDiffer(trend) ? (
            <ThemedText type="small" themeColor="textMuted">
              Only {trend.rated} of {trend.sessions} sessions {trend.rated === 1 ? 'was' : 'were'} rated, so this goes by
              the sets as logged. With your ratings counted it would read{' '}
              {lowerFirst(describeTrend(trend, trend.sessions))}.
            </ThemedText>
          ) : null}
          {ratingsOnlyFall(trend) ? (
            <ThemedText type="small" themeColor="textMuted">
              Your ratings read this as a fall, but the sets as logged did not fall, so Today does not warn
              about it.
            </ThemedText>
          ) : null}
          {/* The gap between best and current is the number that matters on a cut: it is
              how much has been given back, and it moves before the scale does. */}
          {shown.best > shown.current ? (
            <ThemedText type="small" themeColor="textMuted">
              Best in this window was {Math.round(shown.best)} lb.
            </ThemedText>
          ) : null}
          <ThemedText type="small" themeColor="textMuted">
            {describeBasis(trend)} across {trend.sessions} sessions. A guide to the direction,
            not a number to attempt.
          </ThemedText>
        </Card>
      ) : null}

      {progression ? (
        <Card style={styles.card}>
          <ThemedText type="sectionTitle" themeColor="textSecondary">
            Getting off the assistance
          </ThemedText>
          <ThemedText type="defaultBold" themeColor="accent">
            {progression.headline}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {progression.detail}
          </ThemedText>
        </Card>
      ) : null}

      {loadFailed ? (
        <LoadFailure what="your history" savingPaused={false} onRetry={() => load({ cancelled: false })} />
      ) : null}

      {/* No gap: each row brings its own space, and a gap would sit above every divider. */}
      <Card>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          Your history
        </ThemedText>
        {history.length === 0 ? (
          // Not claimed when the read failed: "nothing logged" would be a statement about
          // data this screen could not see.
          loadFailed ? null : (
            <ThemedText themeColor="textSecondary">
              Nothing logged yet. Your sets will build up here as you go.
            </ThemedText>
          )
        ) : (
          history.map((entry, index) => (
            <View
              key={entry.id}
              style={[styles.historyRow, index > 0 && [styles.divided, { borderTopColor: theme.backgroundSelected }]]}>
              <ThemedText type="defaultBold">
                {describeLiftSession({ ...entry, assisted: false, rir: null }, exercise?.metric)}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {[
                  formatDay(entry.date, { year: true }),
                  // Named only where the date has another row, which is all that tells them apart.
                  history.some((other) => other.id !== entry.id && other.date === entry.date) ? entry.dayType : null,
                  entry.assisted ? 'assisted' : null,
                  describeEffort(entry.rir),
                ]
                  .filter(Boolean)
                  .join(', ')}
              </ThemedText>
            </View>
          ))
        )}
      </Card>

      {/* Last, and closed: between sets the numbers are what you came for. */}
      {exercise ? (
        <RowList>
          <View>
            <DisclosureRow
              label="How to do it"
              summary={howOpen ? undefined : exercise.how}
              open={howOpen}
              onPress={() => setHowOpen((open) => !open)}
            />
            {howOpen ? <ThemedText style={styles.opened}>{exercise.how}</ThemedText> : null}
          </View>
          <View>
            <DisclosureRow
              label="Watch for"
              summary={`${exercise.cues.length} cues`}
              open={cuesOpen}
              onPress={() => setCuesOpen((open) => !open)}
            />
            {/* A list rather than a paragraph, because this gets read standing over a bar
                between sets -- and the fault you were about to make is rarely the first
                sentence. */}
            {cuesOpen ? (
              <View style={styles.opened}>
                {exercise.cues.map((cue) => (
                  <View key={cue} style={styles.cueRow}>
                    <ThemedText themeColor="accent">·</ThemedText>
                    <ThemedText style={styles.cueText}>{cue}</ThemedText>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        </RowList>
      ) : null}
    </Screen>
  );
}

const CHART = { width: 320, height: 70, pad: 6 };

/** The estimate session by session; the label carries it for VoiceOver. */
function Sparkline({ series }: { series: number[] }) {
  const theme = useTheme();
  const { width, height, pad } = CHART;
  const max = Math.max(...series);
  const min = Math.min(...series);
  // At least a tenth of the top figure, so a wobble the headline calls steady does not draw as a climb.
  const span = Math.max(max - min, max * 0.1);
  const low = (max + min - span) / 2;
  const points = series.map((value, i) => [
    pad + (i * (width - 2 * pad)) / (series.length - 1),
    height - pad - ((value - low) / span) * (height - 2 * pad),
  ]);
  const [lastX, lastY] = points[points.length - 1];
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Estimated max over ${series.length} sessions, from ${Math.round(series[0])} to ${Math.round(series[series.length - 1])} pounds`}>
      <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
        <Polyline
          points={points.map((p) => p.join(',')).join(' ')}
          fill="none"
          stroke={theme.accent}
          strokeWidth={3.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Circle cx={lastX} cy={lastY} r={6} fill={theme.accent} />
      </Svg>
    </View>
  );
}

/**
 * What the estimate was drawn from, which depends on whether you rated the effort.
 *
 * Worth saying, because the two readings are not comparable in the same way: an unrated set
 * is read as though it went to failure, which is what the estimate has always assumed. A
 * rated one counts the reps you had left on its last set (capped where the formula stops
 * reading, at about twelve) and never reads below its best set, which is the honest version
 * and the one that can tell a lift getting easier from a lift standing still.
 */
function describeBasis(trend: LiftTrend): string {
  if (trend.rated === 0) return 'Epley estimate from your best set,';
  if (trend.rated === trend.sessions) return 'Epley estimate from your best set, with the reps you had left counted on your last,';
  return 'Epley estimate from your best set as logged (only some sessions were rated, so the ratings are left out),';
}

function directionColor(direction: LiftTrend['direction']): 'danger' | 'accent' | 'textSecondary' {
  return direction === 'down' ? 'danger' : direction === 'up' ? 'accent' : 'textSecondary';
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/**
 * Whether the ratings would say something different from what is shown: some sessions were rated and
 * some were not, and the trend's own reading points another way from the sets as logged. The card shows
 * the sets as logged (`shownTrend`, which the dashboard warning follows in this case), so a fall the ratings hide
 * still reads as one and a drop the ratings alone produce does not; this is when it also offers the
 * rated reading, in a line of its own.
 */
function ratingsMakeItDiffer(trend: LiftTrend): boolean {
  return isMixedWindow(trend) && trend.direction !== trend.loggedDirection;
}

/**
 * Every session rated, the ratings read as a fall, and the sets as logged did not. The card shows the rated
 * reading, and the dashboard warning goes by the sets as logged, so this says why the two differ.
 */
function ratingsOnlyFall(trend: LiftTrend): boolean {
  return !isMixedWindow(trend) && trend.direction === 'down' && trend.loggedDirection !== 'down';
}

/** "Up 4% over 5 sessions", or the flat case said plainly rather than dressed up. */
function describeTrend(trend: Pick<LiftTrend, 'changePct' | 'direction'>, sessions: number): string {
  const pct = Math.abs(trend.changePct).toFixed(1);
  if (trend.direction === 'flat') return `Holding steady across ${sessions} sessions`;
  const word = trend.direction === 'up' ? 'Up' : 'Down';
  return `${word} ${pct}% across ${sessions} sessions`;
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two },
  cueRow: {
    flexDirection: 'row',
    gap: Spacing.one,
  },
  // Shrinkable so a long cue wraps under itself rather than pushing past the card edge.
  cueText: { flex: 1, minWidth: 0 },
  trendRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  historyRow: { paddingVertical: Spacing.two },
  divided: { borderTopWidth: 1 },
  opened: { paddingBottom: Spacing.three, gap: Spacing.one },
});
