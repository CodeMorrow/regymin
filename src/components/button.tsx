import { Pressable, StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';

interface ButtonProps {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** Quieter styling for a secondary action next to a primary one. */
  variant?: 'primary' | 'secondary';
}

export function Button({ label, onPress, disabled, variant = 'primary' }: ButtonProps) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      // Pressed feedback matters more on touch than hover ever did on desktop: it is the
      // only confirmation the tap registered before the async work finishes.
      style={({ pressed }) => [disabled && styles.disabled, pressed && styles.pressed]}>
      <ThemedView
        type={variant === 'primary' ? 'accent' : 'backgroundElement'}
        style={styles.button}>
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
    borderRadius: Spacing.three,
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
