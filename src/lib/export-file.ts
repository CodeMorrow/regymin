import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { takeFault } from '@/dev/faults';
/**
 * Writes a file to disk and hands it to the system share sheet.
 *
 * Kept apart from `csv.ts` for the same reason `health-source.ts` is kept apart from
 * `health.ts`: everything here touches the filesystem or a native module, so the logic
 * worth testing lives on the other side of that line.
 */

export type ExportResult =
  /** The share sheet opened. It never reports what you chose, or whether you cancelled. */
  | { status: 'shared' }
  /** No share sheet on this platform (web, or a simulator without one configured). */
  | { status: 'unavailable'; uri: string };

interface ShareTypes {
  /** iOS reads this. Without it the share sheet offers a generic "file" and Files does
   *  not appear as a target. */
  uti: string;
  /** Android reads this instead. */
  mimeType: string;
}

/**
 * Written to the cache directory, not documents.
 *
 * The file is a hand-off, not storage: the share sheet copies it into wherever you send it,
 * and anything left behind is the system's to reclaim. Putting exports in documents would
 * accumulate copies of your health data that nothing ever deletes.
 */
async function shareFile(file: File, types: ShareTypes): Promise<ExportResult> {
  // The first test is the developer menu. The file has already been written by now, so only
  // the hand-off is failed, which is what "no share sheet" really means.
  if (takeFault('export-unavailable') || !(await Sharing.isAvailableAsync())) {
    return { status: 'unavailable', uri: file.uri };
  }
  await Sharing.shareAsync(file.uri, {
    UTI: types.uti,
    mimeType: types.mimeType,
    dialogTitle: 'Export Regymin data',
  });
  return { status: 'shared' };
}

function stage(fileName: string): File {
  const file = new File(Paths.cache, fileName);
  // Overwrite rather than fail: exporting twice in one day targets the same dated name,
  // and the second attempt should just work.
  file.create({ overwrite: true, intermediates: true });
  return file;
}

export async function exportCsv(fileName: string, contents: string): Promise<ExportResult> {
  const file = stage(fileName);
  await file.write(contents);
  return shareFile(file, { uti: 'public.comma-separated-values-text', mimeType: 'text/csv' });
}

/**
 * Shares a complete copy of the database.
 *
 * `public.data` rather than a SQLite-specific type: iOS has no standard UTI for a database
 * file, and a made-up one makes the share sheet offer nothing at all.
 */
export async function exportDatabaseFile(fileName: string, bytes: Uint8Array): Promise<ExportResult> {
  const file = stage(fileName);
  // write() takes bytes as well as text; there is no separate writeBytes on File.
  await file.write(bytes);
  return shareFile(file, { uti: 'public.data', mimeType: 'application/x-sqlite3' });
}

/** What an export or "Export copy from before last update" leaves behind, which holds health data. */
const EXPORTED = /^regymin-.*\.(csv|db)$/;

export function deleteExports() {
  for (const item of Paths.cache.list()) if (item instanceof File && EXPORTED.test(item.name)) item.delete();
}
