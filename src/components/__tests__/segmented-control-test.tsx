import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { SegmentedControl } from '@/components/segmented-control';
import { Colors } from '@/constants/theme';

jest.mock('@/hooks/use-theme', () => ({
  useTheme: () => jest.requireActual<typeof import('@/constants/theme')>('@/constants/theme').Colors.dark,
}));

/** The painted box is the view around the label. */
const box = (label: string) => StyleSheet.flatten(screen.getByText(label).parent!.props.style);

it('gives an unselected chip a visible edge, so it does not read as plain text (WCAG 1.4.11)', async () => {
  await render(<SegmentedControl options={['A', 'B']} value="A" onChange={() => {}} />);

  expect(box('B')).toMatchObject({ borderWidth: 1.5, borderColor: Colors.dark.border });
  expect(box('A')).toMatchObject({ borderWidth: 1.5, borderColor: Colors.dark.accent });
});
