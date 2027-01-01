import type { SQLiteDatabase } from 'expo-sqlite';

import { getDailyEntry, getSettings } from '@/db/queries';
import { serializeRead } from '@/db/write-queue';
import { isDayLogged, toDateKey } from '@/lib/calculations';
import { isHealthAvailable } from '@/lib/health-source';
import { reconcileRemindersUnlocked, runReminderWork, syncRemindersUnlocked, type ScheduleContext } from '@/lib/reminder-source';
import type { TimeOfDay } from '@/lib/reminders';
import { waterTotal } from '@/lib/water';

/**
 * Turns the database into what the reminder scheduler needs: the saved times, whether today has
 * been logged, and for water the goal and what has been drunk. Kept apart from `reminder-source.ts` so that stays a thin layer over the OS and knows
 * nothing about the database.
 *
 * "Logged" means what it means everywhere else (`isDayLogged`): a weight or calories, not merely a row. The
 * finisher wheel writes a row of its own, and a day that exists only because you spun it is not a day you filled
 * in -- the reminder asks for weight, food and sleep, none of which a spin logs. Saving the day creates the
 * entry and clearing it deletes it, so today's reminder comes off when you log and goes back on if you clear.
 *
 * The read of the settings and the write of the schedule are one piece of queued work (`runReminderWork`), so
 * a reconcile that read the old times cannot finish after a change to them and undo it.
 */

type Times = { dailyMin: TimeOfDay; weeklyMin: TimeOfDay };

/** Whether today has an entry. An unreadable answer counts as no: a reminder you did not need is better than none. */
async function isTodayLogged(db: SQLiteDatabase, today: string): Promise<boolean> {
  try {
    const entry = await getDailyEntry(db, today);
    return entry != null && isDayLogged(entry);
  } catch (error) {
    console.error('Could not tell whether today is logged:', error);
    return false;
  }
}

/** What the water reminders are planned from, or undefined for none: they need Health, where a drink is logged. */
async function waterNow(db: SQLiteDatabase, today: string): Promise<ScheduleContext['water']> {
  const { waterReminders, waterGoalOz, healthSyncEnabled } = await serializeRead(() => getSettings(db));
  if (!waterReminders || waterGoalOz == null || !healthSyncEnabled || !isHealthAvailable()) return undefined;
  try {
    return { goal: waterGoalOz, drunk: (await waterTotal(db, today)) ?? 0 };
  } catch (error) {
    console.error("Could not read today's water for the reminders:", error);
    return { goal: waterGoalOz, drunk: null };
  }
}

/**
 * Replaces the schedule from the settings, or from `times` when a change has not been saved yet.
 * Never throws: a reminder that cannot be scheduled must not take down the save it follows.
 */
export async function rescheduleReminders(db: SQLiteDatabase, times?: Times): Promise<void> {
  try {
    await runReminderWork(async (piece) => {
      const now = new Date();
      const { wanted, todayLogged } = await serializeRead(async () => ({
        wanted: times ?? (await readTimes(db)),
        todayLogged: await isTodayLogged(db, toDateKey(now)),
      }));
      const water = await waterNow(db, toDateKey(now));
      await syncRemindersUnlocked(wanted, { now, todayLogged, water }, piece);
    });
  } catch (error) {
    console.error('Failed to reschedule reminders:', error);
  }
}

/** Brings the schedule back in line with the settings if it has drifted; see `reconcileReminders`. */
export async function reconcileRemindersFromDatabase(db: SQLiteDatabase): Promise<'ok' | 'synced' | 'blocked'> {
  try {
    return await runReminderWork(async (piece) => {
      const now = new Date();
      const { times, todayLogged } = await serializeRead(async () => ({
        times: await readTimes(db),
        todayLogged: await isTodayLogged(db, toDateKey(now)),
      }));
      const water = await waterNow(db, toDateKey(now));
      return reconcileRemindersUnlocked(times, { now, todayLogged, water }, piece);
    });
  } catch (error) {
    console.error('Failed to reconcile reminders:', error);
    return 'ok';
  }
}

async function readTimes(db: SQLiteDatabase): Promise<Times> {
  const settings = await getSettings(db);
  return { dailyMin: settings.dailyReminderMin, weeklyMin: settings.weeklyReminderMin };
}
