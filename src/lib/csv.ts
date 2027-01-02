import type { DailyEntry, LiftEntry } from '@/db/schema';

/**
 * CSV generation for the data export. Pure and native-free so it is fully testable;
 * the file writing and share sheet live in `export-file.ts`.
 *
 * Follows RFC 4180: CRLF line endings, and a field is quoted only when it contains a
 * comma, a quote or a line break, with embedded quotes doubled. Values are written
 * verbatim otherwise: these files are for reading, and the whole-database export is the faithful
 * copy. The one exception is free text that a spreadsheet would run as a formula; see `csvText`.
 */

/**
 * Byte order mark, prepended to every export.
 *
 * Excel assumes the system legacy encoding for a .csv unless a BOM says otherwise, which
 * mangles any accent or emoji in a note. Numbers and Google Sheets skip it silently.
 */
export const UTF8_BOM = '﻿';

/** RFC 4180 says CRLF. Excel is the fussiest consumer here and this is what it expects. */
const LINE_END = '\r\n';

const NEEDS_QUOTING = /[",\r\n]/;

/** Escapes one value. Null becomes an empty field, never the text "null". */
export function csvField(value: string | number | null): string {
  if (value == null) return '';
  const text = String(value);
  if (!NEEDS_QUOTING.test(text)) return text;
  return `"${text.replaceAll('"', '""')}"`;
}

const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * Free text for the file. A cell starting with = + - @ (or a tab or return) is run as a formula
 * when the file is opened in a spreadsheet, so it gets a leading apostrophe. Excel and Google
 * Sheets hide it and treat the cell as text; some other apps show it. The set is OWASP's; a leading
 * space or newline is not run as a formula by Excel. Only for text: a negative number is a number.
 */
export function csvText(value: string | null): string | null {
  return value != null && FORMULA_START.test(value) ? `'${value}` : value;
}

/**
 * Formats a number for the file.
 *
 * Rounds to two decimals to strip binary float noise (228.8 + 0.4 is 229.20000000000002),
 * then drops the trailing zeros so whole numbers stay whole. Non-finite values become
 * empty rather than the text "NaN", matching how null reads.
 */
export function csvNumber(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return '';
  return String(Number(value.toFixed(2)));
}

function toCsv(headers: readonly string[], rows: readonly (string | number | null)[][]): string {
  const lines = [headers.join(','), ...rows.map((row) => row.map(csvField).join(','))];
  return UTF8_BOM + lines.join(LINE_END);
}

export const DAILY_HEADERS = [
  'Date',
  'Weight (lb)',
  'Waist (in)',
  'Calories',
  'Protein (g)',
  'Water (oz)',
  'Sleep (hours)',
  'Sleep quality (1-5)',
  'Steps',
  'Energy (1-5)',
  'Workout',
  'Life happened',
  'Run (mi)',
  'Run time (s)',
  'Run effort',
  'Finisher',
  'Notes',
] as const;

export const LIFT_HEADERS = [
  'Date',
  'Day type',
  'Variation',
  'Exercise',
  'Weight (lb)',
  'Band',
  'Reps',
  'Assisted',
  'Reps in reserve',
] as const;

/** Every daily entry, oldest first. The builder owns the order rather than trusting its
 *  caller -- screens list newest-first, but a file read top to bottom should run forwards
 *  in time. Sorts a copy so the caller's array is untouched. */
export function buildDailyEntriesCsv(entries: readonly DailyEntry[]): string {
  const rows = [...entries]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((e) => [
      e.date,
      csvNumber(e.weight),
      csvNumber(e.waistInches),
      csvNumber(e.calories),
      csvNumber(e.protein),
      csvNumber(e.water),
      csvNumber(e.sleepHours),
      csvNumber(e.sleepQuality),
      csvNumber(e.steps),
      csvNumber(e.energyRating),
      csvText(e.workoutType),
      // Written as yes/no rather than 1/0: this is a file a human reads.
      e.lifeHappened ? 'yes' : 'no',
      csvNumber(e.runDistanceMi),
      // Seconds, matching the column, rather than the mm:ss the app shows. A spreadsheet
      // can divide a number; it cannot divide "29:42". Pace stays derived either way.
      csvNumber(e.runDurationSec),
      csvText(e.runEffort),
      csvText(e.finisher),
      csvText(e.notes),
    ]);
  return toCsv(DAILY_HEADERS, rows);
}

/** Every logged lift, oldest first and grouped by exercise within a day, so a session
 *  reads as a block. `reps` is stored comma-separated ("8,8,7,6") and so is quoted by
 *  csvField whenever it has a comma -- without that, one column would become four and shift every
 *  column after. A single count like "45s" has none and is written bare. */
export function buildLiftEntriesCsv(entries: readonly LiftEntry[]): string {
  const rows = [...entries]
    .sort((a, b) => a.date.localeCompare(b.date) || a.exerciseName.localeCompare(b.exerciseName))
    .map((e) => [
      e.date,
      csvText(e.dayType),
      csvText(e.variation),
      csvText(e.exerciseName),
      csvNumber(e.weight),
      csvText(e.loadLabel),
      csvText(e.reps),
      // yes/no rather than 1/0, and never blank: an unflagged set is a real "no".
      e.assisted ? 'yes' : 'no',
      // Blank for a session that was never rated, which is not the same as 0 -- zero is the
      // claim that the set went to failure.
      csvNumber(e.rir),
    ]);
  return toCsv(LIFT_HEADERS, rows);
}

/** e.g. `regymin-daily-2026-08-10.csv`. Dated so successive exports sit alongside each
 *  other in Files rather than overwriting, and sort chronologically. */
export function exportFileName(kind: 'daily' | 'lifts', date: string): string {
  return `regymin-${kind}-${date}.csv`;
}
