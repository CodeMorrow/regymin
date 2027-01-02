import type { SQLiteDatabase } from 'expo-sqlite';

import { getDailyEntry, getSettings } from '@/db/queries';
import { serializeRead } from '@/db/write-queue';
import { isDayLogged, toDateKey } from '@/lib/calculations';
import { isHealthAvailable, readWaterOz } from '@/lib/health-source';
import { reconcileRemindersUnlocked, runReminderWork, syncRemindersUnlocked, type ScheduleContext } from '@/lib/reminder-source';
import type { TimeOfDay } from '@/lib/reminders';

/**
 * Turns the database into what the reminder scheduler needs: the saved times, whether today has
 * been logged, and for water the goal and what has been drunk.
 * Kept apart from `reminder-source.ts` so that stays a thin layer over the OS and knows nothing about the
 * database.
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

/**
 * Everything the schedule needs from the database, read in one go so a restore cannot land part way through.
 * An unreadable day is null, and counts as not logged: a reminder you did not need is better than none.
 */
function readDay(db: SQLiteDatabase, today: string) {
  return serializeRead(async () => {
    const settings = await getSettings(db);
    try {
      return { settings, entry: await getDailyEntry(db, today), entryRead: true };
    } catch (error) {
      console.error('Could not tell whether today is logged:', error);
      return { settings, entry: null, entryRead: false };
    }
  });
}

type Day = Awaited<ReturnType<typeof readDay>>;

const timesOf = (settings: Day['settings']): Times => ({
  dailyMin: settings.dailyReminderMin,
  weeklyMin: settings.weeklyReminderMin,
});

const isLogged = ({ entry }: Day) => entry != null && isDayLogged(entry);

/** What the water reminders are planned from, or undefined for none: they need Health, where a drink is logged. */
async function waterNow({ settings, entry, entryRead }: Day, today: string): Promise<ScheduleContext['water']> {
  const { waterReminders, waterGoalOz: goal, healthSyncEnabled } = settings;
  if (!waterReminders || goal == null || !healthSyncEnabled || !isHealthAvailable()) return undefined;
  if (!entryRead) return { goal, drunk: null, unreadable: true };
  try {
    // The saved figure wins over Health, as on the screen (`waterTotal`).
    // Nothing recorded stays null: iOS answers a read it was not allowed with nothing, so it is not "0 oz".
    return { goal, drunk: entry?.water ?? (await readWaterOz(today)) };
  } catch (error) {
    console.error("Could not read today's water for the reminders:", error);
    return { goal, drunk: null, unreadable: true };
  }
}

/**
 * Replaces the schedule from the settings, or from `times` when a change has not been saved yet.
 * Never throws: a reminder that cannot be scheduled must not take down the save it follows. False when any
 * was not scheduled.
 */
export async function rescheduleReminders(db: SQLiteDatabase, times?: Times): Promise<boolean> {
  try {
    return await runReminderWork(async (piece) => {
      const now = new Date();
      const day = await readDay(db, toDateKey(now));
      const water = await waterNow(day, toDateKey(now));
      return syncRemindersUnlocked(times ?? timesOf(day.settings), { now, todayLogged: isLogged(day), water }, piece);
    });
  } catch (error) {
    console.error('Failed to reschedule reminders:', error);
    return false;
  }
}

/** Brings the schedule back in line with the settings if it has drifted; see `reconcileReminders`. */
export async function reconcileRemindersFromDatabase(db: SQLiteDatabase): Promise<'ok' | 'synced' | 'blocked'> {
  try {
    return await runReminderWork(async (piece) => {
      const now = new Date();
      const day = await readDay(db, toDateKey(now));
      const water = await waterNow(day, toDateKey(now));
      return reconcileRemindersUnlocked(timesOf(day.settings), { now, todayLogged: isLogged(day), water }, piece);
    });
  } catch (error) {
    console.error('Failed to reconcile reminders:', error);
    return 'ok';
  }
}
