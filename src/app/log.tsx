import { useEffect, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { getDailyEntry, upsertDailyEntry } from '@/db/queries';
import type { DailyEntry } from '@/db/schema';
import { getWorkoutTypeForDate, toDateKey } from '@/lib/calculations';
import { useTheme } from '@/hooks/use-theme';

type FieldKey = 'weight' | 'calories' | 'protein' | 'water' | 'sleepHours' | 'steps';

const FIELDS: { key: FieldKey; label: string; unit: string; keyboard: 'decimal-pad' | 'number-pad' }[] = [
  { key: 'weight', label: 'Weight', unit: 'lb', keyboard: 'decimal-pad' },
  { key: 'calories', label: 'Calories', unit: 'kcal', keyboard: 'number-pad' },
  { key: 'protein', label: 'Protein', unit: 'g', keyboard: 'number-pad' },
  { key: 'water', label: 'Water', unit: 'oz', keyboard: 'number-pad' },
  { key: 'sleepHours', label: 'Sleep', unit: 'hrs', keyboard: 'decimal-pad' },
  { key: 'steps', label: 'Steps', unit: 'steps', keyboard: 'number-pad' },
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
  const theme = useTheme();
  const { date: dateParam } = useLocalSearchParams<{ date?: string }>();
  const [date, setDate] = useState(dateParam ?? toDateKey(new Date()));
  const [values, setValues] = useState<Record<FieldKey, string>>(emptyValues);
  const [workoutType, setWorkoutType] = useState(getWorkoutTypeForDate(date));
  const [notes, setNotes] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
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
        setNotes(existing.notes ?? '');
      } else {
        setValues(emptyValues);
        setWorkoutType(getWorkoutTypeForDate(date));
        setNotes('');
      }
      setSaved(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [date, db]);

  const shiftDate = (deltaDays: number) => {
    const d = new Date(date + 'T00:00:00');
    d.setDate(d.getDate() + deltaDays);
    setDate(toDateKey(d));
  };

  const handleSave = async () => {
    const entry: DailyEntry = {
      date,
      weight: values.weight ? parseFloat(values.weight) : null,
      calories: values.calories ? parseInt(values.calories, 10) : null,
      protein: values.protein ? parseInt(values.protein, 10) : null,
      water: values.water ? parseFloat(values.water) : null,
      sleepHours: values.sleepHours ? parseFloat(values.sleepHours) : null,
      steps: values.steps ? parseInt(values.steps, 10) : null,
      workoutType,
      notes: notes || null,
    };
    await upsertDailyEntry(db, entry);
    setSaved(true);
    setTimeout(() => router.push('/'), 400);
  };

  const isToday = date === toDateKey(new Date());

  return (
    <ThemedView style={styles.container}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <SafeAreaView style={styles.safeArea}>
          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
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

            <ThemedView type="backgroundElement" style={styles.workoutCard}>
              <ThemedText type="small" themeColor="textSecondary">
                WORKOUT
              </ThemedText>
              <TextInput
                value={workoutType}
                onChangeText={setWorkoutType}
                style={[styles.workoutInput, { color: theme.text }]}
                placeholderTextColor={theme.textSecondary}
              />
            </ThemedView>

            <ThemedView style={styles.fieldGrid}>
              {FIELDS.map((f) => (
                <ThemedView key={f.key} type="backgroundElement" style={styles.fieldTile}>
                  <ThemedText type="small" themeColor="textSecondary">
                    {f.label} ({f.unit})
                  </ThemedText>
                  <TextInput
                    value={values[f.key]}
                    onChangeText={(text) => setValues((prev) => ({ ...prev, [f.key]: text }))}
                    keyboardType={f.keyboard}
                    style={[styles.fieldInput, { color: theme.text }]}
                    placeholder="—"
                    placeholderTextColor={theme.textSecondary}
                  />
                </ThemedView>
              ))}
            </ThemedView>

            <ThemedView type="backgroundElement" style={styles.notesCard}>
              <ThemedText type="small" themeColor="textSecondary">
                NOTES
              </ThemedText>
              <TextInput
                value={notes}
                onChangeText={setNotes}
                multiline
                style={[styles.notesInput, { color: theme.text }]}
                placeholderTextColor={theme.textSecondary}
              />
            </ThemedView>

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
  safeArea: { flex: 1, alignItems: 'center' },
  scroll: {
    width: '100%',
    maxWidth: MaxContentWidth,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.four,
    paddingBottom: BottomTabInset + Spacing.four,
    gap: Spacing.three,
  },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.four,
  },
  workoutCard: {
    padding: Spacing.three,
    borderRadius: Spacing.three,
    gap: Spacing.one,
  },
  workoutInput: {
    fontSize: 18,
    fontWeight: '600',
    paddingVertical: Spacing.one,
  },
  fieldGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  fieldTile: {
    flexBasis: '47%',
    flexGrow: 1,
    padding: Spacing.three,
    borderRadius: Spacing.three,
    gap: Spacing.one,
  },
  fieldInput: {
    fontSize: 24,
    fontWeight: '600',
    paddingVertical: Spacing.one,
  },
  notesCard: {
    padding: Spacing.three,
    borderRadius: Spacing.three,
    gap: Spacing.one,
  },
  notesInput: {
    fontSize: 16,
    minHeight: 60,
    textAlignVertical: 'top',
  },
  saveButton: {
    padding: Spacing.four,
    borderRadius: Spacing.three,
    alignItems: 'center',
    marginTop: Spacing.two,
  },
});
