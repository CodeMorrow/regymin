import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

/**
 * Writes a CSV to disk and hands it to the system share sheet.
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

/**
 * Written to the cache directory, not documents.
 *
 * The file is a hand-off, not storage: the share sheet copies it into wherever you send it,
 * and anything left behind is the system's to reclaim. Putting exports in documents would
 * accumulate copies of your health data that nothing ever deletes.
 */
export async function exportCsv(fileName: string, contents: string): Promise<ExportResult> {
  const file = new File(Paths.cache, fileName);
  // Overwrite rather than fail: exporting twice in one day targets the same dated name,
  // and the second attempt should just work.
  file.create({ overwrite: true, intermediates: true });
  file.write(contents);

  if (!(await Sharing.isAvailableAsync())) {
    return { status: 'unavailable', uri: file.uri };
  }

  await Sharing.shareAsync(file.uri, {
    // Both are needed: UTI is what iOS reads, mimeType is what Android reads. Without the
    // UTI, iOS offers only a generic "file" and Files/Numbers don't appear as targets.
    UTI: 'public.comma-separated-values-text',
    mimeType: 'text/csv',
    dialogTitle: 'Export Regymin data',
  });

  return { status: 'shared' };
}
