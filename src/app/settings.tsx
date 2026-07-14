import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Alert, Pressable, ScrollView, StyleSheet, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { getSettings, resetAllData, updateSettings } from '@/db/queries';
import { useTheme } from '@/hooks/use-theme';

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
  const theme = useTheme();
  const [values, setValues] = useState<Record<FieldKey, string>>({
    startWeight: '',
    goalWeight: '',
    heightInches: '',
    calorieTarget: '',
    proteinTarget: '',
  });
  const [saved, setSaved] = useState(false);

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
    await updateSettings(db, {
      startWeight: values.startWeight ? parseFloat(values.startWeight) : null,
      goalWeight: values.goalWeight ? parseFloat(values.goalWeight) : null,
      heightInches: values.heightInches ? parseFloat(values.heightInches) : null,
      calorieTarget: values.calorieTarget ? parseInt(values.calorieTarget, 10) : null,
      proteinTarget: values.proteinTarget ? parseInt(values.proteinTarget, 10) : null,
    });
    setSaved(true);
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
            await resetAllData(db);
            setValues({ startWeight: '', goalWeight: '', heightInches: '', calorieTarget: '', proteinTarget: '' });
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
            <ThemedView key={f.key} type="backgroundElement" style={styles.fieldCard}>
              <ThemedText type="small" themeColor="textSecondary">
                {f.label.toUpperCase()}
              </ThemedText>
              <TextInput
                value={values[f.key]}
                onChangeText={(text) => setValues((prev) => ({ ...prev, [f.key]: text }))}
                keyboardType="decimal-pad"
                style={[styles.input, { color: theme.text }]}
                placeholder="—"
                placeholderTextColor={theme.textSecondary}
              />
              {f.hint ? (
                <ThemedText type="small" themeColor="textSecondary">
                  {f.hint}
                </ThemedText>
              ) : null}
            </ThemedView>
          ))}

          <Pressable onPress={handleSave}>
            <ThemedView type="accent" style={styles.saveButton}>
              <ThemedText type="subtitle" themeColor="accentText">
                {saved ? 'Saved ✓' : 'Save'}
              </ThemedText>
            </ThemedView>
          </Pressable>

          <Pressable onPress={handleReset} style={styles.resetPressable}>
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
    padding: Spacing.three,
    borderRadius: Spacing.three,
    gap: Spacing.one,
  },
  input: {
    fontSize: 20,
    fontWeight: '600',
    paddingVertical: Spacing.one,
  },
  saveButton: {
    padding: Spacing.four,
    borderRadius: Spacing.three,
    alignItems: 'center',
    marginTop: Spacing.two,
  },
  resetPressable: {
    alignItems: 'center',
    paddingVertical: Spacing.three,
  },
});
