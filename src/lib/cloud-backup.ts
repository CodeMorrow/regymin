import { DATABASE_VERSION, RUN_EFFORTS } from '@/db/schema';
import { formatDay } from '@/lib/dates';
import type { BackupLift, BackupPayload, DailyEntry, LiftEntry, RunEffort, Settings } from '@/db/schema';
import { ALL_EQUIPMENT, VARIATIONS, parseEquipment, parseVariations, type Variation } from '@/constants/exercises';
import { linkedDay } from '@/lib/linked-day';
import { DEFAULT_TRAINING_DAYS, toFiniteOrNull } from '@/lib/calculations';
import { goalFrom } from '@/lib/water-goal';

/**
 * The shape of a cloud backup, and the rules for reading one back.
 *
 * Deliberately a plain JSON document rather than the .db file: a restore has to survive
 * being written by an older build of the app, and a schema-versioned object can be
 * upgraded on the way in. A binary database file can only be opened or not.
 *
 * Everything here is pure. Reading the database, talking to Firestore and writing the rows
 * back live elsewhere, so the part that decides what is safe to restore is the part that
 * can be tested exhaustively.
 */

/** The envelope. Bump only if the *outer* shape changes; the columns inside are tracked
 *  by `schemaVersion` instead. 2 writes rows as arrays under a list of column names (see `encodeBackup`);
 *  1, one object per row, is still read. */
export const BACKUP_FORMAT = 2;
const LEGACY_BACKUP_FORMAT = 1;

/** A Firestore document may not exceed 1 MiB, counting field names, the document path and
 *  internal overhead as well as the value. The payload therefore gets a budget below the
 *  limit rather than up against it. Measured (see cloud-backup-test). */
export const MAX_BACKUP_BYTES = 900_000;

export type { BackupLift, BackupPayload } from '@/db/schema';

export type ParseResult =
  | { ok: true; payload: BackupPayload }
  | { ok: false; reason: string };

export interface BackupInput {
  dailyEntries: DailyEntry[];
  liftEntries: LiftEntry[];
  settings: Omit<Settings, 'id'>;
  appVersion: string;
  createdAt: string;
}

export function buildBackup(input: BackupInput): BackupPayload {
  return {
    format: BACKUP_FORMAT,
    schemaVersion: DATABASE_VERSION,
    createdAt: input.createdAt,
    appVersion: input.appVersion,
    dailyEntries: input.dailyEntries.map((entry) => dailyEntryFields({ ...entry })),
    liftEntries: input.liftEntries.map(({ id: _id, ...lift }) => lift),
    settings: {
      ...settingsFields(input.settings),
      variations: input.settings.variations,
    },
  };
}

/**
 * The wire form: each field name once, then every row as an array in that order. Repeating the names on every
 * row was most of a lift's bytes. `parseBackup` rebuilds the same records and validates them as ever.
 */
export function encodeBackup(payload: BackupPayload): string {
  const { dailyEntries, liftEntries, ...rest } = payload;
  const daily = toColumns(dailyEntries);
  const lifts = toColumns(liftEntries);
  return JSON.stringify({
    ...rest,
    dailyColumns: daily.columns,
    dailyRows: daily.rows,
    liftColumns: lifts.columns,
    liftRows: lifts.rows,
  });
}

/** The union of the rows' keys, so a row with an extra key loses nothing; a key a row lacks is written as null. */
function toColumns(rows: readonly object[]) {
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return {
    columns,
    rows: rows.map((row) => columns.map((column) => (row as Record<string, unknown>)[column])),
  };
}

/** The records of a stored document in either format; undefined when it holds no such list. A row that is not
 *  an array passes through as it is, for the checks in `parseBackup` to refuse. */
function storedRows(raw: Record<string, unknown>, key: 'daily' | 'lift'): unknown[] | undefined {
  if (raw.format === LEGACY_BACKUP_FORMAT) {
    const rows = raw[`${key}Entries`];
    return Array.isArray(rows) ? rows : undefined;
  }
  const columns = raw[`${key}Columns`];
  const rows = raw[`${key}Rows`];
  if (!Array.isArray(columns) || !Array.isArray(rows)) return undefined;
  return rows.map((row) =>
    Array.isArray(row) ? Object.fromEntries(columns.map((column, index) => [column, row[index]])) : row
  );
}

export function backupByteLength(json: string): number {
  // UTF-8 bytes, not characters: the limit is on bytes, and one emoji in a note is one
  // character and four bytes.
  return new TextEncoder().encode(json).length;
}

export function exceedsBackupLimit(json: string): boolean {
  return backupByteLength(json) > MAX_BACKUP_BYTES;
}

export interface BackupSummary {
  days: number;
  lifts: number;
  firstDate: string | null;
  lastDate: string | null;
  createdAt: string;
}

export function describeSpan(summary: BackupSummary): string {
  return summary.firstDate && summary.lastDate ? ` covering ${formatDay(summary.firstDate, { year: true })} to ${formatDay(summary.lastDate, { year: true })}` : '';
}

/** The second half of a restore's question: what it would land on top of. */
export function describeReplaced(phone: BackupSummary): string {
  const holds =
    phone.days === 0 && phone.lifts === 0
      ? 'This phone holds nothing yet.'
      : `This phone holds ${phone.days} days and ${phone.lifts} lifts${describeSpan(phone)}.`;
  return `${holds}\n\nEverything currently on this phone will be replaced. This cannot be undone.`;
}

/**
 * Raised instead of overwriting the stored backup, when doing so would lose something.
 *
 * The cloud holds one document, and it is the only copy that survives a lost phone. Three things
 * make replacing it a decision rather than a tap: this phone holds less than the backup does
 * (a new phone that has not restored yet, or a phone that was just reset), the stored backup is
 * not the one this phone last wrote or restored ('elsewhere': another device, or a sign-in since),
 * or the stored backup cannot be read by this build -- which is not the same as it being empty, since it may hold data
 * from a newer version of the app.
 */
export class BackupNeedsConfirmation extends Error {
  constructor(
    readonly reason: 'smaller' | 'different' | 'elsewhere' | 'unreadable',
    /** What this phone would upload. */
    readonly local: BackupSummary,
    /** What is stored now; null when it could not be read. */
    readonly stored: BackupSummary | null,
    message: string,
    /** For 'different': the days the stored backup holds that this phone does not, oldest first. */
    readonly missingDays: readonly string[] = []
  ) {
    super(message);
    this.name = 'BackupNeedsConfirmation';
  }
}

/** What to show before overwriting anything, so a restore is a decision rather than a leap. */
export function summarizeBackup(
  payload: Pick<BackupPayload, 'dailyEntries' | 'liftEntries' | 'createdAt'>
): BackupSummary {
  // The span covers every day with anything on it: a lift-only day is in the backup too, and a span that
  // left it out would sit beside a list of days that fall outside it.
  const dates = [...payload.dailyEntries, ...payload.liftEntries].map((e) => e.date).sort();
  return {
    days: payload.dailyEntries.length,
    lifts: payload.liftEntries.length,
    firstDate: dates[0] ?? null,
    lastDate: dates[dates.length - 1] ?? null,
    createdAt: payload.createdAt,
  };
}

/**
 * Validates a stored document and normalizes it into exactly the app's shape.
 *
 * Two kinds of problem, handled differently on purpose:
 *
 * - Something is missing or wrong in a way that would *lose* data -- an entry with no date,
 *   a backup from a newer schema carrying columns this build cannot store. These reject the
 *   whole restore. Silently dropping rows is the precise failure a backup exists to prevent.
 * - Something is merely absent because an older build never wrote it. These get the same
 *   default the migration gave existing rows.
 */
export function parseBackup(raw: unknown): ParseResult {
  if (!isRecord(raw)) return fail('This is not a Regymin backup.');
  if (raw.format !== BACKUP_FORMAT && raw.format !== LEGACY_BACKUP_FORMAT) {
    return fail('This backup uses a format Regymin does not recognize.');
  }
  const schemaVersion = numberOr(raw.schemaVersion, 0);
  if (schemaVersion > DATABASE_VERSION) {
    return fail('This backup was written by a newer version of Regymin. Update the app, then restore.');
  }
  const dailyRows = storedRows(raw, 'daily');
  if (!dailyRows) return fail('This backup has no daily entries.');
  const liftRows = storedRows(raw, 'lift');
  if (!liftRows) return fail('This backup has no lift entries.');
  if (!isRecord(raw.settings)) return fail('This backup has no settings.');

  const dailyEntries: DailyEntry[] = [];
  for (const [index, row] of dailyRows.entries()) {
    // 1-based: the message is read by a person deciding whether to trust the file.
    if (!isRecord(row) || typeof row.date !== 'string' || row.date === '') {
      return fail(`Daily entry ${index + 1} has no date, so this backup cannot be restored.`);
    }
    if (linkedDay(row.date) === null) {
      return fail(`Daily entry ${index + 1} has a date that is not a real day, so this backup cannot be restored.`);
    }
    dailyEntries.push(dailyEntryFields(row));
  }

  const liftEntries: BackupLift[] = [];
  for (const [index, row] of liftRows.entries()) {
    if (!isRecord(row) || typeof row.date !== 'string' || row.date === '') {
      return fail(`Lift ${index + 1} has no date, so this backup cannot be restored.`);
    }
    if (linkedDay(row.date) === null) {
      return fail(`Lift ${index + 1} has a date that is not a real day, so this backup cannot be restored.`);
    }
    if (typeof row.exerciseName !== 'string' || row.exerciseName === '') {
      return fail(`Lift ${index + 1} has no exercise name, so this backup cannot be restored.`);
    }
    liftEntries.push(liftFields(row));
  }

  return {
    ok: true,
    payload: {
      format: BACKUP_FORMAT,
      schemaVersion,
      createdAt: stringOr(raw.createdAt, ''),
      appVersion: stringOr(raw.appVersion, ''),
      dailyEntries,
      liftEntries,
      settings: settingsFields(raw.settings),
    },
  };
}

/** Rebuilds an entry field by field, so a stored document can never introduce a key the
 *  app does not have -- the parsed value goes straight into an INSERT. */
function dailyEntryFields(row: Record<string, unknown>): DailyEntry {
  return {
    date: String(row.date),
    weight: num(row.weight),
    waistInches: num(row.waistInches),
    calories: num(row.calories),
    protein: num(row.protein),
    water: num(row.water),
    sleepHours: num(row.sleepHours),
    sleepQuality: num(row.sleepQuality),
    steps: num(row.steps),
    energyRating: num(row.energyRating),
    workoutType: nullableString(row.workoutType),
    lifeHappened: bool(row.lifeHappened),
    runDistanceMi: num(row.runDistanceMi),
    runDurationSec: num(row.runDurationSec),
    runEffort: runEffortOf(row.runEffort),
    finisher: nullableString(row.finisher),
    notes: nullableString(row.notes),
  };
}

function liftFields(row: Record<string, unknown>): BackupLift {
  return {
    date: String(row.date),
    dayType: stringOr(row.dayType, ''),
    exerciseName: String(row.exerciseName),
    weight: num(row.weight),
    loadLabel: nullableString(row.loadLabel),
    reps: nullableString(row.reps),
    variation: variationOf(row.variation),
    assisted: bool(row.assisted),
    // Absent in a backup taken before v13, and absent means unrated -- never zero, which
    // would claim every restored set went to failure.
    rir: num(row.rir),
  };
}

function settingsFields(row: Record<string, unknown>): Omit<Settings, 'id'> {
  const days = Array.isArray(row.trainingDays)
    ? row.trainingDays.map((d) => num(d)).filter((d): d is number => d != null)
    : [];
  return {
    startWeight: num(row.startWeight),
    goalWeight: num(row.goalWeight),
    heightInches: num(row.heightInches),
    age: num(row.age),
    deficitTarget: num(row.deficitTarget),
    // A week with no training days is not a schedule the app can lay out, so an empty or
    // absent list falls back to the recommendation rather than to nothing.
    trainingDays: days.length > 0 ? days : DEFAULT_TRAINING_DAYS,
    // A list that is there, empty included, is the answer ("bodyweight only"). A backup with no
    // list at all (from before schema v11, which is when the column arrived) takes what a fresh
    // install starts on, everything the catalog assumes, rather than offering only bodyweight swaps on
    // a phone that never said so. Unlike runDays, where an empty schedule is the safe reading of nothing.
    equipment: Array.isArray(row.equipment) ? parseEquipment(row.equipment.join(',')) : [...ALL_EQUIPMENT],
    // Same line as runDays for variations: absent means unset, never a default invented on the way back in.
    variations: parseVariations(typeof row.variations === 'string' ? row.variations : serializeUnknown(row.variations)),
    // No fallback, unlike trainingDays: an empty run schedule is a real answer, and a
    // backup taken before runs existed must not come back claiming you run three days a week.
    runDays: Array.isArray(row.runDays)
      ? row.runDays.map((d) => num(d)).filter((d): d is number => d != null)
      : [],
    dailyReminderMin: num(row.dailyReminderMin),
    weeklyReminderMin: num(row.weeklyReminderMin),
    trainingTime: nullableString(row.trainingTime),
    trainingPlace: nullableString(row.trainingPlace),
    healthSyncEnabled: bool(row.healthSyncEnabled),
    waterGoalOz: goalFrom(num(row.waterGoalOz)),
    waterReminders: bool(row.waterReminders),
  };
}

/** A stored variation letter, or null for anything else -- including sets logged before
 *  variations existed, which were all A but never said so. */
function runEffortOf(value: unknown): RunEffort | null {
  return RUN_EFFORTS.find((effort) => effort === value) ?? null;
}

function variationOf(value: unknown): Variation | null {
  return typeof value === 'string' && (VARIATIONS as readonly string[]).includes(value)
    ? (value as Variation)
    : null;
}

/** Variations round-trip as the same `program:letter` string the column holds, but a
 *  hand-edited backup could carry the object form instead. */
function serializeUnknown(value: unknown): string {
  if (!isRecord(value)) return '';
  return Object.entries(value)
    .map(([program, variation]) => `${program}:${String(variation)}`)
    .join(',');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(reason: string): ParseResult {
  return { ok: false, reason };
}

/** Anything that is not a finite number becomes a missing measurement. JSON cannot carry
 *  NaN or Infinity, so a build that tried arrives as null or as the string "NaN". */
function num(value: unknown): number | null {
  return typeof value === 'number' ? toFiniteOrNull(value) : null;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** SQLite stores booleans as 0/1, so a 1 from a hand-edited backup has to become `true`
 *  rather than stay a number the app would then compare with ===. */
function bool(value: unknown): boolean {
  return value === true || value === 1;
}
