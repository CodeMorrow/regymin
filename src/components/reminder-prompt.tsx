import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { rescheduleReminders } from '@/lib/reminder-schedule';
import { ensureReminderPermission, isReminderPermissionUnasked } from '@/lib/reminder-source';

/**
 * For a phone that got its reminder settings without iOS being asked (an iPhone or iCloud restore; the
 * app's own restores ask as they go), so nothing would fire. The question is put only on a tap.
 */
export function ReminderPrompt({ wanted }: { wanted: boolean }) {
  const db = useSQLiteContext();
  const [unasked, setUnasked] = useState(false);

  useFocusEffect(
    useCallback(() => {
      if (wanted) isReminderPermissionUnasked().then(setUnasked);
    }, [wanted])
  );

  if (!wanted || !unasked) return null;

  const turnOn = async () => {
    const allowed = await ensureReminderPermission();
    setUnasked(await isReminderPermissionUnasked());
    if (allowed) await rescheduleReminders(db);
  };

  return (
    <Card style={{ gap: Spacing.two }}>
      <ThemedText type="defaultBold">Reminders are off on this phone</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Your settings have them on, but this phone has not been asked to allow them.
      </ThemedText>
      <Button label="Turn on" onPress={turnOn} />
    </Card>
  );
}
