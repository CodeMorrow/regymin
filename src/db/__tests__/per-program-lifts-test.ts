import {
  getPreviousLiftEntry,
  getSettings,
  listAllLiftEntries,
  listLiftEntriesForDate,
  listLiftEntriesForExercise,
  replaceAllData,
  upsertLiftEntry,
} from '@/db/queries';
import { DATABASE_VERSION, MIGRATIONS, migrateDbIfNeeded, type DayType, type LiftEntry } from '@/db/schema';
import { buildBackup, encodeBackup, parseBackup } from '@/lib/cloud-backup';

import { createTestDb, userVersion } from './test-db';

// Item 30a: an exercise two programs share has a row under each, not one that moves between them.

function lift(date: string, dayType: DayType, weight: number): Omit<LiftEntry, 'id'> {
  return {
    date, dayType, exerciseName: 'Barbell Deadlift', weight,
    loadLabel: null, reps: '5,5,5', variation: 'A', assisted: false, rir: null,
  };
}

async function freshDb() {
  const db = createTestDb();
  await migrateDbIfNeeded(db);
  return db;
}

const stored = async (db: Awaited<ReturnType<typeof freshDb>>) =>
  (await listAllLiftEntries(db)).map((e) => [e.date, e.dayType, e.weight]).sort();

describe('one row per date, program and exercise', () => {
  it('keeps the first program’s numbers when a second program logs the same exercise', async () => {
    const db = await freshDb();
    await upsertLiftEntry(db, lift('2026-08-10', 'Full Body', 225));
    await upsertLiftEntry(db, lift('2026-08-10', 'Lower Body', 135));

    expect(await stored(db)).toEqual([
      ['2026-08-10', 'Full Body', 225],
      ['2026-08-10', 'Lower Body', 135],
    ]);
  });

  it('reads a session back in the order it was first logged', async () => {
    const db = await freshDb();
    const named = (exerciseName: string, weight: number) => ({ ...lift('2026-08-10', 'Full Body', weight), exerciseName });
    await upsertLiftEntry(db, named('Goblet Squat', 55));
    await upsertLiftEntry(db, named('Barbell Deadlift', 225));
    // Third, so that neither name order nor weight order matches by chance.
    await upsertLiftEntry(db, named('Hip Thrust', 20));
    // A correction keeps its place.
    await upsertLiftEntry(db, named('Goblet Squat', 60));

    const session = await listLiftEntriesForDate(db, '2026-08-10', 'Full Body');
    expect(session.map((e) => e.exerciseName)).toEqual(['Goblet Squat', 'Barbell Deadlift', 'Hip Thrust']);
  });

  it('still updates in place under the same program', async () => {
    const db = await freshDb();
    await upsertLiftEntry(db, lift('2026-08-10', 'Full Body', 225));
    await upsertLiftEntry(db, lift('2026-08-10', 'Full Body', 230));

    expect(await stored(db)).toEqual([['2026-08-10', 'Full Body', 230]]);
  });

  it('upgrades a v14 database keeping every row and id', async () => {
    const db = createTestDb();
    for (const migrate of MIGRATIONS.slice(0, 14)) await migrate(db);
    db.__raw.exec(`PRAGMA user_version = 14;
      INSERT INTO lift_entries (id, date, day_type, exercise_name, weight, load_label, reps, variation, assisted, rir)
      VALUES (7, '2026-08-10', 'Full Body', 'Pull-ups', 12.5, 'green', '8,7', 'B', 1, 2);`);
    const before = await listAllLiftEntries(db);

    await migrateDbIfNeeded(db);

    expect(userVersion(db)).toBe(DATABASE_VERSION);
    expect(await listAllLiftEntries(db)).toEqual(before);
    await upsertLiftEntry(db, { ...lift('2026-08-10', 'Upper Body', 0), exerciseName: 'Pull-ups' });
    expect(await listAllLiftEntries(db)).toHaveLength(2);
  });

  it('restores both rows from a backup', async () => {
    const db = await freshDb();
    await upsertLiftEntry(db, lift('2026-08-10', 'Full Body', 225));
    await upsertLiftEntry(db, lift('2026-08-10', 'Lower Body', 135));
    const { id: _id, ...settings } = await getSettings(db);
    const parsed = parseBackup(JSON.parse(encodeBackup(buildBackup({
      dailyEntries: [], liftEntries: await listAllLiftEntries(db), settings, appVersion: '', createdAt: '',
    }))));
    if (!parsed.ok) throw new Error(parsed.reason);

    const target = await freshDb();
    await replaceAllData(target, parsed.payload);

    expect(await stored(target)).toEqual(await stored(db));
  });

  describe('the last session', () => {
    it('is this program’s row when the last date has two', async () => {
      const db = await freshDb();
      await upsertLiftEntry(db, lift('2026-08-10', 'Full Body', 225));
      await upsertLiftEntry(db, lift('2026-08-10', 'Lower Body', 135));

      expect((await getPreviousLiftEntry(db, 'Barbell Deadlift', '2026-08-12', 'Full Body'))?.weight).toBe(225);
      expect((await getPreviousLiftEntry(db, 'Barbell Deadlift', '2026-08-12', 'Lower Body'))?.weight).toBe(135);
    });

    it('is the newest row of that date when this program has none', async () => {
      const db = await freshDb();
      await upsertLiftEntry(db, lift('2026-08-10', 'Full Body', 225));
      await upsertLiftEntry(db, lift('2026-08-10', 'Lower Body', 135));

      expect((await getPreviousLiftEntry(db, 'Barbell Deadlift', '2026-08-12', 'Upper Body'))?.weight).toBe(135);
    });

    it('is the newest whatever the programs are called', async () => {
      const db = await freshDb();
      await upsertLiftEntry(db, lift('2026-08-10', 'Lower Body', 135));
      await upsertLiftEntry(db, lift('2026-08-10', 'Full Body', 225));

      expect((await getPreviousLiftEntry(db, 'Barbell Deadlift', '2026-08-12', 'Upper Body'))?.weight).toBe(225);
    });

    it('never prefers an older date for being this program', async () => {
      const db = await freshDb();
      await upsertLiftEntry(db, lift('2026-08-08', 'Full Body', 225));
      await upsertLiftEntry(db, lift('2026-08-10', 'Lower Body', 135));

      expect((await getPreviousLiftEntry(db, 'Barbell Deadlift', '2026-08-12', 'Full Body'))?.weight).toBe(135);
    });
  });

  it('lists a date’s rows newest first', async () => {
    const db = await freshDb();
    await upsertLiftEntry(db, lift('2026-08-10', 'Full Body', 225));
    await upsertLiftEntry(db, lift('2026-08-10', 'Lower Body', 135));

    expect((await listLiftEntriesForExercise(db, 'Barbell Deadlift')).map((e) => e.weight)).toEqual([135, 225]);
  });

  it('lists a date’s rows newest first whatever the programs are called', async () => {
    const db = await freshDb();
    await upsertLiftEntry(db, lift('2026-08-10', 'Lower Body', 135));
    await upsertLiftEntry(db, lift('2026-08-10', 'Full Body', 225));

    expect((await listLiftEntriesForExercise(db, 'Barbell Deadlift')).map((e) => e.weight)).toEqual([225, 135]);
  });
});
