import { File } from 'expo-file-system';
import { deserializeDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import { getSettings, listAllLiftEntries, listDailyEntries } from '@/db/queries';
import { DATABASE_VERSION, migrateDbIfNeeded } from '@/db/schema';
import { buildBackup, encodeBackup, parseBackup, type ParseResult } from '@/lib/cloud-backup';

/** Reading a database export back, into the same shape a cloud restore writes. */

const NOT_OURS: ParseResult = { ok: false, reason: 'That file is not a Regymin database. Nothing was changed.' };

/** Lets the person pick an export and reads it; null if they cancelled. Never touches the app's own database. */
export async function pickDatabaseFile(): Promise<ParseResult | null> {
  const picked = await File.pickFileAsync();
  if (picked.canceled) return null;
  const bytes = await picked.result.bytes();
  // An export keeps the WAL mark in its header (bytes 18 and 19), and SQLite cannot open an in-memory
  // database that has it. 1 is the ordinary journal; the pages themselves are already complete.
  bytes.fill(1, 18, 20);
  try {
    const db = await deserializeDatabaseAsync(bytes);
    try {
      return await readDatabase(db);
    } finally {
      await db.closeAsync();
    }
  } catch (error) {
    console.error('Failed to read a database file:', error);
    return NOT_OURS;
  }
}

/** `db` is the in-memory copy, so upgrading it leaves the file as it was. */
async function readDatabase(db: SQLiteDatabase): Promise<ParseResult> {
  const version = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? 0;
  const tables = await db.getAllAsync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('daily_entries', 'lift_entries', 'settings')"
  );
  if (version < 1 || tables.length < 3) return NOT_OURS;
  if (version > DATABASE_VERSION) {
    return { ok: false, reason: 'That file was written by a newer version of Regymin. Update the app, then restore.' };
  }
  await migrateDbIfNeeded(db);
  // getSettings answers with defaults when the row is missing, which would replace real settings.
  if (!(await db.getFirstAsync('SELECT 1 FROM settings WHERE id = 1'))) return NOT_OURS;
  const [dailyEntries, liftEntries, { id: _id, ...settings }] = await Promise.all([
    listDailyEntries(db),
    listAllLiftEntries(db),
    getSettings(db),
  ]);
  // Through the cloud backup's own checks. No createdAt: this is not the stored backup, so restoring it
  // makes the next cloud backup ask before replacing that one.
  const payload = buildBackup({ dailyEntries, liftEntries, settings, appVersion: '', createdAt: '' });
  return parseBackup(JSON.parse(encodeBackup(payload)));
}
