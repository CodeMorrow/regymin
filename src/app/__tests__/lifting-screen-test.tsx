import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';

import LiftingScreen from '@/app/(tabs)/lifting';
import { WARM_UPS, exerciseByName, exercisesFor } from '@/constants/exercises';
import * as queries from '@/db/queries';

/**
 * The Lifting screen, rendered.
 *
 * These exist because of what a review of the whole app found: three bugs in one effect,
 * none of which the six hundred tests below this line could see. The pure core was
 * mutation-tested and the screens were not tested at all, so the real boundary was never
 * "tested and untested" -- it was "provably right" and "completely unobserved", and every
 * bug lived on the second side.
 *
 * The cases here are exactly the ones that were broken: saving after a swap, keeping a
 * variation you chose, and asking before discarding sets you typed.
 *
 * `render` and `fireEvent` are async in this version of the library. They return promises
 * and must be awaited, or every assertion runs against the frame before the one it means.
 */

const mockPush = jest.fn();

/**
 * One object, not a fresh one per render.
 *
 * The screen's load effect lists `db` among its dependencies, so a hook returning a new
 * object literal each time re-runs the effect on every render, which sets state, which
 * renders again -- and `render` never settles. A stable context is what the real provider
 * gives it.
 */
const mockDb = {
  // The screen wraps its save in a transaction; the mock context has to honour that much.
  withTransactionAsync: (task: () => Promise<unknown>) => task(),
};
const mockRouter = { push: mockPush };

jest.mock('expo-sqlite', () => ({
  useSQLiteContext: () => mockDb,
}));

jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({}),
  // Focus effects fire once on mount here: there is no navigator to focus and unfocus, and
  // what these tests are about is what happens after the screen has loaded.
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(callback, []);
  },
}));

// The wheel pulls in reanimated, whose native side does not exist under jest, and none of
// these tests are about the wheel.
jest.mock('@/components/finisher-wheel', () => ({ FinisherWheel: () => null }));

jest.mock('@/db/queries', () => ({
  getSettings: jest.fn(),
  listLiftEntriesForDate: jest.fn(),
  listAllLiftDates: jest.fn(),
  getPreviousLiftEntry: jest.fn(),
  upsertLiftEntry: jest.fn(),
  deleteLiftEntry: jest.fn(),
  setFinisher: jest.fn(),
  serializeWrite: (task: () => Promise<unknown>) => task(),
}));

const mocked = queries as jest.Mocked<typeof queries>;

const SETTINGS = {
  id: 1 as const,
  startWeight: 230,
  goalWeight: 195,
  heightInches: 74,
  age: 37,
  deficitTarget: 500,
  trainingDays: [1, 3, 5],
  runDays: [],
  equipment: ['dumbbells' as const, 'bench' as const],
  variations: {},
  dailyReminderMin: null,
  weeklyReminderMin: null,
  trainingTime: null,
  trainingPlace: null,
  healthSyncEnabled: false,
};

/** The first exercise of one cut of Full Body. */
const firstOf = (variation: 'A' | 'B' | 'C') => exercisesFor('Full Body', variation)[0].name;

beforeEach(() => {
  jest.clearAllMocks();
  mocked.getSettings.mockResolvedValue(SETTINGS);
  mocked.listLiftEntriesForDate.mockResolvedValue([]);
  mocked.listAllLiftDates.mockResolvedValue([]);
  mocked.getPreviousLiftEntry.mockResolvedValue(null);
  mocked.upsertLiftEntry.mockResolvedValue(undefined);
  mocked.deleteLiftEntry.mockResolvedValue(undefined);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

/**
 * Renders, then puts the screen on Full Body.
 *
 * The screen opens on whatever the schedule suggests for the real today, so the program is
 * chosen explicitly here rather than letting the fixtures depend on the day the suite runs.
 */
async function renderLifting() {
  const view = await render(<LiftingScreen />);
  await fireEvent.press(screen.getByLabelText('Full Body'));
  await waitFor(() => expect(screen.getByText(firstOf('A'))).toBeTruthy());
  return view;
}

describe('the Lifting screen', () => {
  it('saves a session that has a swapped-in exercise', async () => {
    // The bug: `inputs` was keyed by the *scheduled* names, so a swapped-in exercise had no
    // entry until it was typed into, and the save destructured it directly. The throw rolled
    // the transaction back and lost every weight in the session, not just the swapped one --
    // and the only way out was to undo the swap.
    await renderLifting();

    const scheduled = firstOf('A');
    await fireEvent.press(screen.getByLabelText(`Swap ${scheduled} for something else`));
    await fireEvent.press(await screen.findByText('Glute Bridge'));

    // Deliberately nothing typed into the swapped exercise: that is the case that threw.
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(screen.getByLabelText('Saved ✓')).toBeTruthy());
  });

  it('keeps the variation you chose', async () => {
    // The bug: the load effect set the variation from settings while depending on it, so
    // tapping B re-ran the effect, which read A back out and set it. The chip flashed and
    // reverted, and running B for a session meant changing Settings first.
    await renderLifting();

    await fireEvent.press(screen.getByLabelText('Variation B'));

    await waitFor(() => expect(screen.getByText(firstOf('B'))).toBeTruthy());
    expect(screen.queryByText(firstOf('A'))).toBeNull();
  });

  it('asks before throwing away sets you have typed', async () => {
    // Changing the cut clears the inputs, because carrying them across by position would put
    // a bench-press weight on a push-up. That is an argument for asking, not for doing it
    // silently.
    await renderLifting();

    await fireEvent.changeText(screen.getByLabelText(`${firstOf('A')}, weight in pounds`), '135');
    await fireEvent.press(screen.getByLabelText('Variation B'));

    expect(Alert.alert).toHaveBeenCalledWith(
      expect.stringMatching(/discard/i),
      expect.any(String),
      expect.arrayContaining([expect.objectContaining({ text: 'Cancel' })])
    );
    // Still on A: nothing changes until the alert is answered.
    expect(screen.getByText(firstOf('A'))).toBeTruthy();
  });

  it('does not ask when there is nothing to lose', async () => {
    await renderLifting();
    await fireEvent.press(screen.getByLabelText('Variation B'));
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('records how much was left in the tank', async () => {
    // The set that makes the estimate mean something: 185 x 8 says nothing about whether
    // that was everything you had, which is the difference between a lift stalling and a
    // lift getting easier at the same numbers.
    await renderLifting();

    const scheduled = firstOf('A');
    await fireEvent.changeText(screen.getByLabelText(`${scheduled}, weight in pounds`), '60');
    await fireEvent.changeText(screen.getByLabelText(`${scheduled}, reps`), '8,8,7');
    await fireEvent.press(screen.getByLabelText(`${scheduled}, 2 reps left in reserve`));
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() =>
      expect(mocked.upsertLiftEntry).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ exerciseName: scheduled, rir: 2 })
      )
    );
  });

  it('saves a session that was never rated as unrated', async () => {
    // Null, not zero. Zero is the claim that the set went to failure, and the estimate
    // reads it as a maximal effort -- so defaulting it would inflate every unrated lift.
    await renderLifting();

    const scheduled = firstOf('A');
    await fireEvent.changeText(screen.getByLabelText(`${scheduled}, weight in pounds`), '60');
    await fireEvent.changeText(screen.getByLabelText(`${scheduled}, reps`), '8,8,7');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() =>
      expect(mocked.upsertLiftEntry).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ exerciseName: scheduled, rir: null })
      )
    );
  });

  it('clears the rating when the same chip is tapped again', async () => {
    // Unrated is a real state and has to be reachable after a mis-tap, exactly like the
    // energy and sleep scales.
    await renderLifting();

    const scheduled = firstOf('A');
    await fireEvent.changeText(screen.getByLabelText(`${scheduled}, reps`), '8');
    await fireEvent.press(screen.getByLabelText(`${scheduled}, 2 reps left in reserve`));
    await fireEvent.press(screen.getByLabelText(`${scheduled}, 2 reps left in reserve`));
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() =>
      expect(mocked.upsertLiftEntry).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ exerciseName: scheduled, rir: null })
      )
    );
  });

  it('puts the warm-up before the session', async () => {
    // The Mobility program existed and nothing linked it to a lifting day, which left the
    // Posterior session opening on a barbell deadlift off a cold hip.
    await renderLifting();

    for (const movement of WARM_UPS['Full Body']) {
      expect(screen.getByLabelText(`${movement}, how to do it`)).toBeTruthy();
    }
    // And what to ramp up to, which is the half that gets skipped for never being written
    // down anywhere.
    // Matched loosely: the name is interpolated as its own text node, and "RDL (DB)" is
    // not a regular expression.
    expect(screen.getByText(/ramp-up sets of/)).toBeTruthy();
    // Twice on screen now: once as the lift's own card, once inside the ramp sentence --
    // which is one flattened string, hence the loose match.
    expect(screen.getAllByText(firstOf('A'), { exact: false }).length).toBeGreaterThan(1);
  });

  it('does not create a row for an exercise that was only rated', async () => {
    // Reps are the universal signal that work happened -- a rating on its own is a tap, not
    // a set, and writing it would put an exercise in your history you never did.
    await renderLifting();

    const scheduled = firstOf('A');
    await fireEvent.press(screen.getByLabelText(`${scheduled}, 2 reps left in reserve`));
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.deleteLiftEntry).toHaveBeenCalled());
    expect(mocked.upsertLiftEntry).not.toHaveBeenCalled();
  });

  it('does not ask for effort on a timed hold', async () => {
    // "How many did you have left" is a question about reps. A plank measured in seconds
    // and a carry measured in yards have no answer to it.
    await renderLifting();
    const timed = exercisesFor('Full Body', 'A').find((e) => exerciseByName(e.name)?.metric === 'time');
    expect(timed).toBeDefined();
    expect(screen.queryByLabelText(`${timed!.name}, 2 reps left in reserve`)).toBeNull();
  });

  it('writes what was typed, under the date and program on screen', async () => {
    await renderLifting();

    const scheduled = firstOf('A');
    await fireEvent.changeText(screen.getByLabelText(`${scheduled}, weight in pounds`), '60');
    await fireEvent.changeText(screen.getByLabelText(`${scheduled}, reps`), '8,8,7');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() =>
      expect(mocked.upsertLiftEntry).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ exerciseName: scheduled, weight: 60, reps: '8,8,7', dayType: 'Full Body' })
      )
    );
  });
});
