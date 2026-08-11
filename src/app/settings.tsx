import { useCallback, useMemo, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Alert, Pressable, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { ThemedText } from '@/components/themed-text';
import { ThemedTextInput } from '@/components/themed-text-input';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { getFirstEntryDate, getSettings, listDailyEntries, resetAllData, serializeWrite, updateSettings } from '@/db/queries';
import type { DailyEntry, Settings } from '@/db/schema';
import { useAsyncAction } from '@/hooks/use-async-action';
import {
  calculateTargets,
  CALORIE_FLOOR,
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
    hint: `Default ${DEFAULT_DEFICIT_CALORIES} — roughly 1 lb/week. This is the calorie knob; targets below follow from it.`,
  },
];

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
  // Persisted settings + weight history, kept alongside the text fields so the derived
  // targets below reflect what's saved rather than half-typed input.
  const [settings, setSettings] = useState<Settings | null>(null);
  const [entries, setEntries] = useState<DailyEntry[]>([]);
  const [firstEntryDate, setFirstEntryDate] = useState<string | null>(null);
  // Shared by Save and Reset -- both write to the same settings row, so one must
  // finish before the other starts (also disables both controls for clear UI feedback).
  const { isBusy, run } = useAsyncAction();
  // Gates Save/Reset until the settings row has actually loaded at least once -- without
  // this, Save is pressable the instant the screen mounts/focuses, while `values` still
  // holds its empty-string initial state, and would write nulls over every real setting.
  // Starts true: the first useFocusEffect fire below always kicks off a load immediately.
  const [isLoading, setIsLoading] = useState(true);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        setIsLoading(true);
        try {
          const [s, all, first] = await Promise.all([getSettings(db), listDailyEntries(db), getFirstEntryDate(db)]);
          if (cancelled) return;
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
          setSaved(false);
        } catch (error) {
          console.error('Failed to load settings:', error);
        } finally {
          if (!cancelled) setIsLoading(false);
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [db])
  );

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
          })
        );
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

  const handleReset = () => {
    Alert.alert(
      'Reset all data?',
      'This permanently deletes every logged entry, lift, and setting. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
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
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <ThemedText type="title" style={styles.title}>
            Settings
          </ThemedText>

          {FIELDS.map((f) => (
            <Card key={f.key} style={styles.fieldCard}>
              <ThemedText type="small" themeColor="textSecondary">
                {f.label.toUpperCase()}
              </ThemedText>
              <ThemedTextInput
                value={values[f.key]}
                onChangeText={(text) => setValues((prev) => ({ ...prev, [f.key]: text }))}
                keyboardType="decimal-pad"
                style={styles.input}
                placeholder="—"
                editable={!isBusy && !isLoading}
              />
              {f.hint ? (
                <ThemedText type="small" themeColor="textSecondary">
                  {f.hint}
                </ThemedText>
              ) : null}
            </Card>
          ))}

          <Button
            label={isBusy ? 'Saving…' : saved ? 'Saved ✓' : 'Save'}
            onPress={handleSave}
            disabled={isBusy || isLoading}
          />

          <Card style={styles.targetsCard}>
            <ThemedText type="small" themeColor="textSecondary">
              YOUR TARGETS
            </ThemedText>
            {targets == null ? (
              <ThemedText type="small" themeColor="textSecondary">
                Set your height and age above, and log a weight, to see your daily targets.
              </ThemedText>
            ) : (
              <>
                <ThemedView style={styles.targetsRow}>
                  <TargetStat label="Calories" value={`${targets.calorieTarget}`} />
                  <TargetStat label="Protein" value={`${targets.proteinTarget}g`} />
                  <TargetStat label="Fat" value={`${targets.fatTarget}g`} />
                  <TargetStat label="Carbs" value={`${targets.carbTarget}g`} />
                </ThemedView>
                <ThemedText type="small" themeColor="textSecondary">
                  Maintenance ~{targets.tdee} cal/day at {currentWeight?.toFixed(1)} lb, minus your{' '}
                  {settings?.deficitTarget ?? DEFAULT_DEFICIT_CALORIES} cal deficit. These recalculate on their own as
                  your 7-day average weight changes — there is nothing to update by hand.
                </ThemedText>
                {targets.isBelowFloor && (
                  <ThemedText type="smallBold">
                    ⚠ This is under {CALORIE_FLOOR} cal/day, which the plan avoids — it risks muscle loss and
                    rebound. Consider a smaller deficit.
                  </ThemedText>
                )}
              </>
            )}
          </Card>

          <Pressable onPress={handleReset} disabled={isBusy || isLoading} style={styles.resetPressable}>
            <ThemedText themeColor="text" type="smallBold">
              Reset all data
            </ThemedText>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

function TargetStat({ label, value }: { label: string; value: string }) {
  return (
    <ThemedView style={styles.targetStat}>
      <ThemedText type="smallBold">{value}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {label}
      </ThemedText>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: { flex: 1, alignItems: 'center', width: '100%' },
  scroll: {
    width: '100%',
    maxWidth: MaxContentWidth,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.four,
    paddingBottom: BottomTabInset + Spacing.four,
    gap: Spacing.three,
  },
  title: { fontSize: 32, lineHeight: 36 },
  fieldCard: {
    gap: Spacing.one,
  },
  input: {
    fontSize: 20,
    fontWeight: '600',
    paddingVertical: Spacing.one,
  },
  resetPressable: {
    alignItems: 'center',
    paddingVertical: Spacing.three,
  },
  targetsCard: {
    gap: Spacing.two,
    marginTop: Spacing.two,
  },
  targetsRow: {
    flexDirection: 'row',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  // Transparent so the Card surface shows through -- ThemedView paints an opaque
  // background by default, which would tile over the card it sits on.
  targetStat: {
    flex: 1,
    gap: Spacing.half,
    backgroundColor: 'transparent',
  },
});
