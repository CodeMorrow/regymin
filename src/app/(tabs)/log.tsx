import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Alert, Pressable, StyleSheet, Switch, View } from 'react-native';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { DateStepper } from '@/components/date-stepper';
import { Field } from '@/components/field';
import { RunSuggestion } from '@/components/run-suggestion';
import { Screen } from '@/components/screen';
import { SegmentedControl } from '@/components/segmented-control';
import { ThemedText } from '@/components/themed-text';
import { ThemedTextInput } from '@/components/themed-text-input';
import { Spacing } from '@/constants/theme';
import { RUN_EFFORTS } from '@/db/schema';
import { useTheme } from '@/hooks/use-theme';
import { useFollowToday } from '@/hooks/use-follow-today';
import { useToday } from '@/hooks/use-today';
import { getDataGeneration, subscribeDataGeneration } from '@/db/data-generation';
import {
  deleteDailyEntry,
  getDailyEntry,
  getLastWeightBefore,
  getSettings,
  serializeWrite,
  setFinisher as saveFinisher,
  upsertDailyEntry,
} from '@/db/queries';
import { serializeRead } from '@/db/write-queue';
import { FinisherWheel } from '@/components/finisher-wheel';
import { LoadFailure } from '@/components/load-failure';
import { DisclosureRow, InputRow, RowList } from '@/components/log-rows';
import { WeightEntry } from '@/components/weight-entry';
import { drawWheel, finishersFor, type Finisher } from '@/constants/finishers';
import { hasLoggedRun } from '@/lib/session';
import { useAsyncAction } from '@/hooks/use-async-action';
import { describeUnreadable, type HealthPart } from '@/lib/health';
import { linkedDay } from '@/lib/linked-day';
import {
  blankDailyEntry,
  describeStillCounting,
  entryToForm,
  formToPatch,
  healthFilledKeys,
  healthTotalsStillCounting, logFormProblem,
  type HealthKey,
  type LogFieldKey,
  type LogForm,
  showsRun,
  moveWater,
} from '@/lib/log-form';
import { subscribeDrinkMoves } from '@/lib/water';
import { rescheduleReminders } from '@/lib/reminder-schedule';
import { mergeHealthIntoEntry, readHealthDay } from '@/lib/health-source';
import {
  ENERGY_RATING_OPTIONS,
  DEFAULT_TRAINING_DAYS,
  formatDay,
  SLEEP_QUALITY_OPTIONS,
  toDateKey,
  workoutTypeForDate,
  parseDurationInput,
  parseNumberInput,
  runPace,
  RUN_LABEL,
  WORKOUT_TYPE_OPTIONS,
} from '@/lib/calculations';

type FieldSpec = { key: LogFieldKey; label: string; unit: string; keyboard: 'decimal-pad' | 'number-pad' };

/** The rows under the weigh-in. Waist is measured rarely, so it sits behind More. */
const FIELDS: FieldSpec[] = [
  { key: 'calories', label: 'Calories', unit: 'kcal', keyboard: 'number-pad' },
  { key: 'protein', label: 'Protein', unit: 'g', keyboard: 'number-pad' },
  { key: 'steps', label: 'Steps', unit: '', keyboard: 'number-pad' },
  { key: 'sleepHours', label: 'Sleep', unit: 'hrs', keyboard: 'decimal-pad' },
  { key: 'water', label: 'Water', unit: 'oz', keyboard: 'number-pad' },
];
const WEIGHT: FieldSpec = { key: 'weight', label: 'Weight', unit: 'lb', keyboard: 'decimal-pad' };
const WAIST: FieldSpec = { key: 'waistInches', label: 'Waist', unit: 'in', keyboard: 'decimal-pad' };

/** Which Health reads leave which fields blank when they fail. */
const UNREAD_KEYS: Record<HealthPart, HealthKey[]> = {
  weight: ['weight'],
  steps: ['steps'],
  calories: ['calories'],
  protein: ['protein'],
  water: ['water'],
  sleep: ['sleepHours'],
  runs: ['runDistance', 'runDuration'],
  'run distance': ['runDistance'],
};

function MeasureRow({
  spec: { key, label, unit, keyboard },
  values,
  noteFor,
  onChange,
  editable,
}: {
  spec: FieldSpec;
  values: LogForm['values'];
  noteFor: (key: HealthKey, value: string) => string | undefined;
  onChange: (key: LogFieldKey, text: string) => void;
  editable: boolean;
}) {
  return (
    <InputRow
      label={label}
      unit={unit}
      value={values[key]}
      onChangeText={(text) => onChange(key, text)}
      keyboardType={keyboard}
      inputMode={keyboard === 'number-pad' ? 'numeric' : 'decimal'}
      note={noteFor(key, values[key])}
      editable={editable}
    />
  );
}

export default function LogScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const theme = useTheme();
  const { date: dateParam } = useLocalSearchParams<{ date?: string }>();
  const today = useToday();
  const [date, setDate] = useState(() => linkedDay(dateParam) ?? today);
  const [form, setForm] = useState<LogForm>(() =>
    entryToForm(blankDailyEntry(date), workoutTypeForDate(date, DEFAULT_TRAINING_DAYS))
  );
  const { values, workoutType, energy, sleepQuality, lifeHappened, runDistance, runDuration, runEffort, notes } = form;
  /** Written by the wheel, shown here, never editable as text -- a field would let the log
   *  disagree with what you actually spun. */
  const [finisher, setFinisher] = useState<string | null>(null);
  /** Revealed on demand, like the Lifting screen's. A wheel sitting at the bottom of every
   *  run day reads as something you owe. */
  const [wheel, setWheel] = useState<Finisher[] | null>(null);
  /** Fields filled from Health rather than typed, so the screen can say where they came from. */
  const [fromHealth, setFromHealth] = useState<Set<HealthKey>>(new Set());
  /** The day it was when Health was last read. A total read before midnight is still partial after it,
   *  so whether it is still counting goes by this, not by the current today. */
  const [healthReadOn, setHealthReadOn] = useState(today);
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
  const [lastWeight, setLastWeight] = useState<number | null>(null);
  const [workoutOpen, setWorkoutOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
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
  // A restore or Reset replaced the day behind this screen: what was typed goes, and the focus
  // reload below runs again. Layout, so it clears the flag before that reload reads it.
  const dataGeneration = useSyncExternalStore(subscribeDataGeneration, getDataGeneration);
  useLayoutEffect(() => {
    dirtyRef.current = false;
  }, [dataGeneration]);
  /** Counts them, so a load can tell one landed while it was reading. */
  const drinkMoves = useRef(0);
  // A drink logged elsewhere while this day is open moves its water too, or Save writes the older figure.
  useEffect(
    () =>
      subscribeDrinkMoves((day, oz) => {
        if (day !== date) return;
        drinkMoves.current += 1;
        setForm((prev) => ({ ...prev, values: { ...prev.values, water: moveWater(prev.values.water, oz) } }));
      }),
    [date]
  );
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
  const showRun = showsRun(form);
  // Totals still marked "from Health" on a day that is not over are shown but not saved: Health only
  // fills blanks, so a total saved now would stay at its current value for good.
  const stillCounting = useMemo(() => healthTotalsStillCounting(date, healthReadOn, fromHealth), [date, healthReadOn, fromHealth]);
  const stillCountingNote = describeStillCounting(stillCounting);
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
      // In the dependencies so a restore or Reset gives a new `load`.
      void dataGeneration;
      setIsFetching(true);
      setLoadFailed(false);
      setUnreadable([]);
      try {
        const readOn = toDateKey(new Date());
        const read = async () => {
          const [existing, settings, last] = await serializeRead(() =>
            Promise.all([getDailyEntry(db, date), getSettings(db), getLastWeightBefore(db, date)])
          );
          const health = settings.healthSyncEnabled && !signal.cancelled ? await readHealthDay(date) : null;
          return { existing, settings, last, health };
        };
        // A drink logged mid-read is missing from what comes back, saved day or Health, so read again.
        let moves;
        let result;
        do {
          moves = drinkMoves.current;
          result = await read();
        } while (moves !== drinkMoves.current && !signal.cancelled);
        if (signal.cancelled) return;
        const { existing, settings, last, health } = result;
        setLastWeight(last);
        setHasEntry(existing != null);

        const stored = existing ?? blankDailyEntry(date);

        // Health only ever fills blanks, so a value you typed is never replaced.
        let entry = stored;
        let filled = new Set<HealthKey>();
        let notRead: HealthPart[] = [];
        if (health) {
          entry = mergeHealthIntoEntry(stored, health);
          notRead = health.unreadable ?? [];
          filled = healthFilledKeys(stored, entry);
        }

        setForm(entryToForm(entry, workoutTypeForDate(date, settings.trainingDays, settings.runDays)));
        setFromHealth(filled);
        setHealthReadOn(readOn);
        setUnreadable(notRead);
        setFinisher(entry.finisher);
        dirtyRef.current = false;
        setSaved(false);
      } catch (error) {
        console.error('Failed to load daily entry:', error);
        if (!signal.cancelled) setLoadFailed(true);
      } finally {
        if (!signal.cancelled) setIsFetching(false);
      }
    },
    [date, db, dataGeneration]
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
  const isDirty = useCallback(() => dirtyRef.current, []);
  const leftOnPastDay = useFollowToday(date, today, isDirty, setDate);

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

  /** Queues `write`, and drops it if a restore or Reset got in ahead of it: it was made from the
   *  old data. The focus reload was skipped while writing, so read the day again. */
  const unlessReplaced = async (generationAtTap: number, write: () => Promise<unknown>) => {
    const wrote = await serializeWrite(async () => {
      if (getDataGeneration() !== generationAtTap) return false;
      await write();
      return true;
    });
    if (!wrote) load({ cancelled: false });
    return wrote;
  };

  const handleClear = () => {
    // Taken when the question is asked: a restore can finish while it is still up.
    const generationAtTap = getDataGeneration();
    Alert.alert('Clear this day?', 'Everything logged for this date is removed. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: () =>
          run(
            async () => {
              writingRef.current = true;
              let wrote;
              try {
                wrote = await unlessReplaced(generationAtTap, () => deleteDailyEntry(db, date));
              } finally {
                writingRef.current = false;
              }
              if (!wrote) {
                Alert.alert('Not cleared', 'A restore or Reset replaced your data first, so this day was not cleared; the screen now shows the replaced data.');
                return;
              }
              // Today has no entry again, so today's reminder comes back.
              if (date === today) rescheduleReminders(db).catch(() => {});
              // Everything blanks except the workout, which is a default rather than something
              // the cleared day held.
              setForm((prev) => entryToForm(blankDailyEntry(date), prev.workoutType));
              setFinisher(null);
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
    const problem = logFormProblem(form);
    if (problem) {
      const { key, message } = problem;
      // The waist field is only on screen while More is open.
      if (key === 'waistInches') setMoreOpen(true);
      const source = fromHealth.has(key) ? ' This number came from Apple Health. Type the right one over it.' : '';
      Alert.alert('Entry not saved', message + source);
      return;
    }
    const entry = formToPatch(date, form, stillCounting);
    const generationAtTap = getDataGeneration();
    run(
      async () => {
        writingRef.current = true;
        let wrote;
        try {
          wrote = await unlessReplaced(generationAtTap, () => upsertDailyEntry(db, entry));
        } finally {
          writingRef.current = false;
        }
        if (!wrote) {
          Alert.alert('Not saved', 'A restore or Reset replaced your data while saving, so this entry was not written; the screen now shows the replaced data.');
          return;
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

  const locked = isLoading || isSaving;
  const setValue = (key: LogFieldKey, text: string) => {
    markDirty();
    setForm((prev) => ({ ...prev, values: { ...prev.values, [key]: text } }));
    dropHealthNote(key);
  };
  const noteFor = (key: HealthKey, value: string) => {
    if (fromHealth.has(key)) return 'From Health';
    return value === '' && unreadable.some((part) => UNREAD_KEYS[part].includes(key)) ? 'Not read' : undefined;
  };
  const rowProps = { values, noteFor, onChange: setValue, editable: !locked };
  const workoutRow = (
    <View>
      <DisclosureRow
        label="Workout"
        value={workoutType || 'Choose'}
        open={workoutOpen}
        onPress={() => setWorkoutOpen((open) => !open)}
        disabled={locked}
      />
      {workoutOpen ? (
        <View style={styles.chips}>
          <SegmentedControl
            options={workoutOptions}
            value={workoutType}
            onChange={(next) => {
              markDirty();
              setForm((prev) => ({ ...prev, workoutType: next, workoutChosen: true }));
              setWorkoutOpen(false);
            }}
            wrap
            disabled={locked}
          />
        </View>
      ) : null}
    </View>
  );

  return (
    <Screen
      avoidKeyboard
      header={<DateStepper date={date} onChange={changeDate} disabled={isSaving || isFetching} />}
      footer={
        <Button
          label={isSaving ? 'Saving…' : saved ? 'Saved' : 'Save'}
          onPress={handleSave}
          disabled={isSaving || isLoading}
        />
      }>
      {loadFailed ? <LoadFailure what="this day" onRetry={() => load({ cancelled: false })} /> : null}
      {leftOnPastDay ? (
        <Card style={styles.groupCard}>
          <ThemedText type="defaultBold" themeColor="goal">
            {`This is ${formatDay(date, { weekday: true })}, not today.`}
          </ThemedText>
          <Button label="Move to today" variant="secondary" onPress={() => changeDate(today)} />
        </Card>
      ) : null}
      {stillCountingNote ? (
        <ThemedText type="small" themeColor="textSecondary">
          {stillCountingNote}
        </ThemedText>
      ) : null}
      {unreadable.length > 0 ? (
        <Card style={styles.groupCard}>
          <ThemedText type="small" themeColor="goal">
            Couldn&apos;t read {describeUnreadable(unreadable)} from Health just now. Blank fields below are blank
            because of that, not because nothing was recorded. It tries again when you come back to this screen or change day, unless you have unsaved changes.
          </ThemedText>
          <Button
            label="Read Health again"
            variant="secondary"
            onPress={() => confirmDiscard('Reading Health again reloads the day and discards them.', () => load({ cancelled: false }))}
            disabled={locked}
          />
        </Card>
      ) : null}

      {/* A run day leads with the run, so the weigh-in drops to a row in the list. */}
      {showRun ? (
        <RowList>{workoutRow}</RowList>
      ) : (
        <WeightEntry
          value={values.weight}
          onChange={(text) => setValue('weight', text)}
          last={lastWeight}
          note={noteFor('weight', values.weight)}
          editable={!locked}
        />
      )}

      {showRun ? (
        <Card style={styles.groupCard}>
          <ThemedText type="sectionTitle" themeColor="textSecondary">
            Run
          </ThemedText>
          {date === today && runDistance === '' && runDuration === '' ? <RunSuggestion today={date} /> : null}
          <View style={styles.runRow}>
            <View style={styles.fieldCell}>
              <Field
                label="Distance"
                unit="mi"
                value={runDistance}
                onChangeText={(text) => {
                  markDirty();
                  setForm((prev) => ({ ...prev, runDistance: text }));
                  dropHealthNote('runDistance');
                }}
                keyboardType="decimal-pad"
                hint={noteFor('runDistance', runDistance)}
                editable={!locked}
                boxStyle={[styles.runBox, { backgroundColor: theme.background }]}
              />
            </View>
            <View style={styles.fieldCell}>
              <Field
                label="Time"
                unit="mm:ss"
                value={runDuration}
                onChangeText={(text) => {
                  markDirty();
                  setForm((prev) => ({ ...prev, runDuration: text }));
                  dropHealthNote('runDuration');
                }}
                keyboardType="numbers-and-punctuation"
                hint={noteFor('runDuration', runDuration)}
                editable={!locked}
                boxStyle={[styles.runBox, { backgroundColor: theme.background }]}
              />
            </View>
          </View>
          {/* Derived, never stored: a saved pace could disagree with the two numbers it
              came from, and nothing would say which was right. */}
          <ThemedText type={pace ? 'defaultBold' : 'small'} themeColor={pace ? 'accent' : 'textMuted'}>
            {pace ? `${pace} pace` : 'Pace shows once distance and time are both in.'}
          </ThemedText>
          <SegmentedControl
            options={RUN_EFFORTS}
            value={runEffort}
            // Re-tapping clears back to unrated, matching the energy scale.
            onChange={(v) => {
              markDirty();
              setForm((prev) => ({ ...prev, runEffort: prev.runEffort === v ? '' : v }));
            }}
            accessibilityLabelFor={(v) => `${v} run`}
            disabled={locked}
          />
        </Card>
      ) : null}

      {/* Offered after a run for the same reason it is offered after a lifting session:
          a run is a session. Also where a finisher spun on the Lifting screen shows up,
          since this is the screen that owns the day. */}
      {finisher || (showRun && runLogged) ? (
        <Card style={styles.groupCard}>
          <ThemedText type="sectionTitle" themeColor="textSecondary">
            Finisher
          </ThemedText>
          {finisher ? (
            <>
              <Pressable
                onPress={() => router.push({ pathname: '/finisher', params: { name: finisher } })}
                accessibilityRole="link"
                accessibilityLabel={`${finisher}, see the circuit`}
                style={styles.finisherLink}>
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
          ) : (
            <>
              <ThemedText type="small" themeColor="textSecondary">
                Five to ten minutes of core or mobility — not more cardio. Entirely optional.
              </ThemedText>
              {/* Drawn once when the wheel opens rather than per spin, so pressing Spin
                  again does not quietly reshuffle the board you were looking at. */}
              <Button label="Spin for a finisher" variant="secondary" onPress={() => setWheel(drawWheel(finishersFor(RUN_LABEL)))} />
              {wheel ? (
                <FinisherWheel wedges={wheel} onLand={handleLanded} onCancel={() => setWheel(null)} disabled={isSaving} />
              ) : null}
            </>
          )}
        </Card>
      ) : null}

      <RowList>
        {showRun ? <MeasureRow spec={WEIGHT} {...rowProps} /> : workoutRow}
        {FIELDS.map((spec) => (
          <MeasureRow key={spec.key} spec={spec} {...rowProps} />
        ))}
        <DisclosureRow
          label="More"
          hint="Waist, sleep quality, notes"
          open={moreOpen}
          onPress={() => setMoreOpen((open) => !open)}
        />
      </RowList>

      <View style={styles.energy}>
        <View style={styles.energyHead}>
          <ThemedText type="defaultBold">Energy</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            1 drained, 5 great
          </ThemedText>
        </View>
        <SegmentedControl
          options={ENERGY_RATING_OPTIONS}
          value={energy}
          // Re-tapping the selected rating clears it back to unrated -- without this
          // there's no way to undo a mis-tap on a field that's legitimately optional.
          onChange={(v) => {
            markDirty();
            setForm((prev) => ({ ...prev, energy: prev.energy === v ? '' : v }));
          }}
          accessibilityLabelFor={(v) => `Energy ${v} of 5`}
          disabled={locked}
        />
      </View>

      {moreOpen ? (
        <>
      <Card style={styles.groupCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          Sleep quality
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
            setForm((prev) => ({ ...prev, sleepQuality: prev.sleepQuality === v ? '' : v }));
          }}
          accessibilityLabelFor={(v) => `Sleep quality ${v} of 5`}
          disabled={isSaving || isLoading}
        />
      </Card>

      <RowList>
        <MeasureRow spec={WAIST} {...rowProps} />
        <View style={styles.life}>
        <View style={styles.lifeRow}>
          <ThemedText type="defaultBold">Life happened</ThemedText>
          <Switch
            value={lifeHappened}
            onValueChange={(next) => {
              markDirty();
              setForm((prev) => ({ ...prev, lifeHappened: next }));
            }}
            disabled={locked}
            accessibilityLabel="Life happened"
            // The off track has to be visible against the card: `border` is the 3:1 boundary token.
            trackColor={{ true: theme.accent, false: theme.border }}
          />
        </View>
        <ThemedText type="small" themeColor="textSecondary">
          Marks a day that went sideways for reasons outside the plan. It shows up in the
          weekly review as context — it does not excuse the day from your adherence numbers,
          so the percentages stay honest.
        </ThemedText>
        </View>
      </RowList>

      <Card style={styles.groupCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          Notes
        </ThemedText>
        <ThemedTextInput
          value={notes}
          onChangeText={(text) => {
            markDirty();
            setForm((prev) => ({ ...prev, notes: text }));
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
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  finisherLink: { minHeight: 44, justifyContent: 'center' },
  groupCard: { gap: Spacing.two },
  chips: { paddingBottom: Spacing.three },
  life: { paddingVertical: Spacing.two, gap: Spacing.one },
  lifeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  energy: { gap: Spacing.two },
  energyHead: { flexDirection: 'row', justifyContent: 'space-between' },
  // Plain views: a themed one paints the page colour behind the rounded boxes, as black square corners.
  runRow: { flexDirection: 'row', gap: Spacing.two },
  // minWidth:0 is what stops a long value from widening the cell and pushing the row past the screen edge.
  fieldCell: { flex: 1, minWidth: 0 },
  runBox: { borderRadius: Spacing.three },
  notesInput: {
    fontSize: 16,
    lineHeight: 22,
    minHeight: 80,
    textAlignVertical: 'top',
  },
});
