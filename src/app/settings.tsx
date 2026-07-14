import { useCallback, useState } from 'react';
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
import { getSettings, resetAllData, serializeWrite, updateSettings } from '@/db/queries';
import { parseIntInput, parseNumberInput } from '@/lib/calculations';

type FieldKey = 'startWeight' | 'goalWeight' | 'heightInches' | 'calorieTarget' | 'proteinTarget';

const FIELDS: { key: FieldKey; label: string; hint: string }[] = [
  { key: 'startWeight', label: 'Starting weight (lb)', hint: 'Optional — baseline for "lost so far"' },
  { key: 'goalWeight', label: 'Goal weight (lb)', hint: '' },
  { key: 'heightInches', label: 'Height (inches)', hint: 'Used to calculate BMI' },
  { key: 'calorieTarget', label: 'Daily calorie target', hint: '' },
  { key: 'proteinTarget', label: 'Daily protein target (g)', hint: '' },
];

export default function SettingsScreen() {
  const db = useSQLiteContext();
  const [values, setValues] = useState<Record<FieldKey, string>>({
    startWeight: '',
    goalWeight: '',
    heightInches: '',
    calorieTarget: '',
    proteinTarget: '',
  });
  const [saved, setSaved] = useState(false);
  // Shared by Save and Reset -- both write to the same settings row, so one must
  // finish before the other starts (also disables both controls for clear UI feedback).
  const [isBusy, setIsBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        const s = await getSettings(db);
        if (cancelled) return;
        setValues({
          startWeight: s.startWeight?.toString() ?? '',
          goalWeight: s.goalWeight?.toString() ?? '',
          heightInches: s.heightInches?.toString() ?? '',
          calorieTarget: s.calorieTarget?.toString() ?? '',
          proteinTarget: s.proteinTarget?.toString() ?? '',
        });
      })();
      return () => {
        cancelled = true;
      };
    }, [db])
  );

  const handleSave = async () => {
    setIsBusy(true);
    try {
      await serializeWrite(() =>
        updateSettings(db, {
          startWeight: parseNumberInput(values.startWeight),
          goalWeight: parseNumberInput(values.goalWeight),
          heightInches: parseNumberInput(values.heightInches),
          calorieTarget: parseIntInput(values.calorieTarget),
          proteinTarget: parseIntInput(values.proteinTarget),
        })
      );
      setSaved(true);
    } catch (error) {
      console.error('Failed to save settings:', error);
      Alert.alert('Save failed', 'Your settings could not be saved. Please try again.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleReset = () => {
    Alert.alert(
      'Reset all data?',
      'This permanently deletes every logged entry, lift, and setting. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          style: 'destructive',
          onPress: async () => {
            setIsBusy(true);
            try {
              await serializeWrite(() => resetAllData(db));
              setValues({ startWeight: '', goalWeight: '', heightInches: '', calorieTarget: '', proteinTarget: '' });
              setSaved(false);
            } catch (error) {
              console.error('Failed to reset data:', error);
              Alert.alert('Reset failed', 'Your data could not be reset. Please try again.');
            } finally {
              setIsBusy(false);
            }
          },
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
                editable={!isBusy}
              />
              {f.hint ? (
                <ThemedText type="small" themeColor="textSecondary">
                  {f.hint}
                </ThemedText>
              ) : null}
            </Card>
          ))}

          <Button label={isBusy ? 'Saving…' : saved ? 'Saved ✓' : 'Save'} onPress={handleSave} disabled={isBusy} />

          <Pressable onPress={handleReset} disabled={isBusy} style={styles.resetPressable}>
            <ThemedText themeColor="text" type="smallBold">
              Reset all data
            </ThemedText>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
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
});
