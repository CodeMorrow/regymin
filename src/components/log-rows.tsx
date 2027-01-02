import { Children, useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type TextInputInstance, type TextInputProps } from 'react-native';

import { Card } from '@/components/card';
import { ThemedText } from '@/components/themed-text';
import { ThemedTextInput } from '@/components/themed-text-input';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** One card of rows, with a line between each. */
export function RowList({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <Card style={styles.list}>
      {Children.toArray(children).map((child, i) => (
        <View key={i} style={i > 0 && [styles.divided, { borderTopColor: theme.backgroundSelected }]}>
          {child}
        </View>
      ))}
    </Card>
  );
}

/** A row that opens something: the label, what it holds now, and a chevron. */
export function DisclosureRow({
  label,
  value,
  hint,
  summary,
  open,
  onPress,
  disabled,
}: {
  label: string;
  value?: string;
  hint?: string;
  /** A one-line preview under the label. */
  summary?: string;
  /** Leave out for a row that goes to another screen rather than opening in place. */
  open?: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={[label, value ?? hint ?? summary].filter(Boolean).join(', ')}
      accessibilityState={{ expanded: open, disabled: !!disabled }}
      style={styles.row}>
      <View style={styles.label}>
        <ThemedText type="defaultBold">{label}</ThemedText>
        {summary ? (
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
            {summary}
          </ThemedText>
        ) : null}
      </View>
      {value ? (
        <ThemedText type="defaultBold" themeColor="accent">
          {value}
        </ThemedText>
      ) : null}
      {hint ? (
        <ThemedText type="small" themeColor="textSecondary">
          {hint}
        </ThemedText>
      ) : null}
      <ThemedText type="defaultBold" themeColor="textSecondary">
        {open ? '⌄' : '›'}
      </ThemedText>
    </Pressable>
  );
}

interface InputRowProps extends TextInputProps {
  label: string;
  unit: string;
  /** Where the value came from, or why it is missing. */
  note?: string;
}

/** A measurement as one line: label on the left, its input on the right. */
export function InputRow({ label, unit, note, ...rest }: InputRowProps) {
  const theme = useTheme();
  const input = useRef<TextInputInstance>(null);
  return (
    // Tapping anywhere on the line edits it. Not an accessibility element, so VoiceOver reaches the input itself.
    <Pressable accessible={false} onPress={() => input.current?.focus()} style={styles.row}>
      <View style={styles.label}>
        <ThemedText type="defaultBold">{label}</ThemedText>
        {note ? (
          <ThemedText type="small" themeColor="textSecondary">
            {note}
          </ThemedText>
        ) : null}
      </View>
      <ThemedTextInput
        ref={input}
        style={styles.input}
        placeholder="Add"
        returnKeyType="done"
        accessibilityLabel={unit ? `${label} in ${unit}` : label}
        accessibilityHint={note}
        {...rest}
        placeholderTextColor={rest.editable === false ? theme.textMuted : theme.accent}
      />
      <ThemedText type="small" themeColor="textSecondary" style={styles.unit}>
        {unit}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  list: { paddingVertical: Spacing.half },
  divided: { borderTopWidth: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 44 },
  label: { flex: 1 },
  input: {
    minWidth: 96,
    minHeight: 44,
    textAlign: 'right',
    fontSize: 20,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  unit: { minWidth: 44, textAlign: 'right' },
});
