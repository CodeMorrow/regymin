import { addDays, parseISO, startOfWeek, subDays } from 'date-fns';

import type { DailyEntry } from '@/db/schema';

import { toDateKey } from '@/lib/dates';
import { DEFAULT_TRAINING_DAYS, isTrainingProgram, programForDate, RUN_LABEL } from '@/lib/schedule';
import { deloadStatus } from '@/lib/deload';
import { hasLoggedRun } from '@/lib/session';

export interface WeeklySummary {
  weekStart: string;
  avgWeight: number | null;
  changeFromPriorWeek: number | null;
  /** Waist for the week, in inches. Usually a single measurement rather than an average --
   *  it is measured weekly, not daily. */
  avgWaist: number | null;
  /** Inches gained (+) or lost (-) versus the prior week, or null if either week has no
   *  measurement. Skipping a week must not read as a change of zero. */
  waistChangeFromPriorWeek: number | null;
  avgCalories: number | null;
  avgProtein: number | null;
  avgWater: number | null;
  avgSleepHours: number | null;
  avgSleepQuality: number | null;
  avgSteps: number | null;
  avgEnergy: number | null;
  daysLogged: number;
  /** Days this week with a weight -- what `avgWeight` stands on. Not `daysLogged`, which also
   *  counts a day with only calories. Derived, never stored. */
  weighIns: number;
  /** The same count for the week before, which `changeFromPriorWeek` is measured against. */
  priorWeighIns: number;
}

/**
 * Whether a day was actually logged.
 *
 * Weight or calories, because those are the two the daily entry exists for -- and because
 * a row is not proof of one. The finisher wheel writes a row on its own, so a day that
 * exists only because you spun a wheel has to stay distinguishable from a day you filled
 * in. Defined once here and shared, so the weekly count and the 30-day count cannot
 * quietly disagree about what "logged" means.
 */
export function isDayLogged(entry: DailyEntry): boolean {
  return entry.weight != null || entry.calories != null;
}

function avgOf(values: (number | null)[]): number | null {
  const nonNull = values.filter((v): v is number => v != null);
  if (nonNull.length === 0) return null;
  return nonNull.reduce((sum, v) => sum + v, 0) / nonNull.length;
}

/** The Sunday that ends the week starting on `weekStart`. */
export function weekEndOf(weekStart: string): string {
  return toDateKey(addDays(parseISO(weekStart), 6));
}

/** The entries dated within the seven days starting at `weekStart`, ends included. */
export function entriesInWeek<T extends { date: string }>(entries: T[], weekStart: string): T[] {
  const weekEnd = weekEndOf(weekStart);
  return entries.filter((e) => e.date >= weekStart && e.date <= weekEnd);
}

/** Mon-Sun ISO week summary for the week containing `date`. */
export function weeklySummaryForDate(entries: DailyEntry[], date: string): WeeklySummary {
  const weekStart = toDateKey(startOfWeek(parseISO(date), { weekStartsOn: 1 }));
  const priorWeekStart = toDateKey(subDays(parseISO(weekStart), 7));
  const priorWeekEnd = toDateKey(subDays(parseISO(weekStart), 1));

  const thisWeek = entriesInWeek(entries, weekStart);
  const priorWeek = entries.filter((e) => e.date >= priorWeekStart && e.date <= priorWeekEnd);

  const avgWeight = avgOf(thisWeek.map((e) => e.weight));
  const priorAvgWeight = avgOf(priorWeek.map((e) => e.weight));
  const avgWaist = avgOf(thisWeek.map((e) => e.waistInches));
  const priorAvgWaist = avgOf(priorWeek.map((e) => e.waistInches));

  return {
    weekStart,
    avgWeight,
    changeFromPriorWeek: avgWeight != null && priorAvgWeight != null ? avgWeight - priorAvgWeight : null,
    avgWaist,
    waistChangeFromPriorWeek: avgWaist != null && priorAvgWaist != null ? avgWaist - priorAvgWaist : null,
    avgCalories: avgOf(thisWeek.map((e) => e.calories)),
    avgProtein: avgOf(thisWeek.map((e) => e.protein)),
    avgWater: avgOf(thisWeek.map((e) => e.water)),
    avgSleepHours: avgOf(thisWeek.map((e) => e.sleepHours)),
    avgSleepQuality: avgOf(thisWeek.map((e) => e.sleepQuality)),
    avgSteps: avgOf(thisWeek.map((e) => e.steps)),
    avgEnergy: avgOf(thisWeek.map((e) => e.energyRating)),
    daysLogged: thisWeek.filter(isDayLogged).length,
    weighIns: thisWeek.filter((e) => e.weight != null).length,
    priorWeighIns: priorWeek.filter((e) => e.weight != null).length,
  };
}

const RUN_RAMP_WEEKS = 4;
const MIN_RUN_RAMP_WEEKS = 2;

const isRun = (e: DailyEntry) =>
  e.workoutType === RUN_LABEL || e.runEffort != null || hasLoggedRun(e.runDistanceMi, e.runDurationSec);

/** The week's run miles in hundredths, or null when they are not all known: no run, or a run
 *  (timed, rated, or labelled Run) without a distance. */
function weekRunMiles(entries: DailyEntry[], weekStart: string): number | null {
  let total = 0;
  for (const e of entriesInWeek(entries, weekStart)) {
    if (e.runDistanceMi != null && e.runDistanceMi > 0) total += e.runDistanceMi;
    else if (isRun(e)) return null;
  }
  return total > 0 ? Math.round(total * 100) : null;
}

/** Run miles, in hundredths, of the `RUN_RAMP_WEEKS` weeks ending `skip` weeks before `weekStart`.
 *  A week with no run, logged or not, counts as zero once records (`recordsFrom` or a lift) have
 *  begun; a week with an unmeasured run is left out. `measured` counts the weeks with a distance. */
function recentRunWeeks(
  entries: DailyEntry[],
  weekStart: string,
  skip: number,
  liftDates: readonly string[],
  recordsFrom: string | null,
  leftOut?: (start: string) => boolean
): { totals: number[]; measured: number } {
  const totals: number[] = [];
  let measured = 0;
  for (let back = skip; back < skip + RUN_RAMP_WEEKS; back++) {
    const start = toDateKey(subDays(parseISO(weekStart), back * 7));
    if (leftOut?.(start)) continue;
    const total = weekRunMiles(entries, start);
    const end = weekEndOf(start);
    const begun = (recordsFrom != null && recordsFrom <= end) || liftDates.some((date) => date <= end);
    if (total != null) {
      totals.push(total);
      measured++;
    } else if (begun && !entriesInWeek(entries, start).some(isRun)) totals.push(0);
  }
  return { totals, measured };
}

/** The week's miles beside the average of the four weeks before, only when it is more than 30%
 *  above it. Null with fewer than two of those weeks having a distance. */
export function runRamp(
  entries: DailyEntry[],
  weekStart: string,
  liftDates: readonly string[],
  recordsFrom: string | null
): { miles: number; average: number } | null {
  const miles = weekRunMiles(entries, weekStart);
  if (miles == null) return null;

  const { totals, measured } = recentRunWeeks(entries, weekStart, 1, liftDates, recordsFrom);
  if (measured < MIN_RUN_RAMP_WEEKS) return null;

  const sum = totals.reduce((a, b) => a + b, 0);
  // Whole numbers on both sides, so float noise cannot decide exactly 30%.
  if (miles * totals.length * 10 <= sum * 13) return null;
  return { miles: miles / 100, average: sum / totals.length / 100 };
}

const LOAD_WEEKS = 4;

/** What a week asked of the body, as counts. Miles is null when a run has no distance, and hard when
 *  a run is unrated: unrated is not easy. */
export interface Load {
  lifts: number;
  runs: number;
  miles: number | null;
  hard: number | null;
  finishers: number;
}

function weekLoad(entries: DailyEntry[], weekStart: string, liftDates: readonly string[]): Load {
  const days = entriesInWeek(entries, weekStart);
  const lifted = new Set(entriesInWeek(liftDates.map((date) => ({ date })), weekStart).map((d) => d.date));
  for (const e of days) {
    if (e.workoutType !== RUN_LABEL && isTrainingProgram(e.workoutType)) lifted.add(e.date);
  }
  const runs = days.filter(isRun);
  const measured = runs.every((e) => e.runDistanceMi != null && e.runDistanceMi > 0);
  return {
    lifts: lifted.size,
    runs: runs.length,
    // Summed in hundredths, so float noise cannot show.
    miles: measured ? runs.reduce((sum, e) => sum + Math.round(e.runDistanceMi! * 100), 0) / 100 : null,
    hard: runs.every((e) => e.runEffort != null) ? runs.filter((e) => e.runEffort === 'Hard').length : null,
    finishers: days.filter((e) => e.finisher != null).length,
  };
}

/** The week's load and the average of the four weeks before it. An average figure is null when any
 *  of those weeks does not give it, or records (`recordsFrom` or a lift) do not reach back that far. */
export function totalLoad(
  entries: DailyEntry[],
  weekStart: string,
  liftDates: readonly string[],
  recordsFrom: string | null
): { week: Load; average: Record<keyof Load, number | null> } {
  const earlier = Array.from({ length: LOAD_WEEKS }, (_, i) =>
    weekLoad(entries, toDateKey(subDays(parseISO(weekStart), (i + 1) * 7)), liftDates)
  );
  const from = toDateKey(subDays(parseISO(weekStart), LOAD_WEEKS * 7));
  const covered = (recordsFrom != null && recordsFrom <= from) || liftDates.some((date) => date <= from);
  const average = (key: keyof Load) => {
    const values = earlier.map((w) => w[key]);
    if (!covered || values.some((v) => v == null)) return null;
    return (values as number[]).reduce((sum, v) => sum + v, 0) / LOAD_WEEKS;
  };
  return {
    week: weekLoad(entries, weekStart, liftDates),
    average: {
      lifts: average('lifts'),
      runs: average('runs'),
      miles: average('miles'),
      hard: average('hard'),
      finishers: average('finishers'),
    },
  };
}

/** 10% above the average run miles of the four weeks ending with `weekStart` (see
 *  `recentRunWeeks`). Null with fewer than two weeks of distances. A guide only, never scored. */
export function nextRunCeiling(
  entries: DailyEntry[],
  weekStart: string,
  liftDates: readonly string[],
  recordsFrom: string | null,
  leftOut?: (start: string) => boolean
): number | null {
  const { totals, measured } = recentRunWeeks(entries, weekStart, 0, liftDates, recordsFrom, leftOut);
  if (measured < MIN_RUN_RAMP_WEEKS) return null;
  return (totals.reduce((a, b) => a + b, 0) * 11) / (totals.length * 1000);
}

const LONG_RUN_WEIGHT = 1.5;
const DELOAD_RUN_SHARE = 0.7;
/** Under the 30% over average that `longRunBeforeDeadlifts` warns about. */
const MAX_RUN_OVER_AVERAGE = 1.2;
/** The floor may not add the week up to more than this many average weeks. */
const MAX_FLOORED_WEEK = 1.5;

/**
 * Miles to suggest for `today`'s run: the week's ceiling, from the four weeks before this one, split over
 * the run days with the last of the week 1.5 times each other one; in a deload week, 70% of the average
 * instead. Deload weeks among the four are left out, or each one would drag the next suggestions down.
 * No run is over 1.2 times the average run of the weeks counted, or under a floor: that average, or less if
 * floored runs on every run day would top 1.5 average weeks (70% of either in a deload). So skipped runs stop
 * shrinking later ones only while at least two thirds of the run days are run. Null off a run day, with one
 * run day, too little history, or a run already logged today. A guide only, never scored.
 */
export function suggestedRun(
  entries: DailyEntry[],
  today: string,
  inputs: { runDays: readonly number[]; liftDates: readonly string[]; recordsFrom: string | null; deload: boolean }
): { miles: number; long: boolean } | null {
  const monFirst = (day: number) => (day + 6) % 7;
  const days = inputs.runDays.map(monFirst).sort((a, b) => a - b);
  const day = monFirst(parseISO(today).getDay());
  if (days.length < 2 || !days.includes(day)) return null;
  if (entries.some((e) => e.date === today && hasLoggedRun(e.runDistanceMi, e.runDurationSec))) return null;

  const weekStart = startOfWeek(parseISO(today), { weekStartsOn: 1 });
  const isDeloadWeek = (start: string) => deloadStatus(inputs.liftDates, start).isDeloadWeek;
  const ceiling = nextRunCeiling(entries, toDateKey(subDays(weekStart, 7)), inputs.liftDates, inputs.recordsFrom, isDeloadWeek);
  if (ceiling == null) return null;

  const from = toDateKey(subDays(weekStart, 28));
  const monday = toDateKey(weekStart);
  const deloaded = [1, 2, 3, 4].map((back) => toDateKey(subDays(weekStart, back * 7))).filter(isDeloadWeek);
  const runs = entries.filter(
    (e) => e.date >= from && e.date < monday && (e.runDistanceMi ?? 0) > 0 && !deloaded.some((start) => e.date >= start && e.date <= weekEndOf(start))
  );
  const average = runs.reduce((sum, e) => sum + e.runDistanceMi!, 0) / runs.length;

  // The ceiling is 10% above the weekly average, so a deload's share of that average divides by 1.1.
  const ease = inputs.deload ? DELOAD_RUN_SHARE / 1.1 : 1;
  const long = day === days[days.length - 1];
  const share = (long ? LONG_RUN_WEIGHT : 1) / (days.length - 1 + LONG_RUN_WEIGHT);
  const cap = Math.floor(average * MAX_RUN_OVER_AVERAGE * ease * 10 + 1e-9);
  const tenths = (part: number) => Math.min(Math.round(ceiling * part * ease * 10), cap);
  // The ceiling is 1.1 average weeks.
  const weekShare = (ceiling / 1.1) * (MAX_FLOORED_WEEK / days.length);
  const floor = Math.floor(Math.min(average, weekShare) * (inputs.deload ? DELOAD_RUN_SHARE : 1) * 10 + 1e-9);
  const floored = (part: number) => Math.max(tenths(part), floor);
  const miles = floored(share) / 10;
  // "The longer one" only when the cap and the floor have not made it the same as the others.
  return miles > 0 ? { miles, long: long && floored(share) > floored(share / LONG_RUN_WEIGHT) } : null;
}

const LONG_RUN_DAYS = 28;
const MIN_EARLIER_RUNS = 2;

/** Whether yesterday's run was marked hard and Posterior is scheduled today. */
export function hardRunBeforeDeadlifts(entries: DailyEntry[], today: string, trainingDays: readonly number[]): boolean {
  if (programForDate(today, trainingDays) !== 'Posterior') return false;
  const yesterday = toDateKey(subDays(parseISO(today), 1));
  return entries.some((e) => e.date === yesterday && e.runEffort === 'Hard');
}

/** Yesterday's run beside the average of the runs in the 28 days before it, only when it is more
 *  than 30% longer and Posterior (the barbell deadlift day) is scheduled today. Deload-week runs are
 *  not part of "usual": they are short on purpose, and counted they would flag the run after them. */
export function longRunBeforeDeadlifts(
  entries: DailyEntry[],
  today: string,
  trainingDays: readonly number[],
  liftDates: readonly string[] = []
): { miles: number; average: number } | null {
  if (programForDate(today, trainingDays) !== 'Posterior') return null;
  const yesterday = toDateKey(subDays(parseISO(today), 1));
  const from = toDateKey(subDays(parseISO(yesterday), LONG_RUN_DAYS));
  const miles = entries.find((e) => e.date === yesterday)?.runDistanceMi;
  if (miles == null) return null;

  // In hundredths, so float noise cannot decide exactly 30%.
  const earlier = entries
    .filter((e) => e.date >= from && e.date < yesterday && e.runDistanceMi != null && e.runDistanceMi > 0)
    .filter((e) => !deloadStatus(liftDates, e.date).isDeloadWeek)
    .map((e) => Math.round(e.runDistanceMi! * 100));
  if (earlier.length < MIN_EARLIER_RUNS) return null;

  const sum = earlier.reduce((a, b) => a + b, 0);
  if (Math.round(miles * 100) * earlier.length * 10 <= sum * 13) return null;
  return { miles, average: sum / earlier.length / 100 };
}

/**
 * All ISO weeks (Mon-Sun) from the first logged entry through the week containing `asOfDate`
 * (today when omitted), most recent first.
 *
 * Takes the day rather than reading the clock for the callers that already have one: the
 * weekly review is asked about a specific day, and a list that quietly stopped at the real
 * today would review the wrong week for any other.
 */
export function allWeeklySummaries(entries: DailyEntry[], asOfDate?: string): WeeklySummary[] {
  if (entries.length === 0) return [];
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  const firstWeekStart = startOfWeek(parseISO(sorted[0].date), { weekStartsOn: 1 });
  const asOf = asOfDate ? parseISO(asOfDate) : new Date();

  const summaries: WeeklySummary[] = [];
  let cursor = firstWeekStart;
  while (cursor <= asOf) {
    summaries.push(weeklySummaryForDate(entries, toDateKey(cursor)));
    cursor = addDays(cursor, 7);
  }
  return summaries.reverse();
}

/**
 * Filters to weeks that have fully elapsed as of `asOfDate`, most recent first.
 *
 * The current in-progress week is deliberately excluded from anything that draws a
 * conclusion from a trend: its average covers however many days happen to have been
 * logged so far, so a Monday weigh-in alone becomes a whole "week" that reads as a
 * huge swing against the prior full week. Display surfaces (History) can happily show
 * the partial week; the review and the suggestion engine must not act on it.
 */
export function completedWeeks(weeks: WeeklySummary[], asOfDate: string): WeeklySummary[] {
  return weeks.filter((w) => weekEndOf(w.weekStart) < asOfDate);
}

/**
 * Percentage of the week's seven calendar days that hit the protein target.
 *
 * Denominated by all 7 days, not by days logged: a day with no protein entry is a day
 * the target wasn't demonstrably hit, and dividing by days-logged would let someone who
 * logged only their two best days show 100% adherence.
 */
export function proteinAdherencePct(
  entries: DailyEntry[],
  weekStart: string,
  proteinTarget: number | null
): number | null {
  if (proteinTarget == null || proteinTarget <= 0) return null;
  const hits = entriesInWeek(entries, weekStart).filter(
    (e) => e.protein != null && e.protein >= proteinTarget
  ).length;
  return Math.round((hits / 7) * 100);
}

/**
 * Training days completed in the week, against the split's planned lift days.
 *
 * A day counts if it was tagged with a lifting day type on the Log screen, *or* has lift
 * entries recorded on the Lifting screen, *or* has a run logged (a distance or a time). The
 * Log screen saves the workout label only when you choose it, so a run you typed or Health
 * filled in has to count on its own numbers. Counting only the tag reported real sessions as
 * missed -- you can log every set and rep for an exercise without ever touching the Log
 * tab's workout picker, and that undercount feeds the weekly review and the adherence
 * picture behind the calorie suggestion.
 */
export function workoutCompletion(
  entries: DailyEntry[],
  weekStart: string,
  liftDates: readonly string[] = [],
  plannedSessions: number = DEFAULT_TRAINING_DAYS.length
): { logged: number; planned: number; pct: number } {
  const weekEnd = weekEndOf(weekStart);
  const inWeek = (date: string) => date >= weekStart && date <= weekEnd;
  const planned = Math.max(0, plannedSessions);

  // A Set of dates, so a day that is both tagged and lifted counts once. Note this counts
  // sessions, not scheduled sessions: a Monday workout done on Tuesday still counts, which
  // is the whole point of the schedule being a recommendation.
  const trainedDates = new Set<string>();
  for (const e of entries) {
    if (inWeek(e.date) && (isTrainingProgram(e.workoutType) || hasLoggedRun(e.runDistanceMi, e.runDurationSec))) {
      trainedDates.add(e.date);
    }
  }
  for (const date of liftDates) {
    if (inWeek(date)) trainedDates.add(date);
  }

  const logged = trainedDates.size;
  // planned can only be 0 through a corrupt setting, but dividing by it would put NaN on
  // the dashboard rather than failing anywhere visible.
  const pct = planned === 0 ? 0 : Math.round((Math.min(logged, planned) / planned) * 100);
  return { logged, planned, pct };
}

/** "Solid adherence" is defined by the weekly review question "Did I hit my protein target
 *  most days (5+/7)?" -- expressed as days rather than a round percentage so the threshold
 *  stays tied to that definition instead of drifting to an invented number. */
export const SOLID_ADHERENCE_DAYS = 5;

/** Energy/mood ratings strictly below this count as a "low" day. */
const LOW_ENERGY_RATING = 3;

/** Sleep-quality ratings strictly below this count as a badly-slept night. */
const LOW_SLEEP_QUALITY_RATING = 3;

/** Days in the week rated below 3 on the 1-5 energy scale. Unrated days don't count --
 *  a day you never rated is not evidence of a bad one. */
export function lowEnergyDayCount(entries: DailyEntry[], weekStart: string): number {
  return entriesInWeek(entries, weekStart).filter(
    (e) => e.energyRating != null && e.energyRating < LOW_ENERGY_RATING
  ).length;
}

/** Nights in the week rated below 3 on the 1-5 sleep-quality scale. Unrated nights don't
 *  count -- a night you never rated is not evidence of a bad one. */
export function lowSleepQualityDayCount(entries: DailyEntry[], weekStart: string): number {
  return entriesInWeek(entries, weekStart).filter(
    (e) => e.sleepQuality != null && e.sleepQuality < LOW_SLEEP_QUALITY_RATING
  ).length;
}

/**
 * Percentage of the week's seven days that came in at or under the calorie target.
 *
 * Denominated by all 7 days for the same reason as protein: a day with nothing logged is
 * not a day you demonstrably stayed under anything.
 */
export function calorieAdherencePct(
  entries: DailyEntry[],
  weekStart: string,
  calorieTarget: number | null
): number | null {
  if (calorieTarget == null || calorieTarget <= 0) return null;
  const hits = entriesInWeek(entries, weekStart).filter(
    (e) => e.calories != null && e.calories <= calorieTarget
  ).length;
  return Math.round((hits / 7) * 100);
}

/** One of the plan's three non-negotiables, scored for a week. */
export interface NonNegotiable {
  label: string;
  /** null when it cannot be scored at all (no targets set) -- which is not the same as
   *  failed, and must not render as three broken promises because height is blank. */
  met: boolean | null;
  detail: string;
  /** What was done out of what was asked. `done` is null exactly when `met` is. */
  done: number | null;
  of: number;
}

/**
 * The three things the week is held to: protein, calories, training.
 *
 * Protein and calories use the same 5-of-7 bar as the suggestion engine's adherence gate,
 * so "solid adherence" means one thing across the app. Training is all-or-nothing against
 * the split's planned days -- there is no partial credit for three of four sessions here,
 * because the point of a non-negotiable is that it is binary.
 */
export function nonNegotiables(
  entries: DailyEntry[],
  weekStart: string,
  targets: { calorieTarget: number; proteinTarget: number } | null,
  liftDates: readonly string[] = [],
  plannedSessions: number = DEFAULT_TRAINING_DAYS.length
): NonNegotiable[] {
  const proteinPct = proteinAdherencePct(entries, weekStart, targets?.proteinTarget ?? null);
  const caloriePct = calorieAdherencePct(entries, weekStart, targets?.calorieTarget ?? null);
  const workouts = workoutCompletion(entries, weekStart, liftDates, plannedSessions);

  const daysOf = (pct: number) => Math.round((pct / 100) * 7);
  const score = (pct: number | null): Omit<NonNegotiable, 'label'> =>
    pct == null
      ? { met: null, detail: 'No target set', done: null, of: 7 }
      : { met: daysOf(pct) >= SOLID_ADHERENCE_DAYS, detail: `${daysOf(pct)} of 7 days`, done: daysOf(pct), of: 7 };

  return [
    { label: 'Protein', ...score(proteinPct) },
    { label: 'Calories', ...score(caloriePct) },
    {
      label: 'Training',
      met: workouts.logged >= workouts.planned,
      detail: `${workouts.logged} of ${workouts.planned} sessions`,
      done: workouts.logged,
      of: workouts.planned,
    },
  ];
}
