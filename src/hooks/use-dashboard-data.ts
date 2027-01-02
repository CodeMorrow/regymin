import { parseISO, subDays } from 'date-fns';
import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useMemo, useState } from 'react';

import {
  getFirstEntryDate,
  getLastWeighInDate,
  getSettings,
  listAllLiftDates,
  listDailyEntries,
  listDailyEntriesInRange,
  listLiftDatesInRange,
  listLiftSets,
} from '@/db/queries';
import { serializeRead } from '@/db/write-queue';
import type { DailyEntry, Settings } from '@/db/schema';
import { useToday } from '@/hooks/use-today';
import { buildWeeklyReview, rolling7DayAvg, ROLLING_AVG_WINDOW_DAYS, toDateKey } from '@/lib/calculations';
import { reachedSteps } from '@/lib/targets';
import type { StrengthSet } from '@/lib/strength';

export const CHART_WINDOW_DAYS = 30;
// Extra days of history fetched before the display window so the trailing rolling
// average is accurate even for the leftmost displayed/most-recent point. Derived from
// the shared window constant so it can't silently drift out of sync with it.
const CHART_LOOKBACK_PADDING_DAYS = ROLLING_AVG_WINDOW_DAYS - 1;
// The review reads the last two completed weeks' changes, which stand on three weeks of
// weigh-ins, from summaries built over the fetched window. Eight weeks keeps those well clear
// of the window's ragged leading edge, where a partly-covered week would skew a change.
const REVIEW_WINDOW_DAYS = 56;
const FETCH_WINDOW_DAYS = Math.max(CHART_WINDOW_DAYS + CHART_LOOKBACK_PADDING_DAYS, REVIEW_WINDOW_DAYS);

/** Everything Today and the weekly review read, loaded on focus. Derived values are computed here, never stored. */
export function useDashboardData() {
  const db = useSQLiteContext();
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

  /** Every day, for the dates the goal's steps were first reached. */
  const [history, setHistory] = useState<DailyEntry[]>([]);

  const [loadFailed, setLoadFailed] = useState(false);
  /** The newest weigh-in and the days behind it, for when nothing is recent enough to average. */
  const [lastWeighIn, setLastWeighIn] = useState<{ date: string; entries: DailyEntry[] } | null>(null);

  const load = useCallback(
    async (signal: { cancelled: boolean }) => {
      try {
        const today = new Date();
        const rangeStart = toDateKey(subDays(today, FETCH_WINDOW_DAYS - 1));
        const { windowEntries, first, s, lifts, allLifts, allTrainingDates, allEntries, lastDate, lastEntries } = await serializeRead(async () => {
          const [windowEntries, first, s, lifts, allLifts, allTrainingDates, allEntries] = await Promise.all([
            listDailyEntriesInRange(db, rangeStart, toDateKey(today)),
            getFirstEntryDate(db),
            getSettings(db),
            listLiftDatesInRange(db, rangeStart, toDateKey(today)),
            listLiftSets(db),
            listAllLiftDates(db),
            listDailyEntries(db),
          ]);
          const lastDate = await getLastWeighInDate(db, toDateKey(today));
          const lastEntries = lastDate
            ? await listDailyEntriesInRange(
                db,
                toDateKey(subDays(parseISO(lastDate), CHART_WINDOW_DAYS + CHART_LOOKBACK_PADDING_DAYS - 1)),
                lastDate
              )
            : [];
          return { windowEntries, first, s, lifts, allLifts, allTrainingDates, allEntries, lastDate, lastEntries };
        });
        if (signal.cancelled) return;
        setLastWeighIn(lastDate ? { date: lastDate, entries: lastEntries } : null);
        setEntries(windowEntries);
        setHistory(allEntries);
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

  const reached = useMemo(
    () => reachedSteps(history, today, settings?.goalWeight ?? null, settings?.startWeight ?? null),
    [history, today, settings]
  );

  // Only when there is no current average: a stale number never stands in for a fresh one.
  const lapsed = useMemo(() => {
    if (currentAvg != null || !lastWeighIn) return null;
    const avg = rolling7DayAvg(lastWeighIn.entries, lastWeighIn.date, firstEntryDate);
    return avg == null ? null : { ...lastWeighIn, avg };
  }, [currentAvg, lastWeighIn, firstEntryDate]);

  return { today, entries, lifts, firstEntryDate, settings, trainingDates, currentAvg, lapsed, review, reached, loadFailed, reload: () => load({ cancelled: false }) };
}
