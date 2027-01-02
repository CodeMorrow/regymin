import { useCallback, useEffect, useState } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import { AppState, Pressable, StyleSheet, Switch } from 'react-native';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { LoadFailure } from '@/components/load-failure';
import { Screen } from '@/components/screen';
import { StatusText } from '@/components/status-text';
import { ThemedText } from '@/components/themed-text';
import { ThemedTextInput } from '@/components/themed-text-input';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { setHealthSyncEnabled as persistHealthSyncEnabled, setReminderTimes, setWaterSettings } from '@/db/queries';
import type { Settings } from '@/db/schema';
import { useSettings } from '@/hooks/use-settings';
import { useTheme } from '@/hooks/use-theme';
import { useToday } from '@/hooks/use-today';
import { describeHealthCheck } from '@/lib/health';
import { isHealthAvailable, readHealthDay, requestHealthAccess } from '@/lib/health-source';
import { withDecimalPoint } from '@/lib/measure';
import { rescheduleReminders } from '@/lib/reminder-schedule';
import { ensureReminderPermission, getReminderPermission, isReminderPermissionUnasked } from '@/lib/reminder-source';
import {
  DEFAULT_DAILY_REMINDER_MIN,
  DEFAULT_WEEKLY_REMINDER_MIN,
  REMINDERS_BLOCKED_NOTE,
  formatTimeOfDay,
} from '@/lib/reminders';
import { goalFrom, MAX_WATER_GOAL_OZ, SUGGESTED_WATER_GOAL_OZ } from '@/lib/water-goal';

const NOT_SCHEDULED = 'Some reminders could not be scheduled. Switch the reminder off and on to try again.';

const NOT_ASKED = 'This phone has not been asked to allow notifications, so none will arrive.';

/** Why nothing would be delivered, or null when it would. Never prompts. */
async function permissionNote() {
  if (await getReminderPermission()) return null;
  return (await isReminderPermissionUnasked()) ? NOT_ASKED : REMINDERS_BLOCKED_NOTE;
}

export default function RemindersScreen() {
  const db = useSQLiteContext();
  const today = useToday();
  const theme = useTheme();
  const healthAvailable = isHealthAvailable();
  const [healthSyncEnabled, setHealthSyncEnabled] = useState(false);
  /** Null means off. One value per reminder rather than a switch beside a time, so the two
   *  cannot disagree about whether it is on. */
  const [dailyReminder, setDailyReminder] = useState<number | null>(null);
  const [weeklyReminder, setWeeklyReminder] = useState<number | null>(null);
  const [reminderNote, setReminderNote] = useState<string | null>(null);
  /** Result of the last manual 'Check now', so blank fields are diagnosable on device. */
  const [healthCheck, setHealthCheck] = useState<string | null>(null);
  // A reminder is being written. A second switch builds its pair from the same state, so landing inside the
  // write it would put the old value back over the new one.
  const [isApplying, setIsApplying] = useState(false);
  const [isSavingHealth, setIsSavingHealth] = useState(false);
  const [healthNote, setHealthNote] = useState<string | null>(null);
  const [goalText, setGoalText] = useState('');
  const [savedGoal, setSavedGoal] = useState<number | null>(null);
  const [waterOn, setWaterOn] = useState(false);
  const [waterNote, setWaterNote] = useState<string | null>(null);
  const apply = useCallback((s: Settings) => {
    setHealthSyncEnabled(s.healthSyncEnabled);
    setDailyReminder(s.dailyReminderMin);
    setWeeklyReminder(s.weeklyReminderMin);
    setGoalText(s.waterGoalOz == null ? '' : String(s.waterGoalOz));
    setSavedGoal(s.waterGoalOz);
    setWaterOn(s.waterReminders);
    // The note follows what iOS will actually do, every time the screen loads. Never prompting.
    if (s.dailyReminderMin != null || s.weeklyReminderMin != null || s.waterReminders) {
      permissionNote().then(setReminderNote);
    } else {
      // With every reminder off there is nothing to allow.
      setReminderNote(null);
    }
  }, []);
  const form = useSettings(apply);
  const { isLoading, write, readGeneration } = form;

  /**
   * Sets a reminder time and tells the phone, immediately.
   *
   * A switch that needs a separate Save is a switch you will believe is on when it is not,
   * and the Health opt-in two cards up already persists on flip. Both times go together
   * because syncReminders replaces the whole schedule rather than diffing it.
   */
  const applyReminder = async (times: { dailyMin: number | null; weeklyMin: number | null }) => {
    const readFrom = readGeneration();
    setIsApplying(true);
    try {
      // Asked only when a reminder goes from off to on: a blocked phone must not stop one being switched off.
      const turningOn =
        (dailyReminder == null && times.dailyMin != null) || (weeklyReminder == null && times.weeklyMin != null);
      if (turningOn && !(await ensureReminderPermission())) {
        setReminderNote(REMINDERS_BLOCKED_NOTE);
        return;
      }
      const stillOn = times.dailyMin != null || times.weeklyMin != null || waterOn;
      setReminderNote(stillOn ? await permissionNote() : null);
      if (!(await write(() => setReminderTimes(db, times), readFrom))) return;
      // Shown only once written: showing it first left a switch that said on over a database that
      // said off, and the next Save then wrote the unsaved time over it.
      setDailyReminder(times.dailyMin);
      setWeeklyReminder(times.weeklyMin);
      // The OS holds its own copy of the schedule, so it has to be told every time the
      // times change. Without this the setting and the notification quietly diverge and
      // the app looks like it is ignoring you.
      if ((await rescheduleReminders(db, times)) === false) setReminderNote(NOT_SCHEDULED);
    } catch (error) {
      console.error('Failed to update reminders:', error);
      setReminderNote('That reminder could not be saved. Please try again.');
    } finally {
      setIsApplying(false);
    }
  };

  /** Stores the typed goal with the switch at `on`; a blank goal takes the reminders with it. */
  const applyWater = async (on: boolean) => {
    const readFrom = readGeneration();
    const blank = goalText.trim() === '';
    let goalOz = blank ? null : goalFrom(Number(withDecimalPoint(goalText)));
    const turningOff = waterOn && !on;
    setWaterNote(null);
    // Switching off never depends on what is in the field: the stored goal stands in for a bad one.
    if (!blank && goalOz == null && turningOff) goalOz = savedGoal;
    else if (!blank && goalOz == null) {
      setWaterNote(`Enter a goal of up to ${MAX_WATER_GOAL_OZ} oz.`);
      return;
    }
    if (on && blank && !waterOn) {
      setWaterNote('Type a daily goal first.');
      return;
    }
    const reminders = on && goalOz != null;
    setIsApplying(true);
    try {
      // Asked only when turning on: a blocked phone must not stop a new goal being saved.
      if (reminders && !waterOn) {
        const allowed = await ensureReminderPermission();
        // The question has just been answered, which the note for the other reminders has to follow.
        if (dailyReminder != null || weeklyReminder != null) setReminderNote(await permissionNote());
        if (!allowed) {
          setWaterNote(REMINDERS_BLOCKED_NOTE);
          return;
        }
      }
      if (!(await write(() => setWaterSettings(db, { goalOz, reminders }), readFrom))) return;
      form.settled();
      setGoalText(goalOz == null ? '' : String(goalOz));
      setSavedGoal(goalOz);
      setWaterOn(reminders);
      if (!reminders && dailyReminder == null && weeklyReminder == null) setReminderNote(null);
      if ((await rescheduleReminders(db)) === false) setWaterNote(NOT_SCHEDULED);
    } catch (error) {
      console.error('Failed to save the water setting:', error);
      setWaterNote('That setting could not be saved. Please try again.');
    } finally {
      setIsApplying(false);
    }
  };

  const turnOn = async () => {
    setIsApplying(true);
    try {
      const allowed = await ensureReminderPermission();
      setReminderNote(await permissionNote());
      if (allowed && (await rescheduleReminders(db)) === false) setReminderNote(NOT_SCHEDULED);
    } catch (error) {
      console.error('Failed to turn reminders on:', error);
      setReminderNote(NOT_SCHEDULED);
    } finally {
      setIsApplying(false);
    }
  };

  const applyHealthSync = async (next: boolean) => {
    setIsSavingHealth(true);
    setHealthCheck(null);
    setHealthNote(null);
    try {
      if (!(await write(() => persistHealthSyncEnabled(db, next)))) return;
      setHealthSyncEnabled(next);
      // Water reminders need Health, so they come and go with this switch.
      if ((await rescheduleReminders(db)) === false) setHealthNote(NOT_SCHEDULED);
    } catch (error) {
      console.error('Failed to save the Health setting:', error);
      setHealthNote('That setting could not be saved. Please try again.');
      return;
    } finally {
      setIsSavingHealth(false);
    }
    // Asked at the moment you turn it on, not on first launch -- a permission prompt before you have any
    // reason to trust the app gets denied. The result does not gate the switch: iOS never reveals whether
    // you granted anything, so a failure here says nothing about your intent.
    if (next) await requestHealthAccess();
  };

  // Coming back from iOS Settings, where notifications may just have been turned on or off, does not refocus
  // this tab, so the "blocked" note is checked again whenever the app comes forward. Only that note is touched.
  useEffect(() => {
    if (dailyReminder == null && weeklyReminder == null && !waterOn) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      // A note about something else (a failed save) stays when notifications are allowed.
      permissionNote().then((note) =>
        setReminderNote((prev) => note ?? (prev === REMINDERS_BLOCKED_NOTE || prev === NOT_ASKED ? null : prev))
      );
    });
    return () => subscription.remove();
  }, [dailyReminder, weeklyReminder, waterOn]);

  return (
    <Screen topInset={false} avoidKeyboard>
      {form.loadFailed ? <LoadFailure what="your settings" onRetry={form.retry} /> : null}

      <Card style={styles.splitCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          Reminders
        </ThemedText>
        <ThemedText type="small" themeColor="textMuted">
          Off until you turn them on. A prompt to open the app, never a note about what you
          missed — there is nothing here that counts a streak or asks where you were.
        </ThemedText>

        <ReminderRow
          label="Log today"
          hint="Evening, once the day's numbers are final"
          minutes={dailyReminder}
          fallback={DEFAULT_DAILY_REMINDER_MIN}
          disabled={isLoading || isApplying}
          onChange={(next) => applyReminder({ dailyMin: next, weeklyMin: weeklyReminder })}
        />
        <ReminderRow
          label="Weekly review"
          hint="Monday morning, when last week's review first exists"
          minutes={weeklyReminder}
          fallback={DEFAULT_WEEKLY_REMINDER_MIN}
          disabled={isLoading || isApplying}
          onChange={(next) => applyReminder({ dailyMin: dailyReminder, weeklyMin: next })}
        />
        {reminderNote ? (
          <StatusText type="small" themeColor="danger">
            {reminderNote}
          </StatusText>
        ) : null}
        {reminderNote === NOT_ASKED ? <Button label="Turn on" onPress={turnOn} disabled={isApplying} /> : null}
        <ThemedText type="small" themeColor="textMuted">
          Applied as soon as you set them. No badge, no sound — a banner you see when you next
          look at the phone.
        </ThemedText>
      </Card>

      {(healthAvailable || waterOn) && (
        <Card style={styles.splitCard}>
          <ThemedText type="sectionTitle" themeColor="textSecondary">
            Water
          </ThemedText>
          <ThemedView style={styles.reminderRow}>
            <ThemedTextInput
              value={goalText}
              onChangeText={(text) => {
                form.edited();
                setGoalText(text);
              }}
              editable={!isLoading}
              placeholder={String(SUGGESTED_WATER_GOAL_OZ)}
              placeholderTextColor={theme.textMuted}
              keyboardType="decimal-pad"
              inputMode="decimal"
              returnKeyType="done"
              accessibilityLabel="Daily water goal in ounces"
              style={[styles.goalInput, { borderColor: theme.border }]}
            />
            <ThemedText type="small" themeColor="textSecondary" style={styles.reminderLabel}>
              oz a day
            </ThemedText>
            <Button label="Save goal" variant="secondary" onPress={() => applyWater(waterOn)} disabled={isLoading || isApplying} />
          </ThemedView>
          <ThemedText type="small" themeColor="textMuted">
            {`A starting point is ${SUGGESTED_WATER_GOAL_OZ} oz of drinks a day for a man, about 74 for a woman. Not a medical target.`}
          </ThemedText>
          <ThemedView style={styles.reminderRow}>
            <ThemedView style={styles.reminderLabel}>
              <ThemedText type="defaultBold">Water reminders</ThemedText>
              <ThemedText type="small" themeColor="textMuted">
                8:00 AM to 8:00 PM, every 1.5 hours
              </ThemedText>
            </ThemedView>
            <Switch
              accessibilityLabel="Water reminders"
              value={waterOn}
              onValueChange={applyWater}
              // Off stays reachable without Health; on does not, since a drink is logged there.
              disabled={isLoading || isApplying || (!healthSyncEnabled && !waterOn)}
              trackColor={{ true: theme.accent, false: theme.border }}
              ios_backgroundColor={theme.border}
            />
          </ThemedView>
          {!healthSyncEnabled ? (
            <ThemedText type="small" themeColor="textSecondary">
              Turn on Apple Health below to use water reminders.
            </ThemedText>
          ) : null}
          {waterNote ? (
            <StatusText type="small" themeColor="danger">
              {waterNote}
            </StatusText>
          ) : null}
          <ThemedText type="small" themeColor="textMuted">
            Press and hold a reminder to log it. They stop once the goal is reached, and run out after
            three days without opening the app.
          </ThemedText>
        </Card>
      )}

      {(healthAvailable || healthSyncEnabled) && (
        <Card style={styles.healthCard}>
          <ThemedView style={styles.healthRow}>
            <ThemedText type="defaultBold">Apple Health</ThemedText>
            <Switch
              accessibilityLabel="Sync from Apple Health"
              value={healthSyncEnabled}
              onValueChange={applyHealthSync}
              disabled={isLoading || isSavingHealth}
              trackColor={{ true: theme.accent, false: theme.border }}
              ios_backgroundColor={theme.border}
            />
          </ThemedView>
          {healthNote ? (
            <StatusText type="small" themeColor="danger">
              {healthNote}
            </StatusText>
          ) : null}
          <ThemedText type="small" themeColor="textSecondary">
            Fills blank fields on the Log screen from Health — weight, steps, sleep, runs, and
            nutrition if MyFitnessPal writes it there. Anything you type yourself always wins. The only
            thing written to Health is water you log.
          </ThemedText>
          <ThemedText type="small" themeColor="textMuted">
            iOS never tells an app whether health access was granted, so if values stay blank,
            check Settings › Privacy › Health › Regymin.
          </ThemedText>

          {/* Reads today straight from Health and shows what came back. Without this, an
              empty Log screen is ambiguous between "denied", "no data" and "broken". */}
          <Button
            label="Check Health now"
            variant="secondary"
            onPress={async () => {
              setHealthCheck('Reading…');
              try {
                setHealthCheck(describeHealthCheck(await readHealthDay(today)));
              } catch (error) {
                console.error('Health check failed:', error);
                setHealthCheck('Health could not be read. Please try again.');
              }
            }}
          />
          {healthCheck ? (
            <StatusText type="small" themeColor="accent">
              {healthCheck}
            </StatusText>
          ) : null}
        </Card>
      )}
    </Screen>
  );
}

/**
 * One reminder: a switch, and a time you nudge in half-hour steps when it is on.
 *
 * Steppers rather than a native time picker because half past is as fine as this needs to
 * be -- the difference between 8:00 and 8:07 does not exist for a prompt to open an app,
 * and a wheel picker would be three taps to do what one does.
 */
function ReminderRow({
  label,
  hint,
  minutes,
  fallback,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  minutes: number | null;
  fallback: number;
  disabled?: boolean;
  onChange: (next: number | null) => void;
}) {
  const theme = useTheme();
  const STEP = 30;
  const shift = (by: number) => {
    if (minutes == null) return;
    // Wraps within the day rather than clamping, so stepping back from midnight lands on
    // 11:30pm instead of sticking.
    onChange((minutes + by + 24 * 60) % (24 * 60));
  };

  return (
    <ThemedView style={styles.reminderRow}>
      <ThemedView style={styles.reminderLabel}>
        <ThemedText type="defaultBold">{label}</ThemedText>
        <ThemedText type="small" themeColor="textMuted">
          {hint}
        </ThemedText>
      </ThemedView>
      <ThemedView style={styles.reminderTime}>
        {minutes != null ? (
          <>
            <Pressable
              onPress={() => shift(-STEP)}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={`${label} half an hour earlier`}
              style={({ pressed }) => [styles.stepper, pressed && styles.pressedChip]}>
              <ThemedText themeColor="accent">−</ThemedText>
            </Pressable>
            <ThemedText type="defaultBold">{formatTimeOfDay(minutes)}</ThemedText>
            <Pressable
              onPress={() => shift(STEP)}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={`${label} half an hour later`}
              style={({ pressed }) => [styles.stepper, pressed && styles.pressedChip]}>
              <ThemedText themeColor="accent">+</ThemedText>
            </Pressable>
          </>
        ) : null}
        <Switch
          value={minutes != null}
          onValueChange={(on) => onChange(on ? fallback : null)}
          disabled={disabled}
          accessibilityLabel={label}
          trackColor={{ true: theme.accent, false: theme.border }}
          ios_backgroundColor={theme.border}
        />
      </ThemedView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  splitCard: { gap: Spacing.two },
  healthCard: { gap: Spacing.two },
  pressedChip: { opacity: 0.7 },
  reminderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  reminderLabel: { flexShrink: 1, backgroundColor: 'transparent' },
  reminderTime: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  goalInput: {
    width: 88,
    minHeight: 52,
    borderWidth: 1,
    borderRadius: Spacing.three,
    textAlign: 'center',
    fontSize: 22,
    fontVariant: ['tabular-nums'],
  },
  stepper: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  healthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
});
