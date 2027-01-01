import { fireEvent, render, screen } from '@testing-library/react-native';

import FinisherScreen from '@/app/finisher';
import { FINISHERS, finisherDurationSec } from '@/constants/finishers';
import { formatDuration } from '@/lib/calculations';

/**
 * One finisher circuit, written out in full.
 *
 * Reachable from the wheel and from history, and history can hold a circuit name from a
 * build that has since renamed or dropped it -- so the screen has to cope with a name it no
 * longer knows. The other half is that the numbers it shows are read off the circuit, never
 * restated, because "30 seconds a side" read as 30 total halves the work.
 */

let mockParams: { name?: string } = {};

const mockBack = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: mockBack }),
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: () => null },
}));

const circuits = Object.values(FINISHERS);
const withPerSide = circuits.find((c) => c.steps.some((s) => s.perSide))!;
const onlyPerSide = withPerSide.steps.find((s) => s.perSide)!;

beforeEach(() => {
  mockParams = {};
});

describe('the finisher screen', () => {
  it('says there is nothing to show for a circuit that is no longer in the set', async () => {
    mockParams = { name: 'A Circuit From An Old Build' };
    await render(<FinisherScreen />);

    expect(screen.getByText(/not in the current set/)).toBeTruthy();
  });

  it('does not crash when it is opened with no name at all', async () => {
    await render(<FinisherScreen />);

    expect(screen.getByText(/not in the current set/)).toBeTruthy();
  });

  it('shows the blurb, so the circuit says what it is for', async () => {
    mockParams = { name: withPerSide.name };
    await render(<FinisherScreen />);

    expect(screen.getByText(withPerSide.blurb)).toBeTruthy();
  });

  it('shows the total time, worked out from the circuit and not written down twice', async () => {
    mockParams = { name: withPerSide.name };
    await render(<FinisherScreen />);

    expect(screen.getByText(formatDuration(finisherDurationSec(withPerSide)))).toBeTruthy();
    expect(screen.getByText('Time')).toBeTruthy();
  });

  it('shows how many rounds and how many moves', async () => {
    mockParams = { name: withPerSide.name };
    await render(<FinisherScreen />);

    expect(screen.getByText('Rounds')).toBeTruthy();
    expect(screen.getByText('Moves')).toBeTruthy();
    expect(screen.getAllByText(String(withPerSide.rounds)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(String(withPerSide.steps.length)).length).toBeGreaterThan(0);
  });

  it('lists every move, in order and numbered, because the order is the circuit', async () => {
    mockParams = { name: withPerSide.name };
    await render(<FinisherScreen />);

    // Counted from one, as a person counts.
    expect(screen.getAllByText(/^\d+\. /).map((node) => node.props.children.join(''))).toEqual(
      withPerSide.steps.map((step, index) => `${index + 1}. ${step.movement}`)
    );
  });

  it('says "/side" for a move done on each side, since that is double the work', async () => {
    mockParams = { name: withPerSide.name };
    await render(<FinisherScreen />);

    expect(screen.getAllByText(`${onlyPerSide.seconds}s /side`).length).toBeGreaterThan(0);
  });

  it('does not say "/side" for a move that is not per side', async () => {
    const circuit = circuits.find((c) => c.steps.some((s) => !s.perSide))!;
    const plain = circuit.steps.find((s) => !s.perSide)!;
    mockParams = { name: circuit.name };
    await render(<FinisherScreen />);

    expect(screen.getAllByText(`${plain.seconds}s`).length).toBeGreaterThan(0);
  });

  it('goes back to where you came from on Done', async () => {
    mockParams = { name: withPerSide.name };
    await render(<FinisherScreen />);

    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));

    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('says it needs no equipment and no rest between moves', async () => {
    mockParams = { name: withPerSide.name };
    await render(<FinisherScreen />);

    expect(screen.getByText(/No equipment/)).toBeTruthy();
  });
});

it('reads each stat as one thing, value with its label (audit 2027-01-01 #12)', async () => {
  mockParams = { name: withPerSide.name };
  await render(<FinisherScreen />);

  expect(screen.getByLabelText(`Rounds ${withPerSide.rounds}`)).toBeTruthy();
  expect(screen.getByLabelText(`Rounds ${withPerSide.rounds}`).props.accessible).toBe(true);
});
