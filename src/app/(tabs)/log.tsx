import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Alert, Pressable, StyleSheet, Switch } from 'react-native';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { DateStepper } from '@/components/date-stepper';
import { Field } from '@/components/field';
import { Screen } from '@/components/screen';
import { SegmentedControl } from '@/components/segmented-control';
import { ThemedText } from '@/components/themed-text';
import { ThemedTextInput } from '@/components/themed-text-input';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useToday } from '@/hooks/use-today';
import {
  deleteDailyEntry,
  getDailyEntry,
  getSettings,
  serializeWrite,
  setFinisher as saveFinisher,
  upsertDailyEntry,
} from '@/db/queries';
import { FinisherWheel } from '@/components/finisher-wheel';
import { LoadFailure } from '@/components/load-failure';
import { drawWheel, finishersFor, type Finisher } from '@/constants/finishers';
import { hasLoggedRun } from '@/lib/session';
import { useAsyncAction } from '@/hooks/use-async-action';
import type { DailyEntryPatch } from '@/db/queries';
import type { DailyEntry } from '@/db/schema';
import { describeUnreadable, type HealthPart } from '@/lib/health';
import { linkedDay } from '@/lib/linked-day';
import { rescheduleReminders } from '@/lib/reminder-schedule';
import { mergeHealthIntoEntry, readHealthDay } from '@/lib/health-source';
import {
  ENERGY_RATING_OPTIONS,
  DEFAULT_TRAINING_DAYS,
  SLEEP_QUALITY_OPTIONS,
  workoutTypeForDate,
  formatDuration,
  parseDurationInput,
  parseIntInput,
  parseNumberInput,
  runPace,
  RUN_LABEL,
  WORKOUT_TYPE_OPTIONS,
} from '@/lib/calculations';

type FieldKey = 'weight' | 'waistInches' | 'calories' | 'protein' | 'water' | 'sleepHours' | 'steps';

const FIELDS: { key: FieldKey; label: string; unit: string; keyboard: 'decimal-pad' | 'number-pad' }[] = [
  { key: 'weight', label: 'Weight', unit: 'lb', keyboard: 'decimal-pad' },
  { key: 'waistInches', label: 'Waist', unit: 'in', keyboard: 'decimal-pad' },
  { key: 'calories', label: 'Calories', unit: 'kcal', keyboard: 'number-pad' },
  { key: 'protein', label: 'Protein', unit: 'g', keyboard: 'number-pad' },
  { key: 'water', label: 'Water', unit: 'oz', keyboard: 'number-pad' },
  { key: 'sleepHours', label: 'Sleep', unit: 'hrs', keyboard: 'decimal-pad' },
  { key: 'steps', label: 'Steps', unit: '', keyboard: 'number-pad' },
];

const FIELD_KEYS = ['weight', 'waistInches', 'calories', 'protein', 'water', 'sleepHours', 'steps'] as const;

/** What can carry a "From Health" note: the seven value fields, and the two run fields, which
 *  live on their own card. */
type HealthKey = FieldKey | 'runDistance' | 'runDuration';

/** FieldKey -> the DailyEntry property it maps to. Only `protein` and `water` differ in
 *  name, but going through a map keeps the provenance check honest if that changes. */
const STORED_KEY: Record<FieldKey, keyof DailyEntry> = {
  weight: 'weight',
  waistInches: 'waistInches',
  calories: 'calories',
  protein: 'protein',
  water: 'water',
  sleepHours: 'sleepHours',
  steps: 'steps',
};

const emptyValues: Record<FieldKey, string> = {
  weight: '',
  waistInches: '',
  calories: '',
  protein: '',
  water: '',
  sleepHours: '',
  steps: '',
};

export default function LogScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const theme = useTheme();
  const { date: dateParam } = useLocalSearchParams<{ date?: string }>();
  const today = useToday();
  const [date, setDate] = useState(() => linkedDay(dateParam) ?? today);
  const [values, setValues] = useState<Record<FieldKey, string>>(emptyValues);
  const [workoutType, setWorkoutType] = useState(workoutTypeForDate(date, DEFAULT_TRAINING_DAYS));
  // Empty string means "not rated" -- no option is selected, and it saves as null.
  const [energy, setEnergy] = useState('');
  const [sleepQuality, setSleepQuality] = useState('');
  const [lifeHappened, setLifeHappened] = useState(false);
  const [runDistance, setRunDistance] = useState('');
  const [runDuration, setRunDuration] = useState('');
  /** Written by the wheel, shown here, never editable as text -- a field would let the log
   *  disagree with what you actually spun. */
  const [finisher, setFinisher] = useState<string | null>(null);
  /** Revealed on demand, like the Lifting screen's. A wheel sitting at the bottom of every
   *  run day reads as something you owe. */
  const [wheel, setWheel] = useState<Finisher[] | null>(null);
  const [notes, setNotes] = useState('');
  /** Fields filled from Health rather than typed, so the screen can say where they came from. */
  const [fromHealth, setFromHealth] = useState<Set<HealthKey>>(new Set());
  const [unreadable, setUnreadable] = useState<HealthPart[]>([]);
  const [saved, setSaved] = useState(false);
  const { isBusy: isSaving, run } = useAsyncAction();
  // Tracks whether values/workoutType/notes have caught up to the current `date`.
  // Save must wait for this -- otherwise switching dates and saving before the reload
  // resolves writes the *previous* date's field values under the *new* date's key.
  const [isFetching, setIsFetching] = useState(false);
  /** The last load failed, so what is on screen is not what is stored. Treated as still
   *  loading for every control -- a save from here would write the blank (or the previous
   *  day's) form over a real day -- but not for the date stepper, which is the way out. */
  const [loadFailed, setLoadFailed] = useState(false);
  const isLoading = isFetching || loadFailed;
  /** Whether this day exists in the database, so "clear" is only offered for a real row. */
  const [hasEntry, setHasEntry] = useState(false);
  /** Set by every field, cleared on load, on save, on clearing the day, and on agreeing to discard. A ref rather than state because
   *  nothing renders from it, and because the focus reload below must read it without
   *  re-subscribing every time a character is typed. */
  const dirtyRef = useRef(false);
  /** A save or a clear is writing. The focus reload must not read the day until it lands, or it shows the older
   *  snapshot as though it were what was saved. A ref, as above: it is read from a callback, not rendered. */
  const writingRef = useRef(false);
  const markDirty = () => {
    dirtyRef.current = true;
    // Anything changed after a save is not in the database, so the button stops saying it is.
    setSaved(false);
  };
  /** Editing makes a value yours; drop its "from Health" note. */
  const dropHealthNote = (key: HealthKey) =>
    setFromHealth((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });

  // If a saved value isn't one of the fixed options (e.g. from before this became a
  // controlled vocabulary), show it as an extra selectable chip instead of hiding it.
  // The run card appears when the day is a run, or when one is already logged -- so an
  // unplanned run is still recordable, without two fields sitting on every other day.
  const showRun = workoutType === RUN_LABEL || runDistance !== '' || runDuration !== '';
  const pace = runPace(parseNumberInput(runDistance), parseDurationInput(runDuration));
  // A run is a session, so it earns the same optional finisher a lifting day does. The
  // pool for a run is core and mobility -- more cardio after a run is the one combination
  // that helps least.
  const runLogged = hasLoggedRun(parseNumberInput(runDistance), parseDurationInput(runDuration));

  // If a saved value isn't one of the fixed options (e.g. from before this became a
  // controlled vocabulary), show it as an extra selectable chip instead of hiding it.
  const workoutOptions = useMemo(
    () =>
      workoutType && !WORKOUT_TYPE_OPTIONS.includes(workoutType)
        ? [...WORKOUT_TYPE_OPTIONS, workoutType]
        : WORKOUT_TYPE_OPTIONS,
    [workoutType]
  );

  const load = useCallback(
    async (signal: { cancelled: boolean }) => {
      setIsFetching(true);
      setLoadFailed(false);
      setUnreadable([]);
      try {
        const [existing, settings] = await Promise.all([getDailyEntry(db, date), getSettings(db)]);
        if (signal.cancelled) return;
        setHasEntry(existing != null);

        const stored: DailyEntry = existing ?? {
          date,
          weight: null,
          waistInches: null,
          sleepQuality: null,
          lifeHappened: false,
          runDistanceMi: null,
          runDurationSec: null,
          finisher: null,
          calories: null,
          protein: null,
          water: null,
          sleepHours: null,
          steps: null,
          energyRating: null,
          workoutType: null,
          notes: null,
        };

        // Health only ever fills blanks, so a value you typed is never replaced.
        let entry = stored;
        const filled = new Set<HealthKey>();
        let notRead: HealthPart[] = [];
        if (settings.healthSyncEnabled) {
          const health = await readHealthDay(date);
          if (signal.cancelled) return;
          entry = mergeHealthIntoEntry(stored, health);
          notRead = health.unreadable ?? [];
          for (const key of FIELD_KEYS) {
            if (stored[STORED_KEY[key]] == null && entry[STORED_KEY[key]] != null) filled.add(key);
          }
          if (stored.runDistanceMi == null && entry.runDistanceMi != null) filled.add('runDistance');
          if (stored.runDurationSec == null && entry.runDurationSec != null) filled.add('runDuration');
        }

        setValues({
          weight: entry.weight?.toString() ?? '',
          waistInches: entry.waistInches?.toString() ?? '',
          calories: entry.calories?.toString() ?? '',
          protein: entry.protein?.toString() ?? '',
          water: entry.water?.toString() ?? '',
          sleepHours: entry.sleepHours?.toString() ?? '',
          steps: entry.steps?.toString() ?? '',
        });
        setFromHealth(filled);
        setUnreadable(notRead);
        setWorkoutType(entry.workoutType ?? workoutTypeForDate(date, settings.trainingDays, settings.runDays));
        setEnergy(entry.energyRating?.toString() ?? '');
        setSleepQuality(entry.sleepQuality?.toString() ?? '');
        setLifeHappened(entry.lifeHappened);
        setRunDistance(entry.runDistanceMi?.toString() ?? '');
        setRunDuration(formatDuration(entry.runDurationSec));
        setFinisher(entry.finisher);
        setNotes(entry.notes ?? '');
        dirtyRef.current = false;
        setSaved(false);
      } catch (error) {
        console.error('Failed to load daily entry:', error);
        if (!signal.cancelled) setLoadFailed(true);
      } finally {
        if (!signal.cancelled) setIsFetching(false);
      }
    },
    [date, db]
  );

  // On focus, not just on mount. The wheel writes a finisher from the Lifting screen, and
  // this screen used to hold whatever it read when it was first opened -- so coming back
  // showed a day that was already out of date. Skipped while anything here is half-typed:
  // freshness is not worth overwriting what you were in the middle of entering.
  useFocusEffect(
    useCallback(() => {
      if (dirtyRef.current || writingRef.current) return;
      const signal = { cancelled: false };
      load(signal);
      return () => {
        signal.cancelled = true;
      };
    }, [load])
  );

  const handleLanded = (circuit: Finisher) => {
    // Written straight away rather than waiting for Save, exactly as the Lifting screen
    // does it: closing the app between the spin and the save would otherwise lose a result
    // you already watched land. Local state is set too, so this screen's own Save writes
    // the same name back rather than a stale null.
    setFinisher(circuit.name);
    setWheel(null);
    serializeWrite(() => saveFinisher(db, date, circuit.name)).catch((error) => {
      console.error('Failed to record finisher:', error);
      Alert.alert('Finisher not saved', `${circuit.name} could not be saved to this day. Spin again to record it.`);
    });
    router.push({ pathname: '/finisher', params: { name: circuit.name } });
  };

  /**
   * Moves to another day, asking first if what is on screen has not been saved.
   *
   * Typing marks the screen as holding unsaved work, and the reload a new date triggers is
   * skipped while it does -- a reload would overwrite what you were in the middle of
   * entering. So stepping with a half-typed day left that day's text on screen under the
   * new date, and Save then wrote it there, over whatever that day really held. the only answer that cannot lose either day: saving first would write a day you have
   * not finished with, and silently discarding would lose what was typed.
   */
  const discardPromptOpen = useRef(false);
  /** Runs `proceed` now, or after asking when what is on screen has not been saved. */
  const confirmDiscard = useCallback((consequence: string, proceed: () => void) => {
    if (!dirtyRef.current) {
      proceed();
      return;
    }
    // One question at a time: a second link or step while this is up would stack another alert on it.
    if (discardPromptOpen.current) return;
    discardPromptOpen.current = true;
    Alert.alert('Discard what you typed?', `This day has changes that are not saved. ${consequence}`, [
      {
        text: 'Keep editing',
        style: 'cancel',
        onPress: () => {
          discardPromptOpen.current = false;
        },
      },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => {
          discardPromptOpen.current = false;
          // Cleared so the reload that follows is not skipped as "half-typed".
          dirtyRef.current = false;
          proceed();
        },
      },
    ]);
  }, []);
  const changeDate = useCallback(
    (next: string) => confirmDiscard('Moving to another day discards them.', () => setDate(next)),
    [confirmDiscard]
  );

  // A link to another day (History's Edit) arrives while this tab is already open -- it stays
  // mounted, so the date cannot be read from the link only once, at mount. It goes through the
  // same question as the stepper, since following it throws away anything half-typed.
  //
  // It waits for a write to finish. The stepper is disabled while one is in flight, and a link
  // is a way round that: following it mid-save would put "Saved" on the new day, and mid-clear
  // would blank the new day's fields when the delete lands. Nothing is lost by waiting, because
  // the link is not used up until it is acted on.
  //
  // It is cleared once acted on: two taps on the same day's Edit are two identical sets of
  // params, and a param that has not changed is not something a screen can see. That goes for a
  // link that names the day already showing, or none at all, too. `handledLink` is what stops a
  // link that has been acted on but not yet cleared from being acted on twice.
  const handledLink = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!dateParam) {
      handledLink.current = undefined;
      return;
    }
    // Not while a load is running either: a Health read can outlast the link, and would land on the new day.
    if (isSaving || isFetching || dateParam === handledLink.current) return;
    handledLink.current = dateParam;
    router.setParams({ date: undefined });
    const link = linkedDay(dateParam);
    if (link && link !== date) changeDate(link);
  }, [dateParam, isSaving, isFetching, date, router, changeDate]);

  const handleClear = () => {
    Alert.alert('Clear this day?', 'Everything logged for this date is removed. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: () =>
          run(
            async () => {
              writingRef.current = true;
              try {
                await serializeWrite(() => deleteDailyEntry(db, date));
              } finally {
                writingRef.current = false;
              }
              // Today has no entry again, so today's reminder comes back.
              if (date === today) rescheduleReminders(db).catch(() => {});
              setValues(emptyValues);
              setEnergy('');
              setSleepQuality('');
              setLifeHappened(false);
              setRunDistance('');
              setRunDuration('');
              setFinisher(null);
              setNotes('');
              setFromHealth(new Set());
              setHasEntry(false);
              dirtyRef.current = false;
              setSaved(false);
            },
            'Could not clear the day',
            'This day could not be removed. Please try again.'
          ),
      },
    ]);
  };

  const handleSave = () => {
    const entry: DailyEntryPatch = {
      date,
      weight: parseNumberInput(values.weight),
      waistInches: parseNumberInput(values.waistInches),
      calories: parseIntInput(values.calories),
      protein: parseIntInput(values.protein),
      water: parseNumberInput(values.water),
      sleepHours: parseNumberInput(values.sleepHours),
      steps: parseIntInput(values.steps),
      energyRating: parseIntInput(energy),
      sleepQuality: parseIntInput(sleepQuality),
      lifeHappened,
      workoutType,
      runDistanceMi: parseNumberInput(runDistance),
      runDurationSec: parseDurationInput(runDuration),
      // `finisher` is deliberately absent. The wheel owns that column and writes it the
      // moment it lands; including it here would write this screen's copy back over a
      // finisher spun on the Lifting screen since this one was last read.
      notes: notes || null,
    };
    run(
      async () => {
        writingRef.current = true;
        try {
          await serializeWrite(() => upsertDailyEntry(db, entry));
        } finally {
          writingRef.current = false;
        }
        // Today now has an entry, so today's reminder comes off. Not awaited: the save is done, and a
        // scheduling problem must not undo it.
        if (entry.date === today) rescheduleReminders(db).catch(() => {});
        dirtyRef.current = false;
        setHasEntry(true);
        // Stays here: leaving is the person's choice. Navigating away after a delay left a window in
        // which text typed was dirty and unsaved, and cut off anything opened in the meantime.
        setSaved(true);
      },
      'Save failed',
      'Your entry could not be saved. Please try again.'
    );
  };

  return (
    <Screen
      avoidKeyboard
      header={<DateStepper date={date} onChange={changeDate} disabled={isSaving || isFetching} />}
      footer={
        <Button
          label={isSaving ? 'Saving…' : saved ? 'Saved ✓' : 'Save'}
          onPress={handleSave}
          disabled={isSaving || isLoading}
        />
      }>
      {loadFailed ? <LoadFailure what="this day" onRetry={() => load({ cancelled: false })} /> : null}
      {unreadable.length > 0 ? (
        <ThemedText type="small" themeColor="textSecondary">
          Couldn&apos;t read {describeUnreadable(unreadable)} from Health just now. Blank fields below are blank
          because of that, not because nothing was recorded. It tries again when you come back to this screen or change day, unless you have unsaved changes.
        </ThemedText>
      ) : null}
      {unreadable.length > 0 ? (
        <Button
          label="Read Health again"
          variant="secondary"
          onPress={() => confirmDiscard('Reading Health again reloads the day and discards them.', () => load({ cancelled: false }))}
          disabled={isSaving || isLoading}
        />
      ) : null}

      <Card style={styles.groupCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          WORKOUT
        </ThemedText>
        <SegmentedControl
          options={workoutOptions}
          value={workoutType}
          onChange={(next) => {
            markDirty();
            setWorkoutType(next);
          }}
          wrap
          disabled={isSaving || isLoading}
        />
      </Card>

      {showRun ? (
        <Card style={styles.groupCard}>
          <ThemedText type="sectionTitle" themeColor="textSecondary">
            RUN
          </ThemedText>
          <ThemedView style={styles.runRow}>
            <ThemedView style={styles.fieldCell}>
              <Field
                label="Distance"
                unit="mi"
                value={runDistance}
                onChangeText={(text) => {
                  markDirty();
                  setRunDistance(text);
                  dropHealthNote('runDistance');
                }}
                keyboardType="decimal-pad"
                hint={fromHealth.has('runDistance') ? 'From Health' : undefined}
                editable={!isLoading && !isSaving}
              />
            </ThemedView>
            <ThemedView style={styles.fieldCell}>
              <Field
                label="Time"
                unit="mm:ss"
                value={runDuration}
                onChangeText={(text) => {
                  markDirty();
                  setRunDuration(text);
                  dropHealthNote('runDuration');
                }}
                keyboardType="numbers-and-punctuation"
                hint={fromHealth.has('runDuration') ? 'From Health' : undefined}
                editable={!isLoading && !isSaving}
              />
            </ThemedView>
          </ThemedView>
          {/* Derived, never stored: a saved pace could disagree with the two numbers it
              came from, and nothing would say which was right. */}
          <ThemedText type="small" themeColor={pace ? 'accent' : 'textMuted'}>
            {pace ? `${pace} pace` : 'Pace shows once distance and time are both in.'}
          </ThemedText>
        </Card>
      ) : null}

      {/* Offered after a run for the same reason it is offered after a lifting session:
          a run is a session. Also where a finisher spun on the Lifting screen shows up,
          since this is the screen that owns the day. */}
      {finisher || (showRun && runLogged) ? (
        <Card style={styles.groupCard}>
          <ThemedText type="sectionTitle" themeColor="textSecondary">
            FINISHER
          </ThemedText>
          {finisher ? (
            <>
              <Pressable
                onPress={() => router.push({ pathname: '/finisher', params: { name: finisher } })}
                accessibilityRole="link"
                accessibilityLabel={`${finisher}, see the circuit`}>
                <ThemedText type="defaultBold" themeColor="accent">
                  {finisher}
                </ThemedText>
              </Pressable>
              {/* "Spun", not "done". Nothing asks whether you did it, so presenting it as a
                  completed circuit would be the app claiming something it never checked. */}
              <ThemedText type="small" themeColor="textMuted">
                Spun for this day. Tap to see the circuit.
              </ThemedText>
            </>
          ) : wheel ? (
            <>
              <FinisherWheel wedges={wheel} onLand={handleLanded} disabled={isSaving} />
              <Button label="Not today" variant="secondary" onPress={() => setWheel(null)} />
            </>
          ) : (
            <>
              <ThemedText type="small" themeColor="textSecondary">
                Five to ten minutes of core or mobility — not more cardio. Entirely optional.
              </ThemedText>
              {/* Drawn once when the wheel opens rather than per spin, so pressing Spin
                  again does not quietly reshuffle the board you were looking at. */}
              <Button label="Spin for a finisher" onPress={() => setWheel(drawWheel(finishersFor(RUN_LABEL)))} />
            </>
          )}
        </Card>
      ) : null}

      <ThemedView style={styles.fieldGrid}>
        {FIELDS.map((f) => (
          <ThemedView key={f.key} style={styles.fieldCell}>
            <Field
              label={f.label}
              unit={f.unit}
              value={values[f.key]}
              onChangeText={(text) => {
                markDirty();
                setValues((prev) => ({ ...prev, [f.key]: text }));
                dropHealthNote(f.key);
              }}
              keyboardType={f.keyboard}
              hint={fromHealth.has(f.key) ? 'From Health' : undefined}
              editable={!isLoading && !isSaving}
            />
          </ThemedView>
        ))}
      </ThemedView>

      <Card style={styles.groupCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          SLEEP QUALITY
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          1 = wrecked · 5 = rested
        </ThemedText>
        <SegmentedControl
          options={SLEEP_QUALITY_OPTIONS}
          value={sleepQuality}
          // Re-tapping clears back to unrated, matching the energy scale.
          onChange={(v) => {
            markDirty();
            setSleepQuality((prev) => (prev === v ? '' : v));
          }}
          accessibilityLabelFor={(v) => `Sleep quality ${v} of 5`}
          disabled={isSaving || isLoading}
        />
      </Card>

      <Card style={styles.groupCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          ENERGY
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          1 = drained · 5 = great
        </ThemedText>
        <SegmentedControl
          options={ENERGY_RATING_OPTIONS}
          value={energy}
          // Re-tapping the selected rating clears it back to unrated -- without this
          // there's no way to undo a mis-tap on a field that's legitimately optional.
          onChange={(v) => {
            markDirty();
            setEnergy((prev) => (prev === v ? '' : v));
          }}
          accessibilityLabelFor={(v) => `Energy ${v} of 5`}
          disabled={isSaving || isLoading}
        />
      </Card>

      <Card style={styles.groupCard}>
        <ThemedView style={styles.lifeRow}>
          <ThemedText type="defaultBold">Life happened</ThemedText>
          <Switch
            value={lifeHappened}
            onValueChange={(next) => {
              markDirty();
              setLifeHappened(next);
            }}
            disabled={isSaving || isLoading}
            trackColor={{ true: theme.accent, false: theme.backgroundSelected }}
          />
        </ThemedView>
        <ThemedText type="small" themeColor="textSecondary">
          Marks a day that went sideways for reasons outside the plan. It shows up in the
          weekly review as context — it does not excuse the day from your adherence numbers,
          so the percentages stay honest.
        </ThemedText>
      </Card>

      <Card style={styles.groupCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          NOTES
        </ThemedText>
        <ThemedTextInput
          value={notes}
          onChangeText={(text) => {
            markDirty();
            setNotes(text);
          }}
          multiline
          style={styles.notesInput}
          placeholder="Anything worth remembering about today"
          accessibilityLabel="Notes for today"
          editable={!isLoading && !isSaving}
        />
      </Card>

      {/* Only for a day that exists. A mis-tapped date used to be permanent short of
          resetting the whole app, and it counted toward the weekly averages and the
          days-logged number while it sat there. */}
      {hasEntry ? (
        <Card style={styles.groupCard}>
          <Button label="Clear this day" variant="secondary" onPress={handleClear} disabled={isSaving || isLoading} />
          <ThemedText type="small" themeColor="textMuted">
            Removes this day from your history entirely. Lifts logged on it are kept.
          </ThemedText>
        </Card>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  groupCard: { gap: Spacing.two },
  lifeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  runRow: {
    flexDirection: 'row',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  fieldGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  // Two per row on a phone. minWidth:0 is what stops a long value from widening the cell
  // and pushing the row past the screen edge.
  fieldCell: {
    flexBasis: '48%',
    flexGrow: 1,
    minWidth: 0,
  },
  notesInput: {
    fontSize: 16,
    lineHeight: 22,
    minHeight: 80,
    textAlignVertical: 'top',
  },
});
