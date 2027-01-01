import {
  deleteDailyEntry,
  deleteLiftEntry,
  getDailyEntry,
  getPreviousLiftEntry,
  listAllLiftDates,
  listAllLiftEntries,
  listLiftDatesInRange,
  listLiftDays,
  setHealthSyncEnabled,
  getSettings,
  listDailyEntries,
  listLiftEntriesForDate,
  resetAllData,
  setFinisher,
  setReminderTimes,
  updateSettings,
  upsertDailyEntry,
  upsertLiftEntry,
  setWaterSettings,
} from '@/db/queries';
import { DATABASE_VERSION, MIGRATIONS, initDatabase, migrateDbIfNeeded } from '@/db/schema';
import { saveUpgradeCopy } from '@/lib/upgrade-copy';
import { variationFor } from '@/constants/exercises';
import { DELOAD_EVERY_WEEKS, HARD_WEEK_MIN_LIFT_DAYS, deloadStatus } from '@/lib/deload';
import { workoutCompletion } from '@/lib/calculations';

import { makeEntry } from '../../lib/__tests__/fixtures';

import type { SQLiteDatabase } from 'expo-sqlite';

import { columnsOf, createTestDb, seedV1Schema, seedV2Schema, seedV3Schema, seedV4Schema, seedV5Schema, seedV6Schema, seedV7Schema, seedV8Schema, seedV9Schema, seedV10Schema, seedV11Schema, seedV12Schema, seedV13Schema, userVersion } from './test-db';

const CURRENT_VERSION = 17;

jest.mock('@/lib/upgrade-copy', () => ({ saveUpgradeCopy: jest.fn(async () => {}) }));

/**
 * The head schema as a database must have it: every column's type, whether it may be null, its
 * default, and whether it is the key. Names alone are not enough -- a changed default or a lost
 * NOT NULL in a step is invisible to a check of names, and in a migration it is silent damage to
 * every install that runs it. Sorted by name, because an upgraded database adds columns in the
 * order the steps ran and a fresh one in the order they were written, and neither matters.
 */
const HEAD_SCHEMA: Record<string, [name: string, type: string, notNull: number, defaultValue: string | null, primaryKey: number][]> = {
  daily_entries: [
    ['calories', 'INTEGER', 0, null, 0],
    ['date', 'TEXT', 0, null, 1],
    ['energy_rating', 'INTEGER', 0, null, 0],
    ['finisher', 'TEXT', 0, null, 0],
    ['life_happened', 'INTEGER', 1, '0', 0],
    ['notes', 'TEXT', 0, null, 0],
    ['protein', 'INTEGER', 0, null, 0],
    ['run_distance_mi', 'REAL', 0, null, 0],
    ['run_duration_sec', 'INTEGER', 0, null, 0],
    ['run_effort', 'TEXT', 0, null, 0],
    ['sleep_hours', 'REAL', 0, null, 0],
    ['sleep_quality', 'INTEGER', 0, null, 0],
    ['steps', 'INTEGER', 0, null, 0],
    ['waist_inches', 'REAL', 0, null, 0],
    ['water', 'REAL', 0, null, 0],
    ['weight', 'REAL', 0, null, 0],
    ['workout_type', 'TEXT', 0, null, 0],
  ],
  lift_entries: [
    ['assisted', 'INTEGER', 1, '0', 0],
    ['date', 'TEXT', 1, null, 0],
    ['day_type', 'TEXT', 1, null, 0],
    ['exercise_name', 'TEXT', 1, null, 0],
    ['id', 'INTEGER', 0, null, 1],
    ['load_label', 'TEXT', 0, null, 0],
    ['reps', 'TEXT', 0, null, 0],
    ['rir', 'INTEGER', 0, null, 0],
    ['variation', 'TEXT', 0, null, 0],
    ['weight', 'REAL', 0, null, 0],
  ],
  settings: [
    ['age', 'INTEGER', 0, null, 0],
    ['daily_reminder_min', 'INTEGER', 0, null, 0],
    ['deficit_target', 'INTEGER', 0, null, 0],
    ['equipment', 'TEXT', 1, "'barbell,dumbbells,bench,bands,med ball,pull-up bar'", 0],
    ['goal_weight', 'REAL', 0, null, 0],
    ['health_sync_enabled', 'INTEGER', 1, '0', 0],
    ['height_inches', 'REAL', 0, null, 0],
    ['id', 'INTEGER', 0, null, 1],
    ['run_days', 'TEXT', 1, "''", 0],
    ['start_weight', 'REAL', 0, null, 0],
    ['training_days', 'TEXT', 1, "'1,3,5'", 0],
    ['training_place', 'TEXT', 0, null, 0],
    ['training_time', 'TEXT', 0, null, 0],
    ['variations', 'TEXT', 1, "''", 0],
    ['water_goal_oz', 'REAL', 0, null, 0],
    ['water_reminders', 'INTEGER', 1, '0', 0],
    ['weekly_reminder_min', 'INTEGER', 0, null, 0],
  ],
};

/** What `HEAD_SCHEMA` describes, read back from a database. */
function definitionsOf(db: ReturnType<typeof createTestDb>) {
  return Object.fromEntries(
    Object.keys(HEAD_SCHEMA).map((table) => [
      table,
      (db.__raw.prepare(`PRAGMA table_info(${table})`).all() as {
        name: string;
        type: string;
        notnull: number;
        dflt_value: string | null;
        pk: number;
      }[])
        .map((c) => [c.name, c.type, c.notnull, c.dflt_value, c.pk])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ])
  );
}

describe('migrateDbIfNeeded — a crash part way through', () => {
  // The app opens its database before anything else, and a migration that fails on launch fails on
  // every launch after it. The failure to rule out is a step that is part applied: a column added,
  // the version not yet moved, so the next launch adds the column again and is refused for it --
  // and the only way out is a reinstall, which takes the local data with it. So: crash at every
  // statement the upgrade runs, in turn, and require that the next launch comes up cleanly on the
  // same schema a fresh install has.
  type TestDb = ReturnType<typeof createTestDb>;

  /** A view of `db` that dies, as a killed process would, just before its Nth statement runs.
   *  Multi-statement strings are run one statement at a time, so the death can land between the
   *  statements of a single step. `count` is what it got through when it was not told to die. */
  function dyingAt(db: TestDb, n: number | null) {
    const state = { count: 0 };
    const tick = () => {
      state.count += 1;
      if (n !== null && state.count === n) throw new Error('simulated crash');
    };
    const view = {
      execAsync: async (sql: string) => {
        for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
          tick();
          db.__raw.exec(statement);
        }
      },
      getFirstAsync: (...args: Parameters<TestDb['getFirstAsync']>) => db.getFirstAsync(...args),
      getAllAsync: (...args: Parameters<TestDb['getAllAsync']>) => db.getAllAsync(...args),
      runAsync: async (...args: Parameters<TestDb['runAsync']>) => {
        tick();
        return db.runAsync(...args);
      },
      withTransactionAsync: (task: () => Promise<void>) => db.withTransactionAsync(task),
    };
    return { db: view as unknown as SQLiteDatabase, state };
  }

  async function statementsRun(seed: (db: TestDb) => void) {
    const db = createTestDb();
    seed(db);
    const { db: counted, state } = dyingAt(db, null);
    await migrateDbIfNeeded(counted);
    return state.count;
  }

  async function crashAtEveryStatement(seed: (db: TestDb) => void, check: (db: TestDb) => Promise<void> | void) {
    const total = await statementsRun(seed);
    expect(total).toBeGreaterThan(1);
    const expected = HEAD_SCHEMA;

    for (let n = 1; n <= total; n++) {
      const db = createTestDb();
      seed(db);
      const { db: dying } = dyingAt(db, n);
      await expect(migrateDbIfNeeded(dying)).rejects.toThrow('simulated crash');

      // The next launch.
      await expect(migrateDbIfNeeded(db)).resolves.toBeUndefined();

      expect({ crashedAt: n, version: userVersion(db) }).toEqual({ crashedAt: n, version: DATABASE_VERSION });
      expect({ crashedAt: n, ...definitionsOf(db) }).toEqual({ crashedAt: n, ...expected });
      await check(db);
    }
  }

  it('comes up cleanly after a crash at any statement of a fresh install', async () => {
    await crashAtEveryStatement(() => {}, () => {});
  });

  it('comes up cleanly after a crash at any statement of an upgrade from v7, keeping the rows', async () => {
    const seed = (db: TestDb) => {
      seedV7Schema(db);
      db.__raw.exec(`
        INSERT INTO daily_entries (date, weight) VALUES ('2026-08-05', 228.4);
        INSERT INTO lift_entries (date, day_type, exercise_name, weight, reps)
        VALUES ('2026-08-05', 'Lower 1', 'DB Romanian Deadlift', 95, '8,8,8');
      `);
    };

    await crashAtEveryStatement(seed, async (db) => {
      // Neither lost nor doubled, and the rename that belongs to the step applied exactly once.
      expect((await getDailyEntry(db, '2026-08-05'))?.weight).toBe(228.4);
      expect(await getPreviousLiftEntry(db, 'RDL (DB)', '2026-08-10')).toMatchObject({ weight: 95, reps: '8,8,8' });
      expect(await getPreviousLiftEntry(db, 'DB Romanian Deadlift', '2026-08-10')).toBeNull();
      expect(db.__raw.prepare('SELECT COUNT(*) AS n FROM lift_entries').get()).toEqual({ n: 1 });
    });
  });

  it('comes up cleanly after a crash at any statement of the latest upgrade, from v13', async () => {
    const seed = (db: TestDb) => seedV13Schema(db);
    await crashAtEveryStatement(seed, () => {});
  });
});

describe('migrateDbIfNeeded — fresh install', () => {
  it('creates every table at the current version', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);

    expect(userVersion(db)).toBe(CURRENT_VERSION);
    expect(columnsOf(db, 'daily_entries')).toContain('energy_rating');
    expect(columnsOf(db, 'daily_entries')).toContain('waist_inches');
    expect(columnsOf(db, 'daily_entries')).toContain('sleep_quality');
    expect(columnsOf(db, 'daily_entries')).toContain('life_happened');
    expect(columnsOf(db, 'settings')).toEqual(
      expect.arrayContaining([
        'start_weight',
        'goal_weight',
        'height_inches',
        'age',
        'deficit_target',
        'health_sync_enabled',
        'training_days',
        'equipment',
        'variations',
        'daily_reminder_min',
        'weekly_reminder_min',
        'training_time',
        'training_place',
      ])
    );
    expect(columnsOf(db, 'lift_entries')).toEqual(
      expect.arrayContaining(['date', 'day_type', 'exercise_name', 'weight', 'load_label', 'reps', 'assisted', 'rir'])
    );
  });

  it('does not carry the superseded target columns into a new install', async () => {
    // A fresh install runs v0 (which still creates them) then falls through to v3's drop.
    // Both paths must converge on the same shape.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    expect(columnsOf(db, 'settings')).not.toContain('calorie_target');
    expect(columnsOf(db, 'settings')).not.toContain('protein_target');
  });

  it('has exactly the schema the app is written against, column by column', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);

    expect(definitionsOf(db)).toEqual(HEAD_SCHEMA);
  });

  it('has a step for every version it moves through', () => {
    // A step added without moving DATABASE_VERSION would never run, and nothing else would say.
    expect(MIGRATIONS).toHaveLength(DATABASE_VERSION);
  });

  it('seeds exactly one settings row', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    const rows = await db.getAllAsync<{ id: number }>('SELECT id FROM settings');
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(1);
  });
});

describe('migrateDbIfNeeded — upgrade from v1', () => {
  it('preserves logged data and leaves new columns null', async () => {
    const db = createTestDb();
    seedV1Schema(db);
    db.__raw.exec(`
      INSERT INTO daily_entries (date, weight, calories, protein, workout_type, notes)
      VALUES ('2026-08-01', 228.4, 2400, 200, 'Upper 1', 'felt strong');
      INSERT INTO lift_entries (date, day_type, exercise_name, weight, reps)
      VALUES ('2026-08-01', 'Upper 1', 'Barbell Bench Press', 185, '8,8,7');
      UPDATE settings SET start_weight = 230, goal_weight = 210, height_inches = 74;
    `);

    await migrateDbIfNeeded(db);

    expect(userVersion(db)).toBe(CURRENT_VERSION);

    const entry = await getDailyEntry(db, '2026-08-01');
    expect(entry).toMatchObject({ weight: 228.4, calories: 2400, protein: 200, workoutType: 'Upper 1' });
    expect(entry!.energyRating).toBeNull(); // not recorded, not zero

    const lifts = await listLiftEntriesForDate(db, '2026-08-01', 'Upper 1');
    expect(lifts).toHaveLength(1);
    expect(lifts[0]).toMatchObject({ exerciseName: 'Barbell Bench Press', weight: 185, reps: '8,8,7' });

    const settings = await getSettings(db);
    expect(settings).toMatchObject({ startWeight: 230, goalWeight: 210, heightInches: 74 });
  });

  it('backfills the deficit so an upgraded install still computes targets', async () => {
    // Without the backfill, everyone upgrading would silently get a null deficit.
    const db = createTestDb();
    seedV1Schema(db);
    await migrateDbIfNeeded(db);
    expect((await getSettings(db)).deficitTarget).toBe(500);
  });
});

describe('migrateDbIfNeeded — upgrade from v2', () => {
  it('preserves energy ratings recorded before the upgrade', async () => {
    const db = createTestDb();
    seedV2Schema(db);
    db.__raw.exec(`
      INSERT INTO daily_entries (date, weight, energy_rating) VALUES ('2026-08-05', 226.0, 4);
      UPDATE settings SET calorie_target = 2450, protein_target = 205, height_inches = 74;
    `);

    await migrateDbIfNeeded(db);

    expect(userVersion(db)).toBe(CURRENT_VERSION);
    expect((await getDailyEntry(db, '2026-08-05'))!.energyRating).toBe(4);
    // The stored targets are gone, but the inputs needed to derive them survive.
    expect(columnsOf(db, 'settings')).not.toContain('calorie_target');
    expect((await getSettings(db)).heightInches).toBe(74);
  });
});

describe('migrateDbIfNeeded — upgrade from v3', () => {
  it('adds the health opt-in, defaulted off, without disturbing settings', async () => {
    const db = createTestDb();
    seedV3Schema(db);
    db.__raw.exec(`UPDATE settings SET start_weight = 230, height_inches = 74, age = 37, deficit_target = 600;`);

    await migrateDbIfNeeded(db);

    expect(userVersion(db)).toBe(CURRENT_VERSION);
    const settings = await getSettings(db);
    // Off by default: prompting for health permission before you asked for it is how an
    // app gets permanently denied.
    expect(settings.healthSyncEnabled).toBe(false);
    expect(settings).toMatchObject({ startWeight: 230, heightInches: 74, age: 37, deficitTarget: 600 });
  });

  it('reaches the same schema from v3 as from a fresh install', async () => {
    const fresh = createTestDb();
    await migrateDbIfNeeded(fresh);
    const upgraded = createTestDb();
    seedV3Schema(upgraded);
    await migrateDbIfNeeded(upgraded);
    expect(columnsOf(upgraded, 'settings')).toEqual(columnsOf(fresh, 'settings'));
  });
});

describe('migrateDbIfNeeded — upgrade from v4', () => {
  it('adds waist without disturbing entries logged before it existed', async () => {
    const db = createTestDb();
    seedV4Schema(db);
    db.__raw.exec(`
      INSERT INTO daily_entries (date, weight, calories, energy_rating, notes)
      VALUES ('2026-08-05', 228.4, 2400, 4, 'before waist existed');
    `);

    await migrateDbIfNeeded(db);

    expect(userVersion(db)).toBe(CURRENT_VERSION);
    const entry = await getDailyEntry(db, '2026-08-05');
    expect(entry).toMatchObject({ weight: 228.4, calories: 2400, energyRating: 4 });
    // Null, never zero: a day measured before the field existed was not a 0-inch waist.
    expect(entry!.waistInches).toBeNull();
  });

  it('reaches the same schema from v4 as from a fresh install', async () => {
    const fresh = createTestDb();
    await migrateDbIfNeeded(fresh);
    const upgraded = createTestDb();
    seedV4Schema(upgraded);
    await migrateDbIfNeeded(upgraded);
    expect(columnsOf(upgraded, 'daily_entries')).toEqual(columnsOf(fresh, 'daily_entries'));
    expect(columnsOf(upgraded, 'settings')).toEqual(columnsOf(fresh, 'settings'));
  });
});

describe('migrateDbIfNeeded — upgrade from v5', () => {
  it('adds sleep quality without disturbing nights already logged', async () => {
    const db = createTestDb();
    seedV5Schema(db);
    db.__raw.exec(`
      INSERT INTO daily_entries (date, weight, sleep_hours, waist_inches)
      VALUES ('2026-08-05', 228.4, 7.5, 38.5);
    `);

    await migrateDbIfNeeded(db);

    expect(userVersion(db)).toBe(CURRENT_VERSION);
    const entry = await getDailyEntry(db, '2026-08-05');
    expect(entry).toMatchObject({ weight: 228.4, sleepHours: 7.5, waistInches: 38.5 });
    // Hours slept says nothing about how well you slept, so an existing night cannot be
    // backfilled with a quality -- it stays unrated.
    expect(entry!.sleepQuality).toBeNull();
  });

  it('reaches the same schema from v5 as from a fresh install', async () => {
    const fresh = createTestDb();
    await migrateDbIfNeeded(fresh);
    const upgraded = createTestDb();
    seedV5Schema(upgraded);
    await migrateDbIfNeeded(upgraded);
    expect(columnsOf(upgraded, 'daily_entries')).toEqual(columnsOf(fresh, 'daily_entries'));
  });
});

describe('migrateDbIfNeeded — upgrade from v6', () => {
  it('marks every existing day as not flagged, rather than unknown', async () => {
    // The flag is NOT NULL DEFAULT 0 on purpose: an unmarked day is a real "no". Every
    // row that predates the column is correctly false, with nothing to backfill.
    const db = createTestDb();
    seedV6Schema(db);
    db.__raw.exec(`INSERT INTO daily_entries (date, weight) VALUES ('2026-08-05', 228.4);`);

    await migrateDbIfNeeded(db);

    expect(userVersion(db)).toBe(CURRENT_VERSION);
    const entry = await getDailyEntry(db, '2026-08-05');
    expect(entry!.lifeHappened).toBe(false);
    expect(entry!.weight).toBe(228.4);
  });

  it('round-trips the flag in both directions', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    const base = makeEntry('2026-08-05');

    await upsertDailyEntry(db, { ...base, lifeHappened: true });
    expect((await getDailyEntry(db, '2026-08-05'))!.lifeHappened).toBe(true);
    // Un-flagging must actually clear it, not leave the old value behind.
    await upsertDailyEntry(db, { ...base, lifeHappened: false });
    expect((await getDailyEntry(db, '2026-08-05'))!.lifeHappened).toBe(false);
  });

  it('reaches the same schema from v6 as from a fresh install', async () => {
    const fresh = createTestDb();
    await migrateDbIfNeeded(fresh);
    const upgraded = createTestDb();
    seedV6Schema(upgraded);
    await migrateDbIfNeeded(upgraded);
    expect(columnsOf(upgraded, 'daily_entries')).toEqual(columnsOf(fresh, 'daily_entries'));
  });
});

describe('migrateDbIfNeeded — upgrade from v7', () => {
  it('lands an existing install on the Mon/Wed/Fri schedule', async () => {
    // Not an empty week: the calorie math has always assumed three lifting days, so that
    // is the honest default rather than "no training days chosen".
    const db = createTestDb();
    seedV7Schema(db);
    await migrateDbIfNeeded(db);

    expect(userVersion(db)).toBe(CURRENT_VERSION);
    expect((await getSettings(db)).trainingDays).toEqual([1, 3, 5]);
  });

  it('stores the default schedule rather than leaning on the parser to invent it', async () => {
    // parseTrainingDays falls back to Mon/Wed/Fri for anything unusable, which means a
    // wrong column default is invisible through getSettings. Asserted on the raw column so
    // the migration's default is pinned rather than accidentally load-bearing on a parser
    // that exists to handle corruption.
    const db = createTestDb();
    seedV7Schema(db);
    await migrateDbIfNeeded(db);
    const row = db.__raw.prepare('SELECT training_days FROM settings WHERE id = 1').get() as {
      training_days: string;
    };
    expect(row.training_days).toBe('1,3,5');
  });

  it('renames exercises that continue under a new name, keeping their sets', async () => {
    // "last time" joins on exercise_name, so a movement that carries on under a new name
    // has to bring its history with it or the load field starts blank.
    const db = createTestDb();
    seedV7Schema(db);
    db.__raw.exec(`
      INSERT INTO lift_entries (date, day_type, exercise_name, weight, reps)
      VALUES ('2026-08-05', 'Lower 1', 'DB Romanian Deadlift', 95, '8,8,8');
    `);

    await migrateDbIfNeeded(db);

    const renamed = await getPreviousLiftEntry(db, 'RDL (DB)', '2026-08-10');
    expect(renamed).toMatchObject({ weight: 95, reps: '8,8,8' });
    // The old name is gone rather than duplicated.
    expect(await getPreviousLiftEntry(db, 'DB Romanian Deadlift', '2026-08-10')).toBeNull();
  });

  it('leaves the retired split on the entries that were logged under it', async () => {
    // Rewriting day_type would claim you did a program that did not exist at the time.
    const db = createTestDb();
    seedV7Schema(db);
    db.__raw.exec(`
      INSERT INTO daily_entries (date, workout_type) VALUES ('2026-08-05', 'Upper 1');
      INSERT INTO lift_entries (date, day_type, exercise_name, weight, reps)
      VALUES ('2026-08-05', 'Upper 1', 'Barbell Bench Press', 185, '8,8,7');
    `);

    await migrateDbIfNeeded(db);

    expect((await getDailyEntry(db, '2026-08-05'))!.workoutType).toBe('Upper 1');
    expect(await listLiftEntriesForDate(db, '2026-08-05', 'Upper 1')).toHaveLength(1);
  });

  it('reaches the same schema from v7 as from a fresh install', async () => {
    const fresh = createTestDb();
    await migrateDbIfNeeded(fresh);
    const upgraded = createTestDb();
    seedV7Schema(upgraded);
    await migrateDbIfNeeded(upgraded);
    expect(columnsOf(upgraded, 'settings')).toEqual(columnsOf(fresh, 'settings'));
  });
});

describe('migrateDbIfNeeded — upgrade from v8', () => {
  it('adds band load and the assisted flag without disturbing logged sets', async () => {
    const db = createTestDb();
    seedV8Schema(db);
    db.__raw.exec(`
      INSERT INTO lift_entries (date, day_type, exercise_name, weight, reps)
      VALUES ('2026-08-05', 'Posterior', 'Barbell Deadlift', 245, '5,5,5');
    `);

    await migrateDbIfNeeded(db);

    expect(userVersion(db)).toBe(CURRENT_VERSION);
    const entry = await getPreviousLiftEntry(db, 'Barbell Deadlift', '2026-08-10');
    expect(entry).toMatchObject({ weight: 245, reps: '5,5,5' });
    // No band on a barbell, and an unflagged set is a real "not assisted".
    expect(entry!.loadLabel).toBeNull();
    expect(entry!.assisted).toBe(false);
  });

  it('defaults existing sets to not assisted at the column level', async () => {
    // rowToLiftEntry maps `=== 1`, so a nullable column would also read as false and the
    // wrong default would be invisible through the query layer. Asserted on the raw column
    // so the migration's intent is pinned rather than relying on that coincidence.
    const db = createTestDb();
    seedV8Schema(db);
    db.__raw.exec(`
      INSERT INTO lift_entries (date, day_type, exercise_name, weight, reps)
      VALUES ('2026-08-05', 'Posterior', 'Barbell Deadlift', 245, '5,5,5');
    `);
    await migrateDbIfNeeded(db);
    const row = db.__raw.prepare('SELECT assisted FROM lift_entries LIMIT 1').get() as { assisted: number };
    expect(row.assisted).toBe(0);
  });

  it('round-trips a band label without touching the numeric weight', async () => {
    // The whole point of the separate column: "Green" is not a number, and forcing it
    // through the weight column would store null and lose it.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await upsertLiftEntry(db, {
      date: '2026-08-05',
      dayType: 'Posterior',
      exerciseName: 'Band Pull-Aparts',
      weight: null,
      loadLabel: 'Green',
      reps: '15,15,15',
      variation: null,
      assisted: false,
      rir: null,
    });

    const entry = await getPreviousLiftEntry(db, 'Band Pull-Aparts', '2026-08-10');
    expect(entry).toMatchObject({ weight: null, loadLabel: 'Green', reps: '15,15,15' });
  });

  it('round-trips the assisted flag in both directions', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    const base = {
      date: '2026-08-05',
      dayType: 'Push/Pull',
      exerciseName: 'Pull-ups',
      weight: null,
      loadLabel: null,
      reps: '8,7,6',
      variation: null,
      rir: null,
    };

    await upsertLiftEntry(db, { ...base, assisted: true });
    expect((await getPreviousLiftEntry(db, 'Pull-ups', '2026-08-10'))!.assisted).toBe(true);
    // Un-flagging must clear it rather than leaving the old value behind.
    await upsertLiftEntry(db, { ...base, assisted: false });
    expect((await getPreviousLiftEntry(db, 'Pull-ups', '2026-08-10'))!.assisted).toBe(false);
  });

  it('reaches the same schema from v8 as from a fresh install', async () => {
    const fresh = createTestDb();
    await migrateDbIfNeeded(fresh);
    const upgraded = createTestDb();
    seedV8Schema(upgraded);
    await migrateDbIfNeeded(upgraded);
    expect(columnsOf(upgraded, 'lift_entries')).toEqual(columnsOf(fresh, 'lift_entries'));
  });
});

describe('migrateDbIfNeeded — upgrade from v9', () => {
  it('adds the run and finisher columns without disturbing logged days', async () => {
    const db = createTestDb();
    seedV9Schema(db);
    db.__raw.exec(`
      INSERT INTO daily_entries (date, weight, calories, workout_type)
      VALUES ('2026-08-05', 229.2, 2380, 'Posterior');
    `);

    await migrateDbIfNeeded(db);

    expect(userVersion(db)).toBe(CURRENT_VERSION);
    const entry = (await getDailyEntry(db, '2026-08-05'))!;
    expect(entry).toMatchObject({ weight: 229.2, calories: 2380, workoutType: 'Posterior' });
    // A day logged before runs existed did not have a zero-mile run; it had no run at all.
    expect(entry.runDistanceMi).toBeNull();
    expect(entry.runDurationSec).toBeNull();
    // No finisher on a day logged before the wheel existed.
    expect(entry.finisher).toBeNull();
  });

  it('gives an existing install an empty run schedule rather than the lifting one', async () => {
    // training_days backfilled to Mon/Wed/Fri because everyone was already training. Nobody
    // was already running, so inheriting those days would invent three runs a week and make
    // every past week read as incomplete.
    const db = createTestDb();
    seedV9Schema(db);
    await migrateDbIfNeeded(db);
    expect((await getSettings(db)).runDays).toEqual([]);
    const row = db.__raw.prepare('SELECT run_days FROM settings WHERE id = 1').get() as { run_days: string };
    expect(row.run_days).toBe('');
  });

  it('round-trips a run, and keeps distance and duration independent', async () => {
    // A run you timed but did not measure is still a run. Neither column may stand in for
    // the other, or pace would be computed from a number nobody entered.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await upsertDailyEntry(db, makeEntry('2026-08-05', { runDistanceMi: 3.1, runDurationSec: 1782 }));
    expect(await getDailyEntry(db, '2026-08-05')).toMatchObject({ runDistanceMi: 3.1, runDurationSec: 1782 });

    await upsertDailyEntry(db, makeEntry('2026-08-06', { runDurationSec: 1500 }));
    expect(await getDailyEntry(db, '2026-08-06')).toMatchObject({ runDistanceMi: null, runDurationSec: 1500 });
  });

  it('round-trips the circuit you landed on, and stays null when you did not spin', async () => {
    // There is no "skipped" value: ending the session without spinning is the absence of a
    // finisher, not a finisher whose name is a refusal.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await upsertDailyEntry(db, makeEntry('2026-08-05', { finisher: 'Afterburner' }));
    expect((await getDailyEntry(db, '2026-08-05'))!.finisher).toBe('Afterburner');

    await upsertDailyEntry(db, makeEntry('2026-08-06'));
    expect((await getDailyEntry(db, '2026-08-06'))!.finisher).toBeNull();
  });

  it('round-trips the chosen run days', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    const settings = await getSettings(db);
    await updateSettings(db, { ...settings, runDays: [2, 6] });
    expect((await getSettings(db)).runDays).toEqual([2, 6]);
  });

  it('reaches the same schema from v9 as from a fresh install', async () => {
    const fresh = createTestDb();
    await migrateDbIfNeeded(fresh);
    const upgraded = createTestDb();
    seedV9Schema(upgraded);
    await migrateDbIfNeeded(upgraded);
    expect(columnsOf(upgraded, 'daily_entries')).toEqual(columnsOf(fresh, 'daily_entries'));
    expect(columnsOf(upgraded, 'settings')).toEqual(columnsOf(fresh, 'settings'));
  });
});

describe('migrateDbIfNeeded — upgrade from v10', () => {
  it('assumes you still have the kit the programs already assumed', async () => {
    // Filtering exercises out of someone's existing programs on upgrade would be a silent
    // regression, so the default is everything. An empty list stays a valid answer once
    // it is actually chosen.
    const db = createTestDb();
    seedV10Schema(db);
    await migrateDbIfNeeded(db);

    expect(userVersion(db)).toBe(CURRENT_VERSION);
    expect((await getSettings(db)).equipment).toEqual([
      'barbell',
      'dumbbells',
      'bench',
      'bands',
      'med ball',
      'pull-up bar',
    ]);
  });

  it('starts every program on variation A', async () => {
    // A is the routine every already-logged set belongs to. Starting anywhere else would
    // show a screen of exercises with no history against any of them.
    const db = createTestDb();
    seedV10Schema(db);
    await migrateDbIfNeeded(db);
    expect((await getSettings(db)).variations).toEqual({});
    expect(variationFor('Full Body', (await getSettings(db)).variations)).toBe('A');
  });

  it('leaves sets logged before variations existed unlabelled', async () => {
    // They were all variation A, but recording that retroactively would claim a precision
    // the rows never had.
    const db = createTestDb();
    seedV10Schema(db);
    db.__raw.exec(`
      INSERT INTO lift_entries (date, day_type, exercise_name, weight, reps)
      VALUES ('2026-08-05', 'Full Body', 'Goblet Squat', 95, '8,8,8');
    `);

    await migrateDbIfNeeded(db);

    const entry = await getPreviousLiftEntry(db, 'Goblet Squat', '2026-08-10');
    expect(entry).toMatchObject({ weight: 95, reps: '8,8,8' });
    expect(entry!.variation).toBeNull();
  });

  it('round-trips the variation a set was logged under', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await upsertLiftEntry(db, {
      date: '2026-08-05',
      dayType: 'Full Body',
      exerciseName: 'Front Squat',
      weight: 135,
      loadLabel: null,
      reps: '6,6,6',
      variation: 'B',
      assisted: false,
      rir: null,
    });
    expect((await getPreviousLiftEntry(db, 'Front Squat', '2026-08-10'))!.variation).toBe('B');
  });

  it('round-trips the chosen kit and variations', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    const settings = await getSettings(db);
    await updateSettings(db, {
      ...settings,
      equipment: ['bands'],
      variations: { 'Full Body': 'B', 'Push/Pull': 'C' },
    });

    const saved = await getSettings(db);
    expect(saved.equipment).toEqual(['bands']);
    expect(saved.variations).toEqual({ 'Full Body': 'B', 'Push/Pull': 'C' });
  });

  it('lets the kit list be emptied, unlike the training schedule', async () => {
    // "I have nothing with me" is a real answer, and the bodyweight movements exist for it.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await updateSettings(db, { ...(await getSettings(db)), equipment: [] });
    expect((await getSettings(db)).equipment).toEqual([]);
  });

  it('reaches the same schema from v10 as from a fresh install', async () => {
    const fresh = createTestDb();
    await migrateDbIfNeeded(fresh);
    const upgraded = createTestDb();
    seedV10Schema(upgraded);
    await migrateDbIfNeeded(upgraded);
    expect(columnsOf(upgraded, 'settings')).toEqual(columnsOf(fresh, 'settings'));
    expect(columnsOf(upgraded, 'lift_entries')).toEqual(columnsOf(fresh, 'lift_entries'));
  });
});

describe('migrateDbIfNeeded — upgrade from v11', () => {
  it('leaves reminders off until you ask for them', async () => {
    // An app that starts notifying you before you turned it on is the fastest way to get
    // its notifications disabled permanently.
    const db = createTestDb();
    seedV11Schema(db);
    await migrateDbIfNeeded(db);

    expect(userVersion(db)).toBe(CURRENT_VERSION);
    const settings = await getSettings(db);
    expect(settings.dailyReminderMin).toBeNull();
    expect(settings.weeklyReminderMin).toBeNull();
  });

  it('round-trips both reminder times', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await updateSettings(db, {
      ...(await getSettings(db)),
      dailyReminderMin: 20 * 60,
      weeklyReminderMin: 9 * 60,
      waterGoalOz: null,
      waterReminders: false,
      trainingTime: null,
      trainingPlace: null,
    });

    const saved = await getSettings(db);
    expect(saved.dailyReminderMin).toBe(1200);
    expect(saved.weeklyReminderMin).toBe(540);
  });

  it('turns a reminder off by clearing the time, not by a separate flag', async () => {
    // One column per reminder, so there is no switch that can disagree with the hour.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await updateSettings(db, { ...(await getSettings(db)), dailyReminderMin: 1200 });
    await updateSettings(db, { ...(await getSettings(db)), dailyReminderMin: null });
    expect((await getSettings(db)).dailyReminderMin).toBeNull();
  });

  it('keeps midnight, which is a real time and not "off"', async () => {
    // 0 is falsy, and the one value most likely to be lost by a truthiness check.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await updateSettings(db, { ...(await getSettings(db)), dailyReminderMin: 0 });
    expect((await getSettings(db)).dailyReminderMin).toBe(0);
  });

  it('reaches the same schema from v11 as from a fresh install', async () => {
    const fresh = createTestDb();
    await migrateDbIfNeeded(fresh);
    const upgraded = createTestDb();
    seedV11Schema(upgraded);
    await migrateDbIfNeeded(upgraded);
    expect(columnsOf(upgraded, 'settings')).toEqual(columnsOf(fresh, 'settings'));
  });
});

describe('migrateDbIfNeeded — upgrade from v12', () => {
  it('adds the effort rating without claiming anything about sets already logged', async () => {
    // Null, never zero, and this is the strongest case of that rule in the schema: zero
    // means "could not have done another rep", so backfilling it would retroactively assert
    // every set ever logged was maximal -- and rewrite five months of estimated maxes into
    // numbers that were never earned.
    const db = createTestDb();
    seedV12Schema(db);
    db.__raw.exec(`
      INSERT INTO lift_entries (date, day_type, exercise_name, weight, reps, assisted)
      VALUES ('2026-08-05', 'Full Body', 'Barbell Bench Press', 185, '8,8,7', 0);
    `);

    await migrateDbIfNeeded(db);

    expect(userVersion(db)).toBe(CURRENT_VERSION);
    const lifts = await listLiftEntriesForDate(db, '2026-08-05', 'Full Body');
    expect(lifts[0]).toMatchObject({ weight: 185, reps: '8,8,7' });
    expect(lifts[0].rir).toBeNull();
  });

  it('reaches the same schema from v12 as from a fresh install', async () => {
    const fresh = createTestDb();
    await migrateDbIfNeeded(fresh);
    const upgraded = createTestDb();
    seedV12Schema(upgraded);
    await migrateDbIfNeeded(upgraded);
    expect(columnsOf(upgraded, 'lift_entries')).toEqual(columnsOf(fresh, 'lift_entries'));
    expect(columnsOf(upgraded, 'settings')).toEqual(columnsOf(fresh, 'settings'));
  });

  it('round-trips a rating through the column', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await upsertLiftEntry(db, {
      date: '2026-08-05',
      dayType: 'Full Body',
      exerciseName: 'Barbell Bench Press',
      weight: 185,
      loadLabel: null,
      reps: '8,8,7',
      variation: 'A',
      assisted: false,
      rir: 2,
    });
    expect((await listLiftEntriesForDate(db, '2026-08-05', 'Full Body'))[0].rir).toBe(2);

    // Zero is a real answer and must survive as one rather than reading as "not rated".
    await upsertLiftEntry(db, {
      date: '2026-08-05',
      dayType: 'Full Body',
      exerciseName: 'Barbell Bench Press',
      weight: 185,
      loadLabel: null,
      reps: '8,8,7',
      variation: 'A',
      assisted: false,
      rir: 0,
    });
    expect((await listLiftEntriesForDate(db, '2026-08-05', 'Full Body'))[0].rir).toBe(0);
  });
});

describe('migrateDbIfNeeded — upgrade from v13', () => {
  it('adds when and where without disturbing the days already chosen', async () => {
    const db = createTestDb();
    seedV13Schema(db);
    db.__raw.exec(`UPDATE settings SET training_days = '2,4,6', start_weight = 230;`);

    await migrateDbIfNeeded(db);

    expect(userVersion(db)).toBe(CURRENT_VERSION);
    const settings = await getSettings(db);
    expect(settings.trainingDays).toEqual([2, 4, 6]);
    expect(settings.startWeight).toBe(230);
    // Never asked, so nothing is claimed. An empty string would read as an answer.
    expect(settings.trainingTime).toBeNull();
    expect(settings.trainingPlace).toBeNull();
  });

  it('round-trips what you typed', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    const current = await getSettings(db);
    await updateSettings(db, { ...current, trainingTime: 'after work', trainingPlace: 'the garage' });
    const saved = await getSettings(db);
    expect(saved.trainingTime).toBe('after work');
    expect(saved.trainingPlace).toBe('the garage');
  });

  it('reaches the same schema from v13 as from a fresh install', async () => {
    const fresh = createTestDb();
    await migrateDbIfNeeded(fresh);
    const upgraded = createTestDb();
    seedV13Schema(upgraded);
    await migrateDbIfNeeded(upgraded);
    expect(columnsOf(upgraded, 'settings')).toEqual(columnsOf(fresh, 'settings'));
  });
});

describe('migrateDbIfNeeded — safety', () => {
  it('is idempotent when run repeatedly', async () => {
    // The provider calls this on every launch, so a second run must be a no-op.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await upsertDailyEntry(db, {
      date: '2026-08-05',
      weight: 226,
      waistInches: 38.5,
      sleepQuality: 3,
      calories: null,
      protein: null,
      water: null,
      sleepHours: null,
      steps: null,
      energyRating: 3,
      workoutType: null,
      lifeHappened: false,
      runDistanceMi: null,
      runDurationSec: null,
      runEffort: null,
      finisher: null,
      notes: null,
    });

    await expect(migrateDbIfNeeded(db)).resolves.not.toThrow();
    await expect(migrateDbIfNeeded(db)).resolves.not.toThrow();

    expect(userVersion(db)).toBe(CURRENT_VERSION);
    expect((await getDailyEntry(db, '2026-08-05'))!.energyRating).toBe(3);
  });

  it('leaves an already-current database untouched', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    const before = columnsOf(db, 'settings');
    await migrateDbIfNeeded(db);
    expect(columnsOf(db, 'settings')).toEqual(before);
  });

  it('reaches the same schema whether installed fresh or upgraded from v1', async () => {
    // The strongest guarantee: no user ends up on a different shape than any other.
    const fresh = createTestDb();
    await migrateDbIfNeeded(fresh);

    const upgraded = createTestDb();
    seedV1Schema(upgraded);
    await migrateDbIfNeeded(upgraded);

    expect(columnsOf(upgraded, 'daily_entries')).toEqual(columnsOf(fresh, 'daily_entries'));
    expect(columnsOf(upgraded, 'settings')).toEqual(columnsOf(fresh, 'settings'));
    expect(userVersion(upgraded)).toBe(userVersion(fresh));
  });
});

describe('queries round-trip on the migrated schema', () => {
  const blank = {
    ...makeEntry('unused'),
    weight: null,
    waistInches: null,
    sleepQuality: null,
    runEffort: null,
    lifeHappened: false,
    runDistanceMi: null,
    runDurationSec: null,
    finisher: null,
    calories: null,
    protein: null,
    water: null,
    sleepHours: null,
    steps: null,
    energyRating: null,
    workoutType: null,
    notes: null,
  };

  it('writes and reads back every daily field', async () => {
    // Guards the INSERT column list against drifting out of sync with the value list.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    const entry = {
      date: '2026-08-05',
      weight: 226.5,
      waistInches: 38.5,
      sleepQuality: 4,
      calories: 2400,
      protein: 205,
      water: 115,
      sleepHours: 7.5,
      steps: 8200,
      energyRating: 4,
      workoutType: 'Upper 1',
      lifeHappened: false,
      runDistanceMi: null,
      runDurationSec: null,
      runEffort: null,
      finisher: null,
      notes: 'good session',
    };

    await upsertDailyEntry(db, entry);
    expect(await getDailyEntry(db, '2026-08-05')).toEqual(entry);
  });

  it('updates every column in place on a repeated date instead of duplicating', async () => {
    // Every field carries a distinct value on both writes. That matters: with mostly-null
    // fixtures, a cross-wired ON CONFLICT assignment (e.g. `sleep_hours = excluded.steps`)
    // writes null over null and passes unnoticed. Distinct values make it fail loudly.
    const db = createTestDb();
    await migrateDbIfNeeded(db);

    await upsertDailyEntry(db, {
      date: '2026-08-05',
      weight: 226.5,
      waistInches: 38.5,
      sleepQuality: 4,
      calories: 2400,
      protein: 205,
      water: 115,
      sleepHours: 7.5,
      steps: 8200,
      energyRating: 4,
      workoutType: 'Upper 1',
      lifeHappened: false,
      runDistanceMi: null,
      runDurationSec: null,
      runEffort: null,
      finisher: null,
      notes: 'first',
    });

    const updated = {
      date: '2026-08-05',
      weight: 225.25,
      waistInches: 37.75,
      sleepQuality: 2,
      calories: 2310,
      protein: 198,
      water: 96,
      sleepHours: 6.25,
      steps: 7100,
      energyRating: 2,
      workoutType: 'Lower 1',
      lifeHappened: true,
      runDistanceMi: null,
      runDurationSec: null,
      runEffort: null,
      finisher: null,
      notes: 'second',
    };
    await upsertDailyEntry(db, updated);

    const all = await listDailyEntries(db);
    expect(all).toHaveLength(1);
    expect(all[0]).toEqual(updated);
  });

  it('clears a previously set value back to null', async () => {
    // Un-rating a day must actually erase it, not leave the old rating behind.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await upsertDailyEntry(db, { ...blank, date: '2026-08-05', energyRating: 2 });
    await upsertDailyEntry(db, { ...blank, date: '2026-08-05', energyRating: null });
    expect((await getDailyEntry(db, '2026-08-05'))!.energyRating).toBeNull();
  });

  it('persists the health opt-in on its own without touching other settings', async () => {
    // The Settings switch writes immediately, while text fields wait for Save. If that
    // write took the whole row it would also commit half-typed values sitting in the form.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await updateSettings(db, {
      startWeight: 230,
      goalWeight: 210,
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
    });

    await setHealthSyncEnabled(db, true);

    const after = await getSettings(db);
    expect(after.healthSyncEnabled).toBe(true);
    expect(after).toMatchObject({ startWeight: 230, goalWeight: 210, heightInches: 74, age: 37, deficitTarget: 500 });
  });

  it('turns the health opt-in back off', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await setHealthSyncEnabled(db, true);
    await setHealthSyncEnabled(db, false);
    expect((await getSettings(db)).healthSyncEnabled).toBe(false);
  });

  it('round-trips the health opt-in', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await updateSettings(db, {
      startWeight: null,
      goalWeight: null,
      heightInches: null,
      age: null,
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
      healthSyncEnabled: true,
    });
    expect((await getSettings(db)).healthSyncEnabled).toBe(true);
  });

  it('round-trips settings', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await updateSettings(db, {
      startWeight: 230,
      goalWeight: 210,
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
    });
    expect(await getSettings(db)).toEqual({
      id: 1,
      startWeight: 230,
      goalWeight: 210,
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
    });
  });

  it('upserts and deletes lift entries by date + exercise', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    const lift = {
      date: '2026-08-05',
      dayType: 'Upper 1',
      exerciseName: 'Barbell Bench Press',
      loadLabel: null,
      variation: null,
      assisted: false,
      rir: null,
    };

    await upsertLiftEntry(db, { ...lift, weight: 185, reps: '8,8,7' });
    await upsertLiftEntry(db, { ...lift, weight: 190, reps: '8,8,8' });

    let rows = await listLiftEntriesForDate(db, '2026-08-05', 'Upper 1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ weight: 190, reps: '8,8,8' });

    await deleteLiftEntry(db, '2026-08-05', 'Barbell Bench Press', 'Upper 1');
    rows = await listLiftEntriesForDate(db, '2026-08-05', 'Upper 1');
    expect(rows).toHaveLength(0);
  });

  it('deletes a lift only under the program it is asked about, leaving the same day\'s other programs', async () => {
    // The Lifting screen loads a day filtered by program, so a blank field on it means "nothing logged
    // under this program", not "nothing logged today": saving Posterior must not delete Full Body's sets.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    const lift = { loadLabel: null, variation: null, assisted: false, rir: null, weight: 185, reps: '8,8,7' };
    await upsertLiftEntry(db, { ...lift, date: '2026-08-05', dayType: 'Full Body', exerciseName: 'Barbell Deadlift' });
    await upsertLiftEntry(db, { ...lift, date: '2026-08-05', dayType: 'Posterior', exerciseName: 'Hip Thrust' });

    await deleteLiftEntry(db, '2026-08-05', 'Barbell Deadlift', 'Posterior');

    expect(await listLiftEntriesForDate(db, '2026-08-05', 'Full Body')).toHaveLength(1);
    expect(await listLiftEntriesForDate(db, '2026-08-05', 'Posterior')).toHaveLength(1);

    await deleteLiftEntry(db, '2026-08-05', 'Barbell Deadlift', 'Full Body');

    expect(await listLiftEntriesForDate(db, '2026-08-05', 'Full Body')).toHaveLength(0);
    expect(await listLiftEntriesForDate(db, '2026-08-05', 'Posterior')).toHaveLength(1);
  });

  it('lists distinct lift dates within a range', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    const lift = { dayType: 'Upper 1', weight: 185, reps: '8,8', loadLabel: null, variation: null, assisted: false, rir: null };
    await upsertLiftEntry(db, { ...lift, date: '2026-08-03', exerciseName: 'Barbell Bench Press' });
    await upsertLiftEntry(db, { ...lift, date: '2026-08-03', exerciseName: 'Bent Over DB Row' });
    await upsertLiftEntry(db, { ...lift, date: '2026-08-06', exerciseName: 'Barbell Bench Press' });
    await upsertLiftEntry(db, { ...lift, date: '2026-08-20', exerciseName: 'Barbell Bench Press' });

    // Two exercises on the 3rd collapse to one date; the 20th is outside the range.
    expect(await listLiftDatesInRange(db, '2026-08-01', '2026-08-09')).toEqual(['2026-08-03', '2026-08-06']);
  });

  describe('lift dates, which stand for training days', () => {
    // The weekly review and the deload cycle both read "days you lifted" from these. A mobility or
    // core session is logged on the Lifting screen like any other, but it is not one of the
    // training days: isTrainingProgram says so, and these queries have to agree, or ten minutes
    // of stretching satisfies the Training non-negotiable and advances the deload clock.
    const base = { weight: null, reps: '8', loadLabel: null, variation: null, assisted: false, rir: null };

    async function seeded(rows: { date: string; dayType: string; exerciseName?: string }[]) {
      const db = createTestDb();
      await migrateDbIfNeeded(db);
      for (const row of rows) {
        await upsertLiftEntry(db, { ...base, exerciseName: 'Barbell Bench Press', ...row });
      }
      return db;
    }

    it('does not count a mobility or core session as a day lifted, in a range', async () => {
      const db = await seeded([
        { date: '2026-08-03', dayType: 'Full Body' },
        { date: '2026-08-04', dayType: 'Mobility', exerciseName: 'Cat-Cow' },
        { date: '2026-08-05', dayType: 'Core', exerciseName: 'Dead Bug' },
      ]);

      expect(await listLiftDatesInRange(db, '2026-08-01', '2026-08-09')).toEqual(['2026-08-03']);
    });

    it('does not count them across all of history either', async () => {
      const db = await seeded([
        { date: '2026-08-03', dayType: 'Posterior' },
        { date: '2026-08-04', dayType: 'Mobility', exerciseName: 'Cat-Cow' },
        { date: '2026-08-05', dayType: 'Core', exerciseName: 'Dead Bug' },
      ]);

      expect(await listAllLiftDates(db)).toEqual(['2026-08-03']);
    });

    it('still counts a day that had a program as well as a mobility session', async () => {
      // Warming up with mobility on a lifting day does not unmake the lifting day.
      const db = await seeded([
        { date: '2026-08-03', dayType: 'Push/Pull' },
        { date: '2026-08-03', dayType: 'Mobility', exerciseName: 'Cat-Cow' },
      ]);

      expect(await listLiftDatesInRange(db, '2026-08-01', '2026-08-09')).toEqual(['2026-08-03']);
      expect(await listAllLiftDates(db)).toEqual(['2026-08-03']);
    });

    it('counts the retired program names, so past weeks keep the completion they were logged with', async () => {
      const db = await seeded([
        { date: '2026-08-03', dayType: 'Upper 1' },
        { date: '2026-08-04', dayType: 'Lower 2' },
      ]);

      expect(await listAllLiftDates(db)).toEqual(['2026-08-03', '2026-08-04']);
    });

    it('counts a day type it does not recognise, rather than quietly dropping logged training', async () => {
      // Only the two extras are excluded. A name from some older version stays counted: losing
      // a week's completion from history is worse than counting one odd session.
      const db = await seeded([{ date: '2026-08-03', dayType: 'Some Old Split' }]);

      expect(await listAllLiftDates(db)).toEqual(['2026-08-03']);
    });

    it('does not let a week of stretching read as a week of training', async () => {
      const db = await seeded([
        { date: '2026-08-03', dayType: 'Mobility', exerciseName: 'Cat-Cow' },
        { date: '2026-08-05', dayType: 'Core', exerciseName: 'Dead Bug' },
        { date: '2026-08-07', dayType: 'Mobility', exerciseName: 'Cat-Cow' },
      ]);
      const dates = await listLiftDatesInRange(db, '2026-08-03', '2026-08-09');

      expect(workoutCompletion([], '2026-08-03', dates, 3)).toEqual({ logged: 0, planned: 3, pct: 0 });
    });

    // The deload comes in the week after DELOAD_EVERY_WEEKS - 1 hard ones, so that is how many weeks
    // of sessions it takes to move the cycle -- counted from the constants, so it follows them.
    const HARD_WEEKS = DELOAD_EVERY_WEEKS - 1;
    const day = (utcMs: number) => new Date(utcMs).toISOString().slice(0, 10);
    /** `days` sessions a week for `weeks` weeks, from a Monday, as the given program. */
    const weeksOf = (dayType: string, weeks: number, days: number) =>
      Array.from({ length: weeks }, (_, week) =>
        Array.from({ length: days }, (_, d) => ({
          date: day(Date.UTC(2026, 6, 6 + week * 7 + d)),
          dayType,
          exerciseName: dayType === 'Mobility' ? 'Cat-Cow' : 'Barbell Bench Press',
        }))
      ).flat();
    /** The Monday after those weeks, which is the week the cycle is being asked about. */
    const asOf = day(Date.UTC(2026, 6, 6 + HARD_WEEKS * 7));

    it('does not let weeks of stretching advance the deload cycle', async () => {
      // Counted, this is exactly enough hard weeks to make the next one a deload.
      const db = await seeded(weeksOf('Mobility', HARD_WEEKS, HARD_WEEK_MIN_LIFT_DAYS));

      const status = deloadStatus(await listAllLiftDates(db), asOf);

      expect(status).toMatchObject({ hardWeeks: 0, isDeloadWeek: false, weekInCycle: 1 });
    });

    it('does count the same weeks of lifting, so the check above can fail', async () => {
      const db = await seeded(weeksOf('Full Body', HARD_WEEKS, HARD_WEEK_MIN_LIFT_DAYS));

      const status = deloadStatus(await listAllLiftDates(db), asOf);

      expect(status).toMatchObject({ hardWeeks: HARD_WEEKS, isDeloadWeek: true });
    });

    it('lists each date once, however many exercises were logged on it', async () => {
      const db = await seeded([
        { date: '2026-08-03', dayType: 'Full Body', exerciseName: 'Barbell Bench Press' },
        { date: '2026-08-03', dayType: 'Full Body', exerciseName: 'Bent Over DB Row' },
        { date: '2026-08-03', dayType: 'Full Body', exerciseName: 'Barbell Deadlift' },
      ]);

      expect(await listAllLiftDates(db)).toEqual(['2026-08-03']);
    });

    it('lists the dates oldest first, whatever order they were logged in', async () => {
      const db = await seeded([
        { date: '2026-08-07', dayType: 'Full Body' },
        { date: '2026-08-03', dayType: 'Full Body' },
        { date: '2026-08-05', dayType: 'Full Body' },
      ]);

      expect(await listAllLiftDates(db)).toEqual(['2026-08-03', '2026-08-05', '2026-08-07']);
    });
  });

  it('lists every lift entry for the export, across dates and exercises', async () => {
    // The export must reach rows no screen ever asks for: the other list queries are all
    // scoped to one date or one exercise, so an unscoped read is its own thing to get right.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await upsertLiftEntry(db, {
      date: '2026-08-03',
      dayType: 'Upper 1',
      exerciseName: 'Barbell Bench Press',
      weight: 185,
      reps: '8,8,7',
      loadLabel: null,
      variation: null,
      assisted: false,
      rir: null,
    });
    await upsertLiftEntry(db, {
      date: '2026-08-06',
      dayType: 'Lower 1',
      exerciseName: 'Back Squat',
      weight: 245,
      reps: '5,5,5',
      loadLabel: null,
      variation: null,
      assisted: false,
      rir: null,
    });

    const all = await listAllLiftEntries(db);
    expect(all).toHaveLength(2);
    expect(all).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ date: '2026-08-03', dayType: 'Upper 1', exerciseName: 'Barbell Bench Press', weight: 185, reps: '8,8,7' }),
        expect.objectContaining({ date: '2026-08-06', dayType: 'Lower 1', exerciseName: 'Back Squat', weight: 245, reps: '5,5,5' }),
      ])
    );
  });

  it('lists no lift entries when none have been logged', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    expect(await listAllLiftEntries(db)).toEqual([]);
  });

  it('finds the previous session for an exercise, ignoring the current date', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    const base = {
      dayType: 'Upper 1',
      exerciseName: 'Barbell Bench Press',
      loadLabel: null,
      variation: null,
      assisted: false,
      rir: null,
    };
    await upsertLiftEntry(db, { ...base, date: '2026-07-27', weight: 175, reps: '8,8,8' });
    await upsertLiftEntry(db, { ...base, date: '2026-08-03', weight: 185, reps: '8,8,7' });
    await upsertLiftEntry(db, { ...base, date: '2026-08-10', weight: 190, reps: '6,6,6' });

    // Strictly before, so today's own entry never shows as "last time".
    const prev = await getPreviousLiftEntry(db, 'Barbell Bench Press', '2026-08-10');
    expect(prev).toMatchObject({ date: '2026-08-03', weight: 185, reps: '8,8,7' });
  });

  it('has no previous session for an exercise never logged', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    expect(await getPreviousLiftEntry(db, 'Barbell Bench Press', '2026-08-10')).toBeNull();
  });

  it('resets all data but keeps a usable deficit', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await upsertDailyEntry(db, { ...blank, date: '2026-08-05', weight: 226 });
    await updateSettings(db, {
      startWeight: 230,
      goalWeight: 210,
      heightInches: 74,
      age: 37,
      deficitTarget: 600,
      trainingDays: [1, 3, 5],
      runDays: [],
      equipment: [],
      variations: {},
      dailyReminderMin: 20 * 60,
      weeklyReminderMin: 9 * 60,
      waterGoalOz: null,
      waterReminders: false,
      trainingTime: '6pm',
      trainingPlace: 'the garage',
      healthSyncEnabled: true,
    });

    await resetAllData(db);

    expect(await listDailyEntries(db)).toHaveLength(0);
    const settings = await getSettings(db);
    expect(settings.trainingDays).toEqual([1, 3, 5]);
    expect(settings.startWeight).toBeNull();
    expect(settings.age).toBeNull();
    // Reset to the default rather than null, so targets keep working after a wipe.
    expect(settings.deficitTarget).toBe(500);
    // Off, like a fresh install. A wipe that leaves the phone still scheduled to ask for
    // numbers that no longer exist is a wipe that did not finish.
    expect(settings.dailyReminderMin).toBeNull();
    expect(settings.weeklyReminderMin).toBeNull();
    expect(settings.trainingTime).toBeNull();
    expect(settings.trainingPlace).toBeNull();
  });

  it('writes only the columns it is given', async () => {
    // The whole point of the partial write: the wheel records a finisher from the Lifting
    // screen, and the Log screen -- mounted earlier, holding a stale null -- must not put
    // it back to null on its next save.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await upsertDailyEntry(db, { ...blank, date: '2026-08-05', weight: 228, notes: 'felt good' });
    await setFinisher(db, '2026-08-05', 'Ember');

    await upsertDailyEntry(db, { date: '2026-08-05', weight: 227 });

    const entry = (await getDailyEntry(db, '2026-08-05'))!;
    expect(entry.weight).toBe(227);
    expect(entry.finisher).toBe('Ember');
    expect(entry.notes).toBe('felt good');
  });

  it('still clears a column asked for explicitly', async () => {
    // Undefined means "not mine to write". Null means null -- otherwise nothing could ever
    // be un-set, and a mistyped weight would be permanent.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await upsertDailyEntry(db, { ...blank, date: '2026-08-05', weight: 228 });
    await upsertDailyEntry(db, { date: '2026-08-05', weight: null });
    expect((await getDailyEntry(db, '2026-08-05'))!.weight).toBeNull();
  });

  it('creates the row from a date alone', async () => {
    // How the wheel records a finisher on a day that has not been logged yet.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await upsertDailyEntry(db, { date: '2026-08-06' });
    expect(await getDailyEntry(db, '2026-08-06')).not.toBeNull();
  });

  it('deletes a day', async () => {
    // A mis-tapped date used to be permanent short of resetting the whole app, and it
    // counted toward both the weekly averages and the days-logged number.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await upsertDailyEntry(db, { ...blank, date: '2026-08-05', weight: 228 });
    await upsertDailyEntry(db, { ...blank, date: '2026-08-06', weight: 227 });

    await deleteDailyEntry(db, '2026-08-05');

    expect(await getDailyEntry(db, '2026-08-05')).toBeNull();
    expect(await getDailyEntry(db, '2026-08-06')).not.toBeNull();
  });

  it('writes reminder times without touching the rest of settings', async () => {
    // A switch should take effect when you flip it, and saving the whole row from a switch
    // would also commit half-typed text fields sitting in the form.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await updateSettings(db, {
      startWeight: 230,
      goalWeight: 195,
      heightInches: 74,
      age: 37,
      deficitTarget: 500,
      trainingDays: [1, 3, 5],
      runDays: [2],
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

    await setReminderTimes(db, { dailyMin: 20 * 60, weeklyMin: null });

    const settings = await getSettings(db);
    expect(settings.dailyReminderMin).toBe(1200);
    expect(settings.weeklyReminderMin).toBeNull();
    expect(settings).toMatchObject({ startWeight: 230, age: 37, healthSyncEnabled: true, runDays: [2] });
  });

  it('lists the days that have a session, with the program each was under', async () => {
    // History showed a weight and a workout label and nothing you did; this is what lets a
    // day open the session it belongs to.
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await upsertLiftEntry(db, {
      date: '2026-08-05',
      dayType: 'Full Body',
      exerciseName: 'RDL (DB)',
      weight: 60,
      loadLabel: null,
      reps: '8,8',
      variation: 'A',
      assisted: false,
      rir: null,
    });
    await upsertLiftEntry(db, {
      date: '2026-08-05',
      dayType: 'Full Body',
      exerciseName: 'Plank',
      weight: null,
      loadLabel: null,
      reps: '45s',
      variation: 'A',
      assisted: false,
      rir: null,
    });
    await upsertLiftEntry(db, {
      date: '2026-08-07',
      dayType: 'Posterior',
      exerciseName: 'Barbell Deadlift',
      weight: 225,
      loadLabel: null,
      reps: '5,5',
      variation: 'A',
      assisted: false,
      rir: null,
    });

    // One row per day, newest first, however many exercises the day holds.
    expect(await listLiftDays(db)).toEqual([
      { date: '2026-08-07', dayType: 'Posterior', programs: ['Posterior'] },
      { date: '2026-08-05', dayType: 'Full Body', programs: ['Full Body'] },
    ]);
  });

  describe('the program a day is listed under when it also carries a Mobility or Core session', () => {
    // The row written last used to win, so a Full Body day with a Mobility stretch logged afterwards was
    // listed as Mobility in History, and opening it landed on the stretch instead of the lifts.
    const set = (date: string, dayType: 'Full Body' | 'Posterior' | 'Mobility' | 'Core', exerciseName: string) => ({
      date,
      dayType,
      exerciseName,
      weight: null,
      loadLabel: null,
      reps: '10',
      variation: 'A' as const,
      assisted: false,
      rir: null,
    });

    it('lists the program, not the stretch that was written after it', async () => {
      const db = createTestDb();
      await migrateDbIfNeeded(db);
      await upsertLiftEntry(db, set('2026-08-05', 'Full Body', 'Barbell Squat'));
      await upsertLiftEntry(db, set('2026-08-05', 'Mobility', 'Cat-Cow'));

      expect(await listLiftDays(db)).toEqual([
        { date: '2026-08-05', dayType: 'Full Body', programs: ['Full Body', 'Mobility'] },
      ]);
    });

    it('lists the program whichever order the rows were written in', async () => {
      const db = createTestDb();
      await migrateDbIfNeeded(db);
      await upsertLiftEntry(db, set('2026-08-05', 'Mobility', 'Cat-Cow'));
      await upsertLiftEntry(db, set('2026-08-05', 'Full Body', 'Barbell Squat'));
      await upsertLiftEntry(db, set('2026-08-06', 'Core', 'Plank'));
      await upsertLiftEntry(db, set('2026-08-06', 'Posterior', 'Barbell Deadlift'));

      expect(await listLiftDays(db)).toEqual([
        { date: '2026-08-06', dayType: 'Posterior', programs: ['Posterior', 'Core'] },
        { date: '2026-08-05', dayType: 'Full Body', programs: ['Full Body', 'Mobility'] },
      ]);
    });

    it('still lists a day that is only Mobility, or only Core, as that', async () => {
      const db = createTestDb();
      await migrateDbIfNeeded(db);
      await upsertLiftEntry(db, set('2026-08-05', 'Mobility', 'Cat-Cow'));
      await upsertLiftEntry(db, set('2026-08-05', 'Core', 'Plank'));
      await upsertLiftEntry(db, set('2026-08-04', 'Mobility', 'Cat-Cow'));

      expect(await listLiftDays(db)).toEqual([
        { date: '2026-08-05', dayType: 'Core', programs: ['Core', 'Mobility'] },
        { date: '2026-08-04', dayType: 'Mobility', programs: ['Mobility'] },
      ]);
    });

    it('keeps the most recently written program when a day carries two', async () => {
      const db = createTestDb();
      await migrateDbIfNeeded(db);
      await upsertLiftEntry(db, set('2026-08-05', 'Full Body', 'Barbell Squat'));
      await upsertLiftEntry(db, set('2026-08-05', 'Posterior', 'Barbell Deadlift'));

      expect(await listLiftDays(db)).toEqual([
        { date: '2026-08-05', dayType: 'Posterior', programs: ['Posterior', 'Full Body'] },
      ]);
    });

    it('lists every program on the day, training first and the latest first within each kind', async () => {
      const db = createTestDb();
      await migrateDbIfNeeded(db);
      await upsertLiftEntry(db, set('2026-08-05', 'Full Body', 'Barbell Squat'));
      await upsertLiftEntry(db, set('2026-08-05', 'Core', 'Plank'));
      await upsertLiftEntry(db, set('2026-08-05', 'Posterior', 'Barbell Deadlift'));
      await upsertLiftEntry(db, set('2026-08-05', 'Mobility', 'Cat-Cow'));
      // A later set under an earlier program makes that program the latest of its kind.
      await upsertLiftEntry(db, set('2026-08-05', 'Full Body', 'Goblet Squat'));

      const [day] = await listLiftDays(db);
      expect(day.programs).toEqual(['Full Body', 'Posterior', 'Mobility', 'Core']);
      expect(day.dayType).toBe('Full Body');
    });
  });

  it('coerces a non-finite number to null instead of writing NaN', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    jest.spyOn(console, 'warn').mockImplementation(() => {});

    await upsertDailyEntry(db, { ...blank, date: '2026-08-05', weight: NaN });
    expect((await getDailyEntry(db, '2026-08-05'))!.weight).toBeNull();

    jest.restoreAllMocks();
  });
});

describe('initDatabase — what the provider hands it', () => {
  it('saves a copy for the version it is about to upgrade to, before changing anything', async () => {
    const db = createTestDb();
    let versionWhenSaved: number | undefined;
    jest.mocked(saveUpgradeCopy).mockImplementationOnce(async (opened) => {
      // A real export takes a while: the upgrade has to wait for it.
      await new Promise((resolve) => setTimeout(resolve, 10));
      versionWhenSaved = (await opened.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version;
    });
    await initDatabase(db);
    expect(saveUpgradeCopy).toHaveBeenCalledWith(db, DATABASE_VERSION);
    expect(versionWhenSaved).toBe(0);
  });

  // The provider opens the database, then calls this; if it throws, the provider never closes what
  // it opened, and every Try Again on the launch error screen would leave one more connection open.
  it('closes the connection when the upgrade fails, and still reports the failure', async () => {
    const closeAsync = jest.fn(async () => {});
    const db = { execAsync: async () => { throw new Error('disk full'); }, closeAsync } as unknown as SQLiteDatabase;
    await expect(initDatabase(db)).rejects.toThrow('disk full');
    expect(closeAsync).toHaveBeenCalledTimes(1);
  });

  it('reports the upgrade failure even when closing fails too', async () => {
    const db = {
      execAsync: async () => { throw new Error('disk full'); },
      closeAsync: async () => { throw new Error('already closed'); },
    } as unknown as SQLiteDatabase;
    await expect(initDatabase(db)).rejects.toThrow('disk full');
  });

  it('leaves the connection open when the upgrade succeeds', async () => {
    const db = createTestDb();
    const closeAsync = jest.fn(async () => {});
    await initDatabase(Object.assign(db, { closeAsync }) as unknown as SQLiteDatabase);
    expect(closeAsync).not.toHaveBeenCalled();
    expect(userVersion(db)).toBe(DATABASE_VERSION);
  });
});

it('stores how hard a run was, and reads an unrated run as null', async () => {
  const db = createTestDb();
  await migrateDbIfNeeded(db);
  await upsertDailyEntry(db, { date: '2026-08-10', runEffort: 'Hard' });
  await upsertDailyEntry(db, { date: '2026-08-11', runDistanceMi: 3 });

  expect((await getDailyEntry(db, '2026-08-10'))?.runEffort).toBe('Hard');
  expect((await getDailyEntry(db, '2026-08-11'))?.runEffort).toBeNull();
});

describe('migrateDbIfNeeded — upgrade from v16', () => {
  it('adds no water goal and leaves water reminders off', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    const settings = await getSettings(db);
    expect(settings.waterGoalOz).toBeNull();
    expect(settings.waterReminders).toBe(false);
  });

  it('round-trips the goal and the switch, through either writer, and Reset clears them', async () => {
    const db = createTestDb();
    await migrateDbIfNeeded(db);
    await setWaterSettings(db, { goalOz: 90.5, reminders: true });
    expect(await getSettings(db)).toMatchObject({ waterGoalOz: 90.5, waterReminders: true });

    await updateSettings(db, { ...(await getSettings(db)), waterGoalOz: 80, waterReminders: false });
    expect(await getSettings(db)).toMatchObject({ waterGoalOz: 80, waterReminders: false });

    await updateSettings(db, { ...(await getSettings(db)), waterReminders: true });
    expect((await getSettings(db)).waterReminders).toBe(true);
    await resetAllData(db);
    expect(await getSettings(db)).toMatchObject({ waterGoalOz: null, waterReminders: false });
  });
});
