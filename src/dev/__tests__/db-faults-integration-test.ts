import type { DatabaseSync } from 'node:sqlite';

import type { SQLiteDatabase } from 'expo-sqlite';

import { createTestDb } from '@/db/__tests__/test-db';
import * as queries from '@/db/queries';
import { migrateDbIfNeeded } from '@/db/schema';
import { installDbFaults } from '@/dev/db-faults';
import { clearFaults, setFault } from '@/dev/faults';
import { buildBackup } from '@/lib/cloud-backup';

import { makeEntry } from '../../lib/__tests__/fixtures';

/**
 * The faults, through the app's real queries.
 *
 * The patch is only worth anything if the queries the screens call actually go through the
 * methods it patches. This runs every one of them, against a real migrated database, with
 * each kind of fault armed -- and checks that a failed write left the data exactly as it was,
 * which is what "throws before it does any work" has to mean in practice.
 *
 * It also fails if a query is added and not listed here, so a new query cannot quietly be
 * outside the reach of the fault menu.
 */

type TestDb = SQLiteDatabase & { __raw: DatabaseSync };

const D = '2026-08-10';

const SETTINGS = {
  startWeight: 230,
  goalWeight: 195,
  heightInches: 74,
  age: 37,
  deficitTarget: 500,
  trainingDays: [1, 3, 5],
  runDays: [],
  equipment: [],
  variations: {},
  dailyReminderMin: null,
  weeklyReminderMin: null,
  waterGoalOz: null,
  waterReminders: false,
  trainingTime: null,
  trainingPlace: null,
  healthSyncEnabled: false,
};

const LIFT = {
  date: D,
  dayType: 'Full Body' as const,
  exerciseName: 'Barbell Deadlift',
  weight: 225,
  loadLabel: null,
  reps: '8,8,7',
  variation: 'A' as const,
  assisted: false,
  rir: null,
};

const READS: Record<string, (db: SQLiteDatabase) => Promise<unknown>> = {
  getDailyEntry: (db) => queries.getDailyEntry(db, D),
  getFirstEntryDate: (db) => queries.getFirstEntryDate(db),
  getLastWeighInDate: (db) => queries.getLastWeighInDate(db, D),
  getLastWeightBefore: (db) => queries.getLastWeightBefore(db, D),
  listDailyEntries: (db) => queries.listDailyEntries(db),
  listDailyEntriesInRange: (db) => queries.listDailyEntriesInRange(db, D, D),
  getSettings: (db) => queries.getSettings(db),
  listLiftEntriesForExercise: (db) => queries.listLiftEntriesForExercise(db, 'Barbell Deadlift'),
  listLiftEntriesForDate: (db) => queries.listLiftEntriesForDate(db, D, 'Full Body'),
  listLiftSets: (db) => queries.listLiftSets(db),
  listAllLiftEntries: (db) => queries.listAllLiftEntries(db),
  listLiftDatesInRange: (db) => queries.listLiftDatesInRange(db, D, D),
  listAllLiftDates: (db) => queries.listAllLiftDates(db),
  listLiftDays: (db) => queries.listLiftDays(db),
  getPreviousLiftEntry: (db) => queries.getPreviousLiftEntry(db, 'Barbell Deadlift', '2026-08-11'),
};

const WRITES: Record<string, (db: SQLiteDatabase) => Promise<unknown>> = {
  upsertDailyEntry: (db) => queries.upsertDailyEntry(db, { date: '2026-08-11', weight: 1 }),
  deleteDailyEntry: (db) => queries.deleteDailyEntry(db, D),
  updateSettings: (db) => queries.updateSettings(db, { ...SETTINGS, goalWeight: 1 }),
  setFinisher: (db) => queries.setFinisher(db, D, 'Ember'),
  setReminderTimes: (db) => queries.setReminderTimes(db, { dailyMin: 600, weeklyMin: 600 }),
  setHealthSyncEnabled: (db) => queries.setHealthSyncEnabled(db, true),
  setWaterSettings: (db) => queries.setWaterSettings(db, { goalOz: 90, reminders: true }),
  upsertLiftEntry: (db) => queries.upsertLiftEntry(db, { ...LIFT, exerciseName: 'Other', weight: 1 }),
  deleteLiftEntry: (db) => queries.deleteLiftEntry(db, D, 'Barbell Deadlift', LIFT.dayType),
  replaceAllData: (db) =>
    queries.replaceAllData(
      db,
      buildBackup({
        dailyEntries: [],
        liftEntries: [],
        settings: SETTINGS,
        appVersion: '1.0.0',
        createdAt: '2026-08-12T18:00:00.000Z',
      })
    ),
  resetAllData: (db) => queries.resetAllData(db),
  addToSavedWater: (db) => queries.addToSavedWater(db, D, 1),
};

/** Exported functions that are not database queries and so are not failed by a fault. */
const NOT_QUERIES = new Set(['serializeWrite']);

let db: TestDb;
let uninstall: () => void;

/** Everything a write could change, as plain data, to compare before and after. */
function snapshot(): unknown {
  const raw = db.__raw;
  return {
    daily: raw.prepare('SELECT * FROM daily_entries ORDER BY date').all(),
    lifts: raw.prepare('SELECT * FROM lift_entries ORDER BY id').all(),
    settings: raw.prepare('SELECT * FROM settings').all(),
  };
}

beforeEach(async () => {
  clearFaults();
  db = createTestDb();
  await migrateDbIfNeeded(db);
  await queries.upsertDailyEntry(db, { ...makeEntry(D, { weight: 229.2, water: 40, notes: 'felt strong' }) });
  await queries.upsertLiftEntry(db, LIFT);
  // The patch goes on after the data is in, which is also how the app does it: the database
  // is opened and migrated, then faults are armed from a screen.
  uninstall = installDbFaults({ prototype: db });
});

afterEach(() => {
  uninstall();
  clearFaults();
});

describe('every query is classified', () => {
  it('lists every exported query as a read or a write, so none can be missed', () => {
    const listed = new Set([...Object.keys(READS), ...Object.keys(WRITES), ...NOT_QUERIES]);
    const exported = Object.entries(queries)
      .filter(([, value]) => typeof value === 'function')
      .map(([name]) => name);

    expect(exported.filter((name) => !listed.has(name))).toEqual([]);
    expect([...listed].filter((name) => !exported.includes(name))).toEqual([]);
  });
});

describe('with no fault armed', () => {
  it.each(Object.keys(READS))('%s works as normal', async (name) => {
    await expect(READS[name](db)).resolves.not.toThrow();
  });

  it.each(Object.keys(WRITES))('%s works as normal', async (name) => {
    await expect(WRITES[name](db)).resolves.not.toThrow();
  });
});

describe('a read fault', () => {
  beforeEach(() => setFault('db-read', 'on'));

  it.each(Object.keys(READS))('fails %s', async (name) => {
    await expect(READS[name](db)).rejects.toThrow('Injected fault: database read');
  });

  it.each(Object.keys(WRITES).filter((n) => n !== 'replaceAllData' && n !== 'resetAllData'))(
    'does not stop %s, which only writes',
    async (name) => {
      await expect(WRITES[name](db)).resolves.not.toThrow();
    }
  );
});

describe('a write fault', () => {
  beforeEach(() => setFault('db-write', 'on'));

  it.each(Object.keys(WRITES))('fails %s', async (name) => {
    await expect(WRITES[name](db)).rejects.toThrow('Injected fault: database write');
  });

  it.each(Object.keys(WRITES))('leaves the data exactly as it was after %s fails', async (name) => {
    const before = snapshot();

    await WRITES[name](db).catch(() => {});

    expect(snapshot()).toEqual(before);
  });

  it.each(Object.keys(READS))('does not stop %s, which only reads', async (name) => {
    await expect(READS[name](db)).resolves.not.toThrow();
  });

  it('fails a restore before it deletes anything, so a failed restore costs nothing', async () => {
    // The dangerous window in a restore is between the deletes and the last insert. A fault
    // that fails the transaction before it opens never enters that window.
    const before = snapshot();

    await expect(WRITES.replaceAllData(db)).rejects.toThrow();

    expect(snapshot()).toEqual(before);
    expect((before as { daily: unknown[] }).daily).toHaveLength(1);
  });

  it('can be put away, after which the same write succeeds', async () => {
    await expect(WRITES.setHealthSyncEnabled(db)).rejects.toThrow();

    setFault('db-write', 'off');

    await expect(WRITES.setHealthSyncEnabled(db)).resolves.not.toThrow();
  });
});

describe('a one-shot fault', () => {
  it('fails the next write and then lets the retry through, like a Save that works the second time', async () => {
    setFault('db-write', 'once');

    await expect(WRITES.upsertDailyEntry(db)).rejects.toThrow();
    await expect(WRITES.upsertDailyEntry(db)).resolves.not.toThrow();
  });

  it('is used up by the first read, whichever it is', async () => {
    setFault('db-read', 'once');

    await expect(READS.getSettings(db)).rejects.toThrow();
    await expect(READS.getSettings(db)).resolves.not.toThrow();
  });
});
