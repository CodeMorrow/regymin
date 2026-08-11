import { useCallback, useMemo, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Pressable, StyleSheet } from 'react-native';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { getFirstEntryDate, getSettings, listDailyEntries } from '@/db/queries';
import type { DailyEntry, Settings } from '@/db/schema';
import {
  allWeeklySummaries,
  calculateTargets,
  completedWeeks,
  DEFAULT_DEFICIT_CALORIES,
  lowEnergyDayCount,
  proteinAdherencePct,
  suggestCalorieAdjustment,
  toDateKey,
  weightForTargets,
  workoutCompletion,
} from '@/lib/calculations';

/** Verbatim from the tracking system's weekly review. The first five are answered by the
 *  numbers above; these are the ones only you can answer, so they stay as prompts. */
const REFLECTION_QUESTIONS = [
  'What made this week harder than others, and is that likely to repeat?',
  'Are my key lifts holding steady or improving?',
  'Am I still finding this sustainable, or does something need to change before it becomes a problem?',
];

export default function ReviewScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [entries, setEntries] = useState<DailyEntry[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [firstEntryDate, setFirstEntryDate] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        // Unbounded for the same reason History is: the week-over-week comparison needs
        // whatever history exists, and one row per day stays small at personal scale.
        const [all, s, first] = await Promise.all([listDailyEntries(db), getSettings(db), getFirstEntryDate(db)]);
        if (cancelled) return;
        setEntries(all);
        setSettings(s);
        setFirstEntryDate(first);
      })();
      return () => {
        cancelled = true;
      };
    }, [db])
  );

  const today = toDateKey(new Date());
  const review = useMemo(() => {
    const weeks = completedWeeks(allWeeklySummaries(entries), today);
    if (weeks.length === 0) return null;

    const week = weeks[0];
    const macroInputs = {
      heightInches: settings?.heightInches ?? null,
      age: settings?.age ?? null,
      deficitCalories: settings?.deficitTarget ?? null,
    };
    // Adherence is judged against the protein target that applied *during that week*, which
    // follows from that week's average weight -- not from today's, which has since moved.
    const weekTargets = calculateTargets({ ...macroInputs, weightLb: week.avgWeight });
    const currentTargets = calculateTargets({
      ...macroInputs,
      weightLb: weightForTargets(entries, today, firstEntryDate, settings?.startWeight ?? null),
    });

    const adherence = proteinAdherencePct(entries, week.weekStart, weekTargets?.proteinTarget ?? null);
    const lowEnergyDays = lowEnergyDayCount(entries, week.weekStart);
    return {
      week,
      adherence,
      lowEnergyDays,
      currentTargets,
      workouts: workoutCompletion(entries, week.weekStart),
      suggestion: suggestCalorieAdjustment(weeks, { adherencePct: adherence, lowEnergyDays }),
    };
  }, [entries, settings, firstEntryDate, today]);

  const goBack = () => (router.canGoBack() ? router.back() : router.push('/'));

  return (
    <Screen>
      <Pressable
        onPress={goBack}
        hitSlop={12}
        style={({ pressed }) => [styles.backLink, pressed && styles.pressed]}
        accessibilityRole="button">
        <ThemedText type="defaultBold" themeColor="accent">
          ‹ Dashboard
        </ThemedText>
      </Pressable>

      <ThemedText type="title">Weekly review</ThemedText>

      {review == null ? (
        <Card>
          <ThemedText themeColor="textSecondary">
            Your review appears once a full Monday-Sunday week has finished. The week in progress is left out on
            purpose — a partial week reads as a swing that isn&apos;t real.
          </ThemedText>
        </Card>
      ) : (
        <>
          <ThemedText type="sectionTitle" themeColor="textSecondary">
            WEEK OF {review.week.weekStart}
          </ThemedText>

          <Card style={styles.statCard}>
            <ThemedView style={styles.statGrid}>
              <Stat
                label="Avg weight"
                value={review.week.avgWeight != null ? `${review.week.avgWeight.toFixed(1)}` : '—'}
              />
              <Stat
                label="vs prior"
                value={
                  review.week.changeFromPriorWeek != null
                    ? `${review.week.changeFromPriorWeek > 0 ? '+' : ''}${review.week.changeFromPriorWeek.toFixed(1)}`
                    : '—'
                }
              />
              <Stat label="Protein" value={review.adherence != null ? `${review.adherence}%` : '—'} />
              <Stat label="Workouts" value={`${review.workouts.logged}/${review.workouts.planned}`} />
              <Stat
                label="Sleep"
                value={review.week.avgSleepHours != null ? `${review.week.avgSleepHours.toFixed(1)}h` : '—'}
              />
              <Stat
                label="Energy"
                value={review.week.avgEnergy != null ? `${review.week.avgEnergy.toFixed(1)}/5` : '—'}
              />
            </ThemedView>
          </Card>

          <Card style={styles.suggestionCard}>
            <ThemedText type="sectionTitle" themeColor="textSecondary">
              SUGGESTION
            </ThemedText>
            <ThemedText type="subtitle">{review.suggestion.headline}</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {review.suggestion.rationale}
            </ThemedText>

            {review.suggestion.deltaRange && (
              <ThemedText type="defaultBold">
                {formatTargetChange(
                  review.currentTargets?.calorieTarget ?? null,
                  settings?.deficitTarget ?? DEFAULT_DEFICIT_CALORIES,
                  review.suggestion.deltaRange
                )}
              </ThemedText>
            )}
          </Card>

          {review.suggestion.deltaRange && (
            <>
              <ThemedText type="small" themeColor="textSecondary">
                Nothing changes on its own — update your deficit in Settings if you agree with it.
              </ThemedText>
              <Button label="Adjust deficit in Settings" onPress={() => router.push('/settings')} />
            </>
          )}

          <Card style={styles.suggestionCard}>
            <ThemedText type="sectionTitle" themeColor="textSecondary">
              ASK YOURSELF
            </ThemedText>
            {REFLECTION_QUESTIONS.map((q) => (
              <ThemedText key={q} type="small" themeColor="textSecondary">
                · {q}
              </ThemedText>
            ))}
          </Card>
        </>
      )}
    </Screen>
  );
}

/**
 * Describes the change in terms of the deficit, because that is the field you actually edit --
 * the calorie target itself is derived from weight and can't be typed in. A suggestion to eat
 * 100-150 fewer calories is a suggestion to raise the deficit by the same amount.
 */
function formatTargetChange(
  currentTarget: number | null,
  currentDeficit: number,
  [lo, hi]: readonly [number, number]
): string {
  const asc = (a: number, b: number) => (a < b ? ([a, b] as const) : ([b, a] as const));
  // Calories down means deficit up, hence the sign flip.
  const [defLo, defHi] = asc(currentDeficit - lo, currentDeficit - hi);
  const deficitPart = `deficit ${currentDeficit} → ${defLo}-${defHi} cal/day`;

  if (currentTarget == null) return `Suggested: ${deficitPart}.`;
  const [calLo, calHi] = asc(currentTarget + lo, currentTarget + hi);
  return `${currentTarget} → ${calLo}-${calHi} cal/day (${deficitPart})`;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <ThemedView style={styles.stat}>
      <ThemedText type="subtitle" numberOfLines={1}>
        {value}
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
        {label}
      </ThemedText>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  backLink: { alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' },
  pressed: { opacity: 0.7 },
  statCard: { gap: Spacing.two },
  // Three across on a phone, wrapping to a second row -- fits six stats without the
  // stacked two-per-row layout that made this card unnecessarily tall.
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: Spacing.three,
    backgroundColor: 'transparent',
  },
  // Transparent so the Card's surface shows through -- ThemedView paints an opaque
  // background by default, which would otherwise tile over the card it sits on.
  stat: {
    flexBasis: '33%',
    minWidth: 0,
    gap: Spacing.half,
    backgroundColor: 'transparent',
  },
  suggestionCard: { gap: Spacing.two },
});
