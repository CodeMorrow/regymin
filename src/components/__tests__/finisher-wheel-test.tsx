import { fireEvent, render, screen } from '@testing-library/react-native';

import { FinisherWheel } from '@/components/finisher-wheel';
import { drawWheel, finishersFor } from '@/constants/finishers';

// The native worklets module is absent here; the spin finishes at once.
let mockSpunTo = 0;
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
      mockSpunTo = to;
      done(true);
      return to;
    },
  };
});

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

function svgNodes(node: any, type: string): any[] {
  if (!node || typeof node === 'string') return [];
  if (Array.isArray(node)) return node.flatMap((child) => svgNodes(child, type));
  return [...(node.type === type ? [node] : []), ...svgNodes(node.children, type)];
}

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

  it('stops with the circuit it reports under the pointer', async () => {
    const random = jest.spyOn(Math, 'random').mockReturnValue(0.4);
    const onLand = jest.fn();
    await render(<FinisherWheel wedges={wedges} onLand={onLand} onCancel={jest.fn()} />);

    await fireEvent.press(screen.getByLabelText('Spin for a finisher'));

    const index = wedges.indexOf(onLand.mock.calls[0][0]);
    const wedgeAngle = 360 / wedges.length;
    // The wedge's middle, turned by where the wheel stopped, is back at the top.
    expect((mockSpunTo + index * wedgeAngle + wedgeAngle / 2) % 360).toBeCloseTo(0);
    random.mockRestore();
  });

  it('reads every label upright, anchored from the far end on the left half', async () => {
    await render(<FinisherWheel wedges={wedges} onLand={jest.fn()} onCancel={jest.fn()} />);

    const labels = svgNodes(screen.toJSON(), 'RNSVGText');
    expect(labels).toHaveLength(8);
    // The group is turned -90, so a label reads left to right when its own turn has a positive sine.
    for (const label of labels) expect(label.props.matrix[1]).toBeGreaterThan(0);
    expect(labels.map((label) => label.props.font.textAnchor)).toEqual([...Array(4).fill('end'), ...Array(4).fill('start')]);
    const xs = labels.map((label) => Number(label.props.x[0]));
    expect(Math.min(...xs.slice(0, 4))).toBeGreaterThan(160);
    expect(Math.max(...xs.slice(4))).toBeLessThan(160);
  });
});
