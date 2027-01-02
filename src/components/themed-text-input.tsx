import type { Ref } from 'react';
import { TextInput, type TextInputInstance, type TextInputProps } from 'react-native';

import { MAX_FONT_SCALE } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export function ThemedTextInput({ style, ...rest }: TextInputProps & { ref?: Ref<TextInputInstance> }) {
  const theme = useTheme();
  return <TextInput maxFontSizeMultiplier={MAX_FONT_SCALE} style={[{ color: theme.text }, style]} placeholderTextColor={theme.textMuted} {...rest} />;
}
