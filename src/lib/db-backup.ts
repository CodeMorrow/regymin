import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * A full copy of the database, for keeping somewhere that is not this phone.
 *
 * Unlike the CSV exports this is the real thing — every table, every column, openable by any
 * SQLite tool and restorable byte for byte. The CSVs are for reading; this is for surviving
 * a lost phone.
 */

/** e.g. `regymin-backup-2026-08-12.db`. Dated so successive backups sit alongside each
 *  other rather than overwriting, and sort chronologically in Files. */
export function backupFileName(date: string): string {
  return `regymin-backup-${date}.db`;
}

/**
 * The database as bytes.
 *
 * `serializeAsync` rather than copying the file at `databasePath`, and the difference
 * matters: the database runs in WAL mode, so recent commits can still be sitting in the
 * `-wal` sidecar rather than the main file. Copying `regymin.db` alone would produce a
 * backup that looks complete and is silently missing your most recent days — exactly the
 * days you would most want back. Serializing asks SQLite for the whole logical database and
 * gets a consistent snapshot, WAL included, with no sidecar files to keep together.
 */
export async function serializeDatabase(db: SQLiteDatabase): Promise<Uint8Array> {
  return db.serializeAsync();
}
