import * as Notifications from 'expo-notifications';

import { takeFault } from '@/dev/faults';
import {
  DAILY_REMINDER_ID,
  WEEKLY_REMINDER_ID,
  plannedDailyReminders,
  reminderTriggers,
  type ReminderTrigger,
  type TimeOfDay,
} from '@/lib/reminders';

/**
 * Everything that touches the OS scheduler.
 *
 * Kept apart from `reminders.ts` for the same reason `health-source.ts` is kept apart from
 * `health.ts`: the decisions about when to prompt and what to say are testable, and this
 * file is the thin part that hands them over.
 */

/**
 * Banner but no sound and no badge.
 *
 * A reminder should be visible when you next look at the phone, not demand attention the
 * moment it fires -- and a badge is a small permanent accusation, which is exactly the
 * mechanic GOALS.md rules out.
 */
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

/**
 * Asks for permission, returning whether reminders can actually be delivered.
 *
 * Called only when a reminder is switched on, never at launch: a notification prompt before
 * you have any reason to want one is the fastest route to a permanent denial, which is the
 * same reasoning that keeps the Health prompt behind its own opt-in.
 */
export async function ensureReminderPermission(): Promise<boolean> {
  // The developer menu: as if iOS had refused, without touching the real permission.
  if (takeFault('reminder-denied')) return false;
  try {
    const existing = await Notifications.getPermissionsAsync();
    if (existing.granted) return true;
    // canAskAgain is false once it has been denied at the OS level; asking again would
    // resolve instantly as denied and look like the switch is broken.
    if (!existing.canAskAgain) return false;
    const requested = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowBadge: false, allowSound: false },
    });
    return requested.granted;
  } catch (error) {
    console.error('Notification permission check failed:', error);
    return false;
  }
}

/** Whether the OS will deliver notifications now, asked without ever prompting. */
export async function getReminderPermission(): Promise<boolean> {
  try {
    return (await Notifications.getPermissionsAsync()).granted;
  } catch (error) {
    console.error('Notification permission check failed:', error);
    return false;
  }
}

/** When "now" is and whether today is already logged: what the daily reminder depends on. */
export interface ScheduleContext {
  now?: Date;
  todayLogged?: boolean;
}

type Times = { dailyMin: TimeOfDay; weeklyMin: TimeOfDay };

/** An id this app scheduled: the weekly, the old repeating daily, or a dated daily. */
const isOurs = (id: string) =>
  id === DAILY_REMINDER_ID || id === WEEKLY_REMINDER_ID || id.startsWith(`${DAILY_REMINDER_ID}:`);

async function pendingOurs(): Promise<string[]> {
  const all = await Notifications.getAllScheduledNotificationsAsync();
  return all.map((n) => n.identifier).filter(isOurs);
}

/** The ids that should be pending for these times, today and clock. */
function wantedIds(times: Times, { now = new Date(), todayLogged = false }: ScheduleContext): string[] {
  return [
    ...reminderTriggers(times).map((t) => t.id),
    ...plannedDailyReminders({ dailyMin: times.dailyMin, now, todayLogged }).map((p) => p.id),
  ];
}

/**
 * Makes the OS match the settings, whatever it currently holds.
 *
 * Cancels everything of ours first and reschedules from scratch rather than diffing: the weekly review
 * under a fixed id, and the daily reminder as one notification for each of the next days, since a
 * repeating daily one cannot skip a day already logged. A full replace is both simpler and immune to
 * the failure that matters -- accumulating duplicates on every save until the phone fires a dozen at
 * once. It lists what is pending and cancels only ours, so it also clears the repeating daily reminder
 * an earlier version scheduled.
 */
export async function syncReminders(times: Times, ctx: ScheduleContext = {}): Promise<void> {
  const { now = new Date(), todayLogged = false } = ctx;
  try {
    await Promise.all((await pendingOurs()).map((id) => Notifications.cancelScheduledNotificationAsync(id)));
    for (const trigger of reminderTriggers(times)) {
      await Notifications.scheduleNotificationAsync({
        identifier: trigger.id,
        content: { title: trigger.title, body: trigger.body },
        trigger: triggerFor(trigger),
      });
    }
    for (const planned of plannedDailyReminders({ dailyMin: times.dailyMin, now, todayLogged })) {
      await Notifications.scheduleNotificationAsync({
        identifier: planned.id,
        content: { title: planned.title, body: planned.body },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: planned.at },
      });
    }
  } catch (error) {
    // A reminder that fails to schedule must not take a settings save with it.
    console.error('Failed to sync reminders:', error);
  }
}

/**
 * Brings the OS schedule back in line with the settings if it has drifted, without ever prompting.
 *
 * Run at launch and when the app returns to the foreground. It covers what nothing else does: a
 * restore from another device brings the settings back without the pending notifications; the window
 * of daily reminders rolls forward a day at a time; and today's comes off once today is logged. It
 * compares ids only, because every change of time goes through `syncReminders`.
 *
 * 'blocked' means reminders are wanted but iOS will not deliver them, so nothing was scheduled.
 */
export async function reconcileReminders(times: Times, ctx: ScheduleContext = {}): Promise<'ok' | 'synced' | 'blocked'> {
  try {
    const wanted = new Set(wantedIds(times, ctx));
    const pending = new Set(await pendingOurs());
    if (wanted.size === pending.size && [...wanted].every((id) => pending.has(id))) return 'ok';
    if (wanted.size > 0 && !(await getReminderPermission())) return 'blocked';
    await syncReminders(times, ctx);
    return 'synced';
  } catch (error) {
    console.error('Failed to reconcile reminders:', error);
    return 'ok';
  }
}

/** Removes everything of ours, for turning reminders off entirely. */
export async function clearReminders(): Promise<void> {
  await syncReminders({ dailyMin: null, weeklyMin: null });
}

function triggerFor(trigger: ReminderTrigger): Notifications.NotificationTriggerInput {
  return {
    type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
    weekday: trigger.weekday,
    hour: trigger.hour,
    minute: trigger.minute,
  };
}
