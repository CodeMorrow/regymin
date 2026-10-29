import { useCallback, useEffect, useMemo, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Alert, AppState, Pressable, StyleSheet, Switch } from 'react-native';

import { Button } from '@/components/button';
import { LoadFailure } from '@/components/load-failure';
import { Card } from '@/components/card';
import { CloudBackupCard } from '@/components/cloud-backup-card';
import { isFaultMenuEnabled } from '@/dev/faults';
import { FaultMenu } from '@/dev/fault-ui';
import { Field } from '@/components/field';
import { Screen } from '@/components/screen';
import { SegmentedControl } from '@/components/segmented-control';
import { rescheduleReminders } from '@/lib/reminder-schedule';
import { clearReminders, ensureReminderPermission, getReminderPermission } from '@/lib/reminder-source';
import {
  DEFAULT_DAILY_REMINDER_MIN,
  DEFAULT_WEEKLY_REMINDER_MIN,
  formatTimeOfDay,
} from '@/lib/reminders';
import { WeekdayPicker } from '@/components/weekday-picker';
import {
  EQUIPMENT,
  PROGRAMS,
  VARIATIONS,
  describeEquipment,
  type Equipment,
  type ScheduledProgram,
  type Variation,
} from '@/constants/exercises';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import {
  getFirstEntryDate,
  getSettings,
  listAllLiftEntries,
  listDailyEntries,
  resetAllData,
  serializeWrite,
  setReminderTimes,
  setHealthSyncEnabled as persistHealthSyncEnabled,
  updateSettings,
} from '@/db/queries';
import type { DailyEntry, Settings } from '@/db/schema';
import { useAsyncAction } from '@/hooks/use-async-action';
import { useTheme } from '@/hooks/use-theme';
import { buildDailyEntriesCsv, buildLiftEntriesCsv, exportFileName } from '@/lib/csv';
import { exportCsv, exportDatabaseFile } from '@/lib/export-file';
import { backupFileName, serializeDatabase } from '@/lib/db-backup';
import { describeUnreadable } from '@/lib/health';
import { isHealthAvailable, readHealthDay, requestHealthAccess } from '@/lib/health-source';
import {
  calculateTargets,
  CALORIE_FLOOR,
  DEFAULT_TRAINING_DAYS,
  programForDate,
  DEFAULT_DEFICIT_CALORIES,
  parseIntInput,
  parseNumberInput,
  toDateKey,
  weightForTargets,
} from '@/lib/calculations';

type FieldKey = 'startWeight' | 'goalWeight' | 'heightInches' | 'age' | 'deficitTarget';

const FIELDS: { key: FieldKey; label: string; hint: string }[] = [
  { key: 'startWeight', label: 'Starting weight (lb)', hint: 'Optional — baseline for "lost so far"' },
  { key: 'goalWeight', label: 'Goal weight (lb)', hint: '' },
  { key: 'heightInches', label: 'Height (inches)', hint: 'Used for BMI and your calorie targets' },
  { key: 'age', label: 'Age', hint: 'Used for your calorie targets' },
  {
    key: 'deficitTarget',
    label: 'Daily calorie deficit',
    hint: `Default ${DEFAULT_DEFICIT_CALORIES} — roughly 1 lb/week. This is the calorie knob, and it is also what tells the app which way you are trying to move: set it to 0 to maintain, or negative to gain. The weekly review reads a flat fortnight completely differently in each.`,
  },
];

const REMINDERS_BLOCKED_NOTE = 'iOS is blocking notifications for Regymin. Turn them on in Settings → Notifications.';

export default function SettingsScreen() {
  const db = useSQLiteContext();
  const [values, setValues] = useState<Record<FieldKey, string>>({
    startWeight: '',
    goalWeight: '',
    heightInches: '',
    age: '',
    deficitTarget: '',
  });
  const [saved, setSaved] = useState(false);
  const [healthSyncEnabled, setHealthSyncEnabled] = useState(false);
  const [trainingDays, setTrainingDays] = useState<number[]>(DEFAULT_TRAINING_DAYS);
  // Separate from trainingDays on purpose: the lifting programs deal themselves across the
  // training days and cycle, so folding runs in would mean running on a different weekday
  // every week. Empty is a real answer -- you may not run at all.
  const [runDays, setRunDays] = useState<number[]>([]);
  /** Null means off. One value per reminder rather than a switch beside a time, so the two
   *  cannot disagree about whether it is on. */
  const [dailyReminder, setDailyReminder] = useState<number | null>(null);
  const [weeklyReminder, setWeeklyReminder] = useState<number | null>(null);
  const [reminderNote, setReminderNote] = useState<string | null>(null);
  /** When and where you train, in your own words. Free text on purpose: "after work" is a
   *  real answer, and a clock time would turn a plan you can keep into an appointment you
   *  can miss. */
  const [trainingTime, setTrainingTime] = useState('');
  const [trainingPlace, setTrainingPlace] = useState('');
  /** Kit you have access to. Filters what the app will offer when you swap an exercise. */
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  /** Which cut of each program you are on. Set here rather than only on the Lifting screen
   *  so all three are visible together -- that is what makes it a rotation rather than
   *  three independent switches. */
  const [variations, setVariations] = useState<Partial<Record<ScheduledProgram, Variation>>>({});
  /** Result of the last manual 'Check now', so blank fields are diagnosable on device. */
  const [healthCheck, setHealthCheck] = useState<string | null>(null);
  const theme = useTheme();
  const healthAvailable = isHealthAvailable();
  // Persisted settings + weight history, kept alongside the text fields so the derived
  // targets below reflect what's saved rather than half-typed input.
  const [settings, setSettings] = useState<Settings | null>(null);
  const [entries, setEntries] = useState<DailyEntry[]>([]);
  const [firstEntryDate, setFirstEntryDate] = useState<string | null>(null);
  // Shared by Save and Reset -- both write to the same settings row, so one must
  // finish before the other starts (also disables both controls for clear UI feedback).
  const { isBusy, run } = useAsyncAction();
  // A reminder is being written. Held apart from `isBusy` (a Save) so the two cannot overlap: Save captures the
  // times it was drawn with, and a second switch builds its pair from the same state, so either landing inside
  // the write would put the old value back over the new one.
  const [isApplying, setIsApplying] = useState(false);
  // Export gets its own instance: it only reads, so there is no reason for it to gray out
  // Save, or for a half-finished save to gray it out.
  const { isBusy: isExporting, run: runExport } = useAsyncAction();
  const [exportNote, setExportNote] = useState<string | null>(null);
  // Gates Save/Reset until the settings row has actually loaded at least once -- without
  // this, Save is pressable the instant the screen mounts/focuses, while `values` still
  // holds its empty-string initial state, and would write nulls over every real setting.
  // Starts true: the first useFocusEffect fire below always kicks off a load immediately.
  const [isFetching, setIsFetching] = useState(true);
  /** The last load failed. Everything stays locked, not unlocked as it would be after a
   *  successful one: the form is still blank, so Save would write nulls over every setting. */
  const [loadFailed, setLoadFailed] = useState(false);
  const isLoading = isFetching || loadFailed;

  /** Extracted from the focus effect so a cloud restore can call it directly: a restore
   *  rewrites the settings row while this screen is already focused, so waiting for the
   *  next focus would leave the fields showing what was replaced. */
  const load = useCallback(
    async (signal: { cancelled: boolean }) => {
      const cancelled = () => signal.cancelled;
      setIsFetching(true);
      setLoadFailed(false);
      try {
        const [s, all, first] = await Promise.all([getSettings(db), listDailyEntries(db), getFirstEntryDate(db)]);
        if (cancelled()) return;
        setEntries(all);
        setFirstEntryDate(first);
        setValues({
          startWeight: s.startWeight?.toString() ?? '',
          goalWeight: s.goalWeight?.toString() ?? '',
          heightInches: s.heightInches?.toString() ?? '',
          age: s.age?.toString() ?? '',
          deficitTarget: s.deficitTarget?.toString() ?? '',
        });
        setSettings(s);
        setHealthSyncEnabled(s.healthSyncEnabled);
        setTrainingDays(s.trainingDays);
        setRunDays(s.runDays);
        setEquipment(s.equipment);
        setVariations(s.variations);
        setDailyReminder(s.dailyReminderMin);
        setWeeklyReminder(s.weeklyReminderMin);
        setTrainingTime(s.trainingTime ?? '');
        setTrainingPlace(s.trainingPlace ?? '');
        setSaved(false);
        // The note follows what iOS will actually do, every time the screen loads, not only on the screen
        // that set a reminder. Asked without blocking the form, and never prompting.
        if (s.dailyReminderMin != null || s.weeklyReminderMin != null) {
          getReminderPermission().then((permitted) => {
            if (!cancelled()) setReminderNote(permitted ? null : REMINDERS_BLOCKED_NOTE);
          });
        }
      } catch (error) {
        console.error('Failed to load settings:', error);
        if (!cancelled()) setLoadFailed(true);
      } finally {
        if (!cancelled()) setIsFetching(false);
      }
    },
    [db]
  );

  useFocusEffect(
    useCallback(() => {
      const signal = { cancelled: false };
      load(signal);
      return () => {
        signal.cancelled = true;
      };
    }, [load])
  );

  /**
   * Sets a reminder time and tells the phone, immediately.
   *
   * A switch that needs a separate Save is a switch you will believe is on when it is not,
   * and the Health opt-in two cards up already persists on flip. Both times go together
   * because syncReminders replaces the whole schedule rather than diffing it.
   */
  const applyReminder = async (times: { dailyMin: number | null; weeklyMin: number | null }) => {
    setIsApplying(true);
    try {
      const turningOn = times.dailyMin != null || times.weeklyMin != null;
      if (turningOn && !(await ensureReminderPermission())) {
        setReminderNote(REMINDERS_BLOCKED_NOTE);
        return;
      }
      setReminderNote(null);
      await serializeWrite(() => setReminderTimes(db, times));
      // Shown only once written: showing it first left a switch that said on over a database that
      // said off, and the next Save then wrote the unsaved time over it.
      setDailyReminder(times.dailyMin);
      setWeeklyReminder(times.weeklyMin);
      // The OS holds its own copy of the schedule, so it has to be told every time the
      // times change. Without this the setting and the notification quietly diverge and
      // the app looks like it is ignoring you.
      await rescheduleReminders(db, times);
    } catch (error) {
      console.error('Failed to update reminders:', error);
      setReminderNote('That reminder could not be saved. Please try again.');
    } finally {
      setIsApplying(false);
    }
  };

  /**
   * Shows what a restore brought back, then makes the phone's reminders match it.
   *
   * The form is read back first. Done after the permission sheet and the scheduling it left a
   * window in which the screen still showed the old values with Save enabled, and a Save then
   * would have written them over what had just been restored.
   *
   * A restore replaces the settings column, but the OS holds its own copy of the schedule (see
   * `applyReminder`). On a new phone, reminders would show as on and fire nothing; on a phone that
   * already had its own schedule, the old one would go on firing against settings that say
   * something else. So the schedule is replaced either way -- cleared when the backup has them off
   * -- and permission is asked for only when they are on, the same rule as switching one on.
   */
  const handleRestored = async () => {
    await load({ cancelled: false });
    try {
      const restored = await getSettings(db);
      const times = { dailyMin: restored.dailyReminderMin, weeklyMin: restored.weeklyReminderMin };
      const turningOn = times.dailyMin != null || times.weeklyMin != null;
      const permitted = !turningOn || (await ensureReminderPermission());
      await rescheduleReminders(db, times);
      setReminderNote(permitted ? null : REMINDERS_BLOCKED_NOTE);
    } catch (error) {
      console.error('Failed to update reminders after a restore:', error);
      setReminderNote('Your data was restored, but the reminders could not be updated. Switch them off and on again.');
    }
  };

  // Coming back from iOS Settings, where notifications may just have been turned on or off, does not refocus
  // this tab, so the "blocked" note is checked again whenever the app comes forward. Only that note is touched.
  useEffect(() => {
    if (dailyReminder == null && weeklyReminder == null) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      getReminderPermission().then((permitted) =>
        setReminderNote((prev) => (permitted ? (prev === REMINDERS_BLOCKED_NOTE ? null : prev) : REMINDERS_BLOCKED_NOTE))
      );
    });
    return () => subscription.remove();
  }, [dailyReminder, weeklyReminder]);

  const handleSave = () => {
    run(
      async () => {
        await serializeWrite(() =>
          updateSettings(db, {
            startWeight: parseNumberInput(values.startWeight),
            goalWeight: parseNumberInput(values.goalWeight),
            heightInches: parseNumberInput(values.heightInches),
            age: parseIntInput(values.age),
            deficitTarget: parseIntInput(values.deficitTarget),
            trainingDays,
            runDays,
            equipment,
            variations,
            dailyReminderMin: dailyReminder,
            weeklyReminderMin: weeklyReminder,
            trainingTime: trainingTime.trim() || null,
            trainingPlace: trainingPlace.trim() || null,
            healthSyncEnabled,
          })
        );
        // The OS holds its own copy of the reminder schedule (see `applyReminder`); telling it on every
        // Save keeps the two from drifting, and it cannot duplicate one, since it replaces the schedule.
        await rescheduleReminders(db, { dailyMin: dailyReminder, weeklyMin: weeklyReminder });
        // Re-read so the derived targets below reflect what was actually persisted rather
        // than the in-flight text fields.
        setSettings(await getSettings(db));
        setSaved(true);
      },
      'Save failed',
      'Your settings could not be saved. Please try again.'
    );
  };

  const currentWeight = useMemo(
    () => weightForTargets(entries, toDateKey(new Date()), firstEntryDate, settings?.startWeight ?? null),
    [entries, firstEntryDate, settings]
  );
  const targets = useMemo(
    () =>
      calculateTargets({
        weightLb: currentWeight,
        heightInches: settings?.heightInches ?? null,
        age: settings?.age ?? null,
        deficitCalories: settings?.deficitTarget ?? null,
      }),
    [currentWeight, settings]
  );

  /** Reads fresh from the database rather than reusing the screen's `entries` state --
   *  that was loaded on focus, and a backup should reflect what is stored right now. */
  /** The whole database, not a rendering of it. This is the one that survives a lost
   *  phone: the CSVs are for reading, this is for restoring. */
  const handleBackup = () => {
    runExport(
      async () => {
        setExportNote(null);
        const today = toDateKey(new Date());
        const result = await exportDatabaseFile(backupFileName(today), await serializeDatabase(db));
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

  const handleExport = (kind: 'daily' | 'lifts') => {
    runExport(
      async () => {
        setExportNote(null);
        const today = toDateKey(new Date());
        const csv =
          kind === 'daily'
            ? buildDailyEntriesCsv(await listDailyEntries(db))
            : buildLiftEntriesCsv(await listAllLiftEntries(db));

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
    Alert.alert(
      'Reset all data?',
      'This permanently deletes every logged entry, lift, and setting. This cannot be undone. Choose Back up first to export a copy of the database. Only the cloud backup can be restored from inside the app.',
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
                setValues({
                  startWeight: '',
                  goalWeight: '',
                  heightInches: '',
                  age: '',
                  deficitTarget: DEFAULT_DEFICIT_CALORIES.toString(),
                });
                setEntries([]);
                setFirstEntryDate(null);
                setHealthSyncEnabled(false);
                setTrainingDays(DEFAULT_TRAINING_DAYS);
                // Clearing the columns is only half of it: the notifications are held by
                // the OS, so a wipe that skipped this would leave the phone still asking
                // in the evening for numbers that no longer exist.
                setDailyReminder(null);
                setWeeklyReminder(null);
                await clearReminders();
                setSettings(await getSettings(db));
                setSaved(false);
              },
              'Reset failed',
              'Your data could not be reset. Please try again.'
            ),
        },
      ]
    );
  };

  return (
    <Screen avoidKeyboard>
      <ThemedText type="title">Settings</ThemedText>

      {loadFailed ? <LoadFailure what="your settings" onRetry={() => load({ cancelled: false })} /> : null}

      <Card style={styles.targetsCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          YOUR TARGETS
        </ThemedText>
        {targets == null ? (
          <ThemedText type="small" themeColor="textSecondary">
            Set your height and age below, and log a weight, to see your daily targets.
          </ThemedText>
        ) : (
          <>
            <ThemedView style={styles.targetsRow}>
              <TargetStat label="Cal" value={`${targets.calorieTarget}`} />
              <TargetStat label="Protein" value={`${targets.proteinTarget}g`} />
              <TargetStat label="Fat" value={`${targets.fatTarget}g`} />
              <TargetStat label="Carbs" value={`${targets.carbTarget}g`} />
            </ThemedView>
            <ThemedText type="small" themeColor="textSecondary">
              Maintenance ~{targets.tdee} cal/day at {currentWeight?.toFixed(1)} lb, minus your{' '}
              {settings?.deficitTarget ?? DEFAULT_DEFICIT_CALORIES} cal deficit. These recalculate on their own as your
              7-day average weight changes — there is nothing to update by hand.
            </ThemedText>
            {targets.isBelowFloor && (
              <ThemedText type="smallBold">
                ⚠ Under {CALORIE_FLOOR} cal/day, which the plan avoids — it risks muscle loss and rebound. Consider a
                smaller deficit.
              </ThemedText>
            )}
          </>
        )}
      </Card>

      {FIELDS.map((f) => (
        <Field
          key={f.key}
          label={f.label}
          hint={f.hint || undefined}
          value={values[f.key]}
          onChangeText={(text) => setValues((prev) => ({ ...prev, [f.key]: text }))}
          keyboardType="decimal-pad"
          editable={!isBusy && !isLoading}
        />
      ))}

      <Button
        label={isBusy ? 'Saving…' : saved ? 'Saved ✓' : 'Save'}
        onPress={handleSave}
        disabled={isBusy || isLoading || isApplying}
      />

      {(healthAvailable || healthSyncEnabled) && (
        <Card style={styles.healthCard}>
          <ThemedView style={styles.healthRow}>
            <ThemedText type="defaultBold">Apple Health</ThemedText>
            <Switch
              accessibilityLabel="Sync from Apple Health"
              value={healthSyncEnabled}
              onValueChange={async (next) => {
                // Reflects your intent immediately and persists itself. It used to wait for
                // the Save button, but this screen reloads its settings on focus, so the
                // switch silently reverted the moment you navigated away.
                setHealthSyncEnabled(next);
                setHealthCheck(null);
                await serializeWrite(() => persistHealthSyncEnabled(db, next));
                // Asked at the moment you turn it on, not on first launch -- a permission
                // prompt before you have any reason to trust the app gets denied. The
                // result does not gate the switch: iOS never reveals whether you granted
                // anything, so a failure here says nothing about your intent.
                if (next) await requestHealthAccess();
              }}
              disabled={isBusy || isLoading}
              trackColor={{ true: theme.accent, false: theme.backgroundSelected }}
            />
          </ThemedView>
          <ThemedText type="small" themeColor="textSecondary">
            Fills blank fields on the Log screen from Health — weight, steps, sleep, runs, and
            nutrition if MyFitnessPal writes it there. Anything you type yourself always wins.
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
              const day = await readHealthDay(toDateKey(new Date()));
              const found = Object.entries({
                weight: day.weightLb,
                steps: day.steps,
                sleep: day.sleepHours,
                cal: day.calories,
                protein: day.proteinG,
                water: day.waterOz,
                'run mi': day.runDistanceMi,
                'run sec': day.runDurationSec,
              })
                .filter(([, v]) => v != null)
                .map(([k, v]) => `${k} ${v}`);
              const missed = day.unreadable?.length ? describeUnreadable(day.unreadable) : '';
              const parts = [
                found.length ? `Today: ${found.join(', ')}` : missed ? 'Today' : 'Today: Health returned nothing',
                missed && `${found.length ? 'Could' : 'could'} not read ${missed}`,
              ].filter(Boolean);
              setHealthCheck(parts.join(found.length ? '. ' : ': '));
            }}
          />
          {healthCheck ? (
            <ThemedText type="small" themeColor="accent">
              {healthCheck}
            </ThemedText>
          ) : null}
        </Card>
      )}

      <Card style={styles.splitCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          TRAINING DAYS
        </ThemedText>
        <WeekdayPicker value={trainingDays} onChange={setTrainingDays} disabled={isBusy || isLoading} />
        <ThemedText type="small" themeColor="textSecondary">
          {describeSchedule(trainingDays)}
        </ThemedText>
        <ThemedText type="small" themeColor="textMuted">
          A plan, not a rule. Train on a day you did not pick and it still counts toward the
          week — this only decides what the app suggests. Save to apply.
        </ThemedText>

        {/* When and where, which the app has always known the days of and never asked the
            rest. Deciding both in advance is among the cheapest things in the behavioural
            literature, and it is two fields. */}
        <ThemedView style={styles.intentionRow}>
          <ThemedView style={styles.intentionCell}>
            <Field
              label="When"
              value={trainingTime}
              onChangeText={setTrainingTime}
              placeholder="6pm"
              hint="Whatever you would actually say"
              editable={!isLoading}
            />
          </ThemedView>
          <ThemedView style={styles.intentionCell}>
            <Field
              label="Where"
              value={trainingPlace}
              onChangeText={setTrainingPlace}
              placeholder="the garage"
              editable={!isLoading}
            />
          </ThemedView>
        </ThemedView>
      </Card>

      <Card style={styles.splitCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          RUN DAYS
        </ThemedText>
        {/* Kept apart from the training days rather than folded in. The lifting programs
            deal themselves across the training days and cycle, so a run in that rotation
            would land on a different weekday every week. Empty is allowed here. */}
        <WeekdayPicker value={runDays} onChange={setRunDays} disabled={isBusy || isLoading} allowEmpty />
        <ThemedText type="small" themeColor="textSecondary">
          {runDays.length === 0
            ? 'No runs scheduled.'
            : `${runDays.length} run${runDays.length === 1 ? '' : 's'} a week, on top of your lifting days.`}
        </ThemedText>
        <ThemedText type="small" themeColor="textMuted">
          A run counts as a session, so these add to the week&apos;s total. Pick none if you do
          not run — nothing else changes.
        </ThemedText>
      </Card>


      <Card style={styles.splitCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          PROGRAM VARIATION
        </ThemedText>
        <ThemedText type="small" themeColor="textMuted">
          Three cuts of each session. B is not harder than A — it is a different route through
          the same movements, so the fourth month does not look like the first.
        </ThemedText>
        {PROGRAMS.map((program) => (
          <ThemedView key={program} style={styles.variationRow}>
            <ThemedText style={styles.variationName}>{program}</ThemedText>
            <SegmentedControl
              options={[...VARIATIONS]}
              value={variations[program] ?? 'A'}
              onChange={(v) => setVariations((prev) => ({ ...prev, [program]: v as Variation }))}
              accessibilityLabelFor={(v) => `${program} variation ${v}`}
              disabled={isBusy || isLoading}
            />
          </ThemedView>
        ))}
      </Card>

      <Card style={styles.splitCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          EQUIPMENT
        </ThemedText>
        <ThemedView style={styles.equipmentRow}>
          {EQUIPMENT.map((kit) => {
            const selected = equipment.includes(kit);
            return (
              <Pressable
                key={kit}
                onPress={() =>
                  setEquipment((prev) => (selected ? prev.filter((k) => k !== kit) : [...prev, kit]))
                }
                accessibilityRole="checkbox"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={kit}
                style={({ pressed }) => [
                  styles.equipmentChip,
                  {
                    backgroundColor: selected ? theme.accent : theme.backgroundElement,
                    borderColor: selected ? theme.accent : theme.border,
                  },
                  pressed && styles.pressedChip,
                ]}>
                <ThemedText type="small" themeColor={selected ? 'accentText' : 'text'}>
                  {kit}
                </ThemedText>
              </Pressable>
            );
          })}
        </ThemedView>
        <ThemedText type="small" themeColor="textSecondary">
          {describeEquipment(equipment)}
        </ThemedText>
        <ThemedText type="small" themeColor="textMuted">
          Only used when you swap an exercise — your programs are never filtered behind your
          back. Turning everything off leaves the bodyweight movements, which is the point.
        </ThemedText>
      </Card>


      <Card style={styles.splitCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          REMINDERS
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
          disabled={isBusy || isLoading || isApplying}
          onChange={(next) => applyReminder({ dailyMin: next, weeklyMin: weeklyReminder })}
        />
        <ReminderRow
          label="Weekly review"
          hint="Monday morning, when last week's review first exists"
          minutes={weeklyReminder}
          fallback={DEFAULT_WEEKLY_REMINDER_MIN}
          disabled={isBusy || isLoading || isApplying}
          onChange={(next) => applyReminder({ dailyMin: dailyReminder, weeklyMin: next })}
        />
        {reminderNote ? (
          <ThemedText type="small" themeColor="danger">
            {reminderNote}
          </ThemedText>
        ) : null}
        <ThemedText type="small" themeColor="textMuted">
          Applied as soon as you set them. No badge, no sound — a banner you see when you next
          look at the phone.
        </ThemedText>
      </Card>

      <Card style={styles.exportCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          EXPORT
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
          Drive. Putting the file back is done by hand; to restore in the app, use the cloud
          backup below.
        </ThemedText>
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
        {/* Two files, not one: daily entries and lifts have different columns, and the
            share sheet takes a single file at a time. */}
        {exportNote ? (
          <ThemedText type="small" themeColor="accent">
            {exportNote}
          </ThemedText>
        ) : null}
      </Card>

      <CloudBackupCard onRestored={handleRestored} disabled={isBusy || isApplying} />

      <Pressable
        onPress={handleReset}
        disabled={isBusy || isLoading || isExporting}
        style={({ pressed }) => [styles.resetPressable, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel="Reset all data"
        accessibilityHint="Permanently deletes every logged entry, lift and setting"
        accessibilityState={{ disabled: isBusy || isLoading || isExporting }}>
        <ThemedText themeColor="danger" type="defaultBold">
          Reset all data
        </ThemedText>
      </Pressable>

      {/* Last, and only in a build made with it: development, or the `preview` profile. */}
      {isFaultMenuEnabled() ? <FaultMenu /> : null}
    </Screen>
  );
}

/** "Mon Full Body · Wed Posterior · Fri Push/Pull" -- shows which program lands where, so
 *  the effect of changing the days is visible before you save. */
function describeSchedule(trainingDays: number[]): string {
  const NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const ordered = [1, 2, 3, 4, 5, 6, 0].filter((d) => trainingDays.includes(d));
  if (ordered.length === 0) return 'No training days selected.';
  return ordered
    .map((d) => {
      // Any date with the right weekday works -- Aug 2 2026 is a Sunday, so +d lands on it.
      const date = new Date(2026, 7, 2 + d);
      const program = programForDate(toDateKey(date), trainingDays);
      return `${NAMES[d]} ${program}`;
    })
    .join(' · ');
}

function TargetStat({ label, value }: { label: string; value: string }) {
  return (
    <ThemedView style={styles.targetStat}>
      <ThemedText type="defaultBold" numberOfLines={1}>
        {value}
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
        {label}
      </ThemedText>
    </ThemedView>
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
          trackColor={{ true: theme.accent, false: theme.backgroundSelected }}
        />
      </ThemedView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  intentionRow: {
    flexDirection: 'row',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  // minWidth:0 so a long place name wraps inside its half rather than widening the row.
  intentionCell: { flex: 1, minWidth: 0 },
  resetPressable: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
  },
  pressed: { opacity: 0.7 },
  targetsCard: { gap: Spacing.two },
  healthCard: { gap: Spacing.two },
  exportCard: { gap: Spacing.two },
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
  stepper: { paddingHorizontal: Spacing.two, paddingVertical: Spacing.one },
  variationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  // Fixed so the three controls line up under each other rather than stepping in and out
  // with the length of the program name.
  variationName: { width: 92 },
  equipmentRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  equipmentChip: {
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
    borderRadius: Spacing.three,
    borderWidth: 1,
  },
  pressedChip: { opacity: 0.7 },
  splitCard: { gap: Spacing.two },
  healthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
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
