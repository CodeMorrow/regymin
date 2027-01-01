import { StyleSheet, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';

import { Card } from '@/components/card';
import { ThemedText } from '@/components/themed-text';
import { ThemedTextInput } from '@/components/themed-text-input';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

interface FieldProps extends TextInputProps {
  label: string;
  /** Unit shown beside the value (lb, kcal, g) rather than buried in the label. */
  unit?: string;
  hint?: string;
  boxStyle?: StyleProp<ViewStyle>;
}

/**
 * A labelled input card sized for thumbs: the whole card is a generous tap target, the value
 * is set in a large tabular figure, and the unit sits beside it instead of padding out the
 * label. Numeric keyboards get `inputMode` so the phone shows the right keys.
 */
export function Field({ label, unit, hint, style, boxStyle, ...rest }: FieldProps) {
  const theme = useTheme();
  const numeric = rest.keyboardType === 'decimal-pad' || rest.keyboardType === 'number-pad';

  return (
    // Bordered because this card *is* the input's boundary. The card fill sits at 1.21:1
    // against the background -- effectively invisible to a low-vision user -- so without an
    // outline there is nothing marking where the tappable field begins or ends.
    // Read-only cards (stats, chart) stay borderless: they group content rather than being
    // interactive components, so WCAG 1.4.11 does not apply to them the same way.
    <Card style={[styles.card, { borderWidth: StyleSheet.hairlineWidth * 2, borderColor: theme.border }, boxStyle]}>
      {/* A field's label, not a heading: the input already carries it. */}
      <ThemedText type="sectionTitle" themeColor="textSecondary" accessibilityRole="none">
        {label}
      </ThemedText>
      <ThemedView style={styles.valueRow}>
        <ThemedTextInput
          style={[styles.input, style]}
          placeholder="—"
          inputMode={numeric ? (rest.keyboardType === 'number-pad' ? 'numeric' : 'decimal') : undefined}
          // Numeric pads have no return key, so the only way off the field is tapping away or
          // the keyboard's Done accessory -- Screen's interactive dismiss handles the rest.
          returnKeyType={numeric ? 'done' : undefined}
          // The visible label is a sibling Text, which VoiceOver does not reliably associate
          // with the input -- without this the field announces only its value, or "text field".
          accessibilityLabel={unit ? `${label} in ${unit}` : label}
          accessibilityHint={hint}
          {...rest}
        />
        {unit ? (
          <ThemedText type="small" themeColor="textSecondary" style={styles.unit}>
            {unit}
          </ThemedText>
        ) : null}
      </ThemedView>
      {hint ? (
        <ThemedText type="small" themeColor="textSecondary">
          {hint}
        </ThemedText>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.one },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: Spacing.two,
    backgroundColor: 'transparent',
  },
  input: {
    flex: 1,
    minWidth: 0,
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '600',
    // Keeps digits from jittering the layout as they change.
    fontVariant: ['tabular-nums'],
    paddingVertical: Spacing.one,
  },
  unit: { flexShrink: 0 },
});
