import { differenceInCalendarDays, parseISO, subDays } from 'date-fns';

import type { DailyEntry } from '@/db/schema';
import { isDayLogged, toDateKey } from '@/lib/calculations';

/**
 * How often the daily entry actually gets filled in.
 *
 * The most fragile habit in the app was the only one with no feedback on it: protein and
 * training both get a weekly verdict, and logging -- which every one of those numbers
 * depends on existing at all -- got nothing.
 *
 * A count, deliberately, and not a streak. The two are often treated as the same idea and
 * are close to opposites: a streak makes the cost of one missed day the loss of everything
 * before it, which is exactly the all-or-nothing mechanism that turns one skipped day into
 * a skipped fortnight. "23 of the last 30" prices a day away at one day. It also cannot be
 * gamed by logging junk, because it counts days that have a real measurement in them.
 */

/** The window the count is read over. Long enough that one bad week does not dominate it,
 *  short enough that it still describes now rather than the whole history. */
export const LOGGING_WINDOW_DAYS = 30;

/**
 * What the number means, said in one line.
 *
 * Takes the window rather than naming 30, because the window is shorter than 30 in the
 * first month -- and a caption that says "out of the last 30" beside a denominator of 4 is
 * the app contradicting itself on the same row.
 */
export function consistencyExplainer(windowDays: number): string {
  return `Days with a weight or calories in them, out of the last ${windowDays}. A day away costs one day and nothing else.`;
}

export interface LoggingConsistency {
  daysLogged: number;
  /** The denominator actually used, which is shorter than the window early on. */
  windowDays: number;
  pct: number;
}

export interface ConsistencyInputs {
  asOfDate: string;
  /** The first day ever logged. The window never reaches back past it. */
  firstEntryDate: string | null;
  windowDays?: number;
}

/**
 * Days logged out of the window, or null when there is no history to read.
 *
 * The window is clamped to how long you have been using the app. Without that, a fresh
 * install reads "3 of 30" -- reporting a 90% miss rate for the 27 days before the app
 * existed, which is both false and the worst possible first impression of a number whose
 * whole job is to encourage the habit it measures.
 *
 * Today is inside the window. It costs at most one day while it is still unlogged, and it
 * is what makes the number respond the moment you log: feedback that does not move when
 * you do the thing is not feedback.
 */
export function loggingConsistency(
  entries: readonly DailyEntry[],
  { asOfDate, firstEntryDate, windowDays = LOGGING_WINDOW_DAYS }: ConsistencyInputs
): LoggingConsistency | null {
  if (!firstEntryDate) return null;
  const daysSinceStart = differenceInCalendarDays(parseISO(asOfDate), parseISO(firstEntryDate)) + 1;
  const window = Math.min(windowDays, daysSinceStart);
  if (window < 1) return null;

  const start = toDateKey(subDays(parseISO(asOfDate), window - 1));
  // A Set of dates rather than a row count: the daily entry is keyed by date today, but
  // counting rows would make this silently wrong the moment that stops being true.
  const logged = new Set(
    entries.filter((entry) => entry.date >= start && entry.date <= asOfDate && isDayLogged(entry)).map((e) => e.date)
  );

  return {
    daysLogged: logged.size,
    windowDays: window,
    pct: Math.round((logged.size / window) * 100),
  };
}
