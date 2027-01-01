import type { SQLiteDatabase } from 'expo-sqlite';

import {
  ALL_EQUIPMENT,
  EXTRA_PROGRAMS,
  parseEquipment,
  parseVariations,
  serializeEquipment,
  serializeVariations,
} from '@/constants/exercises';
import { bumpDataGeneration } from '@/db/data-generation';
import { serializeWrite } from '@/db/write-queue';
import type { BackupPayload, DailyEntry, DayType, LiftEntry, RunEffort, Settings } from '@/db/schema';
import type { StrengthSet } from '@/lib/strength';
import {
  DEFAULT_DEFICIT_CALORIES,
  DEFAULT_TRAINING_DAYS,
  parseRunDays,
  parseTrainingDays,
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

export { serializeWrite };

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
  run_effort: string | null;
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
    runEffort: row.run_effort as RunEffort | null,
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

export async function getLastWeighInDate(db: SQLiteDatabase, onOrBefore: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ date: string | null }>(
    'SELECT MAX(date) as date FROM daily_entries WHERE weight IS NOT NULL AND date <= ?',
    [onOrBefore]
  );
  return row?.date ?? null;
}

export async function getLastWeightBefore(db: SQLiteDatabase, date: string): Promise<number | null> {
  const row = await db.getFirstAsync<{ weight: number }>(
    'SELECT weight FROM daily_entries WHERE weight IS NOT NULL AND date < ? ORDER BY date DESC LIMIT 1',
    [date]
  );
  return row?.weight ?? null;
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

/** Every writable column of a daily entry, and the column it lives in. The one place the
 *  mapping is stated, so a partial write cannot disagree with a whole one. */
const DAILY_COLUMNS = {
  weight: 'weight',
  waistInches: 'waist_inches',
  calories: 'calories',
  protein: 'protein',
  water: 'water',
  sleepHours: 'sleep_hours',
  sleepQuality: 'sleep_quality',
  steps: 'steps',
  energyRating: 'energy_rating',
  workoutType: 'workout_type',
  lifeHappened: 'life_happened',
  runDistanceMi: 'run_distance_mi',
  runDurationSec: 'run_duration_sec',
  runEffort: 'run_effort',
  finisher: 'finisher',
  notes: 'notes',
} as const satisfies Record<Exclude<keyof DailyEntry, 'date'>, string>;

type DailyField = keyof typeof DAILY_COLUMNS;

/** A day, or the part of one a screen actually owns. */
export type DailyEntryPatch = Partial<Omit<DailyEntry, 'date'>> & { date: string };

function bindDaily(field: DailyField, value: DailyEntry[DailyField]): string | number | null {
  // SQLite has no boolean type; stored as 0/1.
  if (field === 'lifeHappened') return value ? 1 : 0;
  if (typeof value === 'number') return toSqlNumber(value);
  return (value as string | null) ?? null;
}

/**
 * Writes a day, or only the columns given.
 *
 * Partial on purpose. A screen that holds a whole `DailyEntry` in React state and writes
 * all of it can erase a column it never displayed: the wheel writes the finisher from the
 * Lifting screen, and the Log screen -- mounted earlier, holding a stale null -- used to
 * put that back to null on its next save. Undefined means "not mine to write"; null still
 * means null, so a field can be cleared deliberately.
 */
export async function upsertDailyEntry(db: SQLiteDatabase, entry: DailyEntryPatch): Promise<void> {
  const fields = (Object.keys(DAILY_COLUMNS) as DailyField[]).filter((field) => entry[field] !== undefined);
  const columns = fields.map((field) => DAILY_COLUMNS[field]);
  const values = fields.map((field) => bindDaily(field, entry[field] as DailyEntry[DailyField]));

  // A date on its own is a real request -- it is how the wheel creates the row for a day
  // that has not been logged yet -- and an empty SET clause is not valid SQL.
  const update = columns.length
    ? `DO UPDATE SET ${columns.map((c) => `${c} = excluded.${c}`).join(', ')}`
    : 'DO NOTHING';

  await db.runAsync(
    `INSERT INTO daily_entries (date${columns.map((c) => `, ${c}`).join('')})
     VALUES (?${columns.map(() => ', ?').join('')})
     ON CONFLICT(date) ${update}`,
    [entry.date, ...values]
  );
}

/**
 * Moves a saved day's water by `oz`. A saved figure wins over Health on screen, so a drink logged
 * after the day was saved has to be added to it. A day with none stays NULL (NULL + n) and is left to Health.
 */
export async function addToSavedWater(db: SQLiteDatabase, date: string, oz: number): Promise<void> {
  await db.runAsync('UPDATE daily_entries SET water = MAX(0, ROUND(water + ?, 1)) WHERE date = ?', [
    oz,
    date,
  ]);
}

/**
 * Removes a day entirely.
 *
 * A mis-tapped date used to be permanent short of resetting the whole app, and it counted
 * toward both the weekly averages and the days-logged number -- so a wrong row quietly bent
 * two things the app asks you to trust.
 */
export async function deleteDailyEntry(db: SQLiteDatabase, date: string): Promise<void> {
  await db.runAsync('DELETE FROM daily_entries WHERE date = ?', [date]);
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
  training_time: string | null;
  training_place: string | null;
  water_goal_oz: number | null;
  water_reminders: number;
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
    trainingTime: row.training_time,
    trainingPlace: row.training_place,
    waterGoalOz: row.water_goal_oz,
    waterReminders: row.water_reminders === 1,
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
      trainingTime: null,
      trainingPlace: null,
      waterGoalOz: null,
      waterReminders: false,
    };
  }
  return rowToSettings(row);
}

export async function updateSettings(db: SQLiteDatabase, settings: Omit<Settings, 'id'>): Promise<void> {
  await db.runAsync(
    `UPDATE settings SET start_weight = ?, goal_weight = ?, height_inches = ?, age = ?, deficit_target = ?,
       health_sync_enabled = ?, training_days = ?, run_days = ?, equipment = ?, variations = ?,
       daily_reminder_min = ?, weekly_reminder_min = ?, training_time = ?, training_place = ?,
       water_goal_oz = ?, water_reminders = ? WHERE id = 1`,
    [
      toSqlNumber(settings.startWeight),
      toSqlNumber(settings.goalWeight),
      toSqlNumber(settings.heightInches),
      toSqlNumber(settings.age),
      toSqlNumber(settings.deficitTarget),
      settings.healthSyncEnabled ? 1 : 0,
      serializeWeekdays(settings.trainingDays),
      serializeWeekdays(settings.runDays),
      serializeEquipment(settings.equipment),
      serializeVariations(settings.variations),
      toSqlNumber(settings.dailyReminderMin),
      toSqlNumber(settings.weeklyReminderMin),
      settings.trainingTime,
      settings.trainingPlace,
      toSqlNumber(settings.waterGoalOz),
      settings.waterReminders ? 1 : 0,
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
  await upsertDailyEntry(db, { date, finisher });
}

/**
 * Writes just the two reminder times.
 *
 * Separate from updateSettings for the same reason setHealthSyncEnabled is: a switch should
 * take effect when you flip it, and saving the whole row from a switch would also commit
 * half-typed text fields sitting in the form.
 */
export async function setReminderTimes(
  db: SQLiteDatabase,
  times: { dailyMin: number | null; weeklyMin: number | null }
): Promise<void> {
  await db.runAsync('UPDATE settings SET daily_reminder_min = ?, weekly_reminder_min = ? WHERE id = 1', [
    toSqlNumber(times.dailyMin),
    toSqlNumber(times.weeklyMin),
  ]);
}

/** Writes just the water goal and its reminder switch; see `setReminderTimes`. */
export async function setWaterSettings(
  db: SQLiteDatabase,
  water: { goalOz: number | null; reminders: boolean }
): Promise<void> {
  await db.runAsync('UPDATE settings SET water_goal_oz = ?, water_reminders = ? WHERE id = 1', [
    toSqlNumber(water.goalOz),
    water.reminders ? 1 : 0,
  ]);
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
  rir: number | null;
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
    rir: row.rir,
  };
}

export async function listLiftEntriesForExercise(
  db: SQLiteDatabase,
  exerciseName: string,
  limit = 12
): Promise<LiftEntry[]> {
  const rows = await db.getAllAsync<LiftEntryRow>(
    'SELECT * FROM lift_entries WHERE exercise_name = ? ORDER BY date DESC, id DESC LIMIT ?',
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
    'SELECT * FROM lift_entries WHERE date = ? AND day_type = ? ORDER BY id',
    [date, dayType]
  );
  return rows.map(rowToLiftEntry);
}

/**
 * Every logged set, down to the columns an estimated max is drawn from.
 *
 * Unbounded like listAllLiftEntries, and for a reason a window cannot serve: a trend is the
 * last five sessions *per exercise*, which for a lift you train once a fortnight reaches
 * back months. What it does avoid is dragging the whole row -- id, day type, variation --
 * through the dashboard on every focus.
 */
export async function listLiftSets(db: SQLiteDatabase): Promise<StrengthSet[]> {
  const rows = await db.getAllAsync<{
    date: string;
    exercise_name: string;
    weight: number | null;
    load_label: string | null;
    reps: string | null;
    assisted: number;
    rir: number | null;
  }>('SELECT date, exercise_name, weight, load_label, reps, assisted, rir FROM lift_entries ORDER BY date ASC');
  return rows.map((row) => ({
    date: row.date,
    exerciseName: row.exercise_name,
    weight: row.weight,
    loadLabel: row.load_label,
    reps: row.reps,
    // SQLite has no boolean type; stored as 0/1.
    assisted: row.assisted === 1,
    rir: row.rir,
  }));
}

/** Every lift ever logged. Only the CSV export wants this -- the screens all read a single
 *  date or a single exercise, so nothing else should reach for an unbounded query. */
export async function listAllLiftEntries(db: SQLiteDatabase): Promise<LiftEntry[]> {
  const rows = await db.getAllAsync<LiftEntryRow>(
    'SELECT * FROM lift_entries ORDER BY date ASC, exercise_name ASC'
  );
  return rows.map(rowToLiftEntry);
}

/**
 * The SQL for "this row was a training session": not one of the extra programs.
 *
 * A mobility or core session is logged on the Lifting screen like any other, but it is not one of
 * your training days -- `isTrainingProgram` says so, and counting it would let a Tuesday stretch
 * read as 4 of 3 and advance the deload clock. Only the extras are left out, not everything that
 * is not a known program: a name from some older version stays counted, because dropping a
 * logged session from history is worse than counting an odd one.
 */
const TRAINING_SESSION = `day_type NOT IN (${EXTRA_PROGRAMS.map(() => '?').join(', ')})`;

/** Distinct dates with a training session logged, within an inclusive range. Used by the weekly
 *  review so a session logged on the Lifting screen counts as a completed workout. Mobility and
 *  core sessions are not training sessions here (see `TRAINING_SESSION`). */
export async function listLiftDatesInRange(
  db: SQLiteDatabase,
  startDate: string,
  endDate: string
): Promise<string[]> {
  const rows = await db.getAllAsync<{ date: string }>(
    `SELECT DISTINCT date FROM lift_entries WHERE date >= ? AND date <= ? AND ${TRAINING_SESSION} ORDER BY date ASC`,
    [startDate, endDate, ...EXTRA_PROGRAMS]
  );
  return rows.map((r) => r.date);
}

/**
 * Every distinct date with a training session logged, oldest first. Mobility and core sessions
 * are not training sessions here (see `TRAINING_SESSION`).
 *
 * Unbounded on purpose. The deload cycle counts consecutive trained weeks backwards, and a
 * windowed query would truncate a long streak and silently put the cycle out of step -- a
 * run of training longer than the window would restart the count at whatever the window
 * happened to be. Dates rather than rows keeps it to one small column.
 */
export async function listAllLiftDates(db: SQLiteDatabase): Promise<string[]> {
  const rows = await db.getAllAsync<{ date: string }>(
    `SELECT DISTINCT date FROM lift_entries WHERE ${TRAINING_SESSION} ORDER BY date ASC`,
    [...EXTRA_PROGRAMS]
  );
  return rows.map((r) => r.date);
}

/**
 * The days that have a lifting session on them, with the programs each was logged under.
 *
 * For History, which had no way to show what you actually lifted on a given day -- the row
 * showed a weight and a workout label, and the sets were unreachable from there.
 *
 * One row per date even if a day carries two programs, which the schema allows. `programs` lists
 * them all, most recently written first, so History can open each; `dayType` is the first, the
 * one the row is listed under, because the alternative is a History row that forks. A Mobility or
 * Core session never outranks a training program, whichever was written last (a Full Body day
 * with a stretch logged afterwards is a Full Body day); a day with only those is listed as the
 * last of them.
 */
export async function listLiftDays(
  db: SQLiteDatabase
): Promise<{ date: string; dayType: DayType; programs: DayType[] }[]> {
  const rows = await db.getAllAsync<{ date: string; day_type: DayType }>(
    // One row per date and program, ranked as above; the order does the choosing, so a day's first row is its listing.
    `SELECT date, day_type FROM lift_entries GROUP BY date, day_type
     ORDER BY date DESC, (${TRAINING_SESSION}) DESC, MAX(id) DESC`,
    [...EXTRA_PROGRAMS]
  );
  const days: { date: string; dayType: DayType; programs: DayType[] }[] = [];
  for (const r of rows) {
    const last = days[days.length - 1];
    if (last?.date === r.date) last.programs.push(r.day_type);
    else days.push({ date: r.date, dayType: r.day_type, programs: [r.day_type] });
  }
  return days;
}

/** The most recent session logged for an exercise *before* `beforeDate`, for showing
 *  "last time" alongside today's inputs. Where that date has a row under more than one program,
 *  `dayType`'s wins, else the newest. */
export async function getPreviousLiftEntry(
  db: SQLiteDatabase,
  exerciseName: string,
  beforeDate: string,
  dayType?: DayType
): Promise<LiftEntry | null> {
  const row = await db.getFirstAsync<LiftEntryRow>(
    'SELECT * FROM lift_entries WHERE exercise_name = ? AND date < ? ORDER BY date DESC, day_type = ? DESC, id DESC LIMIT 1',
    [exerciseName, beforeDate, dayType ?? null]
  );
  return row ? rowToLiftEntry(row) : null;
}

export async function upsertLiftEntry(
  db: SQLiteDatabase,
  entry: Omit<LiftEntry, 'id'>
): Promise<void> {
  await db.runAsync(
    `INSERT INTO lift_entries (date, day_type, exercise_name, weight, load_label, reps, variation, assisted, rir)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(date, day_type, exercise_name) DO UPDATE SET
       weight = excluded.weight,
       load_label = excluded.load_label,
       reps = excluded.reps,
       variation = excluded.variation,
       assisted = excluded.assisted,
       rir = excluded.rir`,
    [
      entry.date,
      entry.dayType,
      entry.exerciseName,
      toSqlNumber(entry.weight),
      entry.loadLabel,
      entry.reps,
      entry.variation,
      entry.assisted ? 1 : 0,
      toSqlNumber(entry.rir),
    ]
  );
}

/**
 * Only the row under this program: a day can hold sessions under more than one, and a screen that shows
 * one program has not seen the others, so it must not delete what it never loaded.
 */
export async function deleteLiftEntry(
  db: SQLiteDatabase,
  date: string,
  exerciseName: string,
  dayType: DayType
): Promise<void> {
  await db.runAsync('DELETE FROM lift_entries WHERE date = ? AND exercise_name = ? AND day_type = ?', [
    date,
    exerciseName,
    dayType,
  ]);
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
  bumpDataGeneration();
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
        training_days = '${serializeWeekdays(DEFAULT_TRAINING_DAYS)}', run_days = '',
        equipment = '${serializeEquipment(ALL_EQUIPMENT)}', variations = '',
        daily_reminder_min = NULL, weekly_reminder_min = NULL,
        training_time = NULL, training_place = NULL,
        water_goal_oz = NULL, water_reminders = 0 WHERE id = 1;
    `);
  });
  bumpDataGeneration();
}
