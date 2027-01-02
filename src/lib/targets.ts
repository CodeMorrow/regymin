import { addDays, differenceInCalendarDays, parseISO, subDays } from 'date-fns';

import type { DailyEntry } from '@/db/schema';

import { toDateKey } from '@/lib/dates';
import { isGainGoal, stepWeights } from '@/lib/goal';
import { formatWeight } from '@/lib/measure';

/** Size of the rolling weight-average window. Anything that needs to fetch enough
 *  history for rolling7DayAvg to be accurate (e.g. the dashboard chart's lookback
 *  padding) should derive from this instead of hardcoding "6" or "7" independently. */
export const ROLLING_AVG_WINDOW_DAYS = 7;

/**
 * Trailing 7-calendar-day average of logged weight, ending at `forDate` (inclusive).
 * Averages whatever weight entries exist in that window (nulls/missing days are skipped,
 * not interpolated) but only returns a value once at least 7 calendar days have passed
 * since the first-ever logged entry -- a 1-3 day "average" is misleading, not a trend.
 */
export function rolling7DayAvg(entries: DailyEntry[], forDate: string, firstEntryDate: string | null): number | null {
  if (!firstEntryDate) return null;
  const lookbackDays = ROLLING_AVG_WINDOW_DAYS - 1;
  const daysSinceStart = differenceInCalendarDays(parseISO(forDate), parseISO(firstEntryDate));
  if (daysSinceStart < lookbackDays) return null;

  const windowStart = toDateKey(subDays(parseISO(forDate), lookbackDays));
  const values = entries
    .filter((e) => e.date >= windowStart && e.date <= forDate && e.weight != null)
    .map((e) => e.weight as number);

  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/**
 * The first day the 7-day average passed each step to the goal, in the order reached, counted since the
 * average or a weigh-in was last at or behind the starting weight, and not at all if neither ever was:
 * earlier weights belong to an earlier goal. The weigh-in is for a start copied from the scale, which the
 * first week's average is usually already under. Worked out
 * from history every time, so a step stays reached while only some weight comes back; judged by the tenth
 * on screen.
 */
export function reachedSteps(
  entries: readonly DailyEntry[],
  today: string,
  goal: number | null,
  start: number | null
): { lb: number; date: string }[] {
  if (goal == null || start == null || goal === start || entries.length === 0) return [];
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  const first = sorted[0].date;
  const up = goal > start;
  const steps = stepWeights(goal, start);
  let ahead: number[] = [];
  const atStart = (weight: number | null) => weight != null && (up ? Number(formatWeight(weight)) <= start : Number(formatWeight(weight)) >= start);
  let reached: { lb: number; date: string }[] = [];
  const window: DailyEntry[] = [];
  let next = 0;
  // Every day, not only weigh-in days: the average moves as an old figure leaves it.
  for (let i = 0; ; i++) {
    const date = toDateKey(addDays(parseISO(first), i));
    if (date > today) break;
    while (next < sorted.length && sorted[next].date <= date) window.push(sorted[next++]);
    while (window.length > ROLLING_AVG_WINDOW_DAYS) window.shift();
    const latest = window.at(-1);
    const avg = rolling7DayAvg(window, date, first);
    const shown = avg == null ? null : Number(formatWeight(avg));
    if ([latest?.date === date ? latest.weight : null, shown].some(atStart)) {
      ahead = [...steps];
      reached = [];
    }
    if (shown == null) continue;
    while (ahead.length > 0 && (up ? shown >= ahead[0] : shown <= ahead[0])) reached.push({ lb: ahead.shift()!, date });
  }
  return reached;
}

/** Mifflin-St Jeor activity multiplier for lifting 3x/week + running 2-3x/week. */
const ACTIVITY_MULTIPLIER = 1.45;
/** Default daily deficit, ~1 lb/week. User-adjustable; it's the one manual calorie knob. */
export const DEFAULT_DEFICIT_CALORIES = 500;

/** What you are currently asking your bodyweight to do. */
export type TrainingPhase = 'cut' | 'maintain' | 'surplus';

/** Deficits inside this band count as maintenance -- they are smaller than the error on the
 *  TDEE estimate they are subtracted from. */
const MAINTENANCE_BAND_CALORIES = 100;
const PROTEIN_G_PER_LB = 0.9;
const FAT_PCT_OF_CALORIES = 0.28;
const CAL_PER_G_PROTEIN = 4;
const CAL_PER_G_CARB = 4;
const CAL_PER_G_FAT = 9;
/** The plan explicitly avoids targets below this -- lower risks muscle loss and rebound.
 *  Surfaced as a warning rather than a clamp: silently overriding the deficit you chose
 *  would hide the very tradeoff you need to see. */
export const CALORIE_FLOOR = 2200;

export interface MacroTargets {
  bmr: number;
  tdee: number;
  calorieTarget: number;
  proteinTarget: number;
  fatTarget: number;
  carbTarget: number;
  /** True when the chosen deficit pushes calories under CALORIE_FLOOR. */
  isBelowFloor: boolean;
}

export interface TargetInputs {
  weightLb: number | null;
  heightInches: number | null;
  age: number | null;
  deficitCalories: number | null;
}

/**
 * Mifflin-St Jeor -> TDEE -> calorie and macro targets, recomputed from whatever weight is
 * passed in rather than stored. Returns null when an input is missing, so callers show
 * "set your height/age" instead of a confidently wrong number built on a default.
 *
 * Male formula, matching the blueprint this app implements.
 */
export function calculateTargets({ weightLb, heightInches, age, deficitCalories }: TargetInputs): MacroTargets | null {
  if (weightLb == null || heightInches == null || age == null) return null;
  if (weightLb <= 0 || heightInches <= 0 || age <= 0) return null;

  const deficit = deficitCalories ?? DEFAULT_DEFICIT_CALORIES;
  const bmr = 10 * (weightLb * 0.453592) + 6.25 * (heightInches * 2.54) - 5 * age + 5;
  const tdee = bmr * ACTIVITY_MULTIPLIER;
  // Rounded to the nearest 10: the underlying estimate is nowhere near 1-calorie precise,
  // and a target of "2,450" is something you can actually hold in your head.
  const calorieTarget = Math.round((tdee - deficit) / 10) * 10;
  const proteinTarget = Math.round(weightLb * PROTEIN_G_PER_LB);
  const fatTarget = Math.round((calorieTarget * FAT_PCT_OF_CALORIES) / CAL_PER_G_FAT);
  const carbTarget = Math.round(
    (calorieTarget - proteinTarget * CAL_PER_G_PROTEIN - fatTarget * CAL_PER_G_FAT) / CAL_PER_G_CARB
  );

  return {
    bmr: Math.round(bmr),
    tdee: Math.round(tdee),
    calorieTarget,
    proteinTarget,
    fatTarget,
    carbTarget,
    isBelowFloor: calorieTarget < CALORIE_FLOOR,
  };
}

/**
 * The weight targets should be computed from, most trustworthy source first:
 * the 7-day rolling average, then the most recent weigh-in, then the starting weight.
 *
 * The rolling average leads deliberately -- targets driven by a raw daily weigh-in would
 * swing with the same water-weight noise the whole app exists to look past, and a
 * high-sodium meal would quietly move your calorie target by 50-100 the next morning.
 */
export function weightForTargets(
  entries: DailyEntry[],
  asOfDate: string,
  firstEntryDate: string | null,
  startWeight: number | null
): number | null {
  const avg = rolling7DayAvg(entries, asOfDate, firstEntryDate);
  if (avg != null) return avg;

  const logged = entries
    .filter((e) => e.weight != null && e.date <= asOfDate)
    .sort((a, b) => b.date.localeCompare(a.date));
  return logged[0]?.weight ?? startWeight;
}

export function bmi(weightLb: number, heightInches: number): number | null {
  if (!weightLb || !heightInches) return null;
  return (weightLb / (heightInches * heightInches)) * 703;
}

export function lbsToGoal(currentAvg: number | null, goalWeight: number | null): number | null {
  if (currentAvg == null || goalWeight == null) return null;
  return currentAvg - goalWeight;
}

/**
 * Which way you are currently trying to move, derived from the one calorie knob.
 *
 * Derived rather than stored, for the same reason the targets and the pace are: a stored
 * phase could disagree with the deficit that is supposed to describe it, and nothing would
 * say which was right. Change the deficit and the phase follows.
 */
export function trainingPhase(deficitCalories: number | null): TrainingPhase {
  // Null only happens before settings load -- the column is backfilled to 500 everywhere.
  if (deficitCalories == null) return 'cut';
  // A deficit smaller than the error bars on the TDEE estimate is not a deficit. Calling it
  // one would have the app chasing a trend it has no ability to produce.
  if (deficitCalories > MAINTENANCE_BAND_CALORIES) return 'cut';
  if (deficitCalories < -MAINTENANCE_BAND_CALORIES) return 'surplus';
  return 'maintain';
}

/** True once the average has reached the goal. Compared against the weekly average rather
 *  than a single morning, which can cross the line and be back over it by Thursday. */
export function hasReachedGoal(currentAvg: number | null, goalWeight: number | null, startWeight: number | null): boolean {
  if (currentAvg == null || goalWeight == null) return false;
  return isGainGoal(startWeight, goalWeight) ? currentAvg >= goalWeight : currentAvg <= goalWeight;
}

export function lbsLost(currentAvg: number | null, startWeight: number | null): number | null {
  if (currentAvg == null || startWeight == null) return null;
  return startWeight - currentAvg;
}
