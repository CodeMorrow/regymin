import { parseISO, startOfWeek, subDays } from 'date-fns';
import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';

import { ThemedText } from '@/components/themed-text';
import { getFirstEntryDate, getSettings, listAllLiftDates, listDailyEntriesInRange } from '@/db/queries';
import { serializeRead } from '@/db/write-queue';
import { toDateKey } from '@/lib/dates';
import { deloadStatus } from '@/lib/deload';
import { suggestedRun } from '@/lib/weekly';

/** This week's Monday, then the four weeks the ceiling is drawn from. */
const HISTORY_DAYS = 28;

/** One line on a run day: how far to go. Absent when there is nothing to suggest. */
export function RunSuggestion({ today }: { today: string }) {
  const db = useSQLiteContext();
  const [text, setText] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      serializeRead(async () => {
        const from = toDateKey(subDays(startOfWeek(parseISO(today), { weekStartsOn: 1 }), HISTORY_DAYS));
        const settings = await getSettings(db);
        if (!settings.runDays.includes(parseISO(today).getDay())) return null;
        const [entries, liftDates, recordsFrom] = await Promise.all([
          listDailyEntriesInRange(db, from, today),
          listAllLiftDates(db),
          getFirstEntryDate(db),
        ]);
        const deload = deloadStatus(liftDates, today).isDeloadWeek;
        const run = suggestedRun(entries, today, { runDays: settings.runDays, liftDates, recordsFrom, deload });
        return run && `Suggested run: ${run.miles} mi, easy${run.long ? ' (the longer one)' : ''}${deload ? '. Deload week' : ''}`;
      })
        .then((next) => {
          if (!cancelled) setText(next);
        })
        .catch((error) => console.error('Failed to work out the run suggestion:', error));
      return () => {
        cancelled = true;
      };
    }, [db, today])
  );

  return text ? (
    <ThemedText type="small" themeColor="textSecondary">
      {text}
    </ThemedText>
  ) : null;
}
