import { fireEvent, render, screen } from '@testing-library/react-native';

import { FinisherWheel } from '@/components/finisher-wheel';
import { drawWheel, finishersFor } from '@/constants/finishers';

// The native worklets module is absent here; the spin finishes at once.
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: { View },
    Easing: { out: (e: unknown) => e, cubic: 0 },
    runOnJS: (fn: unknown) => fn,
    useAnimatedStyle: () => ({}),
    useSharedValue: (value: number) => ({ value }),
    withTiming: (to: number, _config: unknown, done: (finished: boolean) => void) => {
      done(true);
      return to;
    },
  };
});

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const wedges = drawWheel(finishersFor('Run'), () => 0);

describe('the finisher wheel', () => {
  it('opens over the screen, names its circuits, and says skipping costs nothing', async () => {
    await render(<FinisherWheel wedges={wedges} onLand={jest.fn()} onCancel={jest.fn()} />);

    expect(screen.getByRole('header', { name: 'Finisher' })).toBeTruthy();
    expect(screen.getByLabelText(new RegExp(`${wedges.length} circuits: ${wedges[0].name}`))).toBeTruthy();
    expect(screen.getByText('Optional. Skipping it is not recorded.')).toBeTruthy();
    expect(screen.getByLabelText('Spin for a finisher')).toBeTruthy();
  });

  it.each(['Not today', 'Back'])('closes on %s without landing anything', async (label) => {
    const onLand = jest.fn();
    const onCancel = jest.fn();
    await render(<FinisherWheel wedges={wedges} onLand={onLand} onCancel={onCancel} />);

    await fireEvent.press(screen.getByRole('button', { name: label }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onLand).not.toHaveBeenCalled();
  });

  it('lands on one of its own circuits', async () => {
    const onLand = jest.fn();
    await render(<FinisherWheel wedges={wedges} onLand={onLand} onCancel={jest.fn()} />);

    await fireEvent.press(screen.getByLabelText('Spin for a finisher'));

    expect(wedges).toContain(onLand.mock.calls[0][0]);
  });
});
