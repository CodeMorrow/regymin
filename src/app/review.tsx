import { useCallback, useMemo, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Pressable, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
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
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
          <Pressable onPress={goBack} hitSlop={Spacing.two}>
            <ThemedText type="small" themeColor="accent">
              ‹ Dashboard
            </ThemedText>
          </Pressable>

          <ThemedText type="subtitle">Weekly Review</ThemedText>

          {review == null ? (
            <Card style={styles.emptyState}>
              <ThemedText themeColor="textSecondary">
                Your review appears once a full Monday-Sunday week has finished. The week in progress is left
                out on purpose — a partial week reads as a swing that isn&apos;t real.
              </ThemedText>
            </Card>
          ) : (
            <>
              <ThemedText type="small" themeColor="textSecondary" style={styles.eyebrow}>
                WEEK OF {review.week.weekStart}
              </ThemedText>

              <Card style={styles.statCard}>
                <ThemedView style={styles.statsRow}>
                  <Stat
                    label="Avg weight"
                    value={review.week.avgWeight != null ? `${review.week.avgWeight.toFixed(1)} lb` : '—'}
                  />
                  <Stat
                    label="vs prior week"
                    value={
                      review.week.changeFromPriorWeek != null
                        ? `${review.week.changeFromPriorWeek > 0 ? '+' : ''}${review.week.changeFromPriorWeek.toFixed(1)} lb`
                        : '—'
                    }
                  />
                </ThemedView>
                <ThemedView style={styles.statsRow}>
                  <Stat label="Protein adherence" value={review.adherence != null ? `${review.adherence}%` : '—'} />
                  <Stat label="Workouts" value={`${review.workouts.logged}/${review.workouts.planned}`} />
                </ThemedView>
                <ThemedView style={styles.statsRow}>
                  <Stat
                    label="Avg sleep"
                    value={review.week.avgSleepHours != null ? `${review.week.avgSleepHours.toFixed(1)}h` : '—'}
                  />
                  <Stat
                    label="Avg energy"
                    value={review.week.avgEnergy != null ? `${review.week.avgEnergy.toFixed(1)}/5` : '—'}
                  />
                </ThemedView>
              </Card>

              <Card style={styles.suggestionCard}>
                <ThemedText type="small" themeColor="textSecondary" style={styles.eyebrow}>
                  SUGGESTION
                </ThemedText>
                <ThemedText type="smallBold">{review.suggestion.headline}</ThemedText>
                <ThemedText themeColor="textSecondary" style={styles.rationale}>
                  {review.suggestion.rationale}
                </ThemedText>

                {review.suggestion.deltaRange && (
                  <ThemedText type="small">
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
                  <ThemedText type="small" themeColor="textSecondary" style={styles.footnote}>
                    Nothing changes on its own — update your deficit in Settings if you agree with it.
                  </ThemedText>
                  <Button label="Adjust deficit in Settings" onPress={() => router.push('/settings')} />
                </>
              )}

              <Card style={styles.suggestionCard}>
                <ThemedText type="small" themeColor="textSecondary" style={styles.eyebrow}>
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
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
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
      <ThemedText type="smallBold">{value}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {label}
      </ThemedText>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: { flex: 1, alignItems: 'center', width: '100%' },
  scroll: {
    width: '100%',
    maxWidth: MaxContentWidth,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.four,
    paddingBottom: BottomTabInset + Spacing.four,
    gap: Spacing.three,
  },
  eyebrow: { letterSpacing: 1 },
  emptyState: { padding: Spacing.four },
  statCard: { gap: Spacing.three },
  statsRow: {
    flexDirection: 'row',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  // Transparent so the Card's surface shows through -- ThemedView paints an opaque
  // background by default, which would otherwise tile over the card it sits on.
  stat: {
    flex: 1,
    gap: Spacing.half,
    backgroundColor: 'transparent',
  },
  suggestionCard: { gap: Spacing.two },
  rationale: { fontSize: 14, lineHeight: 20 },
  footnote: { marginTop: Spacing.one },
});
