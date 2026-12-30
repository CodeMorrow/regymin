import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Alert } from 'react-native';

import { getDataGeneration, subscribeDataGeneration } from '@/db/data-generation';
import { getFirstEntryDate, getSettings, listDailyEntries, serializeWrite, updateSettings } from '@/db/queries';
import { serializeRead } from '@/db/write-queue';
import type { DailyEntry, Settings } from '@/db/schema';
import { useAsyncAction } from '@/hooks/use-async-action';
import { rescheduleReminders } from '@/lib/reminder-schedule';

interface Loaded {
  settings: Settings;
  entries: DailyEntry[];
  firstEntryDate: string | null;
}

/**
 * The settings row as one Settings screen sees it: read on focus, and again when a restore or Reset replaces
 * the data. `apply` fills a form from each read, and must be stable. A form that calls `edited` keeps its input
 * over later reads until it is saved or the data is replaced.
 */
export function useSettings(apply?: (settings: Settings) => void) {
  const db = useSQLiteContext();
  const generation = useSyncExternalStore(subscribeDataGeneration, getDataGeneration);
  const [data, setData] = useState<Loaded | null>(null);
  const [isFetching, setIsFetching] = useState(true);
  /** The last load failed. Everything stays locked: the form is blank, so Save would write nulls over it. */
  const [loadFailed, setLoadFailed] = useState(false);
  /** The data generation the form on screen was read from. */
  const loadedAt = useRef(generation);

  /** Input on screen that no Save has taken. A ref: nothing is drawn from it. */
  const unsaved = useRef(false);

  const load = useCallback(
    async (signal: { cancelled: boolean }) => {
      // What was typed over replaced data goes with it.
      if (loadedAt.current !== generation) unsaved.current = false;
      loadedAt.current = generation;
      setIsFetching(true);
      setLoadFailed(false);
      try {
        const [settings, entries, firstEntryDate] = await serializeRead(() =>
          Promise.all([
            getSettings(db),
            listDailyEntries(db),
            getFirstEntryDate(db),
          ])
        );
        if (signal.cancelled) return;
        setData({ settings, entries, firstEntryDate });
        if (!unsaved.current) apply?.(settings);
      } catch (error) {
        console.error('Failed to load settings:', error);
        if (!signal.cancelled) setLoadFailed(true);
      } finally {
        if (!signal.cancelled) setIsFetching(false);
      }
    },
    [db, generation, apply]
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

  /**
   * A queued write that does nothing, and says so, if the data was replaced after the form was read. A restore
   * runs from another screen, so a write tapped here could otherwise queue behind it and put old values back.
   */
  const write = useCallback(async (task: () => Promise<unknown>, readFrom = loadedAt.current): Promise<boolean> => {
    const written = await serializeWrite(async () => {
      if (getDataGeneration() !== readFrom) return false;
      await task();
      return true;
    });
    if (!written) {
      Alert.alert('Not saved', 'Your data was replaced while this was waiting. Check what is here now, then try again.');
    }
    return written;
  }, []);

  const retry = useCallback(() => load({ cancelled: false }), [load]);

  const edited = useCallback(() => {
    unsaved.current = true;
  }, []);
  const settled = useCallback(() => {
    unsaved.current = false;
  }, []);

  /** For a handler that awaits before it writes: take this at the tap and hand it to `write`. */
  const readGeneration = useCallback(() => loadedAt.current, []);

  return { edited, settled, readGeneration, data, isLoading: isFetching || loadFailed, loadFailed, retry, write };
}

/** Save for the screens with a form. Writes `patch` over the stored row, leaving what this screen does not show. */
export function useSaveSettings({ write, retry, settled }: ReturnType<typeof useSettings>) {
  const db = useSQLiteContext();
  const { isBusy, run } = useAsyncAction();
  const [saved, setSaved] = useState(false);
  // "Saved" is about the visit it happened on.
  useFocusEffect(useCallback(() => setSaved(false), []));

  const save = (patch: Partial<Omit<Settings, 'id'>>) =>
    run(
      async () => {
        setSaved(false);
        const written = await write(async () => updateSettings(db, { ...(await getSettings(db)), ...patch }));
        if (!written) return;
        // The OS holds its own copy of the reminder schedule; telling it on every Save keeps the two from
        // drifting, and it cannot duplicate one, since it replaces the schedule.
        await rescheduleReminders(db);
        settled();
        // Read back so the screen shows what was persisted rather than the in-flight text.
        await retry();
        setSaved(true);
      },
      'Save failed',
      'Your settings could not be saved. Please try again.'
    );

  return { isBusy, save, label: isBusy ? 'Saving…' : saved ? 'Saved' : 'Save' };
}
