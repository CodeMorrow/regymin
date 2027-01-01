import type { SQLiteDatabase } from 'expo-sqlite';

import { EXERCISE_RENAMES, type Equipment, type ScheduledProgram, type Variation } from '@/constants/exercises';
import { saveUpgradeCopy } from '@/lib/upgrade-copy';

export const DB_NAME = 'regymin.db';

/** A program name, as stored. Open rather than a union: rows written by earlier versions
 *  carry retired names like 'Upper 1', and History has to keep showing them. The current
 *  programs are `ProgramName` in constants/exercises. */
export type DayType = string;

export const RUN_EFFORTS = ['Easy', 'Hard'] as const;
export type RunEffort = (typeof RUN_EFFORTS)[number];

export interface DailyEntry {
  date: string; // YYYY-MM-DD, primary key
  weight: number | null; // lb
  /** Waist circumference in inches. Measured weekly rather than daily, so most days are
   *  null -- and null must stay distinct from a real measurement, never coerced to 0. */
  waistInches: number | null;
  calories: number | null;
  protein: number | null; // grams
  water: number | null; // oz
  sleepHours: number | null;
  /** How well you slept, 1-5 subjective (see SLEEP_QUALITY_OPTIONS). Deliberately separate
   *  from sleepHours: eight bad hours and six good ones are different nights, and only the
   *  hours can come from a watch. */
  sleepQuality: number | null;
  steps: number | null;
  energyRating: number | null; // 1-5 subjective scale, see ENERGY_RATING_OPTIONS
  workoutType: string | null;
  /** Marks a day that went sideways for reasons outside the plan. Context only -- it is
   *  deliberately NOT excluded from any adherence denominator (see proteinAdherencePct).
   *
   *  Unlike every other optional column this is NOT NULL DEFAULT 0, and that is the right
   *  call: an unmarked day is genuinely "no, life did not happen", not "unknown". The
   *  measurements are nullable because a missing weight is an absence of data; a missing
   *  flag is a real answer. */
  lifeHappened: boolean;
  /** Miles run. Null on the great majority of days, and null must stay distinct from a
   *  zero-mile run in every average. */
  runDistanceMi: number | null;
  /** Seconds run. Seconds rather than a "32:10" string because pace is division, and
   *  division on text is where unit bugs live. Independent of the distance: a run you
   *  timed but did not measure is still a run. Pace is derived from the two and never
   *  stored -- see `runPace`. */
  runDurationSec: number | null;
  /** How hard the run felt. Null when you did not say: unrated, never easy. */
  runEffort: RunEffort | null;
  /** The finisher circuit you landed on, or null. There is no "skipped" value: the wheel
   *  has no skip wedge, and ending a session without spinning is the absence of a
   *  finisher rather than a finisher named after a refusal. */
  finisher: string | null;
  notes: string | null;
}

export interface LiftEntry {
  id: number;
  date: string; // YYYY-MM-DD
  dayType: DayType;
  exerciseName: string;
  /** Numeric load in pounds. Null for exercises loaded some other way, or not at all. */
  weight: number | null;
  /** Non-numeric load -- which band, by colour or level. Bands are not measured in pounds
   *  and never will be comparably, so they get a label rather than a number forced into
   *  `weight` where it would be averaged and formatted as a weight. */
  loadLabel: string | null;
  reps: string | null; // e.g. "8,8,7,6", "45s", "40yd"
  /** Which cut of the program this was logged under. Null for sets predating variations --
   *  they were all A, but saying so retroactively would claim a precision they never had. */
  variation: Variation | null;
  /** True when the set was assisted (a chair under a pull-up, say). Eight assisted reps
   *  and eight unassisted are different sets, and without this the history says they are
   *  the same. NOT NULL DEFAULT 0: an unflagged set is a real "no". */
  assisted: boolean;
  /**
   * Reps left in the tank at the end of the last set. 0 means it went to failure.
   *
   * Nullable, and null is not zero here in the strongest sense in the app: zero is the
   * claim "I could not have done another rep", which is a big claim, and every set logged
   * before this column existed makes no claim at all. The estimate reads an unrated set
   * exactly as it always did.
   */
  rir: number | null;
}

/** Calorie and protein targets are deliberately absent: they are derived from current
 *  weight via `calculateTargets`, not stored. `deficitTarget` is the one calorie knob --
 *  storing a target alongside the weight it's computed from would let the two disagree
 *  the moment weight changed, which is exactly what this app is meant to avoid. */
export interface Settings {
  id: 1;
  startWeight: number | null;
  goalWeight: number | null;
  heightInches: number | null;
  age: number | null;
  deficitTarget: number | null; // cal/day below maintenance
  /** Weekday numbers (0 = Sunday, JS convention) you intend to train. A recommendation the
   *  app schedules around, never a restriction -- a session logged on any other day counts
   *  exactly the same. */
  trainingDays: number[];
  /** Kit you have access to. Filters which exercises the app will offer as swaps. Empty is
   *  a real answer -- bodyweight only -- rather than a missing setting. */
  equipment: Equipment[];
  /** Which cut of each program you are running. Absent means A, which is the routine every
   *  already-logged set belongs to. */
  variations: Partial<Record<ScheduledProgram, Variation>>;
  /** Weekday numbers you intend to run, kept separate from `trainingDays` rather than
   *  folded in. The lifting programs deal themselves across the training days and cycle,
   *  so Monday is deliberately not always the same session -- dropping Run into that
   *  rotation would preserve the variety but mean you run on a different weekday every
   *  week, which is not what a run day is. Empty is a real answer: you may not run. */
  runDays: number[];
  /** Minutes past midnight for the evening "log today" prompt, or null for off. Null
   *  rather than a boolean and a time, which could contradict each other. */
  dailyReminderMin: number | null;
  /** Minutes past midnight on a Monday for the "your week is ready" prompt, or null. */
  weeklyReminderMin: number | null;
  /**
   * When and where you train, in your own words.
   *
   * Free text rather than a time picker, deliberately: "after work" and "first thing" are
   * real answers, and forcing a clock time would turn a plan you can keep into a
   * appointment you can miss. Nothing computes on these -- they are said back to you.
   */
  trainingTime: string | null;
  trainingPlace: string | null;
  /** Opt-in to reading Apple Health. Off until you turn it on, so the app never prompts
   *  for health permissions on first launch. */
  healthSyncEnabled: boolean;
  /** Ounces to drink a day, or null for no goal. */
  waterGoalOz: number | null;
  /** The switch on its own, so turning reminders off keeps the goal. */
  waterReminders: boolean;
}

/** A lift as backed up: everything except the local AUTOINCREMENT rowid, which is
 *  meaningless off this device. */
export type BackupLift = Omit<LiftEntry, 'id'>;

export interface BackupPayload {
  format: number;
  /** `PRAGMA user_version` when the backup was taken -- which columns it contains. */
  schemaVersion: number;
  createdAt: string; // ISO 8601
  appVersion: string;
  dailyEntries: DailyEntry[];
  liftEntries: BackupLift[];
  settings: Omit<Settings, 'id'>;
}

/** Bump this and append a matching step to `MIGRATIONS` for every schema change.
 *  Steps run in sequence, each in its own transaction with the version it ends on, so a database
 *  created at any older version catches up by replaying only the steps it hasn't seen yet. */
export const DATABASE_VERSION = 17;

/**
 * Every step from one version to the next, indexed by the version it starts from.
 *
 * A step is run, and the version it ends on is written, inside one transaction (see
 * `migrateDbIfNeeded`). So a step either happened or it did not: nothing here may be written to
 * assume a half-applied state, and nothing here needs to be re-runnable.
 */
export const MIGRATIONS: ((db: SQLiteDatabase) => Promise<void>)[] = [
  // v0 -> v1
  async (db) => {
    await db.execAsync(`
    CREATE TABLE IF NOT EXISTS daily_entries (
      date TEXT PRIMARY KEY,
      weight REAL,
      calories INTEGER,
      protein INTEGER,
      water REAL,
      sleep_hours REAL,
      steps INTEGER,
      workout_type TEXT,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS lift_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      day_type TEXT NOT NULL,
      exercise_name TEXT NOT NULL,
      weight REAL,
      reps TEXT,
      UNIQUE(date, exercise_name)
    );

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      start_weight REAL,
      goal_weight REAL,
      height_inches REAL,
      calorie_target INTEGER,
      protein_target INTEGER
    );

    INSERT OR IGNORE INTO settings (id, goal_weight, calorie_target, protein_target)
    VALUES (1, NULL, NULL, NULL);
    `);
  },
  // v1 -> v2
  async (db) => {
    // Nullable with no default: an unset energy rating is genuinely "not recorded",
    // which must stay distinguishable from a real low rating when averaging.
    await db.execAsync(`ALTER TABLE daily_entries ADD COLUMN energy_rating INTEGER;`);
  },
  // v2 -> v3
  async (db) => {
    // Calorie/protein targets become derived from current weight (see calculateTargets),
    // so the stored copies are dropped rather than left to drift out of sync with the
    // weight they were computed from. `age` is a new Mifflin-St Jeor input; `deficit_target`
    // replaces the manual calorie target as the single user-controlled calorie lever, and is
    // backfilled to the plan's default for anyone upgrading.
    await db.execAsync(`
    ALTER TABLE settings ADD COLUMN age INTEGER;
    ALTER TABLE settings ADD COLUMN deficit_target INTEGER;
    UPDATE settings SET deficit_target = 500 WHERE deficit_target IS NULL;
    ALTER TABLE settings DROP COLUMN calorie_target;
    ALTER TABLE settings DROP COLUMN protein_target;
    `);
  },
  // v3 -> v4
  async (db) => {
    // Defaults to off: a health-permission prompt on first launch, before you have any
    // reason to trust the app with it, is the fastest way to get permanently denied.
    await db.execAsync(`ALTER TABLE settings ADD COLUMN health_sync_enabled INTEGER NOT NULL DEFAULT 0;`);
  },
  // v4 -> v5
  async (db) => {
    // Nullable with no default, like energy_rating: waist is measured weekly, so most days
    // genuinely have none, and a default of 0 would read as a measurement in every average.
    await db.execAsync(`ALTER TABLE daily_entries ADD COLUMN waist_inches REAL;`);
  },
  // v5 -> v6
  async (db) => {
    // Nullable, like energy_rating: an unrated night is genuinely "not recorded", and it
    // cannot be backfilled from sleep_hours -- hours slept says nothing about how well.
    await db.execAsync(`ALTER TABLE daily_entries ADD COLUMN sleep_quality INTEGER;`);
  },
  // v6 -> v7
  async (db) => {
    // NOT NULL DEFAULT 0 rather than nullable, unlike the measurement columns: an unmarked
    // day is a real "no", not missing data, so every existing row is correctly false.
    await db.execAsync(`ALTER TABLE daily_entries ADD COLUMN life_happened INTEGER NOT NULL DEFAULT 0;`);
  },
  // v7 -> v8
  async (db) => {
    // NOT NULL with the Mon/Wed/Fri default, so every existing install lands on the
    // schedule the calorie math already assumed rather than on an empty week.
    await db.execAsync(`ALTER TABLE settings ADD COLUMN training_days TEXT NOT NULL DEFAULT '1,3,5';`);
    // The 4-day upper/lower split is replaced by the 3 catalog programs. Existing
    // lift_entries keep their old day_type verbatim -- rewriting them would claim you did
    // a program that did not exist at the time. Only exercises that genuinely continue
    // under a new name are renamed, so "last time" follows the movement.
    for (const [from, to] of Object.entries(EXERCISE_RENAMES)) {
      await db.runAsync('UPDATE lift_entries SET exercise_name = ? WHERE exercise_name = ?', [to, from]);
    }
  },
  // v8 -> v9
  async (db) => {
    await db.execAsync(`
    ALTER TABLE lift_entries ADD COLUMN load_label TEXT;
    ALTER TABLE lift_entries ADD COLUMN assisted INTEGER NOT NULL DEFAULT 0;
    `);
  },
  // v9 -> v10
  async (db) => {
    // Run distance and duration are nullable, like every other measurement: most days have
    // no run, and a default of 0 would read as a zero-mile run in any average. Duration is
    // seconds rather than a "32:10" string because pace is division, and division on text
    // is where unit bugs live. Pace itself is never stored -- it follows from these two, and
    // a stored copy could disagree with them (same reason the calorie targets are derived).
    //
    // `finisher` holds the circuit you landed on, or null. There is no "skipped" value and
    // deliberately so: the wheel has no skip wedge, because a wedge that randomly excuses
    // you makes skipping *assigned* rather than optional. Ending the session without
    // spinning is the normal other path, and it is simply the absence of a finisher.
    //
    // `run_days` is NOT NULL but defaults to empty, unlike training_days. An empty run
    // schedule is a real answer -- you may not run at all -- whereas an empty training week
    // is not a choice the app offers.
    await db.execAsync(`
    ALTER TABLE daily_entries ADD COLUMN run_distance_mi REAL;
    ALTER TABLE daily_entries ADD COLUMN run_duration_sec INTEGER;
    ALTER TABLE daily_entries ADD COLUMN finisher TEXT;
    ALTER TABLE settings ADD COLUMN run_days TEXT NOT NULL DEFAULT '';
    `);
  },
  // v10 -> v11
  async (db) => {
    // `equipment` defaults to everything the catalog assumes you have, so an existing
    // install sees no change: filtering exercises out of someone's programs on upgrade
    // would be a silent regression. An empty list is still a valid answer once chosen --
    // it means bodyweight only, which the library is stocked for.
    //
    // `variations` stores which cut of each program you are on, as program:letter pairs.
    // Empty means everyone starts on A, which is the routine that already has history.
    //
    // `lift_entries.variation` is nullable because every set logged before this migration
    // was variation A by definition, but recording that retroactively would claim a
    // precision the old rows never had.
    await db.execAsync(`
    ALTER TABLE settings ADD COLUMN equipment TEXT NOT NULL DEFAULT 'barbell,dumbbells,bench,bands,med ball,pull-up bar';
    ALTER TABLE settings ADD COLUMN variations TEXT NOT NULL DEFAULT '';
    ALTER TABLE lift_entries ADD COLUMN variation TEXT;
    `);
  },
  // v11 -> v12
  async (db) => {
    // Both nullable and both null by default, which means off. Null rather than a boolean
    // beside a time, so the switch and the hour cannot disagree about whether reminders
    // are on -- and off by default because an app that starts notifying you before you
    // asked is the fastest way to get its notifications turned off permanently.
    await db.execAsync(`
    ALTER TABLE settings ADD COLUMN daily_reminder_min INTEGER;
    ALTER TABLE settings ADD COLUMN weekly_reminder_min INTEGER;
    `);
  },
  // v12 -> v13
  async (db) => {
    // Reps in reserve, per session, describing the last set -- which is the one "how many
    // did you have left" naturally refers to.
    //
    // Nullable with no default, and that matters more here than anywhere else in the
    // schema: 0 is not "unknown", it is the claim that the set went to failure. Backfilling
    // zero would retroactively assert that every set ever logged was maximal, which would
    // rewrite five months of estimated maxes into numbers you never earned.
    await db.execAsync(`ALTER TABLE lift_entries ADD COLUMN rir INTEGER;`);
  },
  // v13 -> v14
  async (db) => {
    // An implementation intention: which days was already stored, when and where never
    // were. Nullable free text, because "after work" is a real answer and a clock time
    // would turn a plan into an appointment.
    await db.execAsync(`
    ALTER TABLE settings ADD COLUMN training_time TEXT;
    ALTER TABLE settings ADD COLUMN training_place TEXT;
    `);
  },
  // v14 -> v15
  async (db) => {
    // One row per date, program and exercise: keyed on date and exercise alone, a second program's
    // sets took over the first's row (item 30a). SQLite cannot drop a constraint, so the table is rebuilt.
    await db.execAsync(`
    CREATE TABLE lift_entries_v15 (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      day_type TEXT NOT NULL,
      exercise_name TEXT NOT NULL,
      weight REAL,
      reps TEXT,
      load_label TEXT,
      assisted INTEGER NOT NULL DEFAULT 0,
      variation TEXT,
      rir INTEGER,
      UNIQUE(date, day_type, exercise_name)
    );
    INSERT INTO lift_entries_v15 (id, date, day_type, exercise_name, weight, reps, load_label, assisted, variation, rir)
      SELECT id, date, day_type, exercise_name, weight, reps, load_label, assisted, variation, rir FROM lift_entries;
    DROP TABLE lift_entries;
    ALTER TABLE lift_entries_v15 RENAME TO lift_entries;
    `);
  },
  // v15 -> v16
  async (db) => {
    // Nullable with no default: a run you did not rate is unrated, not easy.
    await db.execAsync(`ALTER TABLE daily_entries ADD COLUMN run_effort TEXT;`);
  },
  // v16 -> v17
  async (db) => {
    // No goal and reminders off: nothing starts notifying until asked.
    await db.execAsync(`
    ALTER TABLE settings ADD COLUMN water_goal_oz REAL;
    ALTER TABLE settings ADD COLUMN water_reminders INTEGER NOT NULL DEFAULT 0;
    `);
  },
];

/**
 * What the provider runs on a freshly opened database. It never closes a database whose init threw,
 * so a failed upgrade would leave its connection open for every Try Again on the launch error screen.
 */
export async function initDatabase(db: SQLiteDatabase) {
  try {
    await saveUpgradeCopy(db, DATABASE_VERSION);
    await migrateDbIfNeeded(db);
  } catch (error) {
    // The upgrade's error is the one worth showing, not a failure to close after it.
    await db.closeAsync().catch(() => {});
    throw error;
  }
}

export async function migrateDbIfNeeded(db: SQLiteDatabase) {
  // Set unconditionally rather than inside the v0 block: WAL is a persistent property of
  // the database file, but re-asserting it is cheap and idempotent, and keeps the mode
  // from depending on which migration path a given install happened to take.
  await db.execAsync(`PRAGMA journal_mode = 'wal';`);

  const result = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const version = result?.user_version ?? 0;
  if (version >= DATABASE_VERSION) return;

  for (let from = version; from < DATABASE_VERSION; from++) {
    const migrate = MIGRATIONS[from];
    if (!migrate) throw new Error(`No migration from database version ${from}`);
    // The step and the version it ends on go in together, or not at all. The version used to be
    // written once, after every step, so a launch killed part way through left columns added and
    // the version unmoved; the next launch added them again, was refused ("duplicate column
    // name"), and so was every launch after it -- the database could never open again, and the
    // only way out was a reinstall, which takes the local data with it. SQLite rolls DDL and the
    // user_version header back together, so a failed step leaves the database exactly as it was
    // and the next launch simply runs it again. Nothing else touches the database while this
    // runs: it is the first thing the app does with it.
    await db.withTransactionAsync(async () => {
      await migrate(db);
      await db.execAsync(`PRAGMA user_version = ${from + 1};`);
    });
  }
}
