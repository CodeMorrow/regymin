import { Pressable, StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';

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
}

export function SegmentedControl<T extends string>({ options, value, onChange, wrap, disabled, bold }: SegmentedControlProps<T>) {
  return (
    <ThemedView style={[styles.row, wrap && styles.rowWrap]}>
      {options.map((option) => (
        <Pressable
          key={option}
          style={wrap ? undefined : styles.segmentPressable}
          onPress={() => onChange(option)}
          disabled={disabled}>
          <ThemedView
            type={value === option ? 'backgroundSelected' : 'backgroundElement'}
            style={[styles.segment, wrap && styles.chip, disabled && styles.disabled]}>
            <ThemedText type={bold ? 'smallBold' : 'small'} themeColor={value === option ? 'text' : 'textSecondary'}>
              {option}
            </ThemedText>
          </ThemedView>
        </Pressable>
      ))}
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  rowWrap: {
    flexWrap: 'wrap',
  },
  segmentPressable: { flex: 1 },
  segment: {
    paddingVertical: Spacing.two,
    borderRadius: Spacing.three,
    alignItems: 'center',
  },
  chip: {
    paddingHorizontal: Spacing.three,
    borderRadius: Spacing.four,
  },
  disabled: {
    opacity: 0.5,
  },
});
