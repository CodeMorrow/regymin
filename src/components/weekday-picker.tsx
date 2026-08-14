import { Pressable, StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Mon-first, matching how the rest of the app counts a week. The value stored for each is
 *  the JS weekday number, where Sunday is 0 -- hence the out-of-order last entry. */
const DAYS: { value: number; short: string; full: string }[] = [
  { value: 1, short: 'M', full: 'Monday' },
  { value: 2, short: 'T', full: 'Tuesday' },
  { value: 3, short: 'W', full: 'Wednesday' },
  { value: 4, short: 'T', full: 'Thursday' },
  { value: 5, short: 'F', full: 'Friday' },
  { value: 6, short: 'S', full: 'Saturday' },
  { value: 0, short: 'S', full: 'Sunday' },
];

interface WeekdayPickerProps {
  /** JS weekday numbers currently selected. */
  value: readonly number[];
  onChange: (days: number[]) => void;
  disabled?: boolean;
  /** Lets the selection go empty. Off by default, because the training schedule runs 1-7
   *  days and an empty week is not a choice the app offers. The run schedule sets this:
   *  not running at all is an ordinary answer. */
  allowEmpty?: boolean;
}

/**
 * Multi-select weekday row.
 *
 * Separate from SegmentedControl, which is single-select by design -- bending it to do both
 * would give one shared component two selection models and a `multi` flag at every call site.
 *
 * Deselecting the last remaining day is refused rather than allowed: the schedule runs 1-7
 * days, and an empty week would make the Training non-negotiable read 0 of 0 forever. The
 * run schedule opts out of that with `allowEmpty`, since not running is a real answer.
 */
export function WeekdayPicker({ value, onChange, disabled, allowEmpty }: WeekdayPickerProps) {
  const theme = useTheme();

  const toggle = (day: number) => {
    const selected = value.includes(day);
    if (selected && value.length === 1 && !allowEmpty) return;
    onChange(selected ? value.filter((d) => d !== day) : [...value, day]);
  };

  return (
    <ThemedView style={styles.row}>
      {DAYS.map((day, index) => {
        const selected = value.includes(day.value);
        const isLastRemaining = selected && value.length === 1 && !allowEmpty;
        return (
          <Pressable
            // M/T/W/T/F/S/S repeats letters, so the key is the weekday number.
            key={day.value}
            onPress={() => toggle(day.value)}
            disabled={disabled}
            style={({ pressed }) => [
              styles.day,
              index > 0 && styles.spaced,
              {
                backgroundColor: selected ? theme.accent : theme.backgroundElement,
                borderColor: selected ? theme.accent : theme.border,
              },
              pressed && styles.pressed,
              disabled && styles.disabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel={day.full}
            accessibilityState={{ selected, disabled: disabled || isLastRemaining }}
            accessibilityHint={isLastRemaining ? 'At least one training day is required' : undefined}>
            <ThemedText type="defaultBold" themeColor={selected ? 'accentText' : 'text'}>
              {day.short}
            </ThemedText>
          </Pressable>
        );
      })}
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    backgroundColor: 'transparent',
  },
  // No gap: seven equal cells with margins would overflow a narrow phone. Each cell
  // flexes and the separation comes from marginLeft on all but the first.
  day: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: Spacing.two,
  },
  spaced: { marginLeft: Spacing.one },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.4 },
});
