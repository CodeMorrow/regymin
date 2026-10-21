import { useCallback, useMemo, useState } from 'react';
import { subDays } from 'date-fns';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { StyleSheet } from 'react-native';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { LoadFailure } from '@/components/load-failure';
import { PlanCard } from '@/components/plan-card';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { hasWeightChartData, WeightChart } from '@/components/weight-chart';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useToday } from '@/hooks/use-today';
import { strengthSignal, strengthTrends, type StrengthSet } from '@/lib/strength';
import { DELOAD_EVERY_WEEKS, deloadDates, deloadPlan, deloadStatus } from '@/lib/deload';
import { consistencyExplainer, loggingConsistency } from '@/lib/consistency';
import {
  getFirstEntryDate,
  getSettings,
  listDailyEntriesInRange,
  listAllLiftDates,
  listLiftDatesInRange,
  listLiftSets,
} from '@/db/queries';
import type { DailyEntry, Settings } from '@/db/schema';
import {
  bmi,
  buildWeeklyReview,
  describeIntention,
  formatWeight,
  DEFAULT_DEFICIT_CALORIES,
  lbsLost,
  hasReachedGoal,
  lbsToGoal,
  trainingPhase,
  rolling7DayAvg,
  ROLLING_AVG_WINDOW_DAYS,
  toDateKey,
  type WeeklyReview,
} from '@/lib/calculations';

const CHART_WINDOW_DAYS = 30;
// Extra days of history fetched before the display window so the trailing rolling
// average is accurate even for the leftmost displayed/most-recent point. Derived from
// the shared window constant so it can't silently drift out of sync with it.
const CHART_LOOKBACK_PADDING_DAYS = ROLLING_AVG_WINDOW_DAYS - 1;
// The review reads the last two completed weeks' changes, which stand on three weeks of
// weigh-ins, from summaries built over the fetched window. Eight weeks keeps those well clear
// of the window's ragged leading edge, where a partly-covered week would skew a change.
const REVIEW_WINDOW_DAYS = 56;
const FETCH_WINDOW_DAYS = Math.max(CHART_WINDOW_DAYS + CHART_LOOKBACK_PADDING_DAYS, REVIEW_WINDOW_DAYS);

/** Verbatim from the tracking system's weekly review. The rest are answered by the numbers
 *  shown above them; these are the ones only you can answer, so they stay as prompts. */
const REFLECTION_QUESTIONS = [
  'What made this week harder than others, and is that likely to repeat?',
  'Are my key lifts holding steady or improving?',
  'Am I still finding this sustainable, or does something need to change before it becomes a problem?',
];

export default function DashboardScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const theme = useTheme();
  const [entries, setEntries] = useState<DailyEntry[]>([]);
  /** Every logged set, for the strength trends. Unbounded on purpose -- the trend window
   *  is applied per exercise, and five sessions of one lift can span months. */
  const [lifts, setLifts] = useState<StrengthSet[]>([]);
  const [firstEntryDate, setFirstEntryDate] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [liftDates, setLiftDates] = useState<string[]>([]);
  /** Every date with a training session, unbounded. What the deload cycle reads, here as on the
   *  Lifting screen -- not the dates of every logged set, which include mobility and core. */
  const [trainingDates, setTrainingDates] = useState<string[]>([]);

  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(
    async (signal: { cancelled: boolean }) => {
      try {
        const today = new Date();
        const rangeStart = toDateKey(subDays(today, FETCH_WINDOW_DAYS - 1));
        const [windowEntries, first, s, lifts, allLifts, allTrainingDates] = await Promise.all([
          listDailyEntriesInRange(db, rangeStart, toDateKey(today)),
          getFirstEntryDate(db),
          getSettings(db),
          listLiftDatesInRange(db, rangeStart, toDateKey(today)),
          listLiftSets(db),
          listAllLiftDates(db),
        ]);
        if (signal.cancelled) return;
        setEntries(windowEntries);
        setFirstEntryDate(first);
        setSettings(s);
        setLiftDates(lifts);
        setLifts(allLifts);
        setTrainingDates(allTrainingDates);
        setLoadFailed(false);
      } catch (error) {
        console.error('Failed to load the dashboard:', error);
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

  const today = useToday();
  const currentAvg = useMemo(() => rolling7DayAvg(entries, today, firstEntryDate), [entries, today, firstEntryDate]);
  const chartHasData = useMemo(
    () => hasWeightChartData(entries, firstEntryDate, CHART_WINDOW_DAYS, today),
    [entries, firstEntryDate, today]
  );
  const review = useMemo(
    () =>
      buildWeeklyReview(entries, {
        asOfDate: today,
        firstEntryDate,
        heightInches: settings?.heightInches ?? null,
        age: settings?.age ?? null,
        deficitCalories: settings?.deficitTarget ?? null,
        startWeight: settings?.startWeight ?? null,
        liftDates,
        trainingDays: settings?.trainingDays,
        runDays: settings?.runDays,
      }),
    [entries, firstEntryDate, settings, today, liftDates]
  );

  const toGo = settings ? lbsToGoal(currentAvg, settings.goalWeight) : null;
  // The single biggest moment in the plan, and until now the app marked it by showing a
  // negative number in a tile labelled "To go".
  const reachedGoal = settings ? hasReachedGoal(currentAvg, settings.goalWeight) : false;
  const phase = trainingPhase(settings?.deficitTarget ?? null);
  // The one number the app recorded and never interpreted. Strength is the readout for
  // muscle retention, and during a cut it moves before the scale can say anything.
  // Deload sessions are lighter by instruction, so they are left out of the trend rather
  // than read as strength lost. Without this the first deload week fires the drift warning.
  const deloaded = useMemo(() => deloadDates(trainingDates), [trainingDates]);
  const trends = useMemo(() => strengthTrends(lifts, { excludeDates: deloaded }), [lifts, deloaded]);
  const strength = strengthSignal(trends, phase);
  // Read from every training day rather than from `liftDates`, which covers only the fetch
  // window: a training streak longer than that window would truncate and put the cycle out
  // of step with the training that produced it. And from the training days, not the dates of
  // every set, so a week of stretching is not a hard week here when it is not one on the
  // Lifting screen.
  const deloadNow = useMemo(() => deloadStatus(trainingDates, today), [trainingDates, today]);
  const deload = deloadPlan(deloadNow);
  // The window is 30 days and the fetch covers 56, so this reads the whole of it.
  const consistency = useMemo(
    () => loggingConsistency(entries, { asOfDate: today, firstEntryDate }),
    [entries, today, firstEntryDate]
  );
  const intention = settings
    ? describeIntention({
        trainingDays: settings.trainingDays,
        trainingTime: settings.trainingTime,
        trainingPlace: settings.trainingPlace,
      })
    : null;
  const lost = settings ? lbsLost(currentAvg, settings.startWeight) : null;
  const currentBmi = settings?.heightInches && currentAvg ? bmi(currentAvg, settings.heightInches) : null;

  return (
    <Screen>
      {loadFailed ? (
        <LoadFailure what="your numbers" savingPaused={false} onRetry={() => load({ cancelled: false })} />
      ) : null}
      <ThemedView style={styles.hero}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          7-DAY AVERAGE
        </ThemedText>
        {currentAvg != null ? (
          <ThemedView style={styles.metricRow}>
            <ThemedText type="metric">{formatWeight(currentAvg)}</ThemedText>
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
        <StatTile label="Lost" value={lost != null ? formatWeight(lost) : EMPTY} unit="lb" />
        <StatTile
          label={reachedGoal ? 'Past goal' : 'To go'}
          value={toGo != null ? formatWeight(Math.abs(toGo)) : EMPTY}
          unit="lb"
        />
        <StatTile label="BMI" value={currentBmi != null ? currentBmi.toFixed(1) : EMPTY} />
      </ThemedView>

      {/* The plan, said back to you. An implementation intention is only worth storing if
          it is visible somewhere you look, and this is the screen you open. */}
      {intention ? (
        <ThemedText type="small" themeColor="textMuted">
          Training: {intention}
        </ThemedText>
      ) : null}

      {strength ? <PlanCard headline={strength.headline} rationale={strength.rationale} tone="warning" /> : null}

      {/* A week-level instruction, so it sits with the weekly numbers rather than on the
          Lifting screen alone -- where it would only be read once you were already there
          with the session in front of you. */}
      {deload ? (
        <PlanCard headline={deload.headline} rationale={deload.rationale} changes={deload.changes} />
      ) : deloadNow.weeksUntilDeload === 1 ? (
        // One week's notice, because a deload changes whether you go for a PR on Friday --
        // and the model has known it was coming since Monday.
        <ThemedText type="small" themeColor="textMuted">
          Next week is a deload — week {deloadNow.weekInCycle} of {DELOAD_EVERY_WEEKS}.
        </ThemedText>
      ) : null}

      {reachedGoal && phase === 'cut' ? (
        <Card style={styles.goalCard}>
          <ThemedText type="defaultBold" themeColor="accent">
            You hit your goal weight.
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            The deficit has done its job. Set your daily deficit to 0 in Settings and the app
            switches to maintenance — a flat scale stops reading as a stall, and progress starts
            showing up in the gym instead.
          </ThemedText>
        </Card>
      ) : null}

      {chartHasData && (
        <Card style={styles.chartCard}>
          <ThemedText type="sectionTitle" themeColor="textSecondary">
            LAST {CHART_WINDOW_DAYS} DAYS
          </ThemedText>
          <WeightChart
            entries={entries}
            firstEntryDate={firstEntryDate}
            windowDays={CHART_WINDOW_DAYS}
            asOfDate={today}
            goalWeight={settings?.goalWeight ?? null}
          />
        </Card>
      )}

      {/* Directly above the button it is about, so the number and the behaviour it
          measures are in the same glance. A count and never a streak: a streak makes one
          day away cost everything before it, which is the all-or-nothing mechanism that
          turns a skipped day into a skipped fortnight. */}
      {consistency ? (
        <Card style={styles.consistencyCard}>
          <ThemedView style={styles.consistencyRow}>
            <ThemedText type="sectionTitle" themeColor="textSecondary">
              LOGGING
            </ThemedText>
            <ThemedText type="defaultBold">
              {consistency.daysLogged} of {consistency.windowDays} days
            </ThemedText>
          </ThemedView>
          {/* The bar is the same fact as the fraction, in a form you can read without
              doing the division. */}
          <ThemedView style={[styles.consistencyTrack, { backgroundColor: theme.backgroundSelected }]}>
            <ThemedView
              style={[styles.consistencyFill, { width: `${consistency.pct}%`, backgroundColor: theme.accent }]}
            />
          </ThemedView>
          <ThemedText type="small" themeColor="textMuted">
            {consistencyExplainer(consistency.windowDays)}
          </ThemedText>
        </Card>
      ) : null}

      {/* Says which day. The Log tab stays mounted and an Edit from History leaves it on that day, so
          a bare /log would land there, under a button that says today. */}
      <Button label="Log today" onPress={() => router.push({ pathname: '/log', params: { date: today } })} />

      {/* The review lives here rather than on its own screen: it appears only once a full
          week has finished, so it costs nothing on a fresh install, and the dashboard is
          already the "how am I doing" surface. */}
      {review && <WeeklyReviewSection review={review} deficit={settings?.deficitTarget ?? DEFAULT_DEFICIT_CALORIES} />}
    </Screen>
  );
}

function WeeklyReviewSection({ review, deficit }: { review: WeeklyReview; deficit: number }) {
  const change = review.week.changeFromPriorWeek;
  const waist = review.week.avgWaist;
  const waistChange = review.week.waistChangeFromPriorWeek;
  const signed = (n: number, decimals: number) => `${n > 0 ? '+' : ''}${String(Number(n.toFixed(decimals)))}`;
  const trend = [
    change != null ? `weight ${signed(change, 1)} lb` : null,
    // Two decimals: waist moves in quarter inches, so a tenth would round 0.25 to 0.3.
    waistChange != null ? `waist ${signed(waistChange, 2)} in` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      <ThemedText type="sectionTitle" themeColor="textSecondary" style={styles.reviewHeading}>
        WEEKLY REVIEW · WEEK OF {formatWeekLabel(review.week.weekStart)}
      </ThemedText>

      <Card style={styles.reviewCard}>
        <ThemedView style={styles.statGrid}>
          <GridStat
            label="Avg weight"
            value={review.week.avgWeight != null ? formatWeight(review.week.avgWeight) : EMPTY}
          />
          <GridStat label="Waist" value={waist != null ? `${formatWeight(waist)}"` : EMPTY} />
          <GridStat label="Protein" value={review.adherencePct != null ? `${review.adherencePct}%` : EMPTY} />
          <GridStat label="Workouts" value={`${review.workouts.logged}/${review.workouts.planned}`} />
          <GridStat
            label="Sleep"
            value={review.week.avgSleepHours != null ? `${review.week.avgSleepHours.toFixed(1)}h` : EMPTY}
          />
          {/* Sits directly right of Sleep, so it reads as "Sleep / Quality" without
              needing an abbreviation that looks like a truncation. */}
          <GridStat
            label="Quality"
            value={review.week.avgSleepQuality != null ? `${review.week.avgSleepQuality.toFixed(1)}/5` : EMPTY}
          />
          <GridStat
            label="Energy"
            value={review.week.avgEnergy != null ? `${review.week.avgEnergy.toFixed(1)}/5` : EMPTY}
          />
        </ThemedView>
        {/* Both changes read as one sentence rather than as two more grid cells. Two cells
            each labelled "vs prior" landed in different rows once waist was added, so
            neither was anchored to the metric it described. */}
        {trend && (
          <ThemedText type="small" themeColor="textSecondary">
            {trend}
          </ThemedText>
        )}
      </Card>

      <Card style={styles.reviewCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          THE THREE NON-NEGOTIABLES
        </ThemedText>
        {review.nonNegotiables.map((n) => (
          <ThemedView key={n.label} style={styles.nonNegotiableRow}>
            {/* The glyph carries the meaning on its own; colour is a redundant cue so the
                card is scannable at a glance rather than readable only word by word. */}
            <ThemedText type="defaultBold" themeColor={n.met === false ? 'danger' : 'text'}>
              {n.met == null ? '—' : n.met ? '✓' : '✗'}  {n.label}
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {n.detail}
            </ThemedText>
          </ThemedView>
        ))}
        {review.lifeHappenedDays > 0 && (
          <ThemedText type="small" themeColor="textSecondary">
            {review.lifeHappenedDays === 1 ? '1 day' : `${review.lifeHappenedDays} days`} marked “life
            happened”. Counted in the numbers above regardless — this is context, not an excuse.
          </ThemedText>
        )}
      </Card>

      <Card style={styles.reviewCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          SUGGESTION
        </ThemedText>
        <ThemedText type="subtitle">{review.suggestion.headline}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {review.suggestion.rationale}
        </ThemedText>
        {review.suggestion.deltaRange && (
          <>
            <ThemedText type="defaultBold">
              {formatTargetChange(review.currentTargets?.calorieTarget ?? null, deficit, review.suggestion.deltaRange)}
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Nothing changes on its own — update your deficit in Settings if you agree with it.
            </ThemedText>
          </>
        )}
      </Card>

      <Card style={styles.reviewCard}>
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
  );
}

/** "Aug 3" -- matches how History labels dates, rather than a bare ISO string. */
function formatWeekLabel(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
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

function GridStat({ label, value }: { label: string; value: string }) {
  return (
    <ThemedView style={styles.gridStat}>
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
  goalCard: { gap: Spacing.two },
  consistencyCard: { gap: Spacing.one },
  consistencyRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  consistencyTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  consistencyFill: { height: 6, borderRadius: 3 },
  chartCard: { gap: Spacing.two },
  reviewHeading: { marginTop: Spacing.three },
  nonNegotiableRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  reviewCard: { gap: Spacing.two },
  // Three across on a phone, wrapping to a second row -- six stats without the tall
  // stacked layout two-per-row would produce.
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: Spacing.three,
    backgroundColor: 'transparent',
  },
  gridStat: {
    flexBasis: '33%',
    minWidth: 0,
    gap: Spacing.half,
    backgroundColor: 'transparent',
  },
});
