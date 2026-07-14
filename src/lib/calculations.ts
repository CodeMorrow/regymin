import { addDays, differenceInCalendarDays, format, parseISO, startOfWeek, subDays } from 'date-fns';

import type { DailyEntry } from '@/db/schema';

export function toDateKey(date: Date): string {
  return format(date, 'yyyy-MM-dd');
}

/**
 * Trailing 7-calendar-day average of logged weight, ending at `forDate` (inclusive).
 * Averages whatever weight entries exist in that window (nulls/missing days are skipped,
 * not interpolated) but only returns a value once at least 7 calendar days have passed
 * since the first-ever logged entry -- a 1-3 day "average" is misleading, not a trend.
 */
export function rolling7DayAvg(entries: DailyEntry[], forDate: string, firstEntryDate: string | null): number | null {
  if (!firstEntryDate) return null;
  const daysSinceStart = differenceInCalendarDays(parseISO(forDate), parseISO(firstEntryDate));
  if (daysSinceStart < 6) return null;

  const windowStart = toDateKey(subDays(parseISO(forDate), 6));
  const values = entries
    .filter((e) => e.date >= windowStart && e.date <= forDate && e.weight != null)
    .map((e) => e.weight as number);

  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

export function bmi(weightLb: number, heightInches: number): number | null {
  if (!weightLb || !heightInches) return null;
  return (weightLb / (heightInches * heightInches)) * 703;
}

export function lbsToGoal(currentAvg: number | null, goalWeight: number | null): number | null {
  if (currentAvg == null || goalWeight == null) return null;
  return currentAvg - goalWeight;
}

export function lbsLost(currentAvg: number | null, startWeight: number | null): number | null {
  if (currentAvg == null || startWeight == null) return null;
  return startWeight - currentAvg;
}

const WORKOUT_CYCLE: Record<number, string> = {
  1: 'Upper 1', // Monday
  2: 'Lower 1', // Tuesday
  3: 'Rest/Walk', // Wednesday
  4: 'Upper 2', // Thursday
  5: 'Lower 2', // Friday
  6: 'Rest/Walk', // Saturday
  0: 'Golf/Rest', // Sunday
};

export function getWorkoutTypeForDate(date: string): string {
  const day = parseISO(date).getDay();
  return WORKOUT_CYCLE[day];
}

export interface WeeklySummary {
  weekStart: string;
  avgWeight: number | null;
  changeFromPriorWeek: number | null;
  avgCalories: number | null;
  avgProtein: number | null;
  avgWater: number | null;
  avgSleepHours: number | null;
  avgSteps: number | null;
  daysLogged: number;
}

function avgOf(values: (number | null)[]): number | null {
  const nonNull = values.filter((v): v is number => v != null);
  if (nonNull.length === 0) return null;
  return nonNull.reduce((sum, v) => sum + v, 0) / nonNull.length;
}

/** Mon-Sun ISO week summary for the week containing `date`. */
export function weeklySummaryForDate(entries: DailyEntry[], date: string): WeeklySummary {
  const weekStart = toDateKey(startOfWeek(parseISO(date), { weekStartsOn: 1 }));
  const weekEnd = toDateKey(addDays(parseISO(weekStart), 6));
  const priorWeekStart = toDateKey(subDays(parseISO(weekStart), 7));
  const priorWeekEnd = toDateKey(subDays(parseISO(weekStart), 1));

  const thisWeek = entries.filter((e) => e.date >= weekStart && e.date <= weekEnd);
  const priorWeek = entries.filter((e) => e.date >= priorWeekStart && e.date <= priorWeekEnd);

  const avgWeight = avgOf(thisWeek.map((e) => e.weight));
  const priorAvgWeight = avgOf(priorWeek.map((e) => e.weight));

  return {
    weekStart,
    avgWeight,
    changeFromPriorWeek: avgWeight != null && priorAvgWeight != null ? avgWeight - priorAvgWeight : null,
    avgCalories: avgOf(thisWeek.map((e) => e.calories)),
    avgProtein: avgOf(thisWeek.map((e) => e.protein)),
    avgWater: avgOf(thisWeek.map((e) => e.water)),
    avgSleepHours: avgOf(thisWeek.map((e) => e.sleepHours)),
    avgSteps: avgOf(thisWeek.map((e) => e.steps)),
    daysLogged: thisWeek.filter((e) => e.weight != null || e.calories != null).length,
  };
}

/** All ISO weeks (Mon-Sun) from the first logged entry through today, most recent first. */
export function allWeeklySummaries(entries: DailyEntry[]): WeeklySummary[] {
  if (entries.length === 0) return [];
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  const firstWeekStart = startOfWeek(parseISO(sorted[0].date), { weekStartsOn: 1 });
  const today = new Date();

  const summaries: WeeklySummary[] = [];
  let cursor = firstWeekStart;
  while (cursor <= today) {
    summaries.push(weeklySummaryForDate(entries, toDateKey(cursor)));
    cursor = addDays(cursor, 7);
  }
  return summaries.reverse();
}
