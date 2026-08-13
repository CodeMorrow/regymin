import Constants from 'expo-constants';
import type { SQLiteDatabase } from 'expo-sqlite';

import {
  getSettings,
  listAllLiftEntries,
  listDailyEntries,
  replaceAllData,
  serializeWrite,
} from '@/db/queries';
import { currentSession, recordBackupAt, signIn } from '@/lib/cloud-auth';
import {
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
export async function backupNow(db: SQLiteDatabase): Promise<BackupSummary> {
  const config = requireConfig();
  const session = await sessionOrSignIn(config);

  const [dailyEntries, liftEntries, settings] = await Promise.all([
    listDailyEntries(db),
    listAllLiftEntries(db),
    getSettings(db),
  ]);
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

  await writeBackupDocument(config, session, {
    json,
    createdAt,
    appVersion: appVersion(),
    schemaVersion: payload.schemaVersion,
  });
  await recordBackupAt(createdAt);
  return summarizeBackup(payload);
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

/** Overwrites the device with a backup that has already been fetched and shown. */
export async function restoreBackup(db: SQLiteDatabase, payload: BackupPayload): Promise<void> {
  await serializeWrite(() => replaceAllData(db, payload));
}
