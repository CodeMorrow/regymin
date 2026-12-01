import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import HistoryScreen from '@/app/(tabs)/history';
import * as queries from '@/db/queries';
import type { DailyEntry } from '@/db/schema';

/**
 * The History screen, rendered.
 *
 * The screen that proves the data outlives the session it was typed in. Its one real risk is
 * quietly dropping things: the run and the finisher were both recorded for months and then
 * appeared nowhere afterwards, which made them feel optional in a way that was never decided.
 */

const mockPush = jest.fn();
const mockDb = {};

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    // Re-runs when the callback changes, as the real one does.
    useEffect(callback, [callback]);
  },
}));

jest.mock('@/db/queries', () => ({
  listDailyEntries: jest.fn(),
  listLiftDays: jest.fn(),
}));

const mocked = queries as jest.Mocked<typeof queries>;

// The weekly list builds a row for every week from the first entry to today and virtualizes them, so
// with the real clock the August fixtures eventually scroll out of view. Pinned to just after them;
// it must stay on or after the earliest fixture date and within a few weeks of it.
// Only Date is faked -- fake timers would stall waitFor and the async renders.
beforeAll(() => {
  jest.useFakeTimers({
    now: new Date(2026, 7, 14, 12),
    doNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
  });
});

afterAll(() => {
  jest.useRealTimers();
});

const BLANK: Omit<DailyEntry, 'date'> = {
  weight: null,
  waistInches: null,
  sleepQuality: null,
  lifeHappened: false,
  runDistanceMi: null,
  runDurationSec: null,
  finisher: null,
  calories: null,
  protein: null,
  water: null,
  sleepHours: null,
  steps: null,
  energyRating: null,
  workoutType: null,
  notes: null,
};

const entry = (over: Partial<DailyEntry> & { date: string }): DailyEntry => ({ ...BLANK, ...over });

beforeEach(() => {
  jest.clearAllMocks();
  mocked.listDailyEntries.mockResolvedValue([]);
  mocked.listLiftDays.mockResolvedValue([]);
});

async function renderHistory() {
  const view = await render(<HistoryScreen />);
  await waitFor(() => expect(mocked.listDailyEntries).toHaveBeenCalled());
  return view;
}

describe('the History screen', () => {
  it('says the first entry starts the trend rather than showing an empty list', async () => {
    await renderHistory();
    expect(await screen.findByText(/Your first entry starts the trend/)).toBeTruthy();
  });

  it('shows a day with its weight', async () => {
    mocked.listDailyEntries.mockResolvedValue([entry({ date: '2026-08-12', weight: 228.4 })]);
    await renderHistory();

    expect(await screen.findByText('Wed, Aug 12')).toBeTruthy();
    expect(screen.getByText('228.4')).toBeTruthy();
  });

  it('leaves a day you did not weigh blank rather than at zero', async () => {
    mocked.listDailyEntries.mockResolvedValue([entry({ date: '2026-08-12', calories: 2100 })]);
    await renderHistory();

    expect(await screen.findByText('—')).toBeTruthy();
    expect(screen.queryByText('0.0')).toBeNull();
  });

  it('says what the day actually held', async () => {
    // The run and the finisher were both recorded and then never appeared again anywhere,
    // which is most of the reason the wheel felt like it did not count.
    mocked.listDailyEntries.mockResolvedValue([
      entry({ date: '2026-08-12', workoutType: 'Run', runDistanceMi: 3, runDurationSec: 1620, finisher: 'Core Ladder' }),
    ]);
    await renderHistory();

    expect(await screen.findByText(/3 mi · 27:00 · 9:00 \/mi/)).toBeTruthy();
    expect(screen.getByText(/Core Ladder/)).toBeTruthy();
  });

  it('names the session from the sets, not from the label on the day', async () => {
    // A Monday session done on Tuesday is labelled Rest and is still a session. The label is
    // a plan; the sets are a fact.
    mocked.listDailyEntries.mockResolvedValue([entry({ date: '2026-08-12', workoutType: 'Rest/Walk' })]);
    mocked.listLiftDays.mockResolvedValue([{ date: '2026-08-12', dayType: 'Full Body', programs: ['Full Body'] }]);
    await renderHistory();

    expect(await screen.findByText(/Full Body/)).toBeTruthy();
    expect(screen.queryByText(/Rest\/Walk/)).toBeNull();
  });

  it('says plainly when a day held no workout', async () => {
    mocked.listDailyEntries.mockResolvedValue([entry({ date: '2026-08-12', weight: 228 })]);
    await renderHistory();

    expect(await screen.findByText('No workout logged')).toBeTruthy();
  });

  it('opens a day for editing', async () => {
    mocked.listDailyEntries.mockResolvedValue([entry({ date: '2026-08-12', weight: 228 })]);
    await renderHistory();

    await fireEvent.press(await screen.findByLabelText('Edit 2026-08-12'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/log', params: { date: '2026-08-12' } });
  });

  it('opens the session logged on a day', async () => {
    mocked.listDailyEntries.mockResolvedValue([entry({ date: '2026-08-12' })]);
    mocked.listLiftDays.mockResolvedValue([{ date: '2026-08-12', dayType: 'Posterior', programs: ['Posterior'] }]);
    await renderHistory();

    expect(await screen.findByText('See the session')).toBeTruthy();
    await fireEvent.press(await screen.findByLabelText('See the Posterior session on 2026-08-12'));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/lifting',
      params: { date: '2026-08-12', program: 'Posterior' },
    });
  });

  it('lists a day you lifted on but never opened Log for', async () => {
    // Lifting writes no daily row, so a day with only sets on it used to vanish from History.
    mocked.listDailyEntries.mockResolvedValue([entry({ date: '2026-08-13', weight: 228 }), entry({ date: '2026-08-10' })]);
    mocked.listLiftDays.mockResolvedValue([{ date: '2026-08-11', dayType: 'Posterior', programs: ['Posterior'] }]);
    await renderHistory();

    expect(await screen.findByText('Tue, Aug 11')).toBeTruthy();
    expect(screen.getByText('Posterior')).toBeTruthy();
    expect(screen.getByLabelText('See the Posterior session on 2026-08-11')).toBeTruthy();
    // Newest first, with the lift-only day between the two logged ones.
    expect(screen.getAllByLabelText(/^Edit /).map((row) => row.props.accessibilityLabel)).toEqual([
      'Edit 2026-08-13',
      'Edit 2026-08-11',
      'Edit 2026-08-10',
    ]);
  });

  it('does not welcome someone as new when they have only lifted', async () => {
    mocked.listLiftDays.mockResolvedValue([{ date: '2026-08-11', dayType: 'Posterior', programs: ['Posterior'] }]);
    await renderHistory();

    expect(await screen.findByText('Tue, Aug 11')).toBeTruthy();
    expect(screen.queryByText(/Your first entry starts the trend/)).toBeNull();
  });

  it('keeps lift-only days out of the weekly numbers', async () => {
    // The blank rows are for the Daily list; fed to the weeks they would add weeks of dashes.
    mocked.listLiftDays.mockResolvedValue([{ date: '2026-08-11', dayType: 'Posterior', programs: ['Posterior'] }]);
    await renderHistory();
    await fireEvent.press(screen.getByText('Weekly'));

    expect(await screen.findByText('Nothing logged yet.')).toBeTruthy();
  });

  it('offers each session a day holds, not only the one it is listed under', async () => {
    mocked.listDailyEntries.mockResolvedValue([entry({ date: '2026-08-12' })]);
    mocked.listLiftDays.mockResolvedValue([
      { date: '2026-08-12', dayType: 'Posterior', programs: ['Posterior', 'Mobility'] },
    ]);
    await renderHistory();

    expect(await screen.findByText('See Mobility')).toBeTruthy();
    expect(screen.getByText('See Posterior')).toBeTruthy();
    await fireEvent.press(await screen.findByLabelText('See the Mobility session on 2026-08-12'));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/lifting',
      params: { date: '2026-08-12', program: 'Mobility' },
    });
    await fireEvent.press(screen.getByLabelText('See the Posterior session on 2026-08-12'));
    expect(mockPush).toHaveBeenLastCalledWith({
      pathname: '/lifting',
      params: { date: '2026-08-12', program: 'Posterior' },
    });
  });

  it('still offers the session that can be opened when the listed program is retired', async () => {
    mocked.listDailyEntries.mockResolvedValue([entry({ date: '2026-08-12' })]);
    mocked.listLiftDays.mockResolvedValue([
      { date: '2026-08-12', dayType: 'Upper A', programs: ['Upper A', 'Core'] },
    ]);
    await renderHistory();

    expect(await screen.findByLabelText('See the Core session on 2026-08-12')).toBeTruthy();
    expect(screen.queryByLabelText('See the Upper A session on 2026-08-12')).toBeNull();
  });

  it('does not offer to open a session under a program that no longer exists', async () => {
    // Retired names still sit in old rows, and the Lifting screen cannot show one -- the link
    // would open the right date under the wrong session.
    mocked.listDailyEntries.mockResolvedValue([entry({ date: '2026-08-12' })]);
    mocked.listLiftDays.mockResolvedValue([{ date: '2026-08-12', dayType: 'Upper A', programs: ['Upper A'] }]);
    await renderHistory();

    await waitFor(() => expect(screen.getByText(/Upper A/)).toBeTruthy());
    expect(screen.queryByText('See the session')).toBeNull();
  });

  it('switches to the week, which is the resolution the numbers mean anything at', async () => {
    mocked.listDailyEntries.mockResolvedValue([
      entry({ date: '2026-08-10', weight: 229, calories: 2100 }),
      entry({ date: '2026-08-11', weight: 228, calories: 2200 }),
      entry({ date: '2026-08-12', weight: 227, calories: 2000 }),
    ]);
    await renderHistory();

    await fireEvent.press(screen.getByLabelText('Weekly'));

    expect(await screen.findByText('Week of Mon, Aug 10')).toBeTruthy();
    expect(screen.getByText('228.0')).toBeTruthy();
    expect(screen.getByText('2100')).toBeTruthy();
  });

  it('does not invent a change for the first week', async () => {
    // There is no prior week to compare it against, and a zero would read as a stalled week
    // rather than as the beginning of the data.
    mocked.listDailyEntries.mockResolvedValue([entry({ date: '2026-08-10', weight: 229 })]);
    await renderHistory();

    await fireEvent.press(screen.getByLabelText('Weekly'));

    expect(await screen.findByText('Week of Mon, Aug 10')).toBeTruthy();
    expect(screen.getByText('229.0')).toBeTruthy();
    // A dash where the change would go, and no change of any size anywhere on the card.
    expect(screen.queryByText(/lb$/)).toBeNull();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });
});

describe('when history cannot be loaded', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  const FAILED = /Couldn.t load your history/;

  it('says so, instead of telling you nothing has been logged', async () => {
    // "Nothing logged yet" would be a claim about rows this screen could not read -- and the
    // one thing that sentence is for is welcoming someone who really has none.
    mocked.listDailyEntries.mockRejectedValue(new Error('database is locked'));
    await renderHistory();

    expect(await screen.findByText(FAILED)).toBeTruthy();
    expect(screen.queryByText(/Nothing logged yet/)).toBeNull();
  });

  it('says so on the weekly view too', async () => {
    mocked.listDailyEntries.mockRejectedValue(new Error('database is locked'));
    await renderHistory();
    await fireEvent.press(screen.getByText('Weekly'));

    expect(await screen.findByText(FAILED)).toBeTruthy();
    expect(screen.queryByText(/Nothing logged yet/)).toBeNull();
  });

  it('shows the days after Try again, once the read works', async () => {
    mocked.listDailyEntries.mockRejectedValueOnce(new Error('database is locked'));
    mocked.listDailyEntries.mockResolvedValue([entry({ date: '2026-08-12', weight: 228.4 })]);
    await renderHistory();

    await fireEvent.press(await screen.findByLabelText('Try again'));

    expect(await screen.findByText('Wed, Aug 12')).toBeTruthy();
    expect(screen.queryByText(FAILED)).toBeNull();
  });

  it('reads a failure of the lifting-days query as a failed load too', async () => {
    mocked.listLiftDays.mockRejectedValue(new Error('database is locked'));
    await renderHistory();

    expect(await screen.findByText(FAILED)).toBeTruthy();
  });

  it('still welcomes someone with nothing logged when the read worked', async () => {
    await renderHistory();

    expect(await screen.findByText(/Your first entry starts the trend/)).toBeTruthy();
    expect(screen.queryByText(FAILED)).toBeNull();
  });
});
