import type { SQLiteDatabase } from 'expo-sqlite';

import { getDailyEntry, getSettings } from '@/db/queries';
import { toDateKey } from '@/lib/calculations';
import { reconcileReminders, syncReminders } from '@/lib/reminder-source';
import type { TimeOfDay } from '@/lib/reminders';

/**
 * Turns the database into what the reminder scheduler needs: the saved times, and whether today has
 * been logged. Kept apart from `reminder-source.ts` so that stays a thin layer over the OS and knows
 * nothing about the database.
 *
 * "Logged" means there is an entry for today. Saving the day creates it and clearing the day deletes
 * it, so today's reminder comes off when you log and goes back on if you clear.
 */

type Times = { dailyMin: TimeOfDay; weeklyMin: TimeOfDay };

/** Whether today has an entry. An unreadable answer counts as no: a reminder you did not need is better than none. */
async function isTodayLogged(db: SQLiteDatabase, today: string): Promise<boolean> {
  try {
    return (await getDailyEntry(db, today)) != null;
  } catch (error) {
    console.error('Could not tell whether today is logged:', error);
    return false;
  }
}

/**
 * Replaces the schedule from the settings, or from `times` when a change has not been saved yet.
 * Never throws: a reminder that cannot be scheduled must not take down the save it follows.
 */
export async function rescheduleReminders(db: SQLiteDatabase, times?: Times): Promise<void> {
  try {
    const now = new Date();
    const wanted = times ?? (await readTimes(db));
    await syncReminders(wanted, { now, todayLogged: await isTodayLogged(db, toDateKey(now)) });
  } catch (error) {
    console.error('Failed to reschedule reminders:', error);
  }
}

/** Brings the schedule back in line with the settings if it has drifted; see `reconcileReminders`. */
export async function reconcileRemindersFromDatabase(db: SQLiteDatabase): Promise<'ok' | 'synced' | 'blocked'> {
  try {
    const now = new Date();
    return await reconcileReminders(await readTimes(db), { now, todayLogged: await isTodayLogged(db, toDateKey(now)) });
  } catch (error) {
    console.error('Failed to reconcile reminders:', error);
    return 'ok';
  }
}

async function readTimes(db: SQLiteDatabase): Promise<Times> {
  const settings = await getSettings(db);
  return { dailyMin: settings.dailyReminderMin, weeklyMin: settings.weeklyReminderMin };
}
