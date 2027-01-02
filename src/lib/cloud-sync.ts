import Constants from 'expo-constants';
import type { SQLiteDatabase } from 'expo-sqlite';

import {
  getSettings,
  listAllLiftEntries,
  listDailyEntries,
  replaceAllData,
  serializeWrite,
} from '@/db/queries';
import { serializeRead } from '@/db/write-queue';
import { currentSession, lastBackupAt, recordBackupAt, signIn } from '@/lib/cloud-auth';
import {
  BackupNeedsConfirmation,
  buildBackup,
  encodeBackup,
  exceedsBackupLimit,
  parseBackup,
  summarizeBackup,
  type BackupPayload,
  type BackupSummary,
} from '@/lib/cloud-backup';
import {
  CloudError,
  deleteBackupDocument,
  fetchBackupDocument,
  writeBackupDocument,
  type CloudSession,
  type FirebaseConfig,
} from '@/lib/firebase-rest';

/**
 * Backup, not sync.
 *
 * SQLite on the device stays the source of truth at all times. Nothing here ever writes to
 * the database on its own: a backup is a button, and a restore is a button plus a
 * confirmation that says out loud what it will overwrite. There is no merge, no conflict
 * resolution and no background upload, because none of those can be made trustworthy for a
 * dataset you have exactly one copy of.
 */

/** The Firebase project, from app config. Null when the app was built without it, which is
 *  a supported state -- everything else in the app works, and the Settings card says so. */
export function cloudConfig(): FirebaseConfig | null {
  const extra = Constants.expoConfig?.extra?.firebase as Partial<FirebaseConfig> | undefined;
  if (!extra?.apiKey || !extra?.projectId) return null;
  return { apiKey: extra.apiKey, projectId: extra.projectId };
}

export function isCloudConfigured(): boolean {
  return cloudConfig() != null;
}

function requireConfig(): FirebaseConfig {
  const config = cloudConfig();
  if (!config) {
    throw new CloudError('unknown', 'This build has no Firebase project configured, so backups are unavailable.');
  }
  return config;
}

function appVersion(): string {
  return Constants.expoConfig?.version ?? '0.0.0';
}

/** Signs in if needed, then hands the caller a live session. */
async function sessionOrSignIn(config: FirebaseConfig): Promise<CloudSession> {
  return (await currentSession(config)) ?? (await signIn(config));
}

export async function signInToCloud(): Promise<string> {
  return (await signIn(requireConfig())).uid;
}

/**
 * Reads the whole database and uploads it as one document.
 *
 * The read is not wrapped in a transaction. It does not need to be: nothing else in this
 * app writes while a button is held, and a backup that caught a half-written day would
 * still be a valid backup of a moment that genuinely existed.
 */
export async function backupNow(
  db: SQLiteDatabase,
  options: { replace?: boolean } = {}
): Promise<BackupSummary> {
  const config = requireConfig();
  const session = await sessionOrSignIn(config);

  const [dailyEntries, liftEntries, settings] = await serializeRead(() =>
    Promise.all([
      listDailyEntries(db),
      listAllLiftEntries(db),
      getSettings(db),
    ])
  );
  const { id: _id, ...settingsFields } = settings;

  const createdAt = new Date().toISOString();
  const payload = buildBackup({
    dailyEntries,
    liftEntries,
    settings: settingsFields,
    appVersion: appVersion(),
    createdAt,
  });
  const json = encodeBackup(payload);
  if (exceedsBackupLimit(json)) {
    // Reachable only after years of logging, but the alternative is a rejected write with
    // a Firestore error message about document size.
    throw new CloudError(
      'unknown',
      'Your data has outgrown a single cloud backup. Export the database file instead.'
    );
  }

  // Skipped only when the caller has already been told what it would replace and said yes.
  if (!options.replace) await refuseToLose(config, session, payload);

  await writeBackupDocument(config, session, {
    json,
    createdAt,
    appVersion: appVersion(),
    schemaVersion: payload.schemaVersion,
  });
  // The cloud copy is already replaced, so a keychain failure must not report the backup as failed;
  // the next backup just asks.
  await recordBackupAt(createdAt).catch(() => {});
  return summarizeBackup(payload);
}

/**
 * Throws `BackupNeedsConfirmation` if writing `local` would destroy something in the stored backup.
 *
 * Fewer days or fewer lifts is the test, not a ratio: a backup can shrink for an innocent reason
 * (a day was cleared), and the cost of asking then is one tap, where the cost of not asking when it
 * mattered is the only offsite copy. Contents are not compared, since any edit since the last backup
 * differs; instead a stored backup that is not the one this phone last wrote or restored is asked about,
 * which is how a second device's edits to a shared day are caught. A stored backup that cannot be read is asked about too, since unreadable is
 * not empty. A failure to fetch it at all is not swallowed: the backup fails, and nothing is
 * written, rather than overwriting what could not be looked at.
 */
async function refuseToLose(config: FirebaseConfig, session: CloudSession, payload: BackupPayload): Promise<void> {
  const local = summarizeBackup(payload);
  const stored = await fetchBackupDocument(config, session);
  if (!stored) return;

  let raw: unknown;
  try {
    raw = JSON.parse(stored.json);
  } catch {
    throw new BackupNeedsConfirmation('unreadable', local, null, 'The backup in the cloud is not readable.');
  }
  const result = parseBackup(raw);
  if (!result.ok) throw new BackupNeedsConfirmation('unreadable', local, null, result.reason);

  const was = summarizeBackup(result.payload);
  if (local.days < was.days || local.lifts < was.lifts) {
    throw new BackupNeedsConfirmation('smaller', local, was, 'This phone holds less than the backup in the cloud.');
  }
  // Counts alone miss a reset phone that has since logged more, or a second device on the account:
  // more days, but not the days the backup holds. Any day in the backup that this phone lacks is a
  // day a replace would lose.
  // A day counts if anything was logged on it, a lift included: lifting writes no daily row.
  const daysOf = (p: BackupPayload) => new Set([...p.dailyEntries, ...p.liftEntries].map((e) => e.date));
  const here = daysOf(payload);
  const missing = [...daysOf(result.payload)].filter((d) => !here.has(d)).sort();
  if (missing.length > 0) {
    throw new BackupNeedsConfirmation(
      'different',
      local,
      was,
      'The backup in the cloud holds days this phone does not have.',
      missing
    );
  }
  if (was.createdAt !== (await lastBackupAt())) {
    throw new BackupNeedsConfirmation(
      'elsewhere',
      local,
      was,
      'The backup in the cloud is not the one this phone last backed up or restored.'
    );
  }
}

export interface RemoteBackup {
  summary: BackupSummary;
  payload: BackupPayload;
}

/**
 * Fetches the stored backup and validates it, without touching the database.
 *
 * Split from the restore on purpose: the summary this returns is what the confirmation
 * dialog shows, so you decide whether to overwrite your data while looking at what is
 * actually in the backup rather than at a promise about it.
 */
export async function loadRemoteBackup(): Promise<RemoteBackup | null> {
  const config = requireConfig();
  const session = await sessionOrSignIn(config);

  const stored = await fetchBackupDocument(config, session);
  if (!stored) return null;

  let raw: unknown;
  try {
    raw = JSON.parse(stored.json);
  } catch {
    throw new CloudError('unknown', 'The stored backup is not readable. Nothing on this device was changed.');
  }

  const result = parseBackup(raw);
  if (!result.ok) throw new CloudError('unknown', result.reason);
  return { summary: summarizeBackup(result.payload), payload: result.payload };
}

/**
 * What this phone holds now, summarized like a backup: what a restore would throw away.
 *
 * Shown beside the backup's own summary, so an older backup cannot pass for a newer one. Reads only
 * the database: no sign-in, no network.
 */
export async function summarizeDevice(db: SQLiteDatabase): Promise<BackupSummary> {
  const [dailyEntries, liftEntries] = await serializeRead(() =>
    Promise.all([listDailyEntries(db), listAllLiftEntries(db)])
  );
  return summarizeBackup({ dailyEntries, liftEntries, createdAt: '' });
}

/** Overwrites the device with a backup that has already been fetched and shown. */
export async function restoreBackup(db: SQLiteDatabase, payload: BackupPayload): Promise<void> {
  await serializeWrite(() => replaceAllData(db, payload));
  // This phone now holds that backup, so the next backup is not "from elsewhere". The data is already
  // replaced, so a keychain failure must not report the restore as failed; the next backup just asks.
  // A file has no time, and recording '' forgets the last one: the file may be older than the stored copy.
  await recordBackupAt(payload.createdAt).catch(() => {});
}

/** Deletes the stored copy. The device and the sign-in are left alone. */
export async function deleteCloudBackup(): Promise<void> {
  const config = requireConfig();
  await deleteBackupDocument(config, await sessionOrSignIn(config));
  // Already deleted, so a keychain failure must not report that it is still there.
  await recordBackupAt('').catch(() => {});
}
