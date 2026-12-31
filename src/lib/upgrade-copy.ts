import { File, Paths } from 'expo-file-system';
import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * One copy of the database as it was before the last upgrade, for Restore from file to read.
 *
 * In documents rather than the cache: the system may empty the cache at any time.
 */

const COPY = /^before-upgrade-to-v\d+\.db(\.part)?$/;
/** Where SQLite's header keeps the low byte of `user_version`. */
const VERSION_BYTE = 63;

const copies = () => Paths.document.list().filter((item): item is File => COPY.test(item.name));

export function findUpgradeCopy(): File | null {
  try {
    return copies().find((file) => !file.name.endsWith('.part')) ?? null;
  } catch (error) {
    console.error('Failed to look for the pre-upgrade copy:', error);
    return null;
  }
}

export function deleteUpgradeCopies() {
  copies().forEach((file) => file.delete());
}

/** Never throws: each upgrade step already rolls back on failure, so a missing copy must not keep the app shut. */
export async function saveUpgradeCopy(db: SQLiteDatabase, target: number) {
  try {
    const version = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? 0;
    if (version === 0 || version >= target) return;

    const name = `before-upgrade-to-v${target}.db`;
    const copy = new File(Paths.document, name);
    // An upgrade that stopped part way has moved the version on; the copy from before it is the good one.
    if (copy.exists && (await copy.bytes())[VERSION_BYTE] < version) return;

    const part = new File(Paths.document, `${name}.part`);
    try {
      part.write(await db.serializeAsync());
      for (const old of copies()) if (old.name !== part.name) old.delete();
      // A new object: moving one changes where it points.
      part.moveSync(new File(Paths.document, name));
    } catch (error) {
      if (part.exists) part.delete();
      throw error;
    }
  } catch (error) {
    console.error('Failed to copy the database before upgrading:', error);
  }
}
