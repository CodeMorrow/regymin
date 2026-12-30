import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * Turns the database into what the scheduler needs: the saved reminder times, and whether today has
 * been logged. The scheduler itself is tested against a fake OS in reminder-source-test.ts.
 */

const DB = {} as SQLiteDatabase;
const NOON = new Date(2026, 9, 22, 12, 0, 0);

/** What the queue hands each piece of work; the real one is tested in reminder-source-test. */
const PIECE = { abandoned: false };

function load() {
  jest.resetModules();
  const queries = {
    getSettings: jest.fn(async () => ({ dailyReminderMin: 20 * 60, weeklyReminderMin: 9 * 60 })),
    getDailyEntry: jest.fn(async (): Promise<unknown> => null),
  };
  const source = {
    // Pass-through: the queue itself is tested against a fake OS in reminder-source-test and reminder-race-test.
    runReminderWork: jest.fn(async <T,>(work: (piece: { abandoned: boolean }) => Promise<T>) => work(PIECE)),
    syncRemindersUnlocked: jest.fn(async () => {}),
    reconcileRemindersUnlocked: jest.fn(async () => 'ok' as 'ok' | 'synced' | 'blocked'),
  };
  jest.doMock('@/db/queries', () => queries);
  jest.doMock('@/lib/reminder-source', () => source);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const schedule = require('@/lib/reminder-schedule') as typeof import('@/lib/reminder-schedule');
  return { schedule, queries, source };
}

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(NOON);
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('rescheduleReminders', () => {
  it('schedules the saved times, and counts today as not logged when there is no entry for it', async () => {
    const { schedule, queries, source } = load();

    await schedule.rescheduleReminders(DB);

    expect(queries.getDailyEntry).toHaveBeenCalledWith(DB, '2026-10-22');
    expect(source.syncRemindersUnlocked).toHaveBeenCalledWith(
      { dailyMin: 20 * 60, weeklyMin: 9 * 60 },
      { now: NOON, todayLogged: false },
      PIECE
    );
  });

  it('counts today as logged once there is an entry for it', async () => {
    const { schedule, queries, source } = load();
    queries.getDailyEntry.mockResolvedValue({ date: '2026-10-22', weight: 228.4, calories: null });

    await schedule.rescheduleReminders(DB);

    expect(source.syncRemindersUnlocked).toHaveBeenCalledWith(expect.anything(), { now: NOON, todayLogged: true }, PIECE);
  });

  it('does not count a day that exists only because the finisher wheel was spun', async () => {
    // The wheel writes a row of its own. The reminder asks for weight, food and sleep, none of which a spin logs.
    const { schedule, queries, source } = load();
    queries.getDailyEntry.mockResolvedValue({ date: '2026-10-22', weight: null, calories: null, finisher: 'Core Circuit' });

    await schedule.rescheduleReminders(DB);
    expect(source.syncRemindersUnlocked).toHaveBeenCalledWith(expect.anything(), { now: NOON, todayLogged: false }, PIECE);

    await schedule.reconcileRemindersFromDatabase(DB);
    expect(source.reconcileRemindersUnlocked).toHaveBeenCalledWith(expect.anything(), { now: NOON, todayLogged: false }, PIECE);
  });

  it('uses the times it is given, without reading the settings, for a change that is not yet saved', async () => {
    const { schedule, queries, source } = load();

    await schedule.rescheduleReminders(DB, { dailyMin: 18 * 60, weeklyMin: null });

    expect(queries.getSettings).not.toHaveBeenCalled();
    expect(source.syncRemindersUnlocked).toHaveBeenCalledWith({ dailyMin: 18 * 60, weeklyMin: null }, expect.anything(), PIECE);
  });

  it('never throws, and still schedules, when the database cannot say whether today is logged', async () => {
    // Better a reminder you did not need than none: an unreadable day is treated as not logged.
    const { schedule, queries, source } = load();
    queries.getDailyEntry.mockRejectedValue(new Error('database is locked'));

    await expect(schedule.rescheduleReminders(DB)).resolves.toBeUndefined();

    expect(source.syncRemindersUnlocked).toHaveBeenCalledWith(expect.anything(), { now: NOON, todayLogged: false }, PIECE);
  });

  it('never throws when the settings cannot be read, and schedules nothing', async () => {
    const { schedule, queries, source } = load();
    queries.getSettings.mockRejectedValue(new Error('database is locked'));

    await expect(schedule.rescheduleReminders(DB)).resolves.toBeUndefined();

    expect(source.syncRemindersUnlocked).not.toHaveBeenCalled();
  });
});

describe('behind a restore (item 46b)', () => {
  it('rescheduling waits its turn before reading', async () => {
    const { schedule, queries } = load();
    const { serializeWrite } = jest.requireActual<typeof import('@/db/write-queue')>('@/db/write-queue');
    let release = () => {};
    void serializeWrite(() => new Promise<void>((resolve) => (release = resolve)));

    const done = schedule.rescheduleReminders(DB);
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(queries.getSettings).not.toHaveBeenCalled();
    release();
    await done;
    expect(queries.getSettings).toHaveBeenCalled();
  });
});

describe('reconcileRemindersFromDatabase', () => {
  it('hands the saved times and today to the reconciler, and returns what it says', async () => {
    const { schedule, source } = load();
    source.reconcileRemindersUnlocked.mockResolvedValue('blocked');

    expect(await schedule.reconcileRemindersFromDatabase(DB)).toBe('blocked');

    expect(source.reconcileRemindersUnlocked).toHaveBeenCalledWith(
      { dailyMin: 20 * 60, weeklyMin: 9 * 60 },
      { now: NOON, todayLogged: false },
      PIECE
    );
  });

  it('reads today as logged when there is an entry', async () => {
    const { schedule, queries, source } = load();
    queries.getDailyEntry.mockResolvedValue({ date: '2026-10-22', weight: null, calories: 2400 });

    await schedule.reconcileRemindersFromDatabase(DB);

    expect(source.reconcileRemindersUnlocked).toHaveBeenCalledWith(expect.anything(), { now: NOON, todayLogged: true }, PIECE);
  });

  it('says ok, and touches nothing, when the settings cannot be read', async () => {
    const { schedule, queries, source } = load();
    queries.getSettings.mockRejectedValue(new Error('database is locked'));

    expect(await schedule.reconcileRemindersFromDatabase(DB)).toBe('ok');

    expect(source.reconcileRemindersUnlocked).not.toHaveBeenCalled();
  });
});
