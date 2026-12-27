import { Pressable, StyleSheet, View } from 'react-native';

import { Card } from '@/components/card';
import { ThemedText } from '@/components/themed-text';
import { ThemedTextInput } from '@/components/themed-text-input';
import { Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { parseNumberInput } from '@/lib/calculations';

const STEP = 0.2;

interface WeightEntryProps {
  value: string;
  onChange: (value: string) => void;
  /** The last weigh-in before this day, to start from. Null when there is none: nothing is invented. */
  last: number | null;
  note?: string;
  editable: boolean;
}

/** The day's weigh-in, large, with small steps from what is typed or from the last one. */
export function WeightEntry({ value, onChange, last, note, editable }: WeightEntryProps) {
  const theme = useTheme();
  const from = parseNumberInput(value) ?? (value === '' ? last : null);
  const canStep = editable && from != null;

  const stepper = (delta: number, text: string) => (
    <Pressable
      onPress={() => onChange((from! + delta).toFixed(1))}
      disabled={!canStep}
      accessibilityRole="button"
      accessibilityLabel={`${STEP} lb ${delta > 0 ? 'more' : 'less'}`}
      accessibilityState={{ disabled: !canStep }}
      style={[styles.step, { backgroundColor: theme.backgroundSelected }, !canStep && styles.disabled]}>
      <ThemedText type="defaultBold">{text}</ThemedText>
    </Pressable>
  );

  return (
    <Card style={styles.card}>
      <ThemedText type="smallBold" themeColor="textSecondary">
        Weight (lb)
      </ThemedText>
      <ThemedTextInput
        value={value}
        onChangeText={onChange}
        editable={editable}
        placeholder="Tap to enter"
        keyboardType="decimal-pad"
        inputMode="decimal"
        returnKeyType="done"
        accessibilityLabel="Weight in lb"
        accessibilityHint={note}
        style={[styles.input, value === '' && styles.empty]}
      />
      {note ? (
        <ThemedText type="small" themeColor="textSecondary">
          {note}
        </ThemedText>
      ) : null}
      <View style={styles.steps}>
        {stepper(-STEP, `−${STEP}`)}
        {value === '' && last != null ? (
          <Pressable
            onPress={() => onChange(String(last))}
            disabled={!editable}
            accessibilityRole="button"
            accessibilityLabel={`Start from ${last}`}
            style={[styles.start, { borderColor: theme.accent }, !editable && styles.disabled]}>
            <ThemedText type="defaultBold" themeColor="accent">{`Start from ${last}`}</ThemedText>
          </Pressable>
        ) : null}
        {stepper(STEP, `+${STEP}`)}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { alignItems: 'center', gap: Spacing.two },
  input: {
    alignSelf: 'stretch',
    // minHeight, so larger Dynamic Type sizes grow the field rather than clip the number.
    minHeight: 64,
    textAlign: 'center',
    fontFamily: Fonts.rounded,
    fontSize: 56,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  empty: { fontSize: 28 },
  steps: { flexDirection: 'row', gap: Spacing.two },
  step: { minWidth: 64, minHeight: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  start: {
    minHeight: 44,
    borderRadius: 22,
    borderWidth: 1.5,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.4 },
});
