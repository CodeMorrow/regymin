import { useCallback, useState } from 'react';
import { Alert, StyleSheet } from 'react-native';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { LoadFailure } from '@/components/load-failure';
import { InputRow, RowList } from '@/components/log-rows';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import type { Settings } from '@/db/schema';
import { useSaveSettings, useSettings } from '@/hooks/use-settings';
import { useTargets } from '@/hooks/use-targets';
import { CALORIE_FLOOR, DEFAULT_DEFICIT_CALORIES, numberProblem, parseIntInput, parseNumberInput } from '@/lib/calculations';
import { deficitClearingFloor } from '@/lib/settings-summary';

type FieldKey = 'deficitTarget' | 'goalWeight' | 'startWeight' | 'heightInches' | 'age';

const FIELDS: { key: FieldKey; label: string; unit: string; note?: string; keyboard?: 'number-pad' }[] = [
  { key: 'deficitTarget', label: 'Daily deficit', unit: 'cal', note: '0 maintains, negative gains' },
  { key: 'goalWeight', label: 'Goal weight', unit: 'lb' },
  { key: 'startWeight', label: 'Starting weight', unit: 'lb', note: 'Optional, for "lost so far" and whether your goal is up or down' },
  { key: 'heightInches', label: 'Height', unit: 'in' },
  { key: 'age', label: 'Age', unit: 'yr', keyboard: 'number-pad' },
];

export default function BodyScreen() {
  const [values, setValues] = useState<Record<FieldKey, string>>({
    deficitTarget: '',
    goalWeight: '',
    startWeight: '',
    heightInches: '',
    age: '',
  });
  const apply = useCallback(
    (s: Settings) =>
      setValues({
        startWeight: s.startWeight?.toString() ?? '',
        goalWeight: s.goalWeight?.toString() ?? '',
        heightInches: s.heightInches?.toString() ?? '',
        age: s.age?.toString() ?? '',
        deficitTarget: s.deficitTarget?.toString() ?? '',
      }),
    []
  );
  const form = useSettings(apply);
  const { isBusy, save, label } = useSaveSettings(form);
  const { targets, weight } = useTargets(form.data);
  const locked = isBusy || form.isLoading;
  const deficit = form.data?.settings.deficitTarget ?? DEFAULT_DEFICIT_CALORIES;
  const clearing = targets?.isBelowFloor ? deficitClearingFloor(targets.tdee) : null;

  const handleSave = () => {
    // The deficit decides the phase, so text parseInt would half-read ("--300", "3,000") or a blank that
    // would fall back to 500 is refused rather than saved as a different plan (item 49).
    if (!/^-?\d+$/.test(values.deficitTarget.trim())) {
      Alert.alert('Settings not saved', 'Type the deficit as a whole number, like 500, 0 or -300. 500 is the default.');
      return;
    }
    for (const key of ['goalWeight', 'startWeight', 'heightInches', 'age'] as const) {
      const problem = numberProblem(key, values[key]);
      if (problem) {
        Alert.alert('Settings not saved', problem);
        return;
      }
    }
    save({
      startWeight: parseNumberInput(values.startWeight),
      goalWeight: parseNumberInput(values.goalWeight),
      heightInches: parseNumberInput(values.heightInches),
      age: parseIntInput(values.age),
      deficitTarget: parseIntInput(values.deficitTarget),
    });
  };

  return (
    <Screen avoidKeyboard topInset={false}>
      {form.loadFailed ? <LoadFailure what="your settings" onRetry={form.retry} /> : null}

      {form.loadFailed || !form.data ? null : (
        <Card style={styles.card}>
          {targets == null ? (
            <ThemedText type="small" themeColor="textSecondary">
              Set your height and age below, and log a weight, to see your daily targets.
            </ThemedText>
          ) : (
            <>
              <ThemedText type="defaultBold" themeColor={targets.isBelowFloor ? 'danger' : 'text'}>
                {targets.calorieTarget} calories a day
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Maintenance about {targets.tdee} at {weight?.toFixed(1)} lb, {describeDeficit(deficit)}.
                {targets.isBelowFloor
                  ? ` This is under ${CALORIE_FLOOR}, which the plan avoids: it risks muscle loss and rebound.` +
                    (clearing != null ? ` A deficit of ${clearing} or less clears it.` : '')
                  : ''}
              </ThemedText>
            </>
          )}
        </Card>
      )}

      <RowList>
        {FIELDS.map((f) => (
          <InputRow
            key={f.key}
            label={f.label}
            unit={f.unit}
            note={f.note}
            value={values[f.key]}
            onChangeText={(text) => {
              form.edited();
              setValues((prev) => ({ ...prev, [f.key]: text }));
            }}
            // decimal-pad has no minus key, and a negative deficit is how you gain (item 40).
            keyboardType={f.key === 'deficitTarget' ? 'numbers-and-punctuation' : (f.keyboard ?? 'decimal-pad')}
            editable={!locked}
          />
        ))}
      </RowList>

      <Button label={label} onPress={handleSave} disabled={locked} />
    </Screen>
  );
}

/** How the targets card names the deficit: by its sign, since a negative one is a surplus (item 49). */
function describeDeficit(deficit: number): string {
  if (deficit > 0) return `minus your ${deficit} cal deficit`;
  if (deficit < 0) return `plus a ${-deficit} cal surplus`;
  return 'with no deficit';
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two },
});
