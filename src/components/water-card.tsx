import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Alert, StyleSheet } from 'react-native';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { StatusText } from '@/components/status-text';
import { ThemedText } from '@/components/themed-text';
import { ThemedTextInput } from '@/components/themed-text-input';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { getSettings } from '@/db/queries';
import { serializeRead } from '@/db/write-queue';
import { useAsyncAction } from '@/hooks/use-async-action';
import { useTheme } from '@/hooks/use-theme';
import { toDateKey } from '@/lib/dates';
import { isHealthAvailable } from '@/lib/health-source';
import { rescheduleReminders } from '@/lib/reminder-schedule';
import {
  drinkOz,
  getLastDrink,
  logDrink,
  MAX_DRINK_OZ,
  NOT_LOGGED,
  setLastDrink,
  STALE_DAY,
  subscribeDrinkMoves,
  subscribeLastDrink,
  undoDrink,
  waterTotal,
  type Drink,
} from '@/lib/water';

/** Today's water, with a way to log a drink into Apple Health. Absent without Health sync. */
export function WaterCard({ today: openedOn }: { today: string }) {
  // `useToday` only moves on coming forward, so a card left open over midnight keeps its own clock too.
  const [rolled, setRolled] = useState(openedOn);
  const today = rolled > openedOn ? rolled : openedOn;
  useEffect(() => {
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const timer = setTimeout(() => setRolled(toDateKey(new Date())), midnight.getTime() - now.getTime() + 1000);
    return () => clearTimeout(timer);
  }, [rolled]);
  const db = useSQLiteContext();
  const theme = useTheme();
  const [shown, setShown] = useState(false);
  /** Kept with its day, so neither an unfinished read nor yesterday's result is shown as today's. */
  const [read, setRead] = useState<{ day: string; total: number | null; failed?: boolean } | null>(null);
  const [goal, setGoal] = useState<number | null>(null);
  /** Only the newest read may land: an older day's can come back after it. */
  const newest = useRef(0);
  const [amount, setAmount] = useState('12');
  const last = useSyncExternalStore(subscribeLastDrink, getLastDrink);
  const { isBusy, run } = useAsyncAction();
  // By the drink, not the words: a second 12 oz is a second thing to hear.
  useEffect(() => {
    if (last) AccessibilityInfo.announceForAccessibility(`${last.oz} oz logged`);
  }, [last]);

  const load = useCallback(async () => {
    const mine = ++newest.current;
    try {
      if (!isHealthAvailable()) return;
      const { healthSyncEnabled, waterGoalOz } = await serializeRead(() => getSettings(db));
      setShown(healthSyncEnabled);
      setGoal(waterGoalOz);
      if (!healthSyncEnabled) return;
      const total = await waterTotal(db, today);
      if (mine === newest.current) setRead({ day: today, total });
    } catch (error) {
      console.error("Failed to read today's water:", error);
      if (mine === newest.current) setRead({ day: today, total: null, failed: true });
    }
  }, [db, today]);

  // A drink that is not offered for undo still changes the total.
  useEffect(() => subscribeDrinkMoves(() => void load()), [load]);

  // `last` too: a notification button can log a drink while this is on screen.
  useFocusEffect(
    useCallback(() => {
      void last;
      load();
    }, [load, last])
  );

  if (!shown) return null;
  const failed = read?.day === today && read.failed;

  const log = () => {
    const oz = drinkOz(amount);
    if (oz == null) {
      Alert.alert('Check the amount', `Enter between 0.1 and ${MAX_DRINK_OZ} oz.`);
      return;
    }
    run(
      async () => {
        const drink = await logDrink(db, oz);
        setLastDrink(drink);
        if (drink.dayFailed) Alert.alert('Saved to Health only', STALE_DAY);
        // Not awaited: dozens of native calls, and it never throws.
        void rescheduleReminders(db);
      },
      'Water not logged',
      NOT_LOGGED
    );
  };

  const undo = (drink: Drink) =>
    run(
      async () => {
        const { dayFailed } = await undoDrink(db, drink);
        setLastDrink(null);
        if (dayFailed) Alert.alert('Removed from Health only', STALE_DAY);
        // Not awaited: dozens of native calls, and it never throws.
        void rescheduleReminders(db);
      },
      'Not undone',
      'The drink is still in Apple Health. Try again, or delete it in the Health app.'
    );

  return (
    <Card style={styles.card}>
      <ThemedText type="smallBold" themeColor="textSecondary" accessibilityRole="header">
        Water
      </ThemedText>
      {failed ? (
        <StatusText type="defaultBold">{"Couldn't read today's water"}</StatusText>
      ) : (
        <ThemedText type="defaultBold">
          {read?.day !== today
            ? "Reading today's water…"
            : read.total == null
              ? `Nothing logged today${goal == null ? '' : `. Goal ${goal} oz.`}`
              : goal == null
                ? `${read.total} oz today`
                : `${read.total} of ${goal} oz today`}
        </ThemedText>
      )}
      {failed ? <Button label="Try again" variant="secondary" onPress={load} /> : null}
      <ThemedView style={styles.row}>
        <ThemedTextInput
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
          inputMode="decimal"
          returnKeyType="done"
          accessibilityLabel="Drink size in ounces"
          style={[styles.input, { borderColor: theme.border }]}
        />
        <ThemedText type="small" themeColor="textSecondary">
          oz
        </ThemedText>
        <ThemedView style={styles.grow}>
          <Button label="Log water" onPress={log} disabled={isBusy} />
        </ThemedView>
      </ThemedView>
      {last && last.date >= today ? (
        <ThemedView style={styles.row}>
          <ThemedText type="small" themeColor="textSecondary" style={styles.grow}>
            {`${last.oz} oz logged`}
          </ThemedText>
          <Button label="Undo" variant="secondary" onPress={() => undo(last)} disabled={isBusy} />
        </ThemedView>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, backgroundColor: 'transparent' },
  grow: { flex: 1, backgroundColor: 'transparent' },
  input: {
    width: 88,
    minHeight: 52,
    borderWidth: 1,
    borderRadius: Spacing.three,
    textAlign: 'center',
    fontSize: 22,
    fontVariant: ['tabular-nums'],
  },
});
