import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Pressable, StyleSheet, Switch } from 'react-native';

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
import {
  getDailyEntry,
  getSettings,
  serializeWrite,
  setFinisher as saveFinisher,
  upsertDailyEntry,
} from '@/db/queries';
import { FinisherWheel } from '@/components/finisher-wheel';
import { drawWheel, finishersFor, type Finisher } from '@/constants/finishers';
import { hasLoggedRun } from '@/lib/session';
import { useAsyncAction } from '@/hooks/use-async-action';
import type { DailyEntry } from '@/db/schema';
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
  toDateKey,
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
  const [date, setDate] = useState(dateParam ?? toDateKey(new Date()));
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
  const [fromHealth, setFromHealth] = useState<Set<FieldKey>>(new Set());
  const [saved, setSaved] = useState(false);
  const { isBusy: isSaving, run } = useAsyncAction();
  // Tracks whether values/workoutType/notes have caught up to the current `date`.
  // Save must wait for this -- otherwise switching dates and saving before the reload
  // resolves writes the *previous* date's field values under the *new* date's key.
  const [isLoading, setIsLoading] = useState(false);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setIsLoading(true);
      try {
        const [existing, settings] = await Promise.all([getDailyEntry(db, date), getSettings(db)]);
        if (cancelled) return;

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
        const filled = new Set<FieldKey>();
        if (settings.healthSyncEnabled) {
          const health = await readHealthDay(date);
          if (cancelled) return;
          entry = mergeHealthIntoEntry(stored, health);
          for (const key of FIELD_KEYS) {
            if (stored[STORED_KEY[key]] == null && entry[STORED_KEY[key]] != null) filled.add(key);
          }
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
        setWorkoutType(entry.workoutType ?? workoutTypeForDate(date, settings.trainingDays, settings.runDays));
        setEnergy(entry.energyRating?.toString() ?? '');
        setSleepQuality(entry.sleepQuality?.toString() ?? '');
        setLifeHappened(entry.lifeHappened);
        setRunDistance(entry.runDistanceMi?.toString() ?? '');
        setRunDuration(formatDuration(entry.runDurationSec));
        setFinisher(entry.finisher);
        setNotes(entry.notes ?? '');
        setSaved(false);
      } catch (error) {
        console.error('Failed to load daily entry:', error);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [date, db]);

  useEffect(() => {
    return () => {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    };
  }, []);

  const handleLanded = (circuit: Finisher) => {
    // Written straight away rather than waiting for Save, exactly as the Lifting screen
    // does it: closing the app between the spin and the save would otherwise lose a result
    // you already watched land. Local state is set too, so this screen's own Save writes
    // the same name back rather than a stale null.
    setFinisher(circuit.name);
    setWheel(null);
    serializeWrite(() => saveFinisher(db, date, circuit.name)).catch((error) =>
      console.error('Failed to record finisher:', error)
    );
    router.push({ pathname: '/finisher', params: { name: circuit.name } });
  };

  const handleSave = () => {
    const entry: DailyEntry = {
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
      finisher,
      notes: notes || null,
    };
    run(
      async () => {
        await serializeWrite(() => upsertDailyEntry(db, entry));
        setSaved(true);
        saveTimeoutRef.current = setTimeout(() => router.push('/'), 400);
      },
      'Save failed',
      'Your entry could not be saved. Please try again.'
    );
  };

  return (
    <Screen
      avoidKeyboard
      header={<DateStepper date={date} onChange={setDate} disabled={isSaving || isLoading} />}
      footer={
        <Button
          label={isSaving ? 'Saving…' : saved ? 'Saved ✓' : 'Save'}
          onPress={handleSave}
          disabled={isSaving || isLoading}
        />
      }>
      <Card style={styles.groupCard}>
        <ThemedText type="sectionTitle" themeColor="textSecondary">
          WORKOUT
        </ThemedText>
        <SegmentedControl
          options={workoutOptions}
          value={workoutType}
          onChange={setWorkoutType}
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
                onChangeText={setRunDistance}
                keyboardType="decimal-pad"
                editable={!isLoading}
              />
            </ThemedView>
            <ThemedView style={styles.fieldCell}>
              <Field
                label="Time"
                unit="mm:ss"
                value={runDuration}
                onChangeText={setRunDuration}
                keyboardType="numbers-and-punctuation"
                editable={!isLoading}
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
            <Pressable
              onPress={() => router.push({ pathname: '/finisher', params: { name: finisher } })}
              accessibilityRole="link"
              accessibilityLabel={`${finisher}, see the circuit`}>
              <ThemedText type="defaultBold" themeColor="accent">
                {finisher}
              </ThemedText>
            </Pressable>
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
                setValues((prev) => ({ ...prev, [f.key]: text }));
                // Editing makes the value yours; drop the "from Health" note.
                setFromHealth((prev) => {
                  if (!prev.has(f.key)) return prev;
                  const next = new Set(prev);
                  next.delete(f.key);
                  return next;
                });
              }}
              keyboardType={f.keyboard}
              hint={fromHealth.has(f.key) ? 'From Health' : undefined}
              editable={!isLoading}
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
          onChange={(v) => setSleepQuality((prev) => (prev === v ? '' : v))}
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
          onChange={(v) => setEnergy((prev) => (prev === v ? '' : v))}
          accessibilityLabelFor={(v) => `Energy ${v} of 5`}
          disabled={isSaving || isLoading}
        />
      </Card>

      <Card style={styles.groupCard}>
        <ThemedView style={styles.lifeRow}>
          <ThemedText type="defaultBold">Life happened</ThemedText>
          <Switch
            value={lifeHappened}
            onValueChange={setLifeHappened}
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
          onChangeText={setNotes}
          multiline
          style={styles.notesInput}
          placeholder="Anything worth remembering about today"
          accessibilityLabel="Notes for today"
          editable={!isLoading}
        />
      </Card>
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
