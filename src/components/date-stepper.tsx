import { Pressable, StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { useToday } from '@/hooks/use-today';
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

  const shift = (deltaDays: number) => onChange(shiftDay(date, deltaDays));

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

/**
 * The calendar day `delta` days from `date`, by the calendar and not the local clock.
 *
 * Adding days to local midnight lands back where it started in a timezone that skipped that day (Samoa in
 * December 2011, Kiritimati in December 1994), where midnight does not exist, and the stepper stuck there.
 */
function shiftDay(date: string, delta: number): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + delta)).toISOString().slice(0, 10);
}

/** "Mon, Aug 3" reads faster than a bare ISO date when stepping through days. */
function formatLabel(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  // In UTC for the same reason as `shiftDay`: a day the local zone skipped would otherwise read as the next one.
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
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
