import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * Reminders asked for from different places at once: the keeper reconciling at launch while Settings changes a
 * switch, a Log save while a reconcile runs. Each of those reads the saved times and then makes dozens of native
 * calls, so unless the read and the writes are one piece of work, a reconcile that read the old times can finish
 * after the change and bring back a reminder that was switched off.
 *
 * This runs the real scheduler and the real database-facing module against a fake OS; only the database and the
 * OS are faked, and both yield on every call the way the real ones do.
 */

const DB = {} as SQLiteDatabase;
const NOON = new Date(2026, 9, 22, 12, 0, 0);
const DAILY = 20 * 60;
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function load() {
  jest.resetModules();
  const pending: { identifier: string; content?: unknown }[] = [];
  const notifications = {
    SchedulableTriggerInputTypes: { DATE: 'date', WEEKLY: 'weekly' },
    setNotificationHandler: jest.fn(),
    getPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
    requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
    getAllScheduledNotificationsAsync: jest.fn(async () => {
      await tick();
      return pending.map((p) => ({ ...p }));
    }),
    cancelScheduledNotificationAsync: jest.fn(async (id: string) => {
      await tick();
      const at = pending.findIndex((p) => p.identifier === id);
      if (at >= 0) pending.splice(at, 1);
    }),
    scheduleNotificationAsync: jest.fn(async (request: { identifier: string; content: unknown }) => {
      await tick();
      const at = pending.findIndex((p) => p.identifier === request.identifier);
      if (at >= 0) pending.splice(at, 1);
      pending.push({ identifier: request.identifier, content: request.content });
    }),
  };
  /** The settings row, read at the moment of the call and delivered a tick later, as a real query is. */
  const settings = { dailyReminderMin: DAILY as number | null, weeklyReminderMin: null as number | null };
  const queries = {
    getSettings: jest.fn(async () => {
      const seen = { ...settings };
      await tick();
      return seen;
    }),
    getDailyEntry: jest.fn(async () => {
      await tick();
      return null;
    }),
  };
  jest.doMock('expo-notifications', () => notifications);
  jest.doMock('@/db/queries', () => queries);
  /* eslint-disable @typescript-eslint/no-require-imports */
  const schedule = require('@/lib/reminder-schedule') as typeof import('@/lib/reminder-schedule');
  const source = require('@/lib/reminder-source') as typeof import('@/lib/reminder-source');
  /* eslint-enable @typescript-eslint/no-require-imports */
  return { schedule, source, settings, pending };
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] }).setSystemTime(NOON);
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('a reconcile racing a change to the settings', () => {
  it('does not bring back a reminder that was switched off while it ran', async () => {
    const { schedule, settings, pending } = load();

    // The keeper starts, and reads the times as they are now: on.
    const reconcile = schedule.reconcileRemindersFromDatabase(DB);
    // The person switches the reminder off: the row is written, then the schedule is replaced.
    settings.dailyReminderMin = null;
    const off = schedule.rescheduleReminders(DB, { dailyMin: null, weeklyMin: null });
    await Promise.all([reconcile, off]);

    expect(pending).toEqual([]);
  });

  it('reads the times that are there when it gets its turn, not the ones from before a change that came first', async () => {
    const { schedule, settings, pending } = load();

    settings.dailyReminderMin = null;
    const off = schedule.rescheduleReminders(DB, { dailyMin: null, weeklyMin: null });
    const reconcile = schedule.reconcileRemindersFromDatabase(DB);
    await Promise.all([off, reconcile]);

    expect(pending).toEqual([]);
  });

  it('settles on the latest of several changes made in quick succession', async () => {
    const { schedule, pending } = load();

    await Promise.all([
      schedule.rescheduleReminders(DB, { dailyMin: DAILY, weeklyMin: 540 }),
      schedule.rescheduleReminders(DB, { dailyMin: null, weeklyMin: null }),
      schedule.rescheduleReminders(DB, { dailyMin: DAILY + 60, weeklyMin: null }),
    ]);

    expect(pending.some((p) => p.identifier === 'regymin-weekly-review')).toBe(false);
    expect(pending.length).toBeGreaterThan(0);
    expect(new Set(pending.map((p) => p.identifier)).size).toBe(pending.length);
  });

  it('clears everything when Reset runs during a reschedule', async () => {
    const { schedule, source, pending } = load();

    await Promise.all([schedule.rescheduleReminders(DB, { dailyMin: DAILY, weeklyMin: 540 }), source.clearReminders()]);

    expect(pending).toEqual([]);
  });
});
