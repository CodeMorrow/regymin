import { addDays, parseISO } from 'date-fns';
import { Pressable, StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { useToday } from '@/hooks/use-today';
import { toDateKey } from '@/lib/calculations';
import { EARLIEST_DAY } from '@/lib/linked-day';

interface DateStepperProps {
  date: string; // YYYY-MM-DD
  onChange: (date: string) => void;
  disabled?: boolean;
}

export function DateStepper({ date, onChange, disabled }: DateStepperProps) {
  // Not a bare `new Date()`: nothing re-renders at midnight, so a stepper left open
  // overnight went on calling yesterday "Today".
  const today = useToday();
  const isToday = date === today;

  const shift = (deltaDays: number) => {
    onChange(toDateKey(addDays(parseISO(date), deltaDays)));
  };

  // From today, or from a day already past it. A stored day can be dated ahead of local today -- logged
  // in another timezone and opened from History -- and stepping on from there would lead into days
  // that cannot have happened.
  const nextDisabled = date >= today || disabled;
  // And not back past the earliest day the app takes: a restore refuses one, so it must not be writable.
  const previousDisabled = date <= EARLIEST_DAY || disabled;

  return (
    <ThemedView style={styles.row}>
      <Pressable
        onPress={() => shift(-1)}
        disabled={previousDisabled}
        style={({ pressed }) => [styles.arrow, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel="Previous day">
        <ThemedText style={[styles.chevron, previousDisabled && styles.chevronDisabled]} themeColor="text">
          ‹
        </ThemedText>
      </Pressable>

      <ThemedText type="defaultBold" style={styles.label} numberOfLines={1}>
        {isToday ? 'Today' : formatLabel(date)}
      </ThemedText>

      <Pressable
        onPress={() => shift(1)}
        disabled={nextDisabled}
        style={({ pressed }) => [styles.arrow, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel="Next day">
        <ThemedText style={[styles.chevron, nextDisabled && styles.chevronDisabled]} themeColor="text">
          ›
        </ThemedText>
      </Pressable>
    </ThemedView>
  );
}

/** "Mon, Aug 3" reads faster than a bare ISO date when stepping through days. */
function formatLabel(date: string): string {
  return parseISO(date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'transparent',
  },
  // Square 44pt targets at the row's outer edges: reachable one-handed, and far enough
  // apart that stepping days is hard to mis-tap.
  arrow: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chevron: { fontSize: 28, lineHeight: 34 },
  // Dimmed rather than recoloured: the old disabled colour was the element background,
  // which made the arrow vanish entirely and left the row looking broken rather than
  // deliberately unavailable (you can't step past today).
  chevronDisabled: { opacity: 0.25 },
  label: { flex: 1, textAlign: 'center' },
  pressed: { opacity: 0.6 },
});
