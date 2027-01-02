import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Alert, Pressable, StyleSheet } from 'react-native';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { StatusText } from '@/components/status-text';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { isAppleSignInAvailable, lastBackupAt, signOut as signOutOfCloud, signedInUid } from '@/lib/cloud-auth';
import {
  BackupNeedsConfirmation,
  describeReplaced,
  describeSpan,
  type BackupSummary,
} from '@/lib/cloud-backup';
import {
  backupNow,
  deleteCloudBackup,
  isCloudConfigured,
  loadRemoteBackup,
  restoreBackup,
  signInToCloud,
  summarizeDevice,
} from '@/lib/cloud-sync';
import { formatDay } from '@/lib/dates';
import { CloudError } from '@/lib/firebase-rest';

/**
 * Off-device backup, as a card you operate rather than a thing that happens to you.
 *
 * Every action here is a button press. There is no background upload and no automatic
 * restore, because both would need a merge strategy, and a wrong merge on a dataset with
 * one copy is unrecoverable. What this buys is the thing the file export cannot: your data
 * comes back on a new phone by signing in, not by having remembered to save a file.
 */
export function CloudBackupCard({
  onRestored,
  onRestoring,
  disabled = false,
}: {
  onRestored: () => void | Promise<void>;
  /** True while a restore is writing, so the screen can stop anything that would write over it. */
  onRestoring?: (restoring: boolean) => void;
  /** Stand still while the screen is writing something this could replace, such as a Reset. */
  disabled?: boolean;
}) {
  const db = useSQLiteContext();
  const [uid, setUid] = useState<string | null>(null);
  const [lastBackup, setLastBackup] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | 'signin' | 'backup' | 'restore' | 'delete'>(null);
  const [note, setNoteText] = useState<string | null>(null);
  const [noteFailed, setNoteFailed] = useState(false);
  const setNote = (text: string | null, failed = false) => {
    setNoteText(text);
    setNoteFailed(failed);
  };
  const [appleAvailable, setAppleAvailable] = useState<boolean | null>(null);
  // The service rejected the sign-in: offer a new one in place of buttons that would fail again.
  const [rejected, setRejected] = useState(false);
  const configured = isCloudConfigured();

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        const [id, when, available] = await Promise.all([
          signedInUid(),
          lastBackupAt(),
          isAppleSignInAvailable(),
        ]);
        if (cancelled) return;
        setUid(id);
        setLastBackup(when);
        setAppleAvailable(available);
      })();
      return () => {
        cancelled = true;
      };
    }, [])
  );

  /** One place that turns a thrown error into something worth reading. CloudError already
   *  carries a message written for a person; anything else is a bug and gets a generic
   *  line plus a console entry. */
  const runCloud = async (kind: 'signin' | 'backup' | 'restore' | 'delete', task: () => Promise<void>) => {
    setBusy(kind);
    setNote(null);
    try {
      await task();
    } catch (error) {
      if (error instanceof CloudError) {
        if (error.code === 'unauthenticated') setRejected(true);
        setNote(error.message, true);
      } else if (isCancelledSignIn(error)) {
        // Dismissing the Apple sheet is a decision, not a failure. Saying nothing is right.
      } else {
        console.error('Cloud backup failed:', error);
        setNote('Something went wrong. Nothing on this device was changed.', true);
      }
    } finally {
      setBusy(null);
    }
  };

  const handleSignIn = (done: string) =>
    runCloud('signin', async () => {
      const id = await signInToCloud();
      // May be another account than before, whose backup time would be wrong here.
      setLastBackup(await lastBackupAt());
      setUid(id);
      setRejected(false);
      setNote(done);
    });

  const doBackup = async (replace: boolean) => {
    try {
      const summary = replace ? await backupNow(db, { replace: true }) : await backupNow(db);
      setUid(await signedInUid());
      setLastBackup(summary.createdAt);
      setNote(`Backed up ${summary.days} ${summary.days === 1 ? 'day' : 'days'} and ${summary.lifts} lifts.`);
    } catch (error) {
      // A question, not a failure: nothing was uploaded, and what happens next is yours to say.
      if (!(error instanceof BackupNeedsConfirmation)) throw error;
      Alert.alert(...describeReplace(error), [
        {
          text: 'Cancel',
          style: 'cancel',
          onPress: () => setNote('Nothing was uploaded. Your cloud backup is as it was.'),
        },
        { text: 'Replace backup', style: 'destructive', onPress: () => runCloud('backup', () => doBackup(true)) },
      ]);
    }
  };

  const handleBackup = () => runCloud('backup', () => doBackup(false));

  const handleRestore = () =>
    runCloud('restore', async () => {
      const remote = await loadRemoteBackup();
      setUid(await signedInUid());
      if (!remote) {
        setNote('There is no cloud backup for this account yet.');
        return;
      }
      const phone = await summarizeDevice(db);
      // Confirmed against what is actually in the backup, not against a promise about it:
      // the fetch and the validation have both already happened by this point. What the phone
      // holds is named too, since that is what the restore throws away.
      Alert.alert('Restore from cloud?', describeRestore(remote.summary, phone), [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Replace my data',
          style: 'destructive',
          onPress: () =>
            runCloud('restore', async () => {
              onRestoring?.(true);
              try {
                await restoreBackup(db, remote.payload);
                setNote(`Restored ${remote.summary.days} days and ${remote.summary.lifts} lifts.`);
                setLastBackup(remote.summary.createdAt || null);
                onRestored();
              } finally {
                onRestoring?.(false);
              }
            }),
        },
      ]);
    });

  const doDelete = () =>
    runCloud('delete', async () => {
      try {
        await deleteCloudBackup();
      } catch (error) {
        if (isCancelledSignIn(error)) return;
        if (error instanceof CloudError && error.code === 'unauthenticated') setRejected(true);
        else console.error('Deleting the cloud backup failed:', error);
        setNote('The backup could not be deleted. It is still there.', true);
        return;
      }
      setLastBackup(null);
      setNote('Cloud backup deleted. Your data on this phone is untouched.');
    });

  const handleDelete = () =>
    Alert.alert(
      'Delete your cloud backup?',
      'This permanently deletes the copy stored under your Apple ID. It cannot be undone. Everything on this phone stays, and you stay signed in. The next Back up now makes a new copy.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete backup', style: 'destructive', onPress: doDelete },
      ]
    );

  const handleSignOut = () =>
    runCloud('signin', async () => {
      await signOutOfCloud();
      setUid(null);
      setLastBackup(null);
      setNote('Signed out. Your data on this phone is untouched.');
    });

  if (!configured) {
    return (
      <Card style={styles.card}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          Cloud backup
        </ThemedText>
        <ThemedText type="small" themeColor="textMuted">
          This build has no Firebase project configured, so cloud backup is unavailable. The
          database export below still works.
        </ThemedText>
      </Card>
    );
  }

  const isBusy = busy != null || disabled;

  return (
    <Card style={styles.card}>
      <ThemedText type="sectionTitle" themeColor="textSecondary">
        Cloud backup
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        A copy of everything, kept under your Apple ID. This is the one that survives a lost
        phone — sign in on the new one and restore. The app does not encrypt it: your log, notes
        and settings, Health numbers included, are stored as readable text in the cloud
        project the app uses.
      </ThemedText>

      {appleAvailable === false ? (
        <ThemedText type="small" themeColor="textMuted">
          Sign in with Apple is not available here. Cloud backup needs a real build on an iOS
          device — it does not work in Expo Go.
        </ThemedText>
      ) : uid == null ? (
        <>
          <Button
            label={busy === 'signin' ? 'Signing in…' : 'Sign in with Apple'}
            onPress={() => handleSignIn('Signed in. Back up whenever you like.')}
            disabled={isBusy || appleAvailable == null}
          />
          <ThemedText type="small" themeColor="textMuted">
            Nothing is uploaded until you press Back up. Signing in only creates the account the
            backup belongs to.
          </ThemedText>
        </>
      ) : (
        <>
          <ThemedText type="small" themeColor="textSecondary">
            {lastBackup ? `Last backed up ${formatWhen(lastBackup)}.` : 'Signed in. Nothing backed up yet.'}
          </ThemedText>
          {rejected ? (
            <Button
              label={busy === 'signin' ? 'Signing in…' : 'Sign in again'}
              onPress={() => handleSignIn('Signed in. Try again.')}
              disabled={isBusy}
            />
          ) : (
            <>
              <Button
                label={busy === 'backup' ? 'Backing up…' : 'Back up now'}
                onPress={handleBackup}
                disabled={isBusy}
              />
              <Button
                label={busy === 'restore' ? 'Restoring…' : 'Restore from cloud'}
                variant="secondary"
                onPress={handleRestore}
                disabled={isBusy}
              />
              <ThemedText type="small" themeColor="textMuted">
                Restoring replaces everything on this phone with the backup. It is not a merge, and
                it cannot be undone.
              </ThemedText>
              <Pressable
                onPress={handleDelete}
                disabled={isBusy}
                style={({ pressed }) => [styles.delete, isBusy && styles.disabled, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={busy === 'delete' ? 'Deleting…' : 'Delete cloud backup'}
                accessibilityState={{ disabled: isBusy }}>
                <ThemedText type="defaultBold" themeColor="danger">
                  {busy === 'delete' ? 'Deleting…' : 'Delete cloud backup'}
                </ThemedText>
              </Pressable>
            </>
          )}
          <Button label="Sign out" variant="secondary" onPress={handleSignOut} disabled={isBusy} />
        </>
      )}

      {note ? (
        <StatusText type="small" themeColor={noteFailed ? 'danger' : 'accent'}>
          {note}
        </StatusText>
      ) : null}
    </Card>
  );
}

const counts = (summary: BackupSummary) =>
  `${summary.days} ${summary.days === 1 ? 'day' : 'days'} and ${summary.lifts} ${summary.lifts === 1 ? 'lift' : 'lifts'}`;

/** The title and body of the question asked before a backup replaces one it would shrink. */
function describeReplace(error: BackupNeedsConfirmation): [title: string, message: string] {
  if (error.reason === 'unreadable' || !error.stored) {
    return [
      "Replace a backup this app can't read?",
      `${error.message}\n\nBacking up now replaces it, and it cannot be recovered. It may hold data that a newer version of the app can read.`,
    ];
  }
  const { stored, local } = error;
  const span = describeSpan(stored);
  if (error.reason === 'different') {
    const n = error.missingDays.length;
    const shown = error.missingDays.slice(0, 3).map((d) => formatDay(d, { year: true })).join('; ') + (n > 3 ? ', ...' : '');
    return [
      'Replace your backup with different days?',
      `The backup in the cloud holds ${counts(stored)}${span}, with something logged on ${n} ${n === 1 ? 'day' : 'days'} this phone does not have (${shown}). This phone has ${counts(local)}.\n\n` +
        'Backing up now replaces it with what is on this phone, and the older backup cannot be recovered. ' +
        'If those days are on another device or an earlier install, restore first. That replaces anything logged on this phone since.',
    ];
  }
  if (error.reason === 'elsewhere') {
    return [
      'Replace a backup this phone may not have written?',
      `The backup in the cloud holds ${counts(stored)}${span}, saved ${formatWhen(stored.createdAt)}. This phone has no record of backing up or restoring it, so it may hold changes made on another device, or before you signed in. This phone has ${counts(local)}.\n\n` +
        'Backing up now replaces it with what is on this phone, and the older backup cannot be recovered. ' +
        'If you use another device, restore first. That replaces anything logged on this phone since.',
    ];
  }
  return [
    'Replace your backup with less?',
    `The backup in the cloud holds ${counts(stored)}${span}. This phone has ${counts(local)}.\n\n` +
      'Backing up now replaces it with what is on this phone, and the older backup cannot be recovered. ' +
      'If this is a new phone, restore first. That replaces anything logged on this phone since you installed.',
  ];
}

/** Spells out both halves of the trade: what arrives, and what it lands on top of. */
function describeRestore(summary: BackupSummary, phone: BackupSummary): string {
  return (
    `The backup holds ${summary.days} days and ${summary.lifts} lifts${describeSpan(summary)}, taken ${formatWhen(summary.createdAt)}.\n\n` +
    describeReplaced(phone)
  );
}

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'at an unknown time';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Apple throws with this code when the sheet is dismissed. It is not an error state. */
function isCancelledSignIn(error: unknown): boolean {
  return (error as { code?: string })?.code === 'ERR_REQUEST_CANCELED';
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two },
  delete: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.75 },
});
