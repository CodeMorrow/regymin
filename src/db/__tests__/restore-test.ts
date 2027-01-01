import type { DatabaseSync } from 'node:sqlite';

import type { SQLiteDatabase } from 'expo-sqlite';

import {
  getDailyEntry,
  getSettings,
  listAllLiftEntries,
  listDailyEntries,
  replaceAllData,
  resetAllData,
  setFinisher,
  upsertDailyEntry,
  upsertLiftEntry,
  updateSettings,
} from '@/db/queries';
import { getDataGeneration } from '@/db/data-generation';
import { migrateDbIfNeeded } from '@/db/schema';
import { buildBackup } from '@/lib/cloud-backup';
import type { BackupPayload } from '@/lib/cloud-backup';

import { makeEntry } from '../../lib/__tests__/fixtures';
import { createTestDb } from './test-db';

type TestDb = SQLiteDatabase & { __raw: DatabaseSync };

async function freshDb(): Promise<TestDb> {
  const db = createTestDb();
  await migrateDbIfNeeded(db);
  return db;
}

function payload(over: Partial<Parameters<typeof buildBackup>[0]> = {}): BackupPayload {
  return buildBackup({
    dailyEntries: [makeEntry('2026-08-10', { weight: 229.2, notes: 'felt strong' })],
    liftEntries: [
      {
        id: 7,
        date: '2026-08-10',
        dayType: 'Full Body',
        exerciseName: 'Barbell Deadlift',
        weight: 225,
        loadLabel: null,
        reps: '8,8,7',
        variation: null,
        assisted: false,
        rir: null,
      },
    ],
    settings: {
      startWeight: 230,
      goalWeight: 195,
      heightInches: 74,
      age: 37,
      deficitTarget: 500,
      trainingDays: [2, 4, 6],
      runDays: [],
      equipment: [],
      variations: {},
      dailyReminderMin: null,
      weeklyReminderMin: null,
      waterGoalOz: null,
      waterReminders: false,
      trainingTime: null,
      trainingPlace: null,
      healthSyncEnabled: true,
    },
    appVersion: '1.0.0',
    createdAt: '2026-08-12T18:00:00.000Z',
    ...over,
  });
}

describe('replaceAllData', () => {
  it('writes every row from the backup', async () => {
    const db = await freshDb();
    await replaceAllData(db, payload());

    const entries = await listDailyEntries(db);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ date: '2026-08-10', weight: 229.2, notes: 'felt strong' });

    const lifts = await listAllLiftEntries(db);
    expect(lifts[0]).toMatchObject({ exerciseName: 'Barbell Deadlift', weight: 225, reps: '8,8,7' });
  });

  it('restores settings, including the training days', async () => {
    const db = await freshDb();
    await replaceAllData(db, payload());
    expect(await getSettings(db)).toMatchObject({
      goalWeight: 195,
      age: 37,
      trainingDays: [2, 4, 6],
      runDays: [],
      equipment: [],
      variations: {},
      dailyReminderMin: null,
      weeklyReminderMin: null,
      waterGoalOz: null,
      waterReminders: false,
      trainingTime: null,
      trainingPlace: null,
      healthSyncEnabled: true,
    });
  });

  it('replaces what is already there rather than merging into it', async () => {
    // "Restore" means the device ends up matching the backup. A merge would leave rows
    // the backup does not contain, and you could never get back to a known state.
    const db = await freshDb();
    await upsertDailyEntry(db, makeEntry('2026-01-01', { weight: 999 }));
    await upsertLiftEntry(db, {
      date: '2026-01-01',
      dayType: 'Push/Pull',
      exerciseName: 'Bench Press',
      weight: 135,
      loadLabel: null,
      reps: '5',
      variation: null,
      assisted: false,
      rir: null,
    });

    await replaceAllData(db, payload());

    expect((await listDailyEntries(db)).map((e) => e.date)).toEqual(['2026-08-10']);
    expect((await listAllLiftEntries(db)).map((l) => l.exerciseName)).toEqual(['Barbell Deadlift']);
  });

  it('gives the restored lifts fresh local ids', async () => {
    // The backup carries no ids by design. Whatever rowids this database assigns are
    // correct here; nothing outside this device ever refers to them.
    const db = await freshDb();
    await replaceAllData(db, payload());
    expect((await listAllLiftEntries(db))[0].id).toBeGreaterThan(0);
  });

  it('restores an empty backup as an empty database', async () => {
    const db = await freshDb();
    await upsertDailyEntry(db, makeEntry('2026-01-01'));
    await replaceAllData(db, payload({ dailyEntries: [], liftEntries: [] }));
    expect(await listDailyEntries(db)).toEqual([]);
  });

  it('leaves the database untouched when a row fails partway through', async () => {
    // The dangerous window is after the DELETE and before the last INSERT: a failure
    // there without a transaction leaves you with neither your data nor the backup's.
    const db = await freshDb();
    await upsertDailyEntry(db, makeEntry('2026-01-01', { weight: 210 }));
    await updateSettings(db, {
      startWeight: 210,
      goalWeight: 200,
      heightInches: 74,
      age: 37,
      deficitTarget: 400,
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
    });

    const broken = payload();
    // A value SQLite cannot bind, standing in for anything that can fail mid-restore.
    (broken.dailyEntries[0] as unknown as { notes: unknown }).notes = { nope: true };

    await expect(replaceAllData(db, broken)).rejects.toThrow();

    const entries = await listDailyEntries(db);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ date: '2026-01-01', weight: 210 });
    expect(await getSettings(db)).toMatchObject({ goalWeight: 200, trainingDays: [1, 3, 5] });
  });

  it('restores a backup with more rows than one statement can carry', async () => {
    // A year of daily logging is a real restore size; it must not hit a parameter or
    // statement limit on the way in.
    const db = await freshDb();
    const many = Array.from({ length: 400 }, (_, i) =>
      makeEntry(new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10), { weight: 200 + i / 10 })
    );
    await replaceAllData(db, payload({ dailyEntries: many, liftEntries: [] }));
    expect(await listDailyEntries(db)).toHaveLength(400);
  });
});

describe('telling screens the whole database changed', () => {
  // Lifting holds its sets in a form and does not reload on focus, so it needs to hear that
  // every row was replaced, or its Save writes the old form over the restore (item 35).
  it('counts a restore', async () => {
    const db = await freshDb();
    const before = getDataGeneration();
    await replaceAllData(db, payload());
    expect(getDataGeneration()).toBe(before + 1);
  });

  it('counts a Reset', async () => {
    const db = await freshDb();
    const before = getDataGeneration();
    await resetAllData(db);
    expect(getDataGeneration()).toBe(before + 1);
  });

  it('does not count a restore that rolled back, since nothing changed', async () => {
    const db = await freshDb();
    const broken = payload();
    (broken.dailyEntries[0] as unknown as { notes: unknown }).notes = { nope: true };
    const before = getDataGeneration();
    await expect(replaceAllData(db, broken)).rejects.toThrow();
    expect(getDataGeneration()).toBe(before);
  });
});

describe('setFinisher', () => {
  it('records the circuit on a day that already exists, touching nothing else', async () => {
    const db = await freshDb();
    await upsertDailyEntry(db, makeEntry('2026-08-10', { weight: 229.2, calories: 2380 }));
    await setFinisher(db, '2026-08-10', 'Afterburner');
    // The wheel lands from the Lifting screen, which owns none of these. Writing a whole
    // daily entry from there would null out everything the Log screen had saved.
    expect(await getDailyEntry(db, '2026-08-10')).toMatchObject({
      finisher: 'Afterburner',
      weight: 229.2,
      calories: 2380,
    });
  });

  it('creates the day when nothing has been logged yet', async () => {
    // Spinning before filling in the Log screen is an ordinary order to do things in.
    const db = await freshDb();
    await setFinisher(db, '2026-08-11', 'Ember');
    expect((await getDailyEntry(db, '2026-08-11'))!.finisher).toBe('Ember');
  });

  it('replaces a previous spin rather than accumulating', async () => {
    const db = await freshDb();
    await setFinisher(db, '2026-08-10', 'Ember');
    await setFinisher(db, '2026-08-10', 'Overflow');
    expect((await getDailyEntry(db, '2026-08-10'))!.finisher).toBe('Overflow');
  });
});
