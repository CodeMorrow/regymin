import { useEffect, useState } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { DateStepper } from '@/components/date-stepper';
import { SegmentedControl } from '@/components/segmented-control';
import { ThemedText } from '@/components/themed-text';
import { ThemedTextInput } from '@/components/themed-text-input';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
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
    <ThemedView style={styles.container}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <SafeAreaView style={styles.safeArea}>
          <ThemedView style={styles.header}>
            <SegmentedControl options={DAY_TYPES} value={dayType} onChange={setDayType} disabled={isSaving} />
            <DateStepper date={date} onChange={setDate} disabled={isSaving} />
          </ThemedView>

          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
            {EXERCISES_BY_DAY[dayType].map((ex) => (
              <Card key={ex.name} style={styles.exerciseCard}>
                <ThemedText type="smallBold">{ex.name}</ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  Target: {ex.targetSets}x{ex.targetReps}
                </ThemedText>
                <ThemedView style={styles.exerciseInputsRow}>
                  <ThemedView style={styles.exerciseInputCol}>
                    <ThemedText type="small" themeColor="textSecondary">
                      Weight (lb)
                    </ThemedText>
                    <ThemedTextInput
                      value={inputs[ex.name]?.weight ?? ''}
                      onChangeText={(text) =>
                        setInputs((prev) => ({ ...prev, [ex.name]: { ...prev[ex.name], weight: text } }))
                      }
                      keyboardType="decimal-pad"
                      style={styles.input}
                      placeholder="—"
                      editable={!isLoading}
                    />
                  </ThemedView>
                  <ThemedView style={styles.exerciseInputCol}>
                    <ThemedText type="small" themeColor="textSecondary">
                      Reps (e.g. 8,8,7,6)
                    </ThemedText>
                    <ThemedTextInput
                      value={inputs[ex.name]?.reps ?? ''}
                      onChangeText={(text) =>
                        setInputs((prev) => ({ ...prev, [ex.name]: { ...prev[ex.name], reps: text } }))
                      }
                      style={styles.input}
                      placeholder="—"
                      editable={!isLoading}
                    />
                  </ThemedView>
                </ThemedView>
              </Card>
            ))}

            <Button
              label={isSaving ? 'Saving…' : saved ? 'Saved ✓' : 'Save'}
              onPress={handleSave}
              disabled={isSaving || isLoading}
            />
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  safeArea: { flex: 1, alignItems: 'center', width: '100%' },
  header: {
    width: '100%',
    maxWidth: MaxContentWidth,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.three,
    gap: Spacing.two,
  },
  scroll: {
    width: '100%',
    maxWidth: MaxContentWidth,
    paddingHorizontal: Spacing.four,
    paddingBottom: BottomTabInset + Spacing.four,
    gap: Spacing.two,
  },
  exerciseCard: {
    gap: Spacing.one,
  },
  exerciseInputsRow: {
    flexDirection: 'row',
    gap: Spacing.three,
    marginTop: Spacing.one,
  },
  exerciseInputCol: { flex: 1, gap: Spacing.half },
  input: {
    fontSize: 18,
    fontWeight: '600',
    paddingVertical: Spacing.one,
  },
});
