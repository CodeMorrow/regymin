import { Pressable, StyleSheet } from 'react-native';

import { useAnnounce } from '@/components/status-text';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

interface ButtonProps {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** Quieter styling for a secondary action next to a primary one. */
  variant?: 'primary' | 'secondary';
}

export function Button({ label, onPress, disabled, variant = 'primary' }: ButtonProps) {
  const theme = useTheme();
  // Every Save button turns to "Saved", which is the only sign the write landed.
  useAnnounce(label === 'Saved' ? label : null);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      // Pressable does not imply a button trait on its own, so VoiceOver would announce
      // the label as plain text with no hint that it is actionable.
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      // Pressed feedback matters more on touch than hover ever did on desktop: it is the
      // only confirmation the tap registered before the async work finishes.
      style={({ pressed }) => [disabled && styles.disabled, pressed && styles.pressed]}>
      <ThemedView
        type={variant === 'primary' ? 'accent' : 'backgroundElement'}
        // A secondary button is filled with the very colour a Card already is, so on a card
        // it had no visible edge at all -- just floating text. The outline gives it one on
        // any surface; `border` is the shared UI-boundary token, 3.02:1 on the card and
        // 3.65:1 on the page background, both clearing WCAG 1.4.11.
        style={[styles.button, variant === 'secondary' && { borderWidth: 1, borderColor: theme.border }]}>
        <ThemedText type="defaultBold" themeColor={variant === 'primary' ? 'accentText' : 'text'}>
          {label}
        </ThemedText>
      </ThemedView>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    // 52 clears Apple's 44pt minimum with room for a primary action to feel primary.
    minHeight: 52,
    paddingHorizontal: Spacing.four,
    // Half the height: a pill, so an action never looks like a card.
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: {
    opacity: 0.4,
  },
  pressed: {
    opacity: 0.75,
  },
});
