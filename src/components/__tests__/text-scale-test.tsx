import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { InputRow } from '@/components/log-rows';
import { ThemedText } from '@/components/themed-text';
import { ThemedTextInput } from '@/components/themed-text-input';

// Past about 1.4x the screens break mid-word and truncate numbers (audit 2027-01-01 finding 9).
describe('text growth cap', () => {
  it('caps text', async () => {
    await render(<ThemedText>words</ThemedText>);
    expect(screen.getByText('words').props.maxFontSizeMultiplier).toBe(1.4);
  });

  it('caps inputs', async () => {
    await render(<ThemedTextInput accessibilityLabel="field" />);
    expect(screen.getByLabelText('field').props.maxFontSizeMultiplier).toBe(1.4);
  });
});

describe('the unit beside a Log input', () => {
  it('can widen, so "kcal" does not break in two', async () => {
    await render(<InputRow label="Calories" unit="kcal" />);
    const style = StyleSheet.flatten(screen.getByText('kcal').props.style);
    expect(style.width).toBeUndefined();
    expect(style.minWidth).toBe(44);
  });
});
