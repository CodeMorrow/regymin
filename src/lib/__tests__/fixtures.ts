import type { DailyEntry } from '@/db/schema';
import type { WeeklySummary } from '@/lib/calculations';

/**
 * A fully-null daily entry with only what a test cares about filled in.
 *
 * Built from the real `DailyEntry` type on purpose: when a column is added to the schema,
 * this stops compiling until the fixture accounts for it, so tests can't quietly keep
 * asserting against a shape the app no longer uses.
 */
export function makeEntry(date: string, over: Partial<DailyEntry> = {}): DailyEntry {
  return {
    date,
    weight: null,
    calories: null,
    protein: null,
    water: null,
    sleepHours: null,
    steps: null,
    energyRating: null,
    workoutType: null,
    notes: null,
    ...over,
  };
}

/** A weekly summary carrying only the fields the suggestion engine reads. */
export function makeWeek(weekStart: string, changeFromPriorWeek: number | null): WeeklySummary {
  return {
    weekStart,
    avgWeight: 200,
    changeFromPriorWeek,
    avgCalories: null,
    avgProtein: null,
    avgWater: null,
    avgSleepHours: null,
    avgSteps: null,
    avgEnergy: null,
    daysLogged: 7,
  };
}

/** All these dates are Mondays -- the ISO week start the summaries key off. */
export const WEEK_A = '2026-07-20';
export const WEEK_B = '2026-07-27';
export const WEEK_C = '2026-08-03';
