import { router } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef } from 'react';
import { Alert } from 'react-native';

import { getSettings } from '@/db/queries';
import { serializeRead } from '@/db/write-queue';
import { roundMeasurement } from '@/lib/measure';
import { rescheduleReminders } from '@/lib/reminder-schedule';
import { DRANK_ACTION, HALF_ACTION } from '@/lib/reminders';
import { drinkOz, logDrink, NOT_LOGGED, setLastDrink, STALE_DAY } from '@/lib/water';

/** Logs the drink a water reminder's button stands for. Renders nothing; the Water card shows it, with Undo. */
export function WaterResponder() {
  const db = useSQLiteContext();
  /** Deliveries already logged: the button that opened the app can reach both routes below. */
  const handled = useRef(new Set<string>());

  useEffect(() => {
    const answer = async ({ actionIdentifier, notification }: Notifications.NotificationResponse, opened: boolean) => {
      if (actionIdentifier !== DRANK_ACTION && actionIdentifier !== HALF_ACTION) return;
      const key = `${notification.request.identifier}@${notification.date}`;
      if (handled.current.has(key)) return;
      handled.current.add(key);
      try {
        // Cleared before logging: left in place it would be read, and logged, again at the next launch.
        Notifications.clearLastNotificationResponse();
        const asked = drinkOz(String(notification.request.content.data?.oz));
        if (asked == null) return;
        const settings = await serializeRead(() => getSettings(db)).catch((error) => {
          console.error('Failed to read settings for a water reminder:', error);
          return null;
        });
        if (!settings) {
          Alert.alert('Water not logged', "Regymin couldn't read its settings, so nothing was logged. Log it on Today.");
          return;
        }
        const { healthSyncEnabled } = settings;
        if (!healthSyncEnabled) {
          Alert.alert('Water not logged', 'Turn on Apple Health under Reminders and Health first.');
          return;
        }
        const drink = await logDrink(db, actionIdentifier === HALF_ACTION ? roundMeasurement(asked / 2) : asked);
        setLastDrink(drink);
        if (drink.dayFailed) Alert.alert('Saved to Health only', STALE_DAY);
      } catch (error) {
        console.error('Failed to log water from a reminder:', error);
        Alert.alert('Water not logged', NOT_LOGGED);
        return;
      }
      // A launch lands on Today by itself. Both calls: `dismissTo` closes a screen over the tabs but cannot
      // change tab, and `navigate` alone would stack a second set of tabs on that screen.
      if (!opened) {
        router.dismissTo('/');
        router.navigate('/');
      }
      // Not awaited: dozens of native calls, and it never throws.
      void rescheduleReminders(db);
    };

    const subscription = Notifications.addNotificationResponseReceivedListener((response) => void answer(response, false));
    const launch = Notifications.getLastNotificationResponse();
    if (launch) void answer(launch, true);
    return () => subscription.remove();
  }, [db]);

  return null;
}
