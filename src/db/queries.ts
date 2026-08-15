import type { SQLiteDatabase } from 'expo-sqlite';

import {
  ALL_EQUIPMENT,
  parseEquipment,
  parseVariations,
  serializeEquipment,
  serializeVariations,
} from '@/constants/exercises';
import type { DailyEntry, DayType, LiftEntry, Settings } from '@/db/schema';
import type { BackupPayload } from '@/lib/cloud-backup';
import {
  DEFAULT_DEFICIT_CALORIES,
  DEFAULT_TRAINING_DAYS,
  parseRunDays,
  parseTrainingDays,
  serializeTrainingDays,
  serializeWeekdays,
  toFiniteOrNull,
} from '@/lib/calculations';

/** Coerces NaN/Infinity to null before binding a value into SQLite -- the single
 *  point every write funnels through, so it's a defense-in-depth backstop even
 *  though callers should already validate (see parseNumberInput/parseIntInput).
 *  Warns instead of throwing: no screen here has error UI wired to a rejected
 *  save, so failing loud would just make the save silently do nothing -- but a
 *  hit on this backstop is still worth knowing about if it ever happens. */
function toSqlNumber(n: number | null): number | null {
  if (n == null) return null;
  const finite = toFiniteOrNull(n);
  if (finite == null) {
    console.warn(`toSqlNumber: coerced non-finite value (${n}) to null`);
  }
  return finite;
}

let writeQueue: Promise<unknown> = Promise.resolve();

/** Serializes DB writes across all screens onto a single queue. `withTransactionAsync`
 *  (used by lifting.tsx's multi-statement save) is explicitly non-exclusive -- per its
 *  own doc comment, another write issued on the same connection while it's mid-transaction
 *  can land inside that open transaction and get rolled back with it if it later fails.
 *  Every screen's top-level write call site should go through this. Do not call it from
 *  inside a function that's already running as a queued task -- it would wait on itself
 *  and deadlock. */
export function serializeWrite<T>(task: () => Promise<T>): Promise<T> {
  const result = writeQueue.then(task, task);
  writeQueue = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

type DailyEntryRow = {
  date: string;
  weight: number | null;
  waist_inches: number | null;
  calories: number | null;
  protein: number | null;
  water: number | null;
  sleep_hours: number | null;
  sleep_quality: number | null;
  steps: number | null;
  energy_rating: number | null;
  workout_type: string | null;
  life_happened: number;
  run_distance_mi: number | null;
  run_duration_sec: number | null;
  finisher: string | null;
  notes: string | null;
};

function rowToDailyEntry(row: DailyEntryRow): DailyEntry {
  return {
    date: row.date,
    weight: row.weight,
    waistInches: row.waist_inches,
    calories: row.calories,
    protein: row.protein,
    water: row.water,
    sleepHours: row.sleep_hours,
    sleepQuality: row.sleep_quality,
    steps: row.steps,
    energyRating: row.energy_rating,
    workoutType: row.workout_type,
    // SQLite has no boolean type; stored as 0/1.
    lifeHappened: row.life_happened === 1,
    runDistanceMi: row.run_distance_mi,
    runDurationSec: row.run_duration_sec,
    finisher: row.finisher,
    notes: row.notes,
  };
}

export async function getDailyEntry(db: SQLiteDatabase, date: string): Promise<DailyEntry | null> {
  const row = await db.getFirstAsync<DailyEntryRow>('SELECT * FROM daily_entries WHERE date = ?', date);
  return row ? rowToDailyEntry(row) : null;
}

export async function getFirstEntryDate(db: SQLiteDatabase): Promise<string | null> {
  const row = await db.getFirstAsync<{ date: string | null }>('SELECT MIN(date) as date FROM daily_entries');
  return row?.date ?? null;
}

export async function listDailyEntries(db: SQLiteDatabase, limit?: number): Promise<DailyEntry[]> {
  const rows = await db.getAllAsync<DailyEntryRow>(
    `SELECT * FROM daily_entries ORDER BY date DESC${limit ? ' LIMIT ?' : ''}`,
    limit ? [limit] : []
  );
  return rows.map(rowToDailyEntry);
}

export async function listDailyEntriesInRange(
  db: SQLiteDatabase,
  startDate: string,
  endDate: string
): Promise<DailyEntry[]> {
  const rows = await db.getAllAsync<DailyEntryRow>(
    'SELECT * FROM daily_entries WHERE date >= ? AND date <= ? ORDER BY date ASC',
    [startDate, endDate]
  );
  return rows.map(rowToDailyEntry);
}

export async function upsertDailyEntry(db: SQLiteDatabase, entry: DailyEntry): Promise<void> {
  await db.runAsync(
    `INSERT INTO daily_entries (date, weight, waist_inches, calories, protein, water, sleep_hours, sleep_quality, steps, energy_rating, workout_type, life_happened, run_distance_mi, run_duration_sec, finisher, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(date) DO UPDATE SET
       weight = excluded.weight,
       waist_inches = excluded.waist_inches,
       calories = excluded.calories,
       protein = excluded.protein,
       water = excluded.water,
       sleep_hours = excluded.sleep_hours,
       sleep_quality = excluded.sleep_quality,
       steps = excluded.steps,
       energy_rating = excluded.energy_rating,
       workout_type = excluded.workout_type,
       life_happened = excluded.life_happened,
       run_distance_mi = excluded.run_distance_mi,
       run_duration_sec = excluded.run_duration_sec,
       finisher = excluded.finisher,
       notes = excluded.notes`,
    [
      entry.date,
      toSqlNumber(entry.weight),
      toSqlNumber(entry.waistInches),
      toSqlNumber(entry.calories),
      toSqlNumber(entry.protein),
      toSqlNumber(entry.water),
      toSqlNumber(entry.sleepHours),
      toSqlNumber(entry.sleepQuality),
      toSqlNumber(entry.steps),
      toSqlNumber(entry.energyRating),
      entry.workoutType,
      entry.lifeHappened ? 1 : 0,
      toSqlNumber(entry.runDistanceMi),
      toSqlNumber(entry.runDurationSec),
      entry.finisher,
      entry.notes,
    ]
  );
}

type SettingsRow = {
  id: 1;
  start_weight: number | null;
  goal_weight: number | null;
  height_inches: number | null;
  age: number | null;
  deficit_target: number | null;
  health_sync_enabled: number;
  training_days: string | null;
  run_days: string | null;
  equipment: string | null;
  variations: string | null;
  daily_reminder_min: number | null;
  weekly_reminder_min: number | null;
};

function rowToSettings(row: SettingsRow): Settings {
  return {
    id: 1,
    startWeight: row.start_weight,
    goalWeight: row.goal_weight,
    heightInches: row.height_inches,
    age: row.age,
    deficitTarget: row.deficit_target,
    // SQLite has no boolean type; stored as 0/1.
    healthSyncEnabled: row.health_sync_enabled === 1,
    trainingDays: parseTrainingDays(row.training_days),
    runDays: parseRunDays(row.run_days),
    equipment: parseEquipment(row.equipment),
    variations: parseVariations(row.variations),
    dailyReminderMin: row.daily_reminder_min,
    weeklyReminderMin: row.weekly_reminder_min,
  };
}

export async function getSettings(db: SQLiteDatabase): Promise<Settings> {
  const row = await db.getFirstAsync<SettingsRow>('SELECT * FROM settings WHERE id = 1');
  if (!row) {
    return {
      id: 1,
      startWeight: null,
      goalWeight: null,
      heightInches: null,
      age: null,
      deficitTarget: null,
      healthSyncEnabled: false,
      trainingDays: DEFAULT_TRAINING_DAYS,
      runDays: [],
      equipment: [...ALL_EQUIPMENT],
      variations: {},
      dailyReminderMin: null,
      weeklyReminderMin: null,
    };
  }
  return rowToSettings(row);
}

export async function updateSettings(db: SQLiteDatabase, settings: Omit<Settings, 'id'>): Promise<void> {
  await db.runAsync(
    `UPDATE settings SET start_weight = ?, goal_weight = ?, height_inches = ?, age = ?, deficit_target = ?,
       health_sync_enabled = ?, training_days = ?, run_days = ?, equipment = ?, variations = ?,
       daily_reminder_min = ?, weekly_reminder_min = ? WHERE id = 1`,
    [
      toSqlNumber(settings.startWeight),
      toSqlNumber(settings.goalWeight),
      toSqlNumber(settings.heightInches),
      toSqlNumber(settings.age),
      toSqlNumber(settings.deficitTarget),
      settings.healthSyncEnabled ? 1 : 0,
      serializeTrainingDays(settings.trainingDays),
      serializeWeekdays(settings.runDays),
      serializeEquipment(settings.equipment),
      serializeVariations(settings.variations),
      toSqlNumber(settings.dailyReminderMin),
      toSqlNumber(settings.weeklyReminderMin),
    ]
  );
}

/**
 * Writes just the finisher you landed on.
 *
 * Separate from upsertDailyEntry for the same reason setHealthSyncEnabled is: the wheel
 * lands while you are on the Lifting screen, and saving a whole daily entry from there
 * would write nulls over everything the Log screen owns. Inserts the row if the day has
 * not been logged yet -- spinning before logging is a perfectly ordinary order.
 */
export async function setFinisher(db: SQLiteDatabase, date: string, finisher: string | null): Promise<void> {
  await db.runAsync(
    `INSERT INTO daily_entries (date, finisher) VALUES (?, ?)
     ON CONFLICT(date) DO UPDATE SET finisher = excluded.finisher`,
    [date, finisher]
  );
}

/** Writes just the Health opt-in.
 *
 *  Separate from updateSettings on purpose: a switch should persist the instant you flip
 *  it, but saving the whole row then would also commit half-typed text fields sitting in
 *  the form. This touches one column and leaves the rest alone. */
export async function setHealthSyncEnabled(db: SQLiteDatabase, enabled: boolean): Promise<void> {
  await db.runAsync('UPDATE settings SET health_sync_enabled = ? WHERE id = 1', [enabled ? 1 : 0]);
}

type LiftEntryRow = {
  id: number;
  date: string;
  day_type: DayType;
  exercise_name: string;
  weight: number | null;
  load_label: string | null;
  reps: string | null;
  variation: string | null;
  assisted: number;
};

function rowToLiftEntry(row: LiftEntryRow): LiftEntry {
  return {
    id: row.id,
    date: row.date,
    dayType: row.day_type,
    exerciseName: row.exercise_name,
    weight: row.weight,
    loadLabel: row.load_label,
    reps: row.reps,
    variation: (row.variation as LiftEntry['variation']) ?? null,
    // SQLite has no boolean type; stored as 0/1.
    assisted: row.assisted === 1,
  };
}

export async function listLiftEntriesForExercise(
  db: SQLiteDatabase,
  exerciseName: string,
  limit = 12
): Promise<LiftEntry[]> {
  const rows = await db.getAllAsync<LiftEntryRow>(
    'SELECT * FROM lift_entries WHERE exercise_name = ? ORDER BY date DESC LIMIT ?',
    [exerciseName, limit]
  );
  return rows.map(rowToLiftEntry);
}

export async function listLiftEntriesForDate(
  db: SQLiteDatabase,
  date: string,
  dayType: DayType
): Promise<LiftEntry[]> {
  const rows = await db.getAllAsync<LiftEntryRow>(
    'SELECT * FROM lift_entries WHERE date = ? AND day_type = ?',
    [date, dayType]
  );
  return rows.map(rowToLiftEntry);
}

/** Every lift ever logged. Only the CSV export wants this -- the screens all read a single
 *  date or a single exercise, so nothing else should reach for an unbounded query. */
export async function listAllLiftEntries(db: SQLiteDatabase): Promise<LiftEntry[]> {
  const rows = await db.getAllAsync<LiftEntryRow>(
    'SELECT * FROM lift_entries ORDER BY date ASC, exercise_name ASC'
  );
  return rows.map(rowToLiftEntry);
}

/** Distinct dates that have any lift logged, within an inclusive range. Used by the weekly
 *  review so a session logged on the Lifting screen counts as a completed workout. */
export async function listLiftDatesInRange(
  db: SQLiteDatabase,
  startDate: string,
  endDate: string
): Promise<string[]> {
  const rows = await db.getAllAsync<{ date: string }>(
    'SELECT DISTINCT date FROM lift_entries WHERE date >= ? AND date <= ? ORDER BY date ASC',
    [startDate, endDate]
  );
  return rows.map((r) => r.date);
}

/**
 * Every distinct date with a lift logged, oldest first.
 *
 * Unbounded on purpose. The deload cycle counts consecutive trained weeks backwards, and a
 * windowed query would truncate a long streak and silently put the cycle out of step -- a
 * run of training longer than the window would restart the count at whatever the window
 * happened to be. Dates rather than rows keeps it to one small column.
 */
export async function listAllLiftDates(db: SQLiteDatabase): Promise<string[]> {
  const rows = await db.getAllAsync<{ date: string }>(
    'SELECT DISTINCT date FROM lift_entries ORDER BY date ASC'
  );
  return rows.map((r) => r.date);
}

/** The most recent session logged for an exercise *before* `beforeDate`, for showing
 *  "last time" alongside today's inputs. */
export async function getPreviousLiftEntry(
  db: SQLiteDatabase,
  exerciseName: string,
  beforeDate: string
): Promise<LiftEntry | null> {
  const row = await db.getFirstAsync<LiftEntryRow>(
    'SELECT * FROM lift_entries WHERE exercise_name = ? AND date < ? ORDER BY date DESC LIMIT 1',
    [exerciseName, beforeDate]
  );
  return row ? rowToLiftEntry(row) : null;
}

export async function upsertLiftEntry(
  db: SQLiteDatabase,
  entry: Omit<LiftEntry, 'id'>
): Promise<void> {
  await db.runAsync(
    `INSERT INTO lift_entries (date, day_type, exercise_name, weight, load_label, reps, variation, assisted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(date, exercise_name) DO UPDATE SET
       weight = excluded.weight,
       load_label = excluded.load_label,
       reps = excluded.reps,
       variation = excluded.variation,
       assisted = excluded.assisted,
       day_type = excluded.day_type`,
    [
      entry.date,
      entry.dayType,
      entry.exerciseName,
      toSqlNumber(entry.weight),
      entry.loadLabel,
      entry.reps,
      entry.variation,
      entry.assisted ? 1 : 0,
    ]
  );
}

export async function deleteLiftEntry(db: SQLiteDatabase, date: string, exerciseName: string): Promise<void> {
  await db.runAsync('DELETE FROM lift_entries WHERE date = ? AND exercise_name = ?', [date, exerciseName]);
}

/**
 * Overwrites everything on this device with the contents of a backup.
 *
 * Replace, not merge: "restore" has to mean the device ends up matching the backup, or
 * there is no way to get back to a state you recognize. Rows that exist here and not in
 * the backup are therefore deleted -- which is exactly why every caller confirms first.
 *
 * The whole thing is one transaction. The dangerous window is after the DELETEs and
 * before the last INSERT: a failure there without a transaction would leave you holding
 * neither your own data nor the backup's.
 *
 * Safe to call `withTransactionAsync` directly, like resetAllData -- its call site goes
 * through `serializeWrite`, so this is not already running as a queued task.
 */
export async function replaceAllData(db: SQLiteDatabase, payload: BackupPayload): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      DELETE FROM daily_entries;
      DELETE FROM lift_entries;
    `);
    // Row at a time rather than one batched statement: a year of entries would exceed
    // SQLite's bound-parameter limit, and the loop reuses the same validated SQL the
    // screens write through.
    for (const entry of payload.dailyEntries) {
      await upsertDailyEntry(db, entry);
    }
    for (const lift of payload.liftEntries) {
      await upsertLiftEntry(db, lift);
    }
    await updateSettings(db, payload.settings);
  });
}

export async function resetAllData(db: SQLiteDatabase): Promise<void> {
  // Wrapped in a transaction so a failure partway through (e.g. after the DELETEs but
  // before the settings UPDATE) rolls back instead of leaving a partial reset. Safe to
  // call withTransactionAsync directly here -- this function is already reached through
  // serializeWrite at its one call site, not from inside another queued task.
  await db.withTransactionAsync(async () => {
    await db.execAsync(`
      DELETE FROM daily_entries;
      DELETE FROM lift_entries;
      UPDATE settings SET start_weight = NULL, goal_weight = NULL, height_inches = NULL, age = NULL,
        deficit_target = ${DEFAULT_DEFICIT_CALORIES}, health_sync_enabled = 0,
        training_days = '${serializeTrainingDays(DEFAULT_TRAINING_DAYS)}', run_days = '',
        equipment = '${serializeEquipment(ALL_EQUIPMENT)}', variations = '',
        daily_reminder_min = NULL, weekly_reminder_min = NULL WHERE id = 1;
    `);
  });
}
