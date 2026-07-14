import { useEffect, useState } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { DAY_TYPES, EXERCISES_BY_DAY } from '@/constants/exercises';
import { listLiftEntriesForDate, upsertLiftEntry } from '@/db/queries';
import type { DayType } from '@/db/schema';
import { toDateKey } from '@/lib/calculations';
import { useTheme } from '@/hooks/use-theme';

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
  const theme = useTheme();
  const [dayType, setDayType] = useState<DayType>('Upper 1');
  const [date, setDate] = useState(toDateKey(new Date()));
  const [inputs, setInputs] = useState<ExerciseInputs>(emptyInputsFor('Upper 1'));
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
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
    })();
    return () => {
      cancelled = true;
    };
  }, [date, dayType, db]);

  const shiftDate = (deltaDays: number) => {
    const d = new Date(date + 'T00:00:00');
    d.setDate(d.getDate() + deltaDays);
    setDate(toDateKey(d));
  };

  const handleSave = async () => {
    for (const ex of EXERCISES_BY_DAY[dayType]) {
      const { weight, reps } = inputs[ex.name];
      if (!weight && !reps) continue;
      await upsertLiftEntry(db, {
        date,
        dayType,
        exerciseName: ex.name,
        weight: weight ? parseFloat(weight) : null,
        reps: reps || null,
      });
    }
    setSaved(true);
  };

  const isToday = date === toDateKey(new Date());

  return (
    <ThemedView style={styles.container}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <SafeAreaView style={styles.safeArea}>
          <ThemedView style={styles.segmentRow}>
            {DAY_TYPES.map((dt) => (
              <Pressable key={dt} style={styles.segmentPressable} onPress={() => setDayType(dt)}>
                <ThemedView type={dayType === dt ? 'backgroundSelected' : 'backgroundElement'} style={styles.segment}>
                  <ThemedText type="small" themeColor={dayType === dt ? 'text' : 'textSecondary'}>
                    {dt}
                  </ThemedText>
                </ThemedView>
              </Pressable>
            ))}
          </ThemedView>

          <ThemedView style={styles.dateRow}>
            <Pressable onPress={() => shiftDate(-1)} hitSlop={12}>
              <ThemedText type="subtitle">‹</ThemedText>
            </Pressable>
            <ThemedText type="smallBold">{isToday ? 'Today' : date}</ThemedText>
            <Pressable onPress={() => shiftDate(1)} hitSlop={12} disabled={isToday}>
              <ThemedText type="subtitle" themeColor={isToday ? 'backgroundSelected' : 'text'}>
                ›
              </ThemedText>
            </Pressable>
          </ThemedView>

          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
            {EXERCISES_BY_DAY[dayType].map((ex) => (
              <ThemedView key={ex.name} type="backgroundElement" style={styles.exerciseCard}>
                <ThemedText type="smallBold">{ex.name}</ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  Target: {ex.targetSets}x{ex.targetReps}
                </ThemedText>
                <ThemedView style={styles.exerciseInputsRow}>
                  <ThemedView style={styles.exerciseInputCol}>
                    <ThemedText type="small" themeColor="textSecondary">
                      Weight (lb)
                    </ThemedText>
                    <TextInput
                      value={inputs[ex.name]?.weight ?? ''}
                      onChangeText={(text) =>
                        setInputs((prev) => ({ ...prev, [ex.name]: { ...prev[ex.name], weight: text } }))
                      }
                      keyboardType="decimal-pad"
                      style={[styles.input, { color: theme.text }]}
                      placeholder="—"
                      placeholderTextColor={theme.textSecondary}
                    />
                  </ThemedView>
                  <ThemedView style={styles.exerciseInputCol}>
                    <ThemedText type="small" themeColor="textSecondary">
                      Reps (e.g. 8,8,7,6)
                    </ThemedText>
                    <TextInput
                      value={inputs[ex.name]?.reps ?? ''}
                      onChangeText={(text) =>
                        setInputs((prev) => ({ ...prev, [ex.name]: { ...prev[ex.name], reps: text } }))
                      }
                      style={[styles.input, { color: theme.text }]}
                      placeholder="—"
                      placeholderTextColor={theme.textSecondary}
                    />
                  </ThemedView>
                </ThemedView>
              </ThemedView>
            ))}

            <Pressable onPress={handleSave}>
              <ThemedView type="accent" style={styles.saveButton}>
                <ThemedText type="subtitle" themeColor="accentText">
                  {saved ? 'Saved ✓' : 'Save'}
                </ThemedText>
              </ThemedView>
            </Pressable>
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
  segmentRow: {
    flexDirection: 'row',
    gap: Spacing.one,
    width: '100%',
    maxWidth: MaxContentWidth,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.three,
  },
  segmentPressable: { flex: 1 },
  segment: {
    paddingVertical: Spacing.two,
    borderRadius: Spacing.three,
    alignItems: 'center',
  },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.four,
    paddingVertical: Spacing.two,
  },
  scroll: {
    width: '100%',
    maxWidth: MaxContentWidth,
    paddingHorizontal: Spacing.four,
    paddingBottom: BottomTabInset + Spacing.four,
    gap: Spacing.two,
  },
  exerciseCard: {
    padding: Spacing.three,
    borderRadius: Spacing.three,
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
  saveButton: {
    padding: Spacing.four,
    borderRadius: Spacing.three,
    alignItems: 'center',
    marginTop: Spacing.two,
  },
});
