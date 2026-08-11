import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { StyleSheet } from 'react-native';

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
import { getDailyEntry, serializeWrite, upsertDailyEntry } from '@/db/queries';
import { useAsyncAction } from '@/hooks/use-async-action';
import type { DailyEntry } from '@/db/schema';
import {
  ENERGY_RATING_OPTIONS,
  getWorkoutTypeForDate,
  parseIntInput,
  parseNumberInput,
  toDateKey,
  WORKOUT_TYPE_OPTIONS,
} from '@/lib/calculations';

type FieldKey = 'weight' | 'calories' | 'protein' | 'water' | 'sleepHours' | 'steps';

const FIELDS: { key: FieldKey; label: string; unit: string; keyboard: 'decimal-pad' | 'number-pad' }[] = [
  { key: 'weight', label: 'Weight', unit: 'lb', keyboard: 'decimal-pad' },
  { key: 'calories', label: 'Calories', unit: 'kcal', keyboard: 'number-pad' },
  { key: 'protein', label: 'Protein', unit: 'g', keyboard: 'number-pad' },
  { key: 'water', label: 'Water', unit: 'oz', keyboard: 'number-pad' },
  { key: 'sleepHours', label: 'Sleep', unit: 'hrs', keyboard: 'decimal-pad' },
  { key: 'steps', label: 'Steps', unit: '', keyboard: 'number-pad' },
];

const emptyValues: Record<FieldKey, string> = {
  weight: '',
  calories: '',
  protein: '',
  water: '',
  sleepHours: '',
  steps: '',
};

export default function LogScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const { date: dateParam } = useLocalSearchParams<{ date?: string }>();
  const [date, setDate] = useState(dateParam ?? toDateKey(new Date()));
  const [values, setValues] = useState<Record<FieldKey, string>>(emptyValues);
  const [workoutType, setWorkoutType] = useState(getWorkoutTypeForDate(date));
  // Empty string means "not rated" -- no option is selected, and it saves as null.
  const [energy, setEnergy] = useState('');
  const [notes, setNotes] = useState('');
  const [saved, setSaved] = useState(false);
  const { isBusy: isSaving, run } = useAsyncAction();
  // Tracks whether values/workoutType/notes have caught up to the current `date`.
  // Save must wait for this -- otherwise switching dates and saving before the reload
  // resolves writes the *previous* date's field values under the *new* date's key.
  const [isLoading, setIsLoading] = useState(false);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
        const existing = await getDailyEntry(db, date);
        if (cancelled) return;
        if (existing) {
          setValues({
            weight: existing.weight?.toString() ?? '',
            calories: existing.calories?.toString() ?? '',
            protein: existing.protein?.toString() ?? '',
            water: existing.water?.toString() ?? '',
            sleepHours: existing.sleepHours?.toString() ?? '',
            steps: existing.steps?.toString() ?? '',
          });
          setWorkoutType(existing.workoutType ?? getWorkoutTypeForDate(date));
          setEnergy(existing.energyRating?.toString() ?? '');
          setNotes(existing.notes ?? '');
        } else {
          setValues(emptyValues);
          setWorkoutType(getWorkoutTypeForDate(date));
          setEnergy('');
          setNotes('');
        }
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

  const handleSave = () => {
    const entry: DailyEntry = {
      date,
      weight: parseNumberInput(values.weight),
      calories: parseIntInput(values.calories),
      protein: parseIntInput(values.protein),
      water: parseNumberInput(values.water),
      sleepHours: parseNumberInput(values.sleepHours),
      steps: parseIntInput(values.steps),
      energyRating: parseIntInput(energy),
      workoutType,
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

      <ThemedView style={styles.fieldGrid}>
        {FIELDS.map((f) => (
          <ThemedView key={f.key} style={styles.fieldCell}>
            <Field
              label={f.label}
              unit={f.unit}
              value={values[f.key]}
              onChangeText={(text) => setValues((prev) => ({ ...prev, [f.key]: text }))}
              keyboardType={f.keyboard}
              editable={!isLoading}
            />
          </ThemedView>
        ))}
      </ThemedView>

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
