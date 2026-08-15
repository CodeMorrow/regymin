import { DatabaseSync } from 'node:sqlite';

import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * Backs an in-memory `node:sqlite` database with the slice of expo-sqlite's async API that
 * this app actually calls, so tests exercise the real `migrateDbIfNeeded` and the real
 * query functions rather than a re-typed copy of their SQL.
 *
 * `node:sqlite` ships with Node 22+, so this needs no extra dependency and no native build.
 * It is the same SQLite engine underneath; what differs is only the async wrapper shape.
 */
export function createTestDb(): SQLiteDatabase & { __raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');

  // expo-sqlite accepts both `fn(sql, a, b)` and `fn(sql, [a, b])`; queries.ts uses both.
  const normalize = (params: unknown[]): unknown[] =>
    params.length === 1 && Array.isArray(params[0]) ? (params[0] as unknown[]) : params;

  const db = {
    __raw: raw,

    async execAsync(sql: string) {
      raw.exec(sql);
    },

    async getFirstAsync<T>(sql: string, ...params: unknown[]): Promise<T | null> {
      // node:sqlite returns undefined for no rows; expo-sqlite returns null.
      return (raw.prepare(sql).get(...(normalize(params) as never[])) as T) ?? null;
    },

    async getAllAsync<T>(sql: string, ...params: unknown[]): Promise<T[]> {
      return raw.prepare(sql).all(...(normalize(params) as never[])) as T[];
    },

    async runAsync(sql: string, ...params: unknown[]) {
      const r = raw.prepare(sql).run(...(normalize(params) as never[]));
      return { changes: Number(r.changes), lastInsertRowId: Number(r.lastInsertRowid) };
    },

    async withTransactionAsync(task: () => Promise<unknown>) {
      raw.exec('BEGIN');
      try {
        await task();
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };

  return db as unknown as SQLiteDatabase & { __raw: DatabaseSync };
}

/** Column names currently on a table, for asserting a migration's shape. */
export function columnsOf(db: SQLiteDatabase & { __raw: DatabaseSync }, table: string): string[] {
  return (db.__raw.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
}

export function userVersion(db: SQLiteDatabase & { __raw: DatabaseSync }): number {
  return (db.__raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
}

/**
 * The v1 schema exactly as it shipped, for testing upgrades from a database created by that
 * build. Hand-written on purpose: it is a historical record, so it must not be refactored to
 * follow the current schema, or the upgrade path stops being tested.
 */
export function seedV1Schema(db: SQLiteDatabase & { __raw: DatabaseSync }) {
  db.__raw.exec(`
    CREATE TABLE daily_entries (
      date TEXT PRIMARY KEY, weight REAL, calories INTEGER, protein INTEGER,
      water REAL, sleep_hours REAL, steps INTEGER, workout_type TEXT, notes TEXT
    );
    CREATE TABLE lift_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, day_type TEXT NOT NULL,
      exercise_name TEXT NOT NULL, weight REAL, reps TEXT, UNIQUE(date, exercise_name)
    );
    CREATE TABLE settings (
      id INTEGER PRIMARY KEY CHECK (id = 1), start_weight REAL, goal_weight REAL,
      height_inches REAL, calorie_target INTEGER, protein_target INTEGER
    );
    INSERT INTO settings (id, goal_weight, calorie_target, protein_target) VALUES (1, NULL, NULL, NULL);
    PRAGMA user_version = 1;
  `);
}

/** The v3 schema: v2 plus derived-target settings, minus the stored targets. */
export function seedV3Schema(db: SQLiteDatabase & { __raw: DatabaseSync }) {
  seedV2Schema(db);
  db.__raw.exec(`
    ALTER TABLE settings ADD COLUMN age INTEGER;
    ALTER TABLE settings ADD COLUMN deficit_target INTEGER;
    UPDATE settings SET deficit_target = 500 WHERE deficit_target IS NULL;
    ALTER TABLE settings DROP COLUMN calorie_target;
    ALTER TABLE settings DROP COLUMN protein_target;
    PRAGMA user_version = 3;
  `);
}

/** The v4 schema: v3 plus the Apple Health opt-in. */
export function seedV4Schema(db: SQLiteDatabase & { __raw: DatabaseSync }) {
  seedV3Schema(db);
  db.__raw.exec(`
    ALTER TABLE settings ADD COLUMN health_sync_enabled INTEGER NOT NULL DEFAULT 0;
    PRAGMA user_version = 4;
  `);
}

/** The v5 schema: v4 plus the waist measurement. */
export function seedV5Schema(db: SQLiteDatabase & { __raw: DatabaseSync }) {
  seedV4Schema(db);
  db.__raw.exec(`
    ALTER TABLE daily_entries ADD COLUMN waist_inches REAL;
    PRAGMA user_version = 5;
  `);
}

/** The v6 schema: v5 plus the subjective sleep-quality rating. */
export function seedV6Schema(db: SQLiteDatabase & { __raw: DatabaseSync }) {
  seedV5Schema(db);
  db.__raw.exec(`
    ALTER TABLE daily_entries ADD COLUMN sleep_quality INTEGER;
    PRAGMA user_version = 6;
  `);
}

/** The v7 schema: v6 plus the "life happened" flag. */
export function seedV7Schema(db: SQLiteDatabase & { __raw: DatabaseSync }) {
  seedV6Schema(db);
  db.__raw.exec(`
    ALTER TABLE daily_entries ADD COLUMN life_happened INTEGER NOT NULL DEFAULT 0;
    PRAGMA user_version = 7;
  `);
}

/** The v8 schema: v7 plus the chosen training days. */
export function seedV8Schema(db: SQLiteDatabase & { __raw: DatabaseSync }) {
  seedV7Schema(db);
  db.__raw.exec(`
    ALTER TABLE settings ADD COLUMN training_days TEXT NOT NULL DEFAULT '1,3,5';
    PRAGMA user_version = 8;
  `);
}

/** The v9 schema: v8 plus band loads and the assisted flag. */
export function seedV9Schema(db: SQLiteDatabase & { __raw: DatabaseSync }) {
  seedV8Schema(db);
  db.__raw.exec(`
    ALTER TABLE lift_entries ADD COLUMN load_label TEXT;
    ALTER TABLE lift_entries ADD COLUMN assisted INTEGER NOT NULL DEFAULT 0;
    PRAGMA user_version = 9;
  `);
}

/** The v10 schema: v9 plus run days, run logging and the finisher column. */
export function seedV10Schema(db: SQLiteDatabase & { __raw: DatabaseSync }) {
  seedV9Schema(db);
  db.__raw.exec(`
    ALTER TABLE daily_entries ADD COLUMN run_distance_mi REAL;
    ALTER TABLE daily_entries ADD COLUMN run_duration_sec INTEGER;
    ALTER TABLE daily_entries ADD COLUMN finisher TEXT;
    ALTER TABLE settings ADD COLUMN run_days TEXT NOT NULL DEFAULT '';
    PRAGMA user_version = 10;
  `);
}

/** The v11 schema: v10 plus equipment, program variations and the per-set variation. */
export function seedV11Schema(db: SQLiteDatabase & { __raw: DatabaseSync }) {
  seedV10Schema(db);
  db.__raw.exec(`
    ALTER TABLE settings ADD COLUMN equipment TEXT NOT NULL DEFAULT 'barbell,dumbbells,bench,bands,med ball,pull-up bar';
    ALTER TABLE settings ADD COLUMN variations TEXT NOT NULL DEFAULT '';
    ALTER TABLE lift_entries ADD COLUMN variation TEXT;
    PRAGMA user_version = 11;
  `);
}

/** The v12 schema: v11 plus the two reminder times. */
export function seedV12Schema(db: SQLiteDatabase & { __raw: DatabaseSync }) {
  seedV11Schema(db);
  db.__raw.exec(`
    ALTER TABLE settings ADD COLUMN daily_reminder_min INTEGER;
    ALTER TABLE settings ADD COLUMN weekly_reminder_min INTEGER;
    PRAGMA user_version = 12;
  `);
}

/** The v13 schema: v12 plus the per-session effort rating. */
export function seedV13Schema(db: SQLiteDatabase & { __raw: DatabaseSync }) {
  seedV12Schema(db);
  db.__raw.exec(`
    ALTER TABLE lift_entries ADD COLUMN rir INTEGER;
    PRAGMA user_version = 13;
  `);
}

/** The v2 schema: v1 plus the energy_rating column. */
export function seedV2Schema(db: SQLiteDatabase & { __raw: DatabaseSync }) {
  seedV1Schema(db);
  db.__raw.exec(`
    ALTER TABLE daily_entries ADD COLUMN energy_rating INTEGER;
    PRAGMA user_version = 2;
  `);
}
