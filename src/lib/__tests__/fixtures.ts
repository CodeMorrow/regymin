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
    waistInches: null,
    sleepQuality: null,
    runEffort: null,
    calories: null,
    protein: null,
    water: null,
    sleepHours: null,
    steps: null,
    energyRating: null,
    workoutType: null,
    lifeHappened: false,
    runDistanceMi: null,
    runDurationSec: null,
    finisher: null,
    notes: null,
    ...over,
  };
}

/** A weekly summary carrying only the fields the suggestion engine reads. `waistChange`
 *  defaults to null -- most rules predate waist and must keep working without it. */
export function makeWeek(
  weekStart: string,
  changeFromPriorWeek: number | null,
  waistChangeFromPriorWeek: number | null = null,
  weighIns = 7
): WeeklySummary {
  return {
    weekStart,
    avgWeight: 200,
    changeFromPriorWeek,
    avgWaist: null,
    waistChangeFromPriorWeek,
    avgCalories: null,
    avgProtein: null,
    avgWater: null,
    avgSleepHours: null,
    avgSleepQuality: null,
    avgSteps: null,
    avgEnergy: null,
    daysLogged: 7,
    // Both ends of the change, by default: a week and the one before it, equally well sampled.
    weighIns,
    priorWeighIns: weighIns,
  };
}

/** All these dates are Mondays -- the ISO week start the summaries key off. */
export const WEEK_A = '2026-07-20';
export const WEEK_B = '2026-07-27';
export const WEEK_C = '2026-08-03';
