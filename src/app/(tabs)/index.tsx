import { useMemo } from 'react';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { Card } from '@/components/card';
import { LoadFailure } from '@/components/load-failure';
import { PlanCard } from '@/components/plan-card';
import { ReminderPrompt } from '@/components/reminder-prompt';
import { RunSuggestion } from '@/components/run-suggestion';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { WaterCard } from '@/components/water-card';
import { WeightChart } from '@/components/weight-chart';
import { Fonts, Spacing } from '@/constants/theme';
import { CHART_WINDOW_DAYS, useDashboardData } from '@/hooks/use-dashboard-data';
import { useTheme } from '@/hooks/use-theme';
import {
  describeIntention,
  formatWeight,
  hasReachedGoal,
  lbsLost,
  lbsToGoal,
  trainingPhase,
  type NonNegotiable,
} from '@/lib/calculations';
import { consistencyExplainer, loggingConsistency } from '@/lib/consistency';
import { formatDay } from '@/lib/dates';
import { DELOAD_EVERY_WEEKS, deloadDates, deloadPlan, deloadStatus } from '@/lib/deload';
import { goalProgress, goalSteps, isGainGoal, nextMilestone } from '@/lib/goal';
import { newBests, strengthSignal, strengthTrends } from '@/lib/strength';
import { hardRunBeforeDeadlifts, longRunBeforeDeadlifts } from '@/lib/weekly';

export default function DashboardScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { today, entries, lifts, firstEntryDate, settings, trainingDates, currentAvg, lapsed, review, reached, loadFailed, reload } =
    useDashboardData();

  /** The average on show: today's, or the last one there was, which is dated on screen. */
  const shownAvg = currentAvg ?? lapsed?.avg ?? null;
  const toGo = settings ? lbsToGoal(shownAvg, settings.goalWeight) : null;
  const lost = settings ? lbsLost(shownAvg, settings.startWeight) : null;
  // From a current average only: a lapsed one is not distance left today.
  const milestone = nextMilestone(currentAvg, settings?.goalWeight ?? null, settings?.startWeight ?? null);
  const milestoneLeft = milestone != null && currentAvg != null ? formatWeight(Math.abs(currentAvg - milestone)) : null;
  const steps = goalSteps(currentAvg, settings?.goalWeight ?? null, settings?.startWeight ?? null);
  const stepsDone = steps ? `${steps.done} of ${steps.of} ${steps.of === 1 ? 'step' : 'steps'} done` : null;
  const lastReached = reached.at(-1);
  const progress = goalProgress(shownAvg, settings?.startWeight ?? null, settings?.goalWeight ?? null);
  // Past goal is read from either; celebrating it waits for a current average.
  const pastGoal = settings ? hasReachedGoal(shownAvg, settings.goalWeight, settings.startWeight) : false;
  const reachedGoal = settings ? hasReachedGoal(currentAvg, settings.goalWeight, settings.startWeight) : false;
  const gaining = isGainGoal(settings?.startWeight ?? null, settings?.goalWeight ?? null);
  // On the way up, weight put on is "gained", not a negative number lost.
  const sinceStart =
    lost == null
      ? ''
      : lost < 0 && gaining
        ? `${formatWeight(-lost)} pounds gained, `
        : `${formatWeight(lost)} pounds lost, `;
  const phase = trainingPhase(settings?.deficitTarget ?? null);
  // Deload sessions are lighter by instruction, so they are left out of the trend rather
  // than read as strength lost.
  const deloaded = useMemo(() => deloadDates(trainingDates), [trainingDates]);
  const trends = useMemo(() => strengthTrends(lifts, { excludeDates: deloaded }), [lifts, deloaded]);
  const strength = strengthSignal(trends, phase, today);
  const lastBest = useMemo(() => newBests(lifts).at(-1), [lifts]);
  // Read from every training day, not the fetch window: a long streak would truncate and put
  // the cycle out of step with the training that produced it.
  const deloadNow = useMemo(() => deloadStatus(trainingDates, today), [trainingDates, today]);
  const deload = deloadPlan(deloadNow);
  const longRun = settings ? longRunBeforeDeadlifts(entries, today, settings.trainingDays, trainingDates) : null;
  const hardRun = settings ? hardRunBeforeDeadlifts(entries, today, settings.trainingDays) : false;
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
  const todayWeight = entries.find((e) => e.date === today)?.weight ?? null;
  const change = review?.week.changeFromPriorWeek ?? null;
  const badge = lapsed
    ? formatDay(lapsed.date)
    : currentAvg != null && change != null
      ? `${change > 0 ? '↑' : change < 0 ? '↓' : ''} ${Math.abs(change).toFixed(1)} last week`.trim()
      : null;

  return (
    <Screen avoidKeyboard>
      {loadFailed ? <LoadFailure what="your numbers" savingPaused={false} onRetry={reload} /> : null}
      <ThemedView>
        <ThemedText type="smallBold" themeColor="textSecondary">
          {formatDay(today, { weekday: true })}
        </ThemedText>
        <ThemedText type="title">{lapsed ? 'Good to see you' : 'Today'}</ThemedText>
      </ThemedView>

      {/* Nothing below is claimed until the data has been read: a failed or unfinished load is not an empty one. */}
      {settings ? (
      <>
      <Card style={styles.hero}>
        <ThemedView style={styles.clear}>
          {/* The badge shares the label's line: the number is too wide to have anything beside it. */}
          <ThemedView style={styles.heroTop}>
            <ThemedText type="smallBold" themeColor="textSecondary">
              {lapsed ? 'Last 7-day average' : '7-day average'}
            </ThemedText>
            {badge ? (
              <ThemedView type="backgroundSelected" style={styles.badge}>
                <ThemedText type="smallBold">{badge}</ThemedText>
              </ThemedView>
            ) : null}
          </ThemedView>
          {shownAvg != null ? (
            <ThemedView style={styles.metricRow}>
              <ThemedText style={styles.weight}>{formatWeight(shownAvg)}</ThemedText>
              <ThemedText type="subtitle" themeColor="textSecondary">
                lb
              </ThemedText>
            </ThemedView>
          ) : null}
        </ThemedView>
        {shownAvg == null ? (
          <ThemedText themeColor="textSecondary">Log your weight for 7 days and your trend line starts here.</ThemedText>
        ) : (
          <WeightChart
            compact
            height={80}
            entries={lapsed ? lapsed.entries : entries}
            firstEntryDate={firstEntryDate}
            windowDays={CHART_WINDOW_DAYS}
            asOfDate={lapsed ? lapsed.date : today}
          />
        )}
        {toGo != null ? (
          <ThemedView
            style={styles.goal}
            accessible
            accessibilityLabel={`${sinceStart}${formatWeight(Math.abs(toGo))} ${pastGoal ? 'past goal' : 'to go'}${milestone != null ? `, next milestone ${milestone} pounds, ${milestoneLeft} away` : ''}${stepsDone ? `, ${stepsDone}` : ''}${lastReached ? `, last reached ${lastReached.lb} pounds on ${formatDay(lastReached.date, { year: lastReached.date.slice(0, 4) !== today.slice(0, 4) })}` : ''}${lastBest ? `, latest best ${lastBest.exerciseName} ${lastBest.lb} pounds estimated max on ${formatDay(lastBest.date, { year: lastBest.date.slice(0, 4) !== today.slice(0, 4) })}` : ''}`}>
            {progress != null ? (
              <ThemedView type="backgroundSelected" style={styles.track}>
                <ThemedView style={[styles.fill, { width: `${progress * 100}%`, backgroundColor: theme.goal }]} />
              </ThemedView>
            ) : null}
            <ThemedView style={styles.goalRow}>
              <ThemedText type="small" themeColor="textSecondary">
                {settings?.startWeight != null ? `Start ${formatWeight(settings.startWeight)}` : ''}
              </ThemedText>
              <ThemedText type="smallBold" themeColor="goal">
                {formatWeight(Math.abs(toGo))} lb {pastGoal ? 'past goal' : 'to go'}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {settings?.goalWeight != null ? `Goal ${formatWeight(settings.goalWeight)}` : ''}
              </ThemedText>
            </ThemedView>
            {milestone != null ? (
              <ThemedText type="small" themeColor="textSecondary">
                {`Next: ${milestone} lb, ${milestoneLeft} to go`}
              </ThemedText>
            ) : null}
            {stepsDone ? (
              <ThemedText type="small" themeColor="textSecondary">
                {stepsDone}
              </ThemedText>
            ) : null}
            {lastReached ? (
              <ThemedText type="small" themeColor="textSecondary">
                {`Last reached: ${lastReached.lb} lb on ${formatDay(lastReached.date, { year: lastReached.date.slice(0, 4) !== today.slice(0, 4) })}`}
              </ThemedText>
            ) : null}
            {lastBest ? (
              <ThemedText type="small" themeColor="textSecondary">
                {`Best: ${lastBest.exerciseName}, ${lastBest.lb} lb est. max on ${formatDay(lastBest.date, { year: lastBest.date.slice(0, 4) !== today.slice(0, 4) })}`}
              </ThemedText>
            ) : null}
          </ThemedView>
        ) : null}
      </Card>

      {/* Says which day. The Log tab stays mounted and an Edit from History leaves it on that
          day, so a bare /log would land there. */}
      <Pressable
        onPress={() => router.push({ pathname: '/log', params: { date: today } })}
        accessibilityRole="button"
        style={({ pressed }) => pressed && styles.pressed}>
        <Card style={styles.action}>
          <ThemedView style={[styles.clear, styles.grow]}>
            <ThemedText type="defaultBold">
              {lapsed ? 'One weigh-in restarts your trend' : todayWeight != null ? 'Weighed in' : 'Weigh in'}
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {todayWeight != null ? `${formatWeight(todayWeight)} lb today` : 'Not logged yet today'}
            </ThemedText>
          </ThemedView>
          <ThemedView type="accent" style={styles.pill}>
            <ThemedText type="smallBold" themeColor="accentText">
              {todayWeight != null ? 'Edit' : 'Log'}
            </ThemedText>
          </ThemedView>
        </Card>
      </Pressable>

      <RunSuggestion today={today} />

      <WaterCard today={today} />

      <ReminderPrompt
        wanted={
          settings.dailyReminderMin != null ||
          settings.weeklyReminderMin != null ||
          (settings.waterReminders && settings.waterGoalOz != null && settings.healthSyncEnabled)
        }
      />

      </>
      ) : null}

      {review ? (
        <Pressable
          onPress={() => router.push('/review')}
          accessibilityRole="button"
          accessibilityHint="Opens the weekly review"
          style={({ pressed }) => pressed && styles.pressed}>
          <Card style={styles.week}>
            <ThemedView style={styles.clear}>
              <ThemedText type="defaultBold">{review.suggestion.headline}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Week of {formatDay(review.week.weekStart)} ›
              </ThemedText>
            </ThemedView>
            <ThemedView style={styles.rings}>
              {review.nonNegotiables.map((n) => (
                <Ring key={n.label} rule={n} />
              ))}
            </ThemedView>
          </Card>
        </Pressable>
      ) : null}

      {strength ? <PlanCard headline={strength.headline} rationale={strength.rationale} tone="warning" /> : null}

      {longRun ? (
        <PlanCard
          headline="Long run yesterday, Posterior today"
          rationale={`You ran ${longRun.miles.toFixed(1)} mi yesterday. Your runs in the 28 days before averaged ${longRun.average.toFixed(1)} mi.${hardRun ? ' You marked it hard.' : ''}`}
        />
      ) : hardRun ? (
        <PlanCard headline="Hard run yesterday, Posterior today" rationale="You marked yesterday's run as hard." />
      ) : null}

      {deload ? (
        <PlanCard headline={deload.headline} rationale={deload.rationale} changes={deload.changes} />
      ) : deloadNow.weeksUntilDeload === 1 ? (
        // One week's notice, because a deload changes whether you go for a PR on Friday.
        <ThemedText type="small" themeColor="textMuted">
          Next week is a deload — week {deloadNow.weekInCycle} of {DELOAD_EVERY_WEEKS}
        </ThemedText>
      ) : null}

      {reachedGoal && phase === 'cut' && !gaining ? (
        <Card style={styles.stack}>
          <ThemedText type="defaultBold" themeColor="goal">
            You hit your goal weight
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            The deficit has done its job. Set your daily deficit to 0 in Settings and the app
            switches to maintenance — a flat scale stops reading as a stall, and progress starts
            showing up in the gym instead.
          </ThemedText>
        </Card>
      ) : null}

      {/* The plan, said back to you: only worth storing if it is visible where you look. */}
      {intention ? (
        <Card style={styles.stack}>
          <ThemedText type="smallBold" themeColor="textSecondary" accessibilityRole="header">
            Your plan
          </ThemedText>
          <ThemedText type="defaultBold">{intention}</ThemedText>
        </Card>
      ) : null}

      {/* A count and never a streak: a streak makes one day away cost everything before it. */}
      {consistency ? (
        <Card style={styles.stack}>
          <ThemedView style={styles.goalRow} accessible accessibilityLabel={`Logged ${consistency.daysLogged} of ${consistency.windowDays} days. ${consistencyExplainer(consistency.windowDays)}`}>
            <ThemedText type="smallBold" themeColor="textSecondary">
              Logged
            </ThemedText>
            <ThemedText type="defaultBold">
              {consistency.daysLogged} of {consistency.windowDays} days
            </ThemedText>
          </ThemedView>
          <ThemedView type="backgroundSelected" style={styles.track}>
            <ThemedView style={[styles.fill, { width: `${consistency.pct}%`, backgroundColor: theme.textSecondary }]} />
          </ThemedView>
        </Card>
      ) : null}
    </Screen>
  );
}

const RADIUS = 26;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** One non-negotiable as a ring. The count is written inside it, so colour is only a second cue. */
function Ring({ rule }: { rule: NonNegotiable }) {
  const theme = useTheme();
  const share = rule.done == null || rule.of === 0 ? 0 : Math.min(1, rule.done / rule.of);
  const count = rule.done == null ? '—' : `${rule.done}/${rule.of}`;
  const verdict = rule.met == null ? 'no target set' : `${rule.done} of ${rule.of}, ${rule.met ? 'met' : 'missed'}`;
  return (
    <ThemedView style={styles.ring} accessible accessibilityLabel={`${rule.label}, ${verdict}`}>
      <ThemedView style={styles.ringBox}>
        <Svg width={64} height={64} viewBox="0 0 64 64">
          <Circle cx={32} cy={32} r={RADIUS} fill="none" stroke={theme.backgroundSelected} strokeWidth={7} />
          {share > 0 ? (
            <Circle
              cx={32}
              cy={32}
              r={RADIUS}
              fill="none"
              stroke={rule.met ? theme.goal : theme.accent}
              strokeWidth={7}
              strokeLinecap="round"
              strokeDasharray={`${CIRCUMFERENCE * share} ${CIRCUMFERENCE}`}
              rotation={-90}
              origin="32, 32"
            />
          ) : null}
        </Svg>
        <ThemedView style={styles.ringCount}>
          <ThemedText type="smallBold">{count}</ThemedText>
        </ThemedView>
      </ThemedView>
      <ThemedText type="smallBold">{rule.met ? `✓ ${rule.label}` : rule.label}</ThemedText>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  clear: { backgroundColor: 'transparent' },
  grow: { flex: 1, minWidth: 0 },
  stack: { gap: Spacing.two },
  pressed: { opacity: 0.7 },
  hero: { gap: Spacing.three, padding: Spacing.four },
  heroTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  metricRow: { flexDirection: 'row', alignItems: 'baseline', gap: Spacing.two, backgroundColor: 'transparent' },
  weight: {
    fontFamily: Fonts.rounded,
    fontSize: 64,
    lineHeight: 70,
    fontWeight: 700,
    letterSpacing: -2,
    fontVariant: ['tabular-nums'],
  },
  badge: { borderRadius: Spacing.three, paddingHorizontal: Spacing.three, paddingVertical: Spacing.one },
  goal: { gap: Spacing.two, backgroundColor: 'transparent' },
  goalRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  track: { height: 10, borderRadius: 5, overflow: 'hidden' },
  fill: { height: 10, borderRadius: 5 },
  action: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, minHeight: 64 },
  pill: { borderRadius: 18, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two },
  week: { gap: Spacing.three },
  rings: { flexDirection: 'row', backgroundColor: 'transparent' },
  ring: { flex: 1, alignItems: 'center', gap: Spacing.one, backgroundColor: 'transparent' },
  ringBox: { width: 64, height: 64, backgroundColor: 'transparent' },
  ringCount: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
});
