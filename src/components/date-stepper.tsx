import { addDays, parseISO } from 'date-fns';
import { Pressable, StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { toDateKey } from '@/lib/calculations';

interface DateStepperProps {
  date: string; // YYYY-MM-DD
  onChange: (date: string) => void;
  disabled?: boolean;
}

export function DateStepper({ date, onChange, disabled }: DateStepperProps) {
  const isToday = date === toDateKey(new Date());

  const shift = (deltaDays: number) => {
    onChange(toDateKey(addDays(parseISO(date), deltaDays)));
  };

  return (
    <ThemedView style={styles.row}>
      <Pressable onPress={() => shift(-1)} hitSlop={12} disabled={disabled}>
        <ThemedText type="subtitle" themeColor={disabled ? 'backgroundSelected' : 'text'}>
          ‹
        </ThemedText>
      </Pressable>
      <ThemedText type="smallBold">{isToday ? 'Today' : date}</ThemedText>
      <Pressable onPress={() => shift(1)} hitSlop={12} disabled={isToday || disabled}>
        <ThemedText type="subtitle" themeColor={isToday || disabled ? 'backgroundSelected' : 'text'}>
          ›
        </ThemedText>
      </Pressable>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.four,
  },
});
