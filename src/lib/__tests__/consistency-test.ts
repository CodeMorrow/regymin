import { subDays } from 'date-fns';

import type { DailyEntry } from '@/db/schema';
import { toDateKey } from '@/lib/calculations';
import { LOGGING_WINDOW_DAYS, consistencyExplainer, loggingConsistency } from '@/lib/consistency';

const TODAY = '2026-08-15';

function day(date: string, over: Partial<DailyEntry> = {}): DailyEntry {
  return {
    date,
    weight: 228.4,
    waistInches: null,
    calories: null,
    protein: null,
    water: null,
    sleepHours: null,
    sleepQuality: null,
    runEffort: null,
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

/** `count` consecutive days ending today, most recent first. */
function recentDays(count: number, over: Partial<DailyEntry> = {}): DailyEntry[] {
  return Array.from({ length: count }, (_, i) => day(toDateKey(subDays(new Date(`${TODAY}T00:00:00`), i)), over));
}

const started = (daysAgo: number) => toDateKey(subDays(new Date(`${TODAY}T00:00:00`), daysAgo));

describe('loggingConsistency', () => {
  it('says nothing before anything has been logged', () => {
    expect(loggingConsistency([], { asOfDate: TODAY, firstEntryDate: null })).toBeNull();
  });

  it('counts the days with something in them', () => {
    const result = loggingConsistency(recentDays(23), {
      asOfDate: TODAY,
      firstEntryDate: started(LOGGING_WINDOW_DAYS - 1),
    })!;
    expect(result.daysLogged).toBe(23);
    expect(result.windowDays).toBe(LOGGING_WINDOW_DAYS);
  });

  it('ignores days older than the window', () => {
    // A month of perfect logging followed by three weeks of nothing is not 90%. The
    // window is what makes this a current reading rather than a lifetime average that
    // gets harder to move the longer you use the app.
    const old = Array.from({ length: 40 }, (_, i) => day(started(LOGGING_WINDOW_DAYS + i)));
    const result = loggingConsistency([...old, ...recentDays(2)], {
      asOfDate: TODAY,
      firstEntryDate: started(70),
    })!;
    expect(result.daysLogged).toBe(2);
  });

  it('ignores days after the date it is asked about', () => {
    const future = [day('2026-09-01'), ...recentDays(3)];
    expect(loggingConsistency(future, { asOfDate: TODAY, firstEntryDate: started(29) })!.daysLogged).toBe(3);
  });

  it('shortens the window to how long you have been logging', () => {
    // A fresh install must not read "3 of 30". The app would be reporting a 90% miss rate
    // for the 27 days before it existed, which is both false and the worst possible first
    // impression of a number meant to encourage the habit.
    const result = loggingConsistency(recentDays(3), { asOfDate: TODAY, firstEntryDate: started(3) })!;
    expect(result.windowDays).toBe(4);
    expect(result.daysLogged).toBe(3);
  });

  it('never reports more days than the window holds', () => {
    const result = loggingConsistency(recentDays(4), { asOfDate: TODAY, firstEntryDate: started(3) })!;
    expect(result.daysLogged).toBeLessThanOrEqual(result.windowDays);
  });

  it('counts a day with only calories', () => {
    // Weight is the usual entry, but a day you logged food and skipped the scale is still
    // a day you opened the app.
    const entries = recentDays(2, { weight: null, calories: 2450 });
    expect(loggingConsistency(entries, { asOfDate: TODAY, firstEntryDate: started(29) })!.daysLogged).toBe(2);
  });

  it('does not count a row with nothing in it', () => {
    // Rows get created by things other than logging -- the finisher wheel writes one on
    // its own. A day that exists only because you spun a wheel is not a day you logged.
    const empty = recentDays(5, { weight: null, calories: null, finisher: 'Ember' });
    expect(loggingConsistency(empty, { asOfDate: TODAY, firstEntryDate: started(29) })!.daysLogged).toBe(0);
  });

  it('counts a day you marked as life happened', () => {
    // Same rule as every adherence denominator: it is context, not an exemption. And you
    // did log it, which is the thing being counted.
    const entries = recentDays(3, { lifeHappened: true });
    expect(loggingConsistency(entries, { asOfDate: TODAY, firstEntryDate: started(29) })!.daysLogged).toBe(3);
  });

  it('gives the percentage of the window it actually used', () => {
    const result = loggingConsistency(recentDays(3), { asOfDate: TODAY, firstEntryDate: started(3) })!;
    expect(result.pct).toBe(75);
  });

  it('counts days rather than a streak', () => {
    // The whole distinction this feature turns on. Seven days scattered through the month
    // and seven in a row are the same number here -- a break costs one day, not the total.
    const scattered = [0, 4, 9, 13, 18, 22, 27].map((i) => day(started(i)));
    const consecutive = recentDays(7);
    const options = { asOfDate: TODAY, firstEntryDate: started(29) };
    expect(loggingConsistency(scattered, options)!.daysLogged).toBe(
      loggingConsistency(consecutive, options)!.daysLogged
    );
  });

  it('does not care what order the entries arrive in', () => {
    const entries = recentDays(5);
    const options = { asOfDate: TODAY, firstEntryDate: started(29) };
    expect(loggingConsistency([...entries].reverse(), options)!.daysLogged).toBe(5);
  });
});

describe('the explainer', () => {
  it('names the window it was given', () => {
    expect(consistencyExplainer(LOGGING_WINDOW_DAYS)).toMatch(new RegExp(String(LOGGING_WINDOW_DAYS)));
  });

  it('names the shortened window rather than the full one', () => {
    // Otherwise the caption reads "out of the last 30" beside a denominator of 4, which is
    // the app contradicting itself on the same row.
    const short = consistencyExplainer(4);
    expect(short).toMatch(/\b4\b/);
    expect(short).not.toMatch(/\b30\b/);
  });

  it('carries no guilt', () => {
    // The reason this is a count and not a streak. A number that punishes a break is a
    // number you eventually stop looking at, and the habit it measures goes with it.
    expect(consistencyExplainer(LOGGING_WINDOW_DAYS)).not.toMatch(
      /failed|missed|behind|streak|broke|slipping|only/i
    );
  });
});
