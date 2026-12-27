import { Pressable, StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

interface SegmentedControlProps<T extends string> {
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  /** Content-sized wrapping chips instead of equal-width single-row segments -- use
   *  when options are more numerous or variable-length than a fixed row comfortably fits. */
  wrap?: boolean;
  disabled?: boolean;
  /** Bold option labels -- history.tsx's Daily/Weekly toggle used bold text before it
   *  was extracted into this shared component; other uses (lifting.tsx's day-type
   *  toggle, log.tsx's workout-type chips) already used regular weight. */
  bold?: boolean;
  /** Spoken label for an option, when the visible text is not self-describing out of
   *  context -- e.g. the energy scale renders "1".."5", which means nothing read alone. */
  accessibilityLabelFor?: (option: T) => string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  wrap,
  disabled,
  bold,
  accessibilityLabelFor,
}: SegmentedControlProps<T>) {
  const theme = useTheme();
  return (
    <ThemedView style={[styles.row, wrap && styles.rowWrap]}>
      {options.map((option) => {
        const selected = value === option;
        return (
          <Pressable
            key={option}
            style={({ pressed }) => [wrap ? styles.chipPressable : styles.segmentPressable, pressed && styles.pressed]}
            onPress={() => onChange(option)}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabelFor ? accessibilityLabelFor(option) : option}
            accessibilityState={{ selected, disabled: !!disabled }}>
            <ThemedView
              type={selected ? 'accent' : 'backgroundElement'}
              style={[
                styles.segment,
                wrap && styles.chip,
                { borderColor: selected ? theme.accent : theme.border },
                disabled && styles.disabled,
              ]}>
              <ThemedText
                type={bold || selected ? 'smallBold' : 'small'}
                themeColor={selected ? 'accentText' : 'textSecondary'}
                numberOfLines={1}>
                {option}
              </ThemedText>
            </ThemedView>
          </Pressable>
        );
      })}
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: Spacing.one,
    backgroundColor: 'transparent',
  },
  rowWrap: {
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  // minWidth:0 lets a flexed segment shrink below its text width instead of forcing the
  // row wider than the screen -- the label truncates via numberOfLines rather than
  // pushing the whole layout off the edge.
  segmentPressable: { flex: 1, minWidth: 0 },
  chipPressable: { flexShrink: 1 },
  segment: {
    minHeight: 44, // Apple HIG minimum touch target
    paddingHorizontal: Spacing.two,
    borderRadius: Spacing.three,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chip: {
    paddingHorizontal: Spacing.three,
    borderRadius: Spacing.five,
  },
  disabled: {
    opacity: 0.4,
  },
  pressed: {
    opacity: 0.7,
  },
});
