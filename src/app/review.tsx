import { Stack } from 'expo-router';
import { StyleSheet } from 'react-native';

import { Card } from '@/components/card';
import { LoadFailure } from '@/components/load-failure';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useDashboardData } from '@/hooks/use-dashboard-data';
import { DEFAULT_DEFICIT_CALORIES, formatWeight, type WeeklyReview } from '@/lib/calculations';
import { formatDay } from '@/lib/dates';
import { newBests } from '@/lib/strength';
import { weekEndOf } from '@/lib/weekly';

/** Verbatim from the tracking system's weekly review. The rest are answered by the numbers
 *  shown above them; these are the ones only you can answer, so they stay as prompts. */
const REFLECTION_QUESTIONS = [
  'What made this week harder than others, and is that likely to repeat?',
  'Are my key lifts holding steady or improving?',
  'Am I still finding this sustainable, or does something need to change before it becomes a problem?',
];

export default function ReviewScreen() {
  const { review, settings, lifts, reached, loadFailed, reload } = useDashboardData();
  // The lifting bests set in the week under review.
  const bests = review
    ? newBests(lifts)
        .filter((b) => b.date >= review.week.weekStart && b.date <= weekEndOf(review.week.weekStart))
        // A lift that went up twice is named once, at where it ended the week.
        .reduce((last, b) => last.set(b.exerciseName, b.lb), new Map<string, number>())
    : new Map<string, number>();
  const newBest = [...bests].map(([name, lb]) => `${name} ${lb} lb`).join(', ');
  // The steps first reached in the week under review.
  const newSteps = review
    ? reached.filter((s) => s.date >= review.week.weekStart && s.date <= weekEndOf(review.week.weekStart)).map((s) => s.lb)
    : [];

  return (
    <Screen topInset={false}>
      <Stack.Screen options={{ title: review ? `Week of ${formatDay(review.week.weekStart)}` : 'Weekly review' }} />
      {loadFailed ? <LoadFailure what="your numbers" savingPaused={false} onRetry={reload} /> : null}
      {review ? <WeeklyReviewSection review={review} deficit={settings?.deficitTarget ?? DEFAULT_DEFICIT_CALORIES} newBest={newBest} newSteps={newSteps} /> : null}
    </Screen>
  );
}

function WeeklyReviewSection({ review, deficit, newBest, newSteps }: { review: WeeklyReview; deficit: number; newBest: string; newSteps: number[] }) {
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
        {newSteps.length > 0 && (
          <ThemedText type="smallBold" themeColor="goal">
            Reached {newSteps.join(', ')} lb.
          </ThemedText>
        )}
        {newBest !== '' && (
          <ThemedText type="smallBold" themeColor="goal">
            {newBest.includes(', ') ? 'New bests' : 'New best'}: {newBest} est. max.
          </ThemedText>
        )}
        {review.runRamp && (
          <ThemedText type="small" themeColor="textSecondary">
            Running {review.runRamp.miles.toFixed(1)} mi, up from a {review.runRamp.average.toFixed(1)} mi average.
          </ThemedText>
        )}
      </Card>

      <Card style={styles.reviewCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          Total load
        </ThemedText>
        <ThemedView style={styles.statGrid}>
          {LOAD_ROWS.map(([key, label]) => (
            <LoadStat key={key} label={label} value={review.load.week[key]} average={review.load.average[key]} miles={key === 'miles'} />
          ))}
        </ThemedView>
        {review.runCeiling != null && (
          <ThemedText type="small" themeColor="textSecondary">
            Up to about {review.runCeiling.toFixed(1)} mi next week keeps the build gradual.
          </ThemedText>
        )}
      </Card>

      <Card style={styles.reviewCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          The three non-negotiables
        </ThemedText>
        {review.nonNegotiables.map((n) => (
          <ThemedView key={n.label} style={styles.nonNegotiableRow}>
            {/* The glyph carries the meaning on its own; colour is a redundant cue so the
                card is scannable at a glance rather than readable only word by word. */}
            <ThemedText
              type="defaultBold"
              themeColor={n.met === false ? 'danger' : 'text'}
              accessibilityLabel={`${n.met == null ? 'No data' : n.met ? 'Met' : 'Not met'}: ${n.label}`}>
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
            happened”. Counted in the numbers above regardless — this is context only.
          </ThemedText>
        )}
      </Card>

      <Card style={styles.reviewCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          Suggestion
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
          Ask yourself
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

const LOAD_ROWS = [
  ['lifts', 'Lifts'],
  ['runs', 'Runs'],
  ['miles', 'Miles'],
  ['hard', 'Hard runs'],
  ['finishers', 'Finishers'],
] as const;

function LoadStat({ label, value, average, miles }: { label: string; value: number | null; average: number | null; miles: boolean }) {
  const show = (n: number | null) => (n == null ? EMPTY : miles ? n.toFixed(1) : String(Number(n.toFixed(1))));
  const say = (n: number | null) => (n == null ? 'unknown' : show(n));
  return (
    <ThemedView style={styles.gridStat} accessible accessibilityLabel={`${label} ${say(value)}, 4-week average ${say(average)}`}>
      <ThemedText type="subtitle">{show(value)}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
        {label}
      </ThemedText>
      {/* May wrap: cut short, it would lose the number. */}
      <ThemedText type="small" themeColor="textSecondary">
        4-wk avg {show(average)}
      </ThemedText>
    </ThemedView>
  );
}

function GridStat({ label, value }: { label: string; value: string }) {
  return (
    <ThemedView style={styles.gridStat} accessible accessibilityLabel={`${label} ${value === EMPTY ? 'unknown' : value}`}>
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
  nonNegotiableRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  reviewCard: { gap: Spacing.two },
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
