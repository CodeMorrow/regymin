import { useState, useSyncExternalStore } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import { Alert, Pressable, StyleSheet } from 'react-native';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { CloudBackupCard } from '@/components/cloud-backup-card';
import { Screen } from '@/components/screen';
import { StatusText } from '@/components/status-text';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { getIsRestoring, setIsRestoring, subscribeDataGeneration } from '@/db/data-generation';
import { getSettings, listAllLiftEntries, listDailyEntries, resetAllData, serializeWrite } from '@/db/queries';
import { serializeRead } from '@/db/write-queue';
import { useAsyncAction } from '@/hooks/use-async-action';
import { useToday } from '@/hooks/use-today';
import { buildDailyEntriesCsv, buildLiftEntriesCsv, exportFileName } from '@/lib/csv';
import { describeReplaced, describeSpan, summarizeBackup, type BackupPayload } from '@/lib/cloud-backup';
import { restoreBackup, summarizeDevice } from '@/lib/cloud-sync';
import { backupFileName, serializeDatabase } from '@/lib/db-backup';
import { pickDatabaseFile } from '@/lib/db-file';
import { deleteExports, exportCsv, exportDatabaseFile } from '@/lib/export-file';
import { deleteUpgradeCopies, findUpgradeCopy } from '@/lib/upgrade-copy';
import { rescheduleReminders } from '@/lib/reminder-schedule';
import { clearReminders, ensureReminderPermission } from '@/lib/reminder-source';
import { REMINDERS_BLOCKED_NOTE } from '@/lib/reminders';

export default function BackupScreen() {
  const db = useSQLiteContext();
  const today = useToday();
  const [reminderNote, setReminderNote] = useState<string | null>(null);
  const { isBusy, run } = useAsyncAction();
  // Export gets its own instance: it only reads, so there is no reason for it to gray out a Reset.
  const { isBusy: isExporting, run: runExport } = useAsyncAction();
  const [exportNote, setExportNote] = useState<string | null>(null);
  const isRestoring = useSyncExternalStore(subscribeDataGeneration, getIsRestoring);
  // Only a launch writes one, so it cannot appear while this screen is up.
  const [hasUpgradeCopy, setHasUpgradeCopy] = useState(() => findUpgradeCopy() !== null);

  /**
   * Makes the phone's reminders match what a restore brought back.
   *
   * A restore replaces the settings column, but the OS holds its own copy of the schedule. On a new phone,
   * reminders would show as on and fire nothing; on a phone that already had its own schedule, the old one
   * would go on firing against settings that say something else. So the schedule is replaced either way --
   * cleared when the backup has them off -- and permission is asked for only when they are on.
   */
  const handleRestored = async () => {
    try {
      const restored = await serializeRead(() => getSettings(db));
      const times = { dailyMin: restored.dailyReminderMin, weeklyMin: restored.weeklyReminderMin };
      const turningOn = times.dailyMin != null || times.weeklyMin != null || restored.waterReminders;
      const permitted = !turningOn || (await ensureReminderPermission());
      const scheduled = await rescheduleReminders(db, times);
      // Blocked explains an unscheduled reminder better than the general line does.
      if (permitted && scheduled === false) throw new Error('Reminders were not scheduled');
      setReminderNote(permitted ? null : REMINDERS_BLOCKED_NOTE);
    } catch (error) {
      console.error('Failed to update reminders after a restore:', error);
      setReminderNote('Your data was restored, but the reminders could not be updated. Switch them off and on again under Reminders and Health.');
    }
  };

  /** The whole database, not a rendering of it. This is the one that survives a lost
   *  phone: the CSVs are for reading, this is for restoring. */
  const handleBackup = () => {
    runExport(
      async () => {
        setExportNote(null);
        const result = await exportDatabaseFile(backupFileName(today), await serializeRead(() => serializeDatabase(db)));
        setExportNote(
          result.status === 'shared'
            ? 'Backup handed to the share sheet. Check that it saved somewhere that is not this phone.'
            : `Sharing is unavailable here. File written to ${result.uri}`
        );
      },
      'Backup failed',
      'Your database could not be exported. Please try again.'
    );
  };

  const handleExportUpgradeCopy = () => {
    runExport(
      async () => {
        setExportNote(null);
        const copy = findUpgradeCopy();
        if (!copy) throw new Error('The pre-upgrade copy is gone');
        const result = await exportDatabaseFile('regymin-before-update.db', await copy.bytes());
        setExportNote(
          result.status === 'shared'
            ? 'Copy handed to the share sheet. Restore from file reads it.'
            : `Sharing is unavailable here. File written to ${result.uri}`
        );
      },
      'Export failed',
      'The copy could not be exported. Please try again.'
    );
  };

  const restoreFile = (payload: BackupPayload) =>
    run(
      async () => {
        setIsRestoring(true);
        try {
          await restoreBackup(db, payload);
          const { days, lifts } = summarizeBackup(payload);
          setExportNote(`Restored ${days} days and ${lifts} lifts.`);
          await handleRestored();
        } finally {
          setIsRestoring(false);
        }
      },
      'Restore failed',
      'That file could not be restored, so nothing was changed.'
    );

  const handleRestoreFile = () =>
    run(
      async () => {
        setExportNote(null);
        const picked = await pickDatabaseFile();
        if (!picked) return;
        if (!picked.ok) {
          Alert.alert('Cannot restore that file', picked.reason);
          return;
        }
        const file = summarizeBackup(picked.payload);
        Alert.alert(
          'Restore from this file?',
          `The file holds ${file.days} days and ${file.lifts} lifts${describeSpan(file)}.\n\n${describeReplaced(await summarizeDevice(db))}`,
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Replace my data', style: 'destructive', onPress: () => restoreFile(picked.payload) },
          ]
        );
      },
      'Restore failed',
      'That file could not be read, so nothing was changed.'
    );

  const handleExport = (kind: 'daily' | 'lifts') => {
    runExport(
      async () => {
        setExportNote(null);
        const csv =
          kind === 'daily'
            ? buildDailyEntriesCsv(await serializeRead(() => listDailyEntries(db)))
            : buildLiftEntriesCsv(await serializeRead(() => listAllLiftEntries(db)));

        const result = await exportCsv(exportFileName(kind, today), csv);
        // The share sheet never reports which target you picked, or whether you cancelled,
        // so this says the file was written -- not that it was saved anywhere.
        setExportNote(
          result.status === 'shared'
            ? `${kind === 'daily' ? 'Daily log' : 'Lifts'} exported.`
            : `Sharing is unavailable here. File written to ${result.uri}`
        );
      },
      'Export failed',
      'Your data could not be exported. Please try again.'
    );
  };

  const handleReset = () => {
    setExportNote(null);
    Alert.alert(
      'Reset all data?',
      'This permanently deletes every logged entry, lift, and setting. This cannot be undone. Choose Back up first to export a copy of the database. That file, or the cloud backup, can be restored from this screen.',
      [
        { text: 'Cancel', style: 'cancel' },
        // Not a step towards the wipe: it exports and stops, and Reset is pressed again after.
        { text: 'Back up first', onPress: handleBackup },
        {
          text: 'Reset',
          style: 'destructive',
          onPress: () =>
            run(
              async () => {
                await serializeWrite(() => resetAllData(db));
                // Only once the wipe has happened: a failed Reset must not cost the copy.
                let copyDeleted = true;
                try {
                  deleteUpgradeCopies();
                  setHasUpgradeCopy(false);
                } catch (error) {
                  console.error('Failed to delete the pre-upgrade copy:', error);
                  copyDeleted = false;
                }
                try {
                  deleteExports();
                } catch (error) {
                  console.error('Failed to delete the exported files:', error);
                  copyDeleted = false;
                }
                // Clearing the columns is only half of it: the notifications are held by
                // the OS, so a wipe that skipped this would leave the phone still asking
                // in the evening for numbers that no longer exist.
                await clearReminders();
                // Nothing else on this screen changes when the data goes.
                setExportNote(
                  copyDeleted
                    ? 'All data was reset.'
                    : 'All data was reset, but a copy of it left on this phone could not be deleted. Reset again to remove it.'
                );
              },
              'Reset failed',
              'Your data could not be reset. Please try again.'
            ),
        },
      ]
    );
  };

  const resetLocked = isBusy || isExporting || isRestoring;

  return (
    <Screen topInset={false}>
      <CloudBackupCard onRestored={handleRestored} onRestoring={setIsRestoring} disabled={isBusy || isRestoring} />
      {reminderNote ? (
        <StatusText type="small" themeColor="danger">
          {reminderNote}
        </StatusText>
      ) : null}

      <Card style={styles.exportCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          Export
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Your data otherwise lives only on this phone. The backup is the one that can restore
          it; the CSVs are for reading in a spreadsheet.
        </ThemedText>
        <Button
          label={isExporting ? 'Exporting…' : 'Back up database'}
          onPress={handleBackup}
          disabled={isExporting}
        />
        <ThemedText type="small" themeColor="textMuted">
          A complete copy — every table, openable by any SQLite tool. Save it to Files or iCloud
          Drive; Restore from file puts it back.
        </ThemedText>
        <Button
          label="Restore from file"
          variant="secondary"
          onPress={handleRestoreFile}
          disabled={resetLocked}
        />
        <Button
          label={isExporting ? 'Exporting…' : 'Export daily log'}
          variant="secondary"
          onPress={() => handleExport('daily')}
          disabled={isExporting}
        />
        <Button
          label={isExporting ? 'Exporting…' : 'Export lifts'}
          variant="secondary"
          onPress={() => handleExport('lifts')}
          disabled={isExporting}
        />
        {hasUpgradeCopy ? (
          <Button
            label="Export copy from before last update"
            variant="secondary"
            onPress={handleExportUpgradeCopy}
            // Not during a Reset, which is about to delete it.
            disabled={isExporting || isBusy}
          />
        ) : null}
        {/* Two files, not one: daily entries and lifts have different columns, and the
            share sheet takes a single file at a time. */}
        {exportNote ? (
          <StatusText type="small" themeColor="accent">
            {exportNote}
          </StatusText>
        ) : null}
      </Card>

      <Pressable
        onPress={handleReset}
        disabled={resetLocked}
        style={({ pressed }) => [styles.resetPressable, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel="Reset all data"
        accessibilityHint="Permanently deletes every logged entry, lift and setting"
        accessibilityState={{ disabled: resetLocked }}>
        <ThemedText themeColor="danger" type="defaultBold">
          Reset all data
        </ThemedText>
      </Pressable>
    </Screen>
  );
}

const styles = StyleSheet.create({
  resetPressable: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
  },
  pressed: { opacity: 0.7 },
  exportCard: { gap: Spacing.two },
});
