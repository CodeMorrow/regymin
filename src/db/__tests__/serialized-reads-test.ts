import type { DatabaseSync } from 'node:sqlite';

import { renderHook, waitFor } from '@testing-library/react-native';
import type { SQLiteDatabase } from 'expo-sqlite';

import { getSettings, replaceAllData, serializeWrite, updateSettings, upsertDailyEntry } from '@/db/queries';
import { migrateDbIfNeeded } from '@/db/schema';
import { useDashboardData } from '@/hooks/use-dashboard-data';
import { buildBackup } from '@/lib/cloud-backup';
import { summarizeDevice } from '@/lib/cloud-sync';
import { toDateKey } from '@/lib/calculations';
import { serializeRead } from '@/db/write-queue';
import { reconcileRemindersFromDatabase, rescheduleReminders } from '@/lib/reminder-schedule';
import { reconcileRemindersUnlocked } from '@/lib/reminder-source';

import { makeEntry } from '../../lib/__tests__/fixtures';
import { createTestDb } from './test-db';

let mockDb: SQLiteDatabase & { __raw: DatabaseSync };

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void) => jest.requireActual('react').useEffect(effect, [effect]),
}));
jest.mock('@/lib/reminder-source', () => ({
  runReminderWork: (work: (piece: object) => unknown) => work({}),
  reconcileRemindersUnlocked: jest.fn(async () => 'ok'),
  syncRemindersUnlocked: jest.fn(),
}));

const today = toDateKey(new Date());

let unstick = () => {};
// A failed test must not leave the shared queue held for the next one.
afterEach(() => unstick());

/** A restore stopped after it has deleted everything and before it has put anything back. */
async function pausedRestore() {
  mockDb = createTestDb();
  await migrateDbIfNeeded(mockDb);
  await upsertDailyEntry(mockDb, makeEntry(today, { weight: 230 }));
  await updateSettings(mockDb, { ...(await getSettings(mockDb)), dailyReminderMin: 480 });

  const payload = buildBackup({
    dailyEntries: [makeEntry(today, { weight: 220 })],
    liftEntries: [],
    settings: {
      startWeight: 230,
      goalWeight: 195,
      heightInches: 74,
      age: 37,
      deficitTarget: 500,
      trainingDays: [1],
      runDays: [],
      equipment: [],
      variations: {},
      dailyReminderMin: 600,
      weeklyReminderMin: null,
      waterGoalOz: null,
      waterReminders: false,
      healthSyncEnabled: false,
      trainingTime: null,
      trainingPlace: null,
    },
    appVersion: '1',
    createdAt: '',
  });

  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let paused!: () => void;
  const reached = new Promise<void>((resolve) => (paused = resolve));
  const run = mockDb.runAsync.bind(mockDb) as (...args: unknown[]) => Promise<unknown>;
  let first = true;
  mockDb.runAsync = (async (...args: unknown[]) => {
    if (first) {
      first = false;
      paused();
      await held;
    }
    return run(...args);
  }) as typeof mockDb.runAsync;

  unstick = release;
  const done = serializeWrite(() => replaceAllData(mockDb, payload));
  await reached;
  return { release, done };
}

/** Long enough for an unqueued read to have run to the end. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('reads during a restore (item 46b)', () => {
  it('the dashboard never shows the half-replaced rows', async () => {
    const restore = await pausedRestore();
    const { result } = await renderHook(() => useDashboardData());
    await settle();
    expect(result.current.entries).toEqual([]);
    expect(result.current.settings).toBeNull();
    restore.release();
    await restore.done;
    await waitFor(() => expect(result.current.entries.map((e) => e.weight)).toEqual([220]));
  });

  it('the reminder check waits and reads the restored times', async () => {
    const restore = await pausedRestore();
    const checked = reconcileRemindersFromDatabase(mockDb);
    await settle();
    expect(reconcileRemindersUnlocked).not.toHaveBeenCalled();
    restore.release();
    await checked;
    expect(reconcileRemindersUnlocked).toHaveBeenCalledWith(
      expect.objectContaining({ dailyMin: 600 }),
      expect.anything(),
      expect.anything()
    );
  });

  it('the device summary never counts the emptied tables', async () => {
    const restore = await pausedRestore();
    const summary = summarizeDevice(mockDb);
    await settle();
    restore.release();
    expect((await summary).days).toBe(1);
  });
});

/** The other half: a restore asked for while a load is running waits for every read in it. */
describe('a restore behind a load (item 46b)', () => {
  beforeEach(async () => {
    mockDb = createTestDb();
    await migrateDbIfNeeded(mockDb);
    // A weigh-in makes the dashboard take its second round of reads.
    await upsertDailyEntry(mockDb, makeEntry(today, { weight: 230 }));
  });

  function recordReads() {
    const log: string[] = [];
    for (const name of ['getFirstAsync', 'getAllAsync'] as const) {
      const real = (mockDb[name] as (...args: unknown[]) => Promise<unknown>).bind(mockDb);
      // Slow, as a real read is: one issued after the first answers must not slip in ahead of the restore.
      const slow = async (...args: unknown[]) => {
        await new Promise((resolve) => setTimeout(resolve, 2));
        log.push('read');
        return real(...args);
      };
      Object.assign(mockDb, { [name]: slow });
    }
    return log;
  }

  const restoreAfter = (log: string[]) => serializeWrite(async () => void log.push('restore'));

  it('does not start while a queued read is open', async () => {
    let release = () => {};
    const log: string[] = [];
    const read = serializeRead(() => new Promise<void>((resolve) => (release = resolve)));
    const restore = restoreAfter(log);
    await settle();
    expect(log).toEqual([]);
    release();
    await Promise.all([read, restore]);
    expect(log).toEqual(['restore']);
  });

  it.each([
    ['the dashboard load', async () => void (await renderHook(() => useDashboardData()))],
    ['the reminder check', async () => void reconcileRemindersFromDatabase(mockDb)],
    ['a reschedule', async () => void rescheduleReminders(mockDb)],
  ])('lands after every read of %s', async (_name, start) => {
    const log = recordReads();
    await start();
    await restoreAfter(log);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(log.length).toBeGreaterThan(1);
    expect(log.at(-1)).toBe('restore');
  });
});
