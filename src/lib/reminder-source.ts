import * as Notifications from 'expo-notifications';

import { takeFault } from '@/dev/faults';
import { toDateKey } from '@/lib/dates';
import {
  DAILY_REMINDER_ID,
  DRANK_ACTION,
  HALF_ACTION,
  WATER_REMINDER_ID,
  WEEKLY_REMINDER_ID,
  plannedDailyReminders,
  plannedWaterReminders,
  waterCategory,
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

/** Whether iOS has never put the question on this phone, so asking would still show it. Never prompts. */
export async function isReminderPermissionUnasked(): Promise<boolean> {
  try {
    return (await Notifications.getPermissionsAsync()).status === 'undetermined';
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
  /** Null or absent for no water reminders. `drunk` is today's total, null when there is none to quote;
   *  `unreadable` when that is because the read failed. */
  water?: { goal: number; drunk: number | null; unreadable?: boolean } | null;
}

/**
 * The water reminders to have pending. With today's total unreadable, today keeps only the times already
 * pending: the rest may have been cancelled at the goal. With no water reminder pending at all, plan them all.
 */
function waterPlan(water: ScheduleContext['water'], now: Date, pending: readonly string[]) {
  const planned = water ? plannedWaterReminders({ ...water, now }) : [];
  if (!water?.unreadable || !pending.some((id) => id.startsWith(`${WATER_REMINDER_ID}:`))) return planned;
  const today = `${WATER_REMINDER_ID}:${toDateKey(now)}:`;
  return planned.filter((p) => !p.id.startsWith(today) || pending.includes(p.id));
}

type Times = { dailyMin: TimeOfDay; weeklyMin: TimeOfDay };

/** An id this app scheduled: the weekly, the old repeating daily, a dated daily or a water one. */
const isOurs = (id: string) =>
  id === DAILY_REMINDER_ID ||
  id === WEEKLY_REMINDER_ID ||
  id.startsWith(`${DAILY_REMINDER_ID}:`) ||
  id.startsWith(`${WATER_REMINDER_ID}:`);

/** Pending notifications of ours, with the UTC offset a dated one was planned for when it carries one. */
async function pendingOurs(): Promise<{ id: string; offsetMin: number | null; body: string | null }[]> {
  const all = await Notifications.getAllScheduledNotificationsAsync();
  return all
    .filter((n) => isOurs(n.identifier))
    .map((n) => {
      const offset = (n.content?.data as { offsetMin?: unknown } | null | undefined)?.offsetMin;
      return { id: n.identifier, offsetMin: typeof offset === 'number' ? offset : null, body: n.content?.body ?? null };
    });
}

/**
 * One piece of reminder work at a time, in the order it was asked for.
 *
 * A sync lists what is pending, cancels it, and then makes dozens of native calls. Two started together
 * interleaved freely, and the end state was the union of both plans: a reminder switched off that still fired,
 * or today's back after it was logged. A reconcile that read the saved times and was then overtaken by a
 * change to them would bring back what had just been switched off. So the work that reads the settings and the
 * work that writes the schedule are one piece, queued here, and the last request decides. A failure does not
 * jam the queue, and neither does a piece that never finishes: it gets `REMINDER_WORK_TIMEOUT_MS` and the
 * queue goes on (a hung native call is very unlikely, but it would otherwise hold Save, the switches and the
 * keeper for the rest of the app run). A piece that timed out is marked `abandoned`, and stops if it
 * ever wakes, so it can neither put back what a later piece has since cleared nor clear what that piece put back.
 */
export const REMINDER_WORK_TIMEOUT_MS = 30_000;

export interface ReminderPiece {
  abandoned: boolean;
}

let queue: Promise<unknown> = Promise.resolve();
export function runReminderWork<T>(work: (piece: ReminderPiece) => Promise<T>): Promise<T> {
  // `queue` never rejects, so a failed piece of work cannot jam the ones behind it.
  const next = queue.then(() => withTimeout(work));
  queue = next.catch(() => {});
  return next;
}

function withTimeout<T>(work: (piece: ReminderPiece) => Promise<T>): Promise<T> {
  const piece: ReminderPiece = { abandoned: false };
  let timer: ReturnType<typeof setTimeout>;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      piece.abandoned = true;
      reject(new Error('Reminder work timed out'));
    }, REMINDER_WORK_TIMEOUT_MS);
  });
  return Promise.race([work(piece), timedOut]).finally(() => clearTimeout(timer));
}

/**
 * Makes the OS match the settings, whatever it currently holds. Call it only inside `runReminderWork`
 * (or through `syncReminders`, which does).
 *
 * Cancels everything of ours first and reschedules from scratch rather than diffing: the weekly review
 * under a fixed id, and the daily reminder as one notification for each of the next days, since a
 * repeating daily one cannot skip a day already logged. A full replace is both simpler and immune to
 * the failure that matters -- accumulating duplicates. It lists what is pending and cancels only ours,
 * so it also clears the repeating daily reminder an earlier version scheduled.
 */
export async function syncRemindersUnlocked(
  times: Times,
  ctx: ScheduleContext = {},
  piece: ReminderPiece = { abandoned: false }
): Promise<boolean> {
  const { now = new Date(), todayLogged = false, water } = ctx;
  let pending: string[];
  try {
    const ours = await pendingOurs();
    pending = ours.map((p) => p.id);
    // Woken after a later piece has taken over: what it listed is that piece's schedule now.
    if (piece.abandoned) return true;
    await Promise.all(ours.map((p) => Notifications.cancelScheduledNotificationAsync(p.id)));
  } catch (error) {
    // Never schedule on top of a cancel that failed; and a reminder problem must not take a save with it.
    console.error('Failed to clear reminders:', error);
    return false;
  }
  let accepted = true;
  // One at a time and each on its own: the OS refuses a trigger that has just passed, and one refusal must not
  // strand the other forty-odd that follow.
  const schedule = async (request: Notifications.NotificationRequestInput) => {
    if (piece.abandoned) return;
    try {
      await Notifications.scheduleNotificationAsync(request);
    } catch (error) {
      console.error('Failed to schedule a reminder:', error);
      accepted = false;
    }
  };
  for (const trigger of reminderTriggers(times)) {
    await schedule({
      identifier: trigger.id,
      content: { title: trigger.title, body: trigger.body },
      trigger: triggerFor(trigger),
    });
  }
  for (const planned of plannedDailyReminders({ dailyMin: times.dailyMin, now, todayLogged })) {
    await schedule({
      identifier: planned.id,
      content: { title: planned.title, body: planned.body, data: { offsetMin: planned.offsetMin } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: planned.at },
    });
  }
  const drinks = waterPlan(water, now, pending);
  for (const oz of new Set(drinks.map((d) => d.oz))) {
    if (piece.abandoned) return true;
    try {
      await Notifications.setNotificationCategoryAsync(waterCategory(oz), [
        // Opening the app: a background button is lost if iOS has closed it.
        { identifier: DRANK_ACTION, buttonTitle: `Drank ${oz} oz`, options: { opensAppToForeground: true } },
        { identifier: HALF_ACTION, buttonTitle: 'Drank half', options: { opensAppToForeground: true } },
      ]);
    } catch (error) {
      console.error('Failed to set up the water buttons:', error);
    }
  }
  for (const planned of drinks) {
    await schedule({
      identifier: planned.id,
      content: {
        title: planned.title,
        body: planned.body,
        categoryIdentifier: waterCategory(planned.oz),
        data: { offsetMin: planned.offsetMin, oz: planned.oz },
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: planned.at },
    });
  }
  return accepted;
}

export function syncReminders(times: Times, ctx: ScheduleContext = {}): Promise<boolean> {
  return runReminderWork((piece) => syncRemindersUnlocked(times, ctx, piece));
}

/**
 * Brings the OS schedule back in line with the settings if it has drifted, without ever prompting. Call it only
 * inside `runReminderWork` (or through `reconcileReminders`).
 *
 * Run at launch and when the app returns to the foreground. It covers what nothing else does: a restore
 * from another device brings the settings back without the pending notifications; the window of daily
 * reminders rolls forward a day at a time; today's comes off once today is logged; and a change of timezone
 * leaves the same days pending at the wrong wall-clock time, which shows in the offset each one carries.
 *
 * 'blocked' means reminders are wanted but iOS will not deliver them, so nothing was scheduled.
 */
export async function reconcileRemindersUnlocked(
  times: Times,
  ctx: ScheduleContext = {},
  piece?: ReminderPiece
): Promise<'ok' | 'synced' | 'blocked'> {
  try {
    const { now = new Date(), todayLogged = false, water } = ctx;
    const pending = new Map((await pendingOurs()).map((p) => [p.id, p] as const));
    // A water one's text moves with what has been drunk, so its body is compared too.
    const wanted = new Map<string, { offsetMin: number | null; body: string | null }>([
      ...reminderTriggers(times).map((t) => [t.id, { offsetMin: null, body: null }] as const),
      ...plannedDailyReminders({ dailyMin: times.dailyMin, now, todayLogged }).map(
        (p) => [p.id, { offsetMin: p.offsetMin, body: null }] as const
      ),
      ...waterPlan(water, now, [...pending.keys()]).map((p) => [p.id, p] as const),
    ]);
    const same =
      wanted.size === pending.size &&
      [...wanted].every(([id, { offsetMin, body }]) => {
        const have = pending.get(id);
        if (!have) return false;
        // A pending request with no offset (an older build's) is taken as matching, not rewritten forever.
        if (offsetMin != null && have.offsetMin != null && have.offsetMin !== offsetMin) return false;
        return body == null || have.body === body;
      });
    if (same) return 'ok';
    if (wanted.size > 0 && !(await getReminderPermission())) return 'blocked';
    await syncRemindersUnlocked(times, ctx, piece);
    return 'synced';
  } catch (error) {
    console.error('Failed to reconcile reminders:', error);
    return 'ok';
  }
}

export function reconcileReminders(times: Times, ctx: ScheduleContext = {}): Promise<'ok' | 'synced' | 'blocked'> {
  return runReminderWork((piece) => reconcileRemindersUnlocked(times, ctx, piece));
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
