import { useSQLiteContext } from 'expo-sqlite';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { reconcileRemindersFromDatabase } from '@/lib/reminder-schedule';

/**
 * Keeps the phone's reminders in step with the settings without anyone opening Settings.
 *
 * Runs at launch and each time the app comes back to the foreground. A restore from another device
 * brings the settings back without the pending notifications; the window of daily reminders rolls
 * forward a day at a time, so an app left in the background across midnight would run it down; and
 * today's comes off once today is logged. It never asks for permission, and renders nothing.
 */
export function ReminderKeeper() {
  const db = useSQLiteContext();

  useEffect(() => {
    // A reminder problem must not break the app, and `reconcileRemindersFromDatabase` already says so itself.
    const reconcile = () => void reconcileRemindersFromDatabase(db).catch(() => {});
    reconcile();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') reconcile();
    });
    return () => subscription.remove();
  }, [db]);

  return null;
}
