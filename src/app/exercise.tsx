import { useCallback, useState } from 'react';
import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { StyleSheet } from 'react-native';

import { Card } from '@/components/card';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { exerciseByName, type Metric } from '@/constants/exercises';
import { listLiftEntriesForExercise } from '@/db/queries';
import type { LiftEntry } from '@/db/schema';
import { formatLiftWeight } from '@/lib/calculations';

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

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        try {
          const rows = await listLiftEntriesForExercise(db, exerciseName);
          if (!cancelled) setHistory(rows);
        } catch (error) {
          console.error('Failed to load exercise history:', error);
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [db, exerciseName])
  );

  return (
    <Screen topInset={false}>
      <Stack.Screen options={{ title: exerciseName || 'Exercise' }} />

      {exercise ? (
        <>
          <Card style={styles.card}>
            <ThemedText type="sectionTitle" themeColor="textSecondary">
              HOW TO DO IT
            </ThemedText>
            <ThemedText>{exercise.how}</ThemedText>
          </Card>

          <Card style={styles.card}>
            <ThemedText type="sectionTitle" themeColor="textSecondary">
              WATCH FOR
            </ThemedText>
            <ThemedText>{exercise.watch}</ThemedText>
          </Card>
        </>
      ) : (
        // Retired exercises still sit in your history and can be opened from it. Their sets
        // are worth showing even though the library no longer describes the movement.
        <Card style={styles.card}>
          <ThemedText themeColor="textSecondary">
            This exercise is not in the current programs, so there are no instructions for it —
            but everything you logged is below.
          </ThemedText>
        </Card>
      )}

      <Card style={styles.card}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          YOUR HISTORY
        </ThemedText>
        {history.length === 0 ? (
          <ThemedText themeColor="textSecondary">
            Nothing logged yet. Your sets will build up here as you go.
          </ThemedText>
        ) : (
          history.map((entry) => (
            <ThemedView key={entry.id} style={styles.historyRow}>
              <ThemedText type="defaultBold">{formatSession(entry, exercise?.metric)}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {formatDate(entry.date)}
              </ThemedText>
            </ThemedView>
          ))
        )}
      </Card>
    </Screen>
  );
}

/** "185 lb × 8,8,7" -- or just the measurement when nothing was loaded. */
function formatSession(entry: LiftEntry, metric?: Metric): string {
  const load = entry.weight != null ? `${formatLiftWeight(entry.weight)} lb` : null;
  // Reps read naturally after a load ("185 lb × 8,8,7"); a time or distance reads as its
  // own thing, so it is not multiplied by anything.
  const measure = entry.reps ? (metric === 'reps' || metric == null ? `× ${entry.reps}` : entry.reps) : null;
  return [load, measure].filter(Boolean).join(' ') || '—';
}

function formatDate(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
});
