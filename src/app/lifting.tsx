import { useEffect, useState } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import { StyleSheet } from 'react-native';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { DateStepper } from '@/components/date-stepper';
import { Screen } from '@/components/screen';
import { SegmentedControl } from '@/components/segmented-control';
import { ThemedText } from '@/components/themed-text';
import { ThemedTextInput } from '@/components/themed-text-input';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { DAY_TYPES, EXERCISES_BY_DAY } from '@/constants/exercises';
import { deleteLiftEntry, listLiftEntriesForDate, serializeWrite, upsertLiftEntry } from '@/db/queries';
import type { DayType } from '@/db/schema';
import { useAsyncAction } from '@/hooks/use-async-action';
import { parseNumberInput, toDateKey } from '@/lib/calculations';

type ExerciseInputs = Record<string, { weight: string; reps: string }>;

function emptyInputsFor(dayType: DayType): ExerciseInputs {
  const inputs: ExerciseInputs = {};
  for (const ex of EXERCISES_BY_DAY[dayType]) {
    inputs[ex.name] = { weight: '', reps: '' };
  }
  return inputs;
}

export default function LiftingScreen() {
  const db = useSQLiteContext();
  const [dayType, setDayType] = useState<DayType>('Upper 1');
  const [date, setDate] = useState(toDateKey(new Date()));
  const [inputs, setInputs] = useState<ExerciseInputs>(emptyInputsFor('Upper 1'));
  const [saved, setSaved] = useState(false);
  const { isBusy: isSaving, run } = useAsyncAction();
  // Tracks whether `inputs` has caught up to the current date/dayType. Save must wait
  // for this -- otherwise a day-type switch followed immediately by Save reads `inputs`
  // still keyed by the *previous* day's exercise names, and inputs[ex.name] is undefined
  // for the new day's exercises.
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setIsLoading(true);
      try {
        const existing = await listLiftEntriesForDate(db, date, dayType);
        if (cancelled) return;
        const base = emptyInputsFor(dayType);
        for (const entry of existing) {
          base[entry.exerciseName] = {
            weight: entry.weight?.toString() ?? '',
            reps: entry.reps ?? '',
          };
        }
        setInputs(base);
        setSaved(false);
      } catch (error) {
        console.error('Failed to load lifting entries:', error);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [date, dayType, db]);

  const handleSave = () => {
    run(
      async () => {
        // withTransactionAsync (not withExclusiveTransactionAsync) works on web too;
        // its callback closures over `db` directly rather than a separate txn handle.
        // Wrapped in serializeWrite so another screen's write can't land inside this
        // open (non-exclusive) transaction and get rolled back with it.
        await serializeWrite(() =>
          db.withTransactionAsync(async () => {
            for (const ex of EXERCISES_BY_DAY[dayType]) {
              const { weight, reps } = inputs[ex.name];
              if (!weight && !reps) {
                await deleteLiftEntry(db, date, ex.name);
                continue;
              }
              await upsertLiftEntry(db, {
                date,
                dayType,
                exerciseName: ex.name,
                weight: parseNumberInput(weight),
                reps: reps || null,
              });
            }
          })
        );
        setSaved(true);
      },
      'Save failed',
      'Your lifting data could not be saved. Please try again.'
    );
  };

  return (
    <Screen
      avoidKeyboard
      header={
        <ThemedView style={styles.header}>
          <SegmentedControl options={DAY_TYPES} value={dayType} onChange={setDayType} disabled={isSaving} />
          <DateStepper date={date} onChange={setDate} disabled={isSaving} />
        </ThemedView>
      }
      footer={
        <Button
          label={isSaving ? 'Saving…' : saved ? 'Saved ✓' : 'Save'}
          onPress={handleSave}
          disabled={isSaving || isLoading}
        />
      }>
      {EXERCISES_BY_DAY[dayType].map((ex) => (
        <Card key={ex.name} style={styles.exerciseCard}>
          <ThemedView style={styles.exerciseHeading}>
            <ThemedText type="defaultBold" style={styles.exerciseName}>
              {ex.name}
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {ex.targetSets} × {ex.targetReps}
            </ThemedText>
          </ThemedView>

          <ThemedView style={styles.inputsRow}>
            <ThemedView style={styles.weightCol}>
              <ThemedText type="sectionTitle" themeColor="textSecondary">
                LB
              </ThemedText>
              <ThemedTextInput
                value={inputs[ex.name]?.weight ?? ''}
                onChangeText={(text) =>
                  setInputs((prev) => ({ ...prev, [ex.name]: { ...prev[ex.name], weight: text } }))
                }
                keyboardType="decimal-pad"
                inputMode="decimal"
                style={styles.input}
                placeholder="—"
                // "LB" alone is meaningless out of context: VoiceOver reads controls in
                // isolation, so each input names its exercise.
                accessibilityLabel={`${ex.name}, weight in pounds`}
                editable={!isLoading}
              />
            </ThemedView>
            <ThemedView style={styles.repsCol}>
              <ThemedText type="sectionTitle" themeColor="textSecondary">
                REPS
              </ThemedText>
              <ThemedTextInput
                value={inputs[ex.name]?.reps ?? ''}
                onChangeText={(text) => setInputs((prev) => ({ ...prev, [ex.name]: { ...prev[ex.name], reps: text } }))}
                style={styles.input}
                placeholder="8,8,7,6"
                accessibilityLabel={`${ex.name}, reps per set`}
                accessibilityHint="Comma separated, one number per set"
                editable={!isLoading}
              />
            </ThemedView>
          </ThemedView>
        </Card>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.two },
  exerciseCard: {
    gap: Spacing.two,
  },
  exerciseHeading: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  // Shrinkable so a long exercise name wraps instead of shoving the target off the row.
  exerciseName: { flexShrink: 1 },
  inputsRow: {
    flexDirection: 'row',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  // Weight is a short number, reps is a comma list -- splitting the row 1:2 instead of
  // 1:1 is what stops the old "Reps (e.g. 8,8,7,6)" label from wrapping onto three lines.
  weightCol: { flex: 1, minWidth: 0, gap: Spacing.half, backgroundColor: 'transparent' },
  repsCol: { flex: 2, minWidth: 0, gap: Spacing.half, backgroundColor: 'transparent' },
  input: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    minHeight: 44,
    paddingVertical: Spacing.one,
  },
});
