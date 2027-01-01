import { useCallback, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { StyleSheet } from 'react-native';

import { Card } from '@/components/card';
import { LoadFailure } from '@/components/load-failure';
import { DisclosureRow, RowList } from '@/components/log-rows';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { FaultMenu } from '@/dev/fault-ui';
import { isFaultMenuEnabled } from '@/dev/faults';
import { useSettings } from '@/hooks/use-settings';
import { useTargets } from '@/hooks/use-targets';
import { CALORIE_FLOOR } from '@/lib/calculations';
import { lastBackupAt } from '@/lib/cloud-auth';
import { isHealthAvailable } from '@/lib/health-source';
import {
  backupSummary,
  bodySummary,
  equipmentSummary,
  reminderSummary,
  scheduleSummary,
  variationSummary,
} from '@/lib/settings-summary';

export default function SettingsMenu() {
  const router = useRouter();
  const { data, loadFailed, retry } = useSettings();
  const { targets } = useTargets(data);
  // Undefined until read: a summary that is not known is left out, never guessed.
  const [lastBackup, setLastBackup] = useState<string | null>();
  useFocusEffect(
    useCallback(() => {
      lastBackupAt().then(setLastBackup, (error) => console.error('Failed to read the last backup time:', error));
    }, [])
  );

  const s = loadFailed ? undefined : data?.settings;
  const row = (label: string, summary: string | undefined, path: '/settings/body' | '/settings/schedule' | '/settings/program' | '/settings/reminders' | '/settings/backup') => (
    <DisclosureRow label={label} summary={summary} onPress={() => router.push(path)} />
  );

  return (
    <Screen>
      <ThemedText type="title">Settings</ThemedText>

      {loadFailed ? <LoadFailure what="your settings" onRetry={retry} /> : null}

      {!loadFailed && data ? (
        <Card style={styles.targetsCard}>
          <ThemedText type="sectionTitle" themeColor="textSecondary">
            Daily targets
          </ThemedText>
          {targets == null ? (
            <ThemedText type="small" themeColor="textSecondary">
              Set your height and age under Body and targets, and log a weight, to see your daily targets.
            </ThemedText>
          ) : (
            <>
              <ThemedView style={styles.targetsRow}>
                <TargetStat label="Calories" value={`${targets.calorieTarget}`} />
                <TargetStat label="Protein" value={`${targets.proteinTarget}g`} />
                <TargetStat label="Fat" value={`${targets.fatTarget}g`} />
                <TargetStat label="Carbs" value={`${targets.carbTarget}g`} />
              </ThemedView>
              {targets.isBelowFloor ? (
                <ThemedText type="smallBold" themeColor="danger">
                  Under {CALORIE_FLOOR} cal/day, which the plan avoids. Consider a smaller deficit.
                </ThemedText>
              ) : null}
            </>
          )}
        </Card>
      ) : null}

      <RowList>
        {row('Body and targets', s && bodySummary(s), '/settings/body')}
        {row('Schedule', s && scheduleSummary(s), '/settings/schedule')}
        {row('Program variation', s && variationSummary(s), '/settings/program')}
        {row('Equipment', s && equipmentSummary(s), '/settings/program')}
      </RowList>
      <RowList>
        {row('Reminders', s && reminderSummary(s), '/settings/reminders')}
        {isHealthAvailable() || s?.healthSyncEnabled
          ? row('Apple Health', s && (s.healthSyncEnabled ? 'On' : 'Off'), '/settings/reminders')
          : null}
        {row('Backup and export', lastBackup === undefined ? undefined : backupSummary(lastBackup), '/settings/backup')}
      </RowList>

      {/* Last, and only in a build made with it: development, or the `preview` profile. */}
      {isFaultMenuEnabled() ? <FaultMenu /> : null}
    </Screen>
  );
}

function TargetStat({ label, value }: { label: string; value: string }) {
  return (
    <ThemedView style={styles.targetStat} accessible accessibilityLabel={`${label} ${value}`}>
      <ThemedText type="defaultBold" numberOfLines={1}>
        {value}
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
        {label}
      </ThemedText>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  targetsCard: { gap: Spacing.two },
  targetsRow: {
    flexDirection: 'row',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  // Transparent so the Card surface shows through -- ThemedView paints an opaque
  // background by default, which would tile over the card it sits on. minWidth:0 lets a
  // four-across row shrink on a narrow phone instead of overflowing.
  targetStat: {
    flex: 1,
    minWidth: 0,
    gap: Spacing.half,
    backgroundColor: 'transparent',
  },
});
