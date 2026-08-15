/**
 * When to prompt, and what to say.
 *
 * Everything here is pure. Asking for permission and handing triggers to the OS lives in
 * `reminder-source.ts`, so the part that decides *whether* to nag and *how* is the part
 * that can be tested.
 *
 * The reason this exists at all: the app is a feedback loop that only closes when it gets
 * opened, and until now nothing ever asked. Ability was optimised hard -- Health autofill,
 * a sub-minute entry -- and then handed to someone who had to supply the prompt himself,
 * from memory, forever.
 *
 * GOALS.md rules out guilt mechanics, including "no notification asking where you were".
 * That is a constraint on the copy, not a ban on reminders: a prompt that says what is
 * waiting is not the same thing as one that says what you failed to do. The test in this
 * module's spec enforces the difference rather than trusting me to remember it.
 */

/** Minutes past midnight, or null for off. Null rather than a separate boolean, so the
 *  switch and the time cannot disagree about whether reminders are on. */
export type TimeOfDay = number | null;

/** Evening: the day's numbers are not final until the day is nearly over. */
export const DEFAULT_DAILY_REMINDER_MIN = 20 * 60;

/** Monday morning, when the review for the week just finished first exists. */
export const DEFAULT_WEEKLY_REMINDER_MIN = 9 * 60;

/**
 * Monday, in the OS's numbering.
 *
 * expo-notifications counts weekdays from Sunday = 1, which is one off from JavaScript's
 * `getDay()` where Sunday is 0. Every weekly summary in this app starts on a Monday, so the
 * review for last week appears on a Monday -- and reminding on any other day points at a
 * screen that says "not enough history yet".
 */
export const REVIEW_WEEKDAY = 2;

const MINUTES_PER_DAY = 24 * 60;

export function parseTimeOfDay(raw: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

/** For display. Twelve-hour by default because that is what the phone's clock shows; the
 *  24-hour form exists so the value can round-trip through a text field. */
export function formatTimeOfDay(minutes: TimeOfDay, options: { clock24?: boolean } = {}): string {
  if (minutes == null) return 'Off';
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const mm = String(minute).padStart(2, '0');
  if (options.clock24) return `${String(hour).padStart(2, '0')}:${mm}`;
  // Midnight is 12 AM and noon is 12 PM. Both come out wrong from a naive modulo.
  const meridiem = hour < 12 ? 'AM' : 'PM';
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display}:${mm} ${meridiem}`;
}

export interface ReminderTrigger {
  /** Stable across reschedules, so setting a new time replaces the old notification
   *  instead of adding one beside it. Rescheduling happens on every save; without this the
   *  phone would accumulate one a day and eventually fire them all at once. */
  id: string;
  kind: 'daily' | 'weekly';
  hour: number;
  minute: number;
  /** Only on the weekly one. Sunday = 1, matching the OS rather than JavaScript. */
  weekday?: number;
  title: string;
  body: string;
}

export const DAILY_REMINDER_ID = 'regymin-daily-log';
export const WEEKLY_REMINDER_ID = 'regymin-weekly-review';

/** What the evening prompt says. Names the thing waiting, never the thing missed. */
export function dailyReminderContent(): { title: string; body: string } {
  return {
    title: 'Log today',
    body: 'Weight, food and how you slept. Under a minute — most of it is filled in already.',
  };
}

export function weeklyReminderContent(): { title: string; body: string } {
  return {
    title: 'Your week is ready',
    body: 'Last week’s averages, trend and what they suggest about calories are waiting on the dashboard.',
  };
}

export function reminderTriggers({ dailyMin, weeklyMin }: { dailyMin: TimeOfDay; weeklyMin: TimeOfDay }): ReminderTrigger[] {
  const triggers: ReminderTrigger[] = [];
  if (isTimeOfDay(dailyMin)) {
    triggers.push({
      id: DAILY_REMINDER_ID,
      kind: 'daily',
      hour: Math.floor(dailyMin / 60),
      minute: dailyMin % 60,
      ...dailyReminderContent(),
    });
  }
  if (isTimeOfDay(weeklyMin)) {
    triggers.push({
      id: WEEKLY_REMINDER_ID,
      kind: 'weekly',
      weekday: REVIEW_WEEKDAY,
      hour: Math.floor(weeklyMin / 60),
      minute: weeklyMin % 60,
      ...weeklyReminderContent(),
    });
  }
  return triggers;
}

/** A stored value that is actually a time. Guards against a column edited by hand, since
 *  scheduling hour 24 fails silently rather than loudly. */
function isTimeOfDay(minutes: TimeOfDay): minutes is number {
  return minutes != null && Number.isInteger(minutes) && minutes >= 0 && minutes < MINUTES_PER_DAY;
}
