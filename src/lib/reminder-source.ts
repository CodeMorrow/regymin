import * as Notifications from 'expo-notifications';

import { takeFault } from '@/dev/faults';
import {
  DAILY_REMINDER_ID,
  WEEKLY_REMINDER_ID,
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

/**
 * Makes the OS match the settings, whatever it currently holds.
 *
 * Cancels first and reschedules from scratch rather than diffing. There are at most two
 * notifications and they are identified by fixed ids, so a full replace is both simpler and
 * immune to the failure that matters -- accumulating a duplicate on every save until the
 * phone fires a dozen at once.
 */
export async function syncReminders(times: { dailyMin: TimeOfDay; weeklyMin: TimeOfDay }): Promise<void> {
  try {
    await Promise.all([
      Notifications.cancelScheduledNotificationAsync(DAILY_REMINDER_ID),
      Notifications.cancelScheduledNotificationAsync(WEEKLY_REMINDER_ID),
    ]);
    for (const trigger of reminderTriggers(times)) {
      await Notifications.scheduleNotificationAsync({
        identifier: trigger.id,
        content: { title: trigger.title, body: trigger.body },
        trigger: triggerFor(trigger),
      });
    }
  } catch (error) {
    // A reminder that fails to schedule must not take a settings save down with it.
    console.error('Failed to sync reminders:', error);
  }
}

/** Removes both, for turning reminders off entirely. */
export async function clearReminders(): Promise<void> {
  await syncReminders({ dailyMin: null, weeklyMin: null });
}

function triggerFor(trigger: ReminderTrigger): Notifications.NotificationTriggerInput {
  if (trigger.kind === 'weekly') {
    return {
      type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
      weekday: trigger.weekday!,
      hour: trigger.hour,
      minute: trigger.minute,
    };
  }
  return {
    type: Notifications.SchedulableTriggerInputTypes.DAILY,
    hour: trigger.hour,
    minute: trigger.minute,
  };
}
