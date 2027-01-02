import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, StyleSheet, type ViewStyle } from 'react-native';

import LiftingScreen from '@/app/(tabs)/lifting';
import { WARM_UPS, exerciseByName, exercisesFor } from '@/constants/exercises';
import { bumpDataGeneration } from '@/db/data-generation';
import * as queries from '@/db/queries';
import { toDateKey } from '@/lib/calculations';
import { addDays, subDays } from 'date-fns';
import { serializeWrite } from '@/db/write-queue';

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
const mockSetParams = jest.fn();
/** What `useLocalSearchParams` returns: the link History followed, if any. */
let mockParams: { date?: string; program?: string } = {};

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
const mockRouter = { push: mockPush, setParams: mockSetParams };

jest.mock('expo-sqlite', () => ({
  useSQLiteContext: () => mockDb,
}));

/** The focus effects on screen, so a test can come back to the tab with `refocus`. */
const mockFocusEffects = new Set<() => void>();
const refocus = () => act(async () => mockFocusEffects.forEach((effect) => effect()));

jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  // There is no navigator to focus and unfocus, so this runs on mount and whenever the
  // callback changes -- as the real one does, which is how Try again reloads settings.
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(callback, [callback]);
    useEffect(() => {
      mockFocusEffects.add(callback);
      return () => void mockFocusEffects.delete(callback);
    }, [callback]);
  },
}));

// The wheel pulls in reanimated, whose native side does not exist under jest, and none of
// these tests are about the wheel.
let mockOnLand: ((circuit: { name: string }) => void) | null = null;
let mockOnCancel: (() => void) | null = null;
jest.mock('@/components/finisher-wheel', () => ({
  FinisherWheel: (props: { onLand: (circuit: { name: string }) => void; onCancel: () => void }) => {
    const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
    mockOnLand = props.onLand;
    mockOnCancel = props.onCancel;
    // Stands for the sheet being up: it covers the whole screen, so it must come down.
    return <Text>wheel sheet</Text>;
  },
}));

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

// Reads run at once, like the writes above: several tests hold one read open while another goes on.
let mockQueueReads = false;
jest.mock('@/db/write-queue', () => {
  const actual = jest.requireActual<typeof import('@/db/write-queue')>('@/db/write-queue');
  return {
    ...actual,
    serializeRead: <T,>(task: () => Promise<T>) => (mockQueueReads ? actual.serializeRead(task) : task()),
  };
});

// The real hook moves on when the app comes back to the foreground after midnight; here a test moves it
// with `rollOver`, and every caller (the screen and its date stepper) sees the same day.
let mockToday = '';
const mockTodayListeners = new Set<() => void>();
jest.mock('@/hooks/use-today', () => ({
  useToday: () =>
    jest.requireActual<typeof import('react')>('react').useSyncExternalStore(
      (listener: () => void) => {
        mockTodayListeners.add(listener);
        return () => mockTodayListeners.delete(listener);
      },
      () => mockToday
    ),
}));
const rollOver = (next: string) =>
  act(() => {
    mockToday = next;
    mockTodayListeners.forEach((listener) => listener());
  });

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
  waterGoalOz: null,
  waterReminders: false,
  trainingTime: null,
  trainingPlace: null,
  healthSyncEnabled: false,
};

/** The first exercise of one cut of Full Body. */
const firstOf = (variation: 'A' | 'B' | 'C') => exercisesFor('Full Body', variation)[0].name;

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  mockToday = toDateKey(new Date());
  mocked.getSettings.mockResolvedValue(SETTINGS);
  mocked.listLiftEntriesForDate.mockResolvedValue([]);
  mocked.listAllLiftDates.mockResolvedValue([]);
  mocked.getPreviousLiftEntry.mockResolvedValue(null);
  mocked.upsertLiftEntry.mockResolvedValue(undefined);
  mocked.deleteLiftEntry.mockResolvedValue(undefined);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

/** The session controls live in a sheet: open it, tap one, close it. */
async function pick(label: string) {
  await fireEvent.press(screen.getByLabelText(/^Choose session/));
  await fireEvent.press(screen.getByLabelText(label));
  await fireEvent.press(screen.getByLabelText('Done'));
}

/** Jumps to one exercise through the full list. */
async function goTo(name: string) {
  await fireEvent.press(screen.getByLabelText(/^(Warm-up|All exercises)/));
  await fireEvent.press(screen.getByLabelText(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, \\d`)));
}

/** Ticks the next pending set of the exercise on screen, `count` times. */
async function logSets(count = 3) {
  for (let i = 0; i < count; i++) {
    await fireEvent.press(screen.getAllByLabelText(/, tap when done$/)[0]);
  }
}
const doneSets = () => screen.queryAllByLabelText(/, done$/).length;

/**
 * Renders, then puts the screen on Full Body.
 *
 * The screen opens on whatever the schedule suggests for the real today, so the program is
 * chosen explicitly here rather than letting the fixtures depend on the day the suite runs.
 */
async function renderLifting() {
  const view = await render(<LiftingScreen />);
  await pick('Full Body');
  await waitFor(() => expect(screen.getByText(firstOf('A'))).toBeTruthy());
  return view;
}

/** The Discard button of the last "Discard what you typed?" prompt. */
const discardAnswer = () =>
  ((Alert.alert as jest.Mock).mock.calls.at(-1)![2] as { text: string; onPress?: () => void }[]).find(
    (b) => b.text === 'Discard'
  )!;

describe('the Lifting screen', () => {
  it('draws an exercise not yet done as an outline, so it cannot be mistaken for a faded done one', async () => {
    await renderLifting();
    const dots = screen.getByLabelText(/^Exercise 1 of/).children as unknown as { props: { style: unknown } }[];
    const style = StyleSheet.flatten(dots[1].props.style as ViewStyle);
    expect(style).toMatchObject({ backgroundColor: 'transparent', borderWidth: 1 });
    expect(style?.borderColor).toBeTruthy();
  });

  describe('after midnight', () => {
    // The tab stays mounted overnight with its date seeded once, so a session typed the next morning
    // on a screen left open last night was saved under yesterday.
    const TODAY = toDateKey(new Date());
    const TOMORROW = toDateKey(addDays(new Date(), 1));
    const datesRead = () => mocked.listLiftEntriesForDate.mock.calls.map(([, date]) => date);
    const savedDates = () => mocked.upsertLiftEntry.mock.calls.map(([, entry]) => entry.date);

    it('moves to the new day when nothing is typed, and saves there', async () => {
      await renderLifting();
      await rollOver(TOMORROW);

      await waitFor(() => expect(datesRead().at(-1)).toBe(TOMORROW));
      expect(screen.getByText('Today')).toBeTruthy();
      // The new day opens on its own scheduled program, which depends on the real weekday.
      await logSets();
      await fireEvent.press(screen.getByLabelText('Save'));
      await waitFor(() => expect(mocked.upsertLiftEntry).toHaveBeenCalled());
      expect(savedDates()).toEqual([TOMORROW]);
    });

    it('keeps the day and what you typed, and says so, when something is typed', async () => {
      await renderLifting();
      await logSets(3);
      await rollOver(TOMORROW);

      expect(doneSets()).toBe(3);
      expect(screen.getByText(/not today/)).toBeTruthy();
      expect(datesRead()).not.toContain(TOMORROW);
      await fireEvent.press(screen.getByLabelText('Save'));
      await waitFor(() => expect(mocked.upsertLiftEntry).toHaveBeenCalled());
      expect(savedDates()).toEqual([TODAY]);
    });

    it('asks before moving to today from the note', async () => {
      await renderLifting();
      await logSets(3);
      await rollOver(TOMORROW);

      await fireEvent.press(screen.getByLabelText('Move to today'));

      expect(Alert.alert).toHaveBeenCalledWith('Discard what you typed?', expect.any(String), expect.any(Array));
      expect(datesRead()).not.toContain(TOMORROW);
    });

    it('leaves a day you stepped to on purpose where it is', async () => {
      await renderLifting();
      await pick('Previous day');
      const yesterday = toDateKey(subDays(new Date(), 1));
      await waitFor(() => expect(datesRead().at(-1)).toBe(yesterday));
      await rollOver(TOMORROW);

      expect(datesRead()).not.toContain(TOMORROW);
      expect(screen.queryByText(/not today/)).toBeNull();
    });
  });

  describe('the program it opens on', () => {
    // Item 41: the screen used the default Mon/Wed/Fri schedule for good, whatever Settings said.
    // Fixed dates, so the weekday does not depend on the day the suite runs. 2026-12-03 is a Thursday.
    const THU = '2026-12-03';
    const FRI = '2026-12-04';
    const SAT = '2026-12-05';
    const firstOfProgram = (program: 'Full Body' | 'Posterior' | 'Push/Pull', variation: 'A' | 'B' = 'A') =>
      exercisesFor(program, variation)[0].name;
    beforeEach(() => mocked.getSettings.mockResolvedValue({ ...SETTINGS, trainingDays: [2, 4, 6] }));

    it('opens on what your schedule gives today', async () => {
      mockToday = THU;
      await render(<LiftingScreen />);

      await waitFor(() => expect(screen.getByText(firstOfProgram('Posterior'))).toBeTruthy());
    });

    it("follows the date you step to, and drops a cut chosen for the day you left", async () => {
      mockToday = SAT;
      await render(<LiftingScreen />);
      await waitFor(() => expect(screen.getByText(firstOfProgram('Push/Pull'))).toBeTruthy());
      await pick('Variation B');
      await waitFor(() => expect(screen.getByText(firstOfProgram('Push/Pull', 'B'))).toBeTruthy());

      await pick('Previous day');
      await pick('Previous day');

      await waitFor(() => expect(screen.getByText(firstOfProgram('Posterior'))).toBeTruthy());
    });

    it('keeps a program you picked when you step the date', async () => {
      mockToday = SAT;
      await render(<LiftingScreen />);
      await waitFor(() => expect(screen.getByText(firstOfProgram('Push/Pull'))).toBeTruthy());
      await pick('Full Body');

      await pick('Previous day');
      await pick('Previous day');

      await waitFor(() => expect(mocked.listLiftEntriesForDate).toHaveBeenLastCalledWith(mockDb, THU, 'Full Body'));
      expect(screen.getByText(firstOf('A'))).toBeTruthy();
    });

    it('goes back to the schedule when it follows today across midnight', async () => {
      mockToday = FRI;
      await render(<LiftingScreen />);
      await pick('Full Body');
      await waitFor(() => expect(screen.getByText(firstOf('A'))).toBeTruthy());

      await rollOver(SAT);

      await waitFor(() => expect(screen.getByText(firstOfProgram('Push/Pull'))).toBeTruthy());
    });

    it('does not swap the program out from under sets typed before your schedule loaded', async () => {
      let loadSettings: (value: typeof SETTINGS) => void = () => {};
      mocked.getSettings.mockReturnValue(new Promise((resolve) => (loadSettings = resolve)));
      mockToday = SAT; // Not a default training day, so it opens on Full Body until the schedule arrives.
      await render(<LiftingScreen />);
      await waitFor(() => expect(screen.getByText(firstOf('A'))).toBeTruthy());
      await logSets(3);

      await act(async () => loadSettings({ ...SETTINGS, trainingDays: [2, 4, 6] }));

      expect(doneSets()).toBe(3);
    });

    it('shows the cut saved in Settings when nothing is typed', async () => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, variations: { 'Full Body': 'B' } });
      mockToday = SAT;
      await render(<LiftingScreen />);

      await waitFor(() => expect(screen.getByText(firstOf('B'))).toBeTruthy());
    });

    it('does not change the cut under sets typed before a new cut from Settings loaded', async () => {
      // Item 50: a new cut changed the exercises, which reloaded the day and dropped the typing.
      let loadSettings: (value: typeof SETTINGS) => void = () => {};
      mocked.getSettings.mockReturnValue(new Promise((resolve) => (loadSettings = resolve)));
      mockToday = SAT;
      await render(<LiftingScreen />);
      await waitFor(() => expect(screen.getByText(firstOf('A'))).toBeTruthy());
      await logSets(3);

      await act(async () => loadSettings({ ...SETTINGS, variations: { 'Full Body': 'B' } }));

      expect(doneSets()).toBe(3);
    });
  });

  describe('typing while a save is in flight', () => {
    // A save writes what was on screen when it was pressed, then marks the session as saved. Anything
    // typed in between would show on screen, be missing from the database, and be called saved.
    it('locks the weights, reps and Assisted switches until the write is done, then frees them', async () => {
      let finish!: () => void;
      mocked.upsertLiftEntry.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
      await renderLifting();
      await pick('Variation C');
      await waitFor(() => expect(screen.getByText(firstOf('C'))).toBeTruthy());
      await goTo('Push-ups');
      await logSets(1);
      const locked = () => [
        screen.getByLabelText('Push-ups, set 1, one more').props.accessibilityState.disabled === true,
        screen.getByLabelText(/^Push-ups, set 2,/).props.accessibilityState.disabled === true,
        screen.getByLabelText('Push-ups, assisted').props.disabled === true,
      ];
      expect(locked()).toEqual([false, false, false]);

      await fireEvent.press(screen.getByLabelText('Save'));
      await waitFor(() => expect(screen.getByText('Saving…')).toBeTruthy());
      expect(locked()).toEqual([true, true, true]);

      await act(async () => finish());
      await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
      expect(locked()).toEqual([false, false, false]);
    });
  });

  describe('following a link from History', () => {
    // Links come from outside the screen. A `date` that is not a real day would be saved as the
    // date of a lift, and then written into the lifts export as it stands.
    const datesRead = () => mocked.listLiftEntriesForDate.mock.calls.map(([, date]) => date);

    it('uses the link up once it has acted on it, so the same link can be followed again', async () => {
      // Two taps on one day's Edit are two identical sets of params, and an unchanged param is not a change
      // a screen can see. Clearing it once acted on makes the next tap new, as the Log screen does.
      const view = await render(<LiftingScreen />);
      await waitFor(() => expect(mocked.listLiftEntriesForDate).toHaveBeenCalled());

      mockParams = { date: '2026-03-10', program: 'Core' };
      await view.rerender(<LiftingScreen />);

      await waitFor(() => expect(mockSetParams).toHaveBeenCalledWith({ date: undefined, program: undefined }));
      expect(mockSetParams).toHaveBeenCalledTimes(1);
    });

    it('clears a link that was there from the start too, and a bad one', async () => {
      mockParams = { date: 'banana' };
      await render(<LiftingScreen />);

      await waitFor(() => expect(mockSetParams).toHaveBeenCalledWith({ date: undefined, program: undefined }));
    });

    it('uses up a link that names only a program', async () => {
      mockParams = { program: 'Core' };
      await render(<LiftingScreen />);

      await waitFor(() => expect(mockSetParams).toHaveBeenCalledWith({ date: undefined, program: undefined }));
    });

    it('does not touch the params when there is no link', async () => {
      await render(<LiftingScreen />);
      await waitFor(() => expect(mocked.listLiftEntriesForDate).toHaveBeenCalled());

      expect(mockSetParams).not.toHaveBeenCalled();
    });

    it('opens on the day a link names', async () => {
      mockParams = { date: '2026-03-10' };
      await render(<LiftingScreen />);

      await waitFor(() => expect(datesRead()).toContain('2026-03-10'));
    });

    it.each(['banana', '2026-02-30', '=HYPERLINK("x")', '2026-03-10T10:00:00'])(
      'opens on today, not on %j',
      async (link) => {
        mockParams = { date: link };
        await render(<LiftingScreen />);

        await waitFor(() => expect(mocked.listLiftEntriesForDate).toHaveBeenCalled());
        expect(datesRead()).not.toContain(link);
        expect(datesRead()).toContain(toDateKey(new Date()));
      }
    );

    it('shows the program a link names when it arrives while the tab is open', async () => {
      const view = await render(<LiftingScreen />);
      await waitFor(() => expect(mocked.listLiftEntriesForDate).toHaveBeenCalled());

      mockParams = { date: '2026-03-10', program: 'Core' };
      await view.rerender(<LiftingScreen />);

      await waitFor(() => expect(mocked.listLiftEntriesForDate).toHaveBeenLastCalledWith(mockDb, '2026-03-10', 'Core'));
    });

    it('ignores a bad link that arrives while the tab is open', async () => {
      const view = await render(<LiftingScreen />);
      await waitFor(() => expect(mocked.listLiftEntriesForDate).toHaveBeenCalled());

      mockParams = { date: 'banana' };
      await view.rerender(<LiftingScreen />);

      await waitFor(() => expect(datesRead()).not.toContain('banana'));
    });

    it('ignores the bad date in a link that also names a program', async () => {
      // The program is a real change, so the link is acted on; the date in it is not a day.
      const view = await render(<LiftingScreen />);
      await waitFor(() => expect(mocked.listLiftEntriesForDate).toHaveBeenCalled());

      mockParams = { date: 'banana', program: 'Core' };
      await view.rerender(<LiftingScreen />);

      await waitFor(() => expect(screen.getByLabelText('Choose session, Core')).toBeTruthy());
      expect(datesRead()).not.toContain('banana');
    });

    it('follows a good link that arrives while the tab is open', async () => {
      const view = await render(<LiftingScreen />);
      await waitFor(() => expect(mocked.listLiftEntriesForDate).toHaveBeenCalled());

      mockParams = { date: '2026-03-10' };
      await view.rerender(<LiftingScreen />);

      await waitFor(() => expect(datesRead()).toContain('2026-03-10'));
    });
  });

  it("does not carry one day's saved rows or cut onto a day that cannot be read", async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mocked.listLiftEntriesForDate.mockResolvedValue([
      { id: 1, date: mockToday, dayType: 'Full Body', exerciseName: 'Old Lift', variation: 'B', weight: null, loadLabel: null, reps: '8', assisted: false, rir: null },
    ]);
    await render(<LiftingScreen />);
    await pick('Full Body');
    await screen.findByLabelText('Choose session, Full Body B');
    mocked.listLiftEntriesForDate.mockRejectedValue(new Error('database is locked'));

    await pick('Previous day');
    await screen.findByLabelText('Try again');

    expect(screen.getByLabelText('Choose session, Full Body A')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(/^(Warm-up|All exercises)/));
    expect(screen.queryByText('Old Lift')).toBeNull();
  });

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

    await waitFor(() => expect(screen.getByLabelText('Saved')).toBeTruthy());
  });

  it('drops a swap when you change program', async () => {
    // A swap is a fact about the session it was made in, so coming back to the program starts unswapped.
    await renderLifting();
    const scheduled = firstOf('A');
    await fireEvent.press(screen.getByLabelText(`Swap ${scheduled} for something else`));
    await fireEvent.press(await screen.findByText('Glute Bridge'));

    await pick('Core');
    await act(async () => discardAnswer().onPress!());
    await pick('Full Body');

    await waitFor(() => expect(screen.getByText(scheduled)).toBeTruthy());
  });

  it('drops a swap when you step to another day on the same program', async () => {
    // A swap is a fact about one session; the program stays pinned across the step, so only the date changes.
    await renderLifting();
    const scheduled = firstOf('A');
    await pick('Full Body');
    await fireEvent.press(screen.getByLabelText(`Swap ${scheduled} for something else`));
    await fireEvent.press(await screen.findByText('Glute Bridge'));

    // A swap is unsaved input like a typed set, so stepping away asks first (item 47).
    await pick('Previous day');
    expect(screen.getByText('Glute Bridge')).toBeTruthy();
    await act(async () => discardAnswer().onPress!());

    await waitFor(() => expect(screen.getByText(scheduled)).toBeTruthy());
  });

  describe('a swap across a reload (item 51)', () => {
    async function swapFirst() {
      await renderLifting();
      await pick('Full Body'); // pinned, so a step keeps the exercise
      await fireEvent.press(screen.getByLabelText(`Swap ${firstOf('A')} for something else`));
      await fireEvent.press(await screen.findByText('Glute Bridge'));
    }

    /** A settings load that fails on coming back, then Try again. */
    async function failAndRetry() {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      mocked.getSettings.mockRejectedValueOnce(new Error('database is locked'));
      await refocus();
      await fireEvent.press(await screen.findByLabelText('Try again'));
      await waitFor(() => expect(screen.queryByLabelText('Try again')).toBeNull());
    }

    it('keeps an unsaved swap unsaved after Try again, so a step asks', async () => {
      await swapFirst();
      await failAndRetry();

      await pick('Previous day');

      expect(Alert.alert).toHaveBeenCalled();
      expect(screen.getByText('Glute Bridge')).toBeTruthy();
    });

    it('keeps typed, unsaved sets over the stored ones after Try again', async () => {
      // Item 53: Try again re-read the day too, and put the stored sets over what was typed.
      mocked.listLiftEntriesForDate.mockResolvedValue([
        { id: 1, date: mockToday, dayType: 'Full Body', exerciseName: firstOf('A'), variation: 'A', weight: 100, loadLabel: null, reps: null, assisted: false, rir: null },
      ]);
      await renderLifting();
      const weight = () => screen.getByLabelText(`${firstOf('A')}, weight in pounds`);
      await fireEvent.changeText(weight(), '135');
      await failAndRetry();

      expect(weight().props.value).toBe('135');
      await pick('Previous day');
      expect(Alert.alert).toHaveBeenCalled();
    });

    it('leaves a saved swap saved after Try again', async () => {
      await swapFirst();
      await fireEvent.press(screen.getByLabelText('Save'));
      await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
      await failAndRetry();

      await pick('Previous day');

      expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('drops a swap on a restore or Reset, as it does typed sets', async () => {
      await swapFirst();

      await act(() => bumpDataGeneration());

      await waitFor(() => expect(screen.getByText(firstOf('A'))).toBeTruthy());
      expect(screen.queryByText('Glute Bridge')).toBeNull();
      await pick('Previous day');
      expect(Alert.alert).not.toHaveBeenCalled();
    });
  });

  it('locks Swap and an open swap list while a save is writing', async () => {
    // Item 47: a swap picked mid-write showed the new exercise while the old one was stored and called saved.
    let finish!: () => void;
    mocked.upsertLiftEntry.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    await renderLifting();
    const scheduled = firstOf('A');
    await logSets(3);
    await fireEvent.press(screen.getByLabelText(`Swap ${scheduled} for something else`));
    await screen.findByText('Glute Bridge');

    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(screen.getByText('Saving…')).toBeTruthy());
    await fireEvent.press(screen.getByText('Glute Bridge'));
    await fireEvent.press(screen.getByText('Put the original back'));
    await fireEvent.press(screen.getByLabelText(`Cancel swapping ${scheduled}`));

    expect(screen.getByText(scheduled)).toBeTruthy();
    expect(screen.getByText('Glute Bridge')).toBeTruthy(); // the list neither picked nor closed
    await act(async () => finish());
    await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
  });

  it('locks Swap and an open swap list while the day cannot be read', async () => {
    await renderLifting();
    const scheduled = firstOf('A');
    await pick('Full Body'); // pinned, so the step keeps the exercise
    await fireEvent.press(screen.getByLabelText(`Swap ${scheduled} for something else`));
    await screen.findByText('Glute Bridge');
    mocked.listLiftEntriesForDate.mockRejectedValue(new Error('database is locked'));

    await pick('Previous day');
    await screen.findByLabelText('Try again');
    await fireEvent.press(screen.getByText('Glute Bridge'));
    await fireEvent.press(screen.getByText('Put the original back'));
    await fireEvent.press(screen.getByLabelText(`Cancel swapping ${scheduled}`));

    expect(screen.getByText(scheduled)).toBeTruthy();
    expect(screen.getByText('Glute Bridge')).toBeTruthy();
  });

  it('drops a cut chosen for one session when you step to another day', async () => {
    await renderLifting();
    await pick('Full Body');
    await pick('Variation B');
    await waitFor(() => expect(screen.getByText(firstOf('B'))).toBeTruthy());

    await pick('Previous day');

    await waitFor(() => expect(screen.getByText(firstOf('A'))).toBeTruthy());
  });

  it('keeps the variation you chose', async () => {
    // The bug: the load effect set the variation from settings while depending on it, so
    // tapping B re-ran the effect, which read A back out and set it. The chip flashed and
    // reverted, and running B for a session meant changing Settings first.
    await renderLifting();

    await pick('Variation B');

    await waitFor(() => expect(screen.getByText(firstOf('B'))).toBeTruthy());
    expect(screen.queryByText(firstOf('A'))).toBeNull();
  });

  it('asks before throwing away sets you have typed', async () => {
    // Changing the cut clears the inputs, because carrying them across by position would put
    // a bench-press weight on a push-up. That is an argument for asking, not for doing it
    // silently.
    await renderLifting();

    await fireEvent.changeText(screen.getByLabelText(`${firstOf('A')}, weight in pounds`), '135');
    await pick('Variation B');

    expect(Alert.alert).toHaveBeenCalledWith(
      expect.stringMatching(/discard/i),
      expect.any(String),
      expect.arrayContaining([expect.objectContaining({ text: 'Cancel' })])
    );
    // Still on A: nothing changes until the alert is answered.
    expect(screen.getByText(firstOf('A'))).toBeTruthy();
  });

  describe('moving to another day with sets typed', () => {
    // The Log screen asks before a half-typed day is thrown away. This one used to move on silently, whether
    // you stepped the date or followed a link, and reloading the new day wiped what was typed.
    const yesterday = () => toDateKey(subDays(new Date(), 1));
    const type = async () => {
      const view = await renderLifting();
      await fireEvent.changeText(screen.getByLabelText(`${firstOf('A')}, weight in pounds`), '135');
      return view;
    };
    const answers = () => (Alert.alert as jest.Mock).mock.calls.map((c) => c[2] as { text: string; onPress?: () => void }[]);
    const datesRead = () => mocked.listLiftEntriesForDate.mock.calls.map(([, date]) => date);

    it('asks before stepping to another day, and stays put until it is answered', async () => {
      await type();

      await pick('Previous day');

      expect(Alert.alert).toHaveBeenCalledWith(
        expect.stringMatching(/discard/i),
        expect.any(String),
        expect.arrayContaining([expect.objectContaining({ text: 'Cancel' })])
      );
      expect(datesRead()).not.toContain(yesterday());
      expect(screen.getByLabelText(`${firstOf('A')}, weight in pounds`).props.value).toBe('135');
    });

    it('goes to the day once you discard, and keeps what you typed if you cancel', async () => {
      await type();
      await pick('Previous day');
      await act(async () => answers()[0].find((b) => b.text === 'Cancel')!.onPress?.());
      expect(screen.getByLabelText(`${firstOf('A')}, weight in pounds`).props.value).toBe('135');
      expect(datesRead()).not.toContain(yesterday());

      await pick('Previous day');
      await act(async () => answers()[1].find((b) => b.text === 'Discard')!.onPress!());

      await waitFor(() => expect(datesRead()).toContain(yesterday()));
    });

    it('does not ask when nothing was typed', async () => {
      await renderLifting();

      await pick('Previous day');

      expect(Alert.alert).not.toHaveBeenCalled();
      await waitFor(() => expect(datesRead()).toContain(yesterday()));
    });

    it('asks once, however many times it is asked while the question is up', async () => {
      await type();

      await pick('Previous day');
      await pick('Previous day');

      expect(Alert.alert).toHaveBeenCalledTimes(1);
    });

    it('asks before following a link too, and follows it only once you discard', async () => {
      const view = await type();

      mockParams = { date: '2026-03-10' };
      await view.rerender(<LiftingScreen />);

      await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));
      expect(datesRead()).not.toContain('2026-03-10');
      // Used up either way, so the same link can be followed again.
      expect(mockSetParams).toHaveBeenCalledWith({ date: undefined, program: undefined });

      await act(async () => answers()[0].find((b) => b.text === 'Discard')!.onPress!());
      await waitFor(() => expect(datesRead()).toContain('2026-03-10'));
    });

    it('asks again after a discard, when there is something new to lose', async () => {
      await type();
      await pick('Previous day');
      await act(async () => answers()[0].find((b) => b.text === 'Discard')!.onPress!());
      await waitFor(() => expect(datesRead()).toContain(yesterday()));

      await fireEvent.changeText(screen.getByLabelText(`${firstOf('A')}, weight in pounds`), '140');
      await pick('Next day');

      expect(Alert.alert).toHaveBeenCalledTimes(2);
    });

    it('does not ask about a link that names no real day or program', async () => {
      const view = await type();

      mockParams = { date: 'banana' };
      await view.rerender(<LiftingScreen />);

      await waitFor(() => expect(mockSetParams).toHaveBeenCalled());
      expect(Alert.alert).not.toHaveBeenCalled();
      expect(screen.getByLabelText(`${firstOf('A')}, weight in pounds`).props.value).toBe('135');
    });

    it('waits for a save to finish before following a link', async () => {
      // Following one mid-write would move the screen to the new day while the old day is being saved.
      let finish!: () => void;
      mocked.upsertLiftEntry.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
      const view = await type();
      await fireEvent.press(screen.getByLabelText('Save'));
      await waitFor(() => expect(mocked.upsertLiftEntry).toHaveBeenCalled());

      mockParams = { date: '2026-03-10' };
      await view.rerender(<LiftingScreen />);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(datesRead()).not.toContain('2026-03-10');
      expect(mockSetParams).not.toHaveBeenCalled();

      await act(async () => finish());
      await waitFor(() => expect(datesRead()).toContain('2026-03-10'));
    });

    it('keeps the day and the sets when you cancel a link', async () => {
      const view = await type();
      mockParams = { date: '2026-03-10' };
      await view.rerender(<LiftingScreen />);
      await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(1));

      await act(async () => answers()[0].find((b) => b.text === 'Cancel')!.onPress?.());

      expect(datesRead()).not.toContain('2026-03-10');
      expect(screen.getByLabelText(`${firstOf('A')}, weight in pounds`).props.value).toBe('135');
    });
  });

  it('does not ask when there is nothing to lose', async () => {
    await renderLifting();
    await pick('Variation B');
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('records how much was left in the tank', async () => {
    // The set that makes the estimate mean something: 185 x 8 says nothing about whether
    // that was everything you had, which is the difference between a lift stalling and a
    // lift getting easier at the same numbers.
    await renderLifting();

    const scheduled = firstOf('A');
    await fireEvent.changeText(screen.getByLabelText(`${scheduled}, weight in pounds`), '60');
    await logSets(4);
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
    await logSets(4);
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
    await logSets(4);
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
    await fireEvent.press(screen.getByLabelText(/^Warm-up/));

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
    await logSets(4);
    await fireEvent.press(screen.getByLabelText(`${scheduled}, 2 reps left in reserve`));
    for (let i = 4; i > 0; i--) await fireEvent.press(screen.getByLabelText(new RegExp(`, set ${i}, .*, done$`)));
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.deleteLiftEntry).toHaveBeenCalled());
    expect(mocked.upsertLiftEntry).not.toHaveBeenCalled();
  });

  it.each(['Full Body', 'Posterior'] as const)(
    "clears a blank row only under the program on screen (%s), on the date on screen",
    async (program) => {
      // The day loads filtered by program, so a blank field is blank for this program only. Run under
      // more than one program, so a delete that passed a fixed program, or none, would show.
      // A day other than today, so a delete under today's date would show too.
      mockParams = { date: '2026-03-10', program };
      await render(<LiftingScreen />);
      const shown = exercisesFor(program).map((e) => e.name);
      await waitFor(() => expect(screen.getByText(shown[0])).toBeTruthy());
      mocked.deleteLiftEntry.mockClear();

      await fireEvent.press(screen.getByLabelText('Save'));

      await waitFor(() => expect(mocked.deleteLiftEntry).toHaveBeenCalled());
      const calls = mocked.deleteLiftEntry.mock.calls;
      for (const call of calls) {
        expect(call[1]).toBe('2026-03-10');
        expect(call[3]).toBe(program);
      }
      expect(calls.map((call) => call[2]).sort()).toEqual([...shown].sort());
    }
  );

  it('does not ask for effort on a timed hold', async () => {
    // "How many did you have left" is a question about reps. A plank measured in seconds
    // and a carry measured in yards have no answer to it.
    await renderLifting();
    const timed = exercisesFor('Full Body', 'A').find((e) => exerciseByName(e.name)?.metric === 'time');
    expect(timed).toBeDefined();
    expect(screen.queryByLabelText(`${timed!.name}, 2 reps left in reserve`)).toBeNull();
  });

  describe('after a cloud restore or Reset', () => {
    // Another screen replaced every row. The sets load once per date, so nothing told this
    // screen, and Save then deleted the restored rows its blank form did not show (item 35).
    const restoredRow = (exerciseName: string) => ({
      id: 1,
      date: toDateKey(new Date()),
      dayType: 'Full Body' as const,
      exerciseName,
      weight: 50,
      loadLabel: null,
      reps: '5,5,5',
      variation: null,
      assisted: false,
      rir: null,
    });

    it('shows the restored session and does not delete it on Save', async () => {
      await renderLifting();
      mocked.listLiftEntriesForDate.mockResolvedValue([restoredRow(firstOf('A'))]);

      await act(() => bumpDataGeneration());

      await waitFor(() => expect(screen.getByLabelText(/^Exercise 2 of/)).toBeTruthy());
      await goTo(firstOf('A'));
      await waitFor(() => expect(doneSets()).toBe(3));
      await fireEvent.press(screen.getByLabelText('Save'));
      await waitFor(() => expect(mocked.upsertLiftEntry).toHaveBeenCalled());
      expect(mocked.deleteLiftEntry).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        firstOf('A'),
        expect.anything()
      );
    });

    it('drops what was typed before a Reset, since you chose to wipe everything', async () => {
      await renderLifting();
      await logSets(3);

      await act(() => bumpDataGeneration());

      await waitFor(() => expect(doneSets()).toBe(0));
      // Nothing unsaved is left, so leaving the day asks nothing.
      await pick('Previous day');
      expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('writes nothing when a restore was queued ahead of Save (item 48)', async () => {
      await renderLifting();
      await logSets(3);
      // The restore is already in the write queue when Save is tapped, so it commits (and
      // bumps the generation) before Save's queued task runs with the form captured at tap.
      // The reload stays pending, so 'Saved' could only come from Save itself.
      mocked.listLiftEntriesForDate.mockReturnValue(new Promise(() => {}));
      const queue = jest.requireMock<typeof queries>('@/db/queries');
      const runTask = queue.serializeWrite;
      queue.serializeWrite = (task) => {
        bumpDataGeneration();
        return task();
      };
      try {
        await fireEvent.press(screen.getByLabelText('Save'));
      } finally {
        queue.serializeWrite = runTask;
      }

      await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Not saved', expect.stringContaining('restore or Reset')));
      expect(mocked.upsertLiftEntry).not.toHaveBeenCalled();
      expect(mocked.deleteLiftEntry).not.toHaveBeenCalled();
      expect(screen.queryByLabelText('Saved')).toBeNull();
    });

    it('stops saying Saved, since what it saved was replaced', async () => {
      await renderLifting();
      await logSets(3);
      await fireEvent.press(screen.getByLabelText('Save'));
      await waitFor(() => expect(screen.getByLabelText('Saved')).toBeTruthy());

      await act(() => bumpDataGeneration());

      await waitFor(() => expect(screen.getByLabelText('Save')).toBeTruthy());
    });
  });

  it('writes what was typed, under the date and program on screen', async () => {
    await renderLifting();

    const scheduled = firstOf('A');
    await fireEvent.changeText(screen.getByLabelText(`${scheduled}, weight in pounds`), '60');
    await logSets(3);
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() =>
      expect(mocked.upsertLiftEntry).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ exerciseName: scheduled, weight: 60, reps: '6,6,6', dayType: 'Full Body' })
      )
    );
  });
});

describe('when the session cannot be loaded', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  const FAILED = /Couldn.t load this session/;

  it('says so, instead of presenting an empty session as the stored one', async () => {
    mocked.listLiftEntriesForDate.mockRejectedValue(new Error('database is locked'));
    await render(<LiftingScreen />);

    expect(await screen.findByText(FAILED)).toBeTruthy();
  });

  it('will not save the empty form over a stored session', async () => {
    mocked.listLiftEntriesForDate.mockRejectedValue(new Error('database is locked'));
    await render(<LiftingScreen />);
    await screen.findByText(FAILED);

    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByLabelText('Save'));
    expect(mocked.upsertLiftEntry).not.toHaveBeenCalled();
  });

  it('also reports a failure to read settings, since they decide which exercises appear', async () => {
    mocked.getSettings.mockRejectedValue(new Error('database is locked'));
    await render(<LiftingScreen />);

    expect(await screen.findByText(FAILED)).toBeTruthy();
    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(true);
  });

  it('loads the session after Try again, once the read works', async () => {
    mocked.listLiftEntriesForDate.mockRejectedValueOnce(new Error('database is locked'));
    await render(<LiftingScreen />);

    await fireEvent.press(await screen.findByLabelText('Try again'));

    await waitFor(() => expect(screen.queryByText(FAILED)).toBeNull());
    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(false);
  });

  it('retries the settings read as well, not only the sets', async () => {
    mocked.getSettings.mockRejectedValueOnce(new Error('database is locked'));
    await render(<LiftingScreen />);
    await screen.findByText(FAILED);

    await fireEvent.press(screen.getByLabelText('Try again'));

    await waitFor(() => expect(screen.queryByText(FAILED)).toBeNull());
    expect(mocked.getSettings).toHaveBeenCalledTimes(2);
  });

  it('recovers both reads with one Try again when both failed', async () => {
    mocked.getSettings.mockRejectedValueOnce(new Error('database is locked'));
    mocked.listLiftEntriesForDate.mockRejectedValueOnce(new Error('database is locked'));
    await render(<LiftingScreen />);

    await fireEvent.press(await screen.findByLabelText('Try again'));

    await waitFor(() => expect(screen.queryByText(FAILED)).toBeNull());
  });

  it('stays paused when Try again fails too', async () => {
    mocked.listLiftEntriesForDate.mockRejectedValue(new Error('database is locked'));
    await render(<LiftingScreen />);

    await fireEvent.press(await screen.findByLabelText('Try again'));

    await waitFor(() => expect(mocked.listLiftEntriesForDate).toHaveBeenCalledTimes(2));
    expect(screen.getByText(FAILED)).toBeTruthy();
    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(true);
  });

  it('does not treat a missing "Last:" line as a failed load', async () => {
    // The previous-session read is a cosmetic hint. Losing it must not lock the screen.
    mocked.getPreviousLiftEntry.mockRejectedValue(new Error('database is locked'));
    await renderLifting();

    expect(screen.queryByText(FAILED)).toBeNull();
    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(false);
  });
});

describe('when a finisher cannot be recorded', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  /** Opens the wheel, and lands it on `name` unless that is null. */
  async function landOn(name: string | null) {
    await renderLifting();
    // The wheel is offered on the done screen, once every exercise has a set logged.
    for (const ex of exercisesFor('Full Body', 'A')) {
      await goTo(ex.name);
      await logSets(1);
    }
    await fireEvent.press(screen.getByLabelText('Finish session'));
    await fireEvent.press(await screen.findByLabelText('Spin for a finisher'));
    if (name) await act(async () => mockOnLand!({ name }));
  }

  it('says so, rather than losing a spin you watched land', async () => {
    mocked.setFinisher.mockRejectedValue(new Error('database is locked'));
    await landOn('Core Ladder');

    await waitFor(() =>
      expect(Alert.alert).toHaveBeenCalledWith('Finisher not saved', expect.stringContaining('Core Ladder'))
    );
  });

  it('takes the sheet down once it lands, so the circuit is not hidden behind it', async () => {
    mocked.setFinisher.mockResolvedValue(undefined);
    await landOn('Core Ladder');

    expect(screen.queryByText('wheel sheet')).toBeNull();
  });

  it('takes the sheet down on Not today, and records nothing', async () => {
    await landOn(null);
    expect(screen.getByText('wheel sheet')).toBeTruthy();

    await act(async () => mockOnCancel!());

    expect(screen.queryByText('wheel sheet')).toBeNull();
    expect(mocked.setFinisher).not.toHaveBeenCalled();
  });

  it('stays quiet when it was recorded', async () => {
    mocked.setFinisher.mockResolvedValue(undefined);
    await landOn('Core Ladder');

    await waitFor(() => expect(mocked.setFinisher).toHaveBeenCalled());
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});

describe('when a save fails', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  async function typeASet() {
    await renderLifting();
    const scheduled = firstOf('A');
    await fireEvent.changeText(screen.getByLabelText(`${scheduled}, weight in pounds`), '60');
    await logSets(3);
    return scheduled;
  }

  it('says so, and does not say Saved', async () => {
    mocked.upsertLiftEntry.mockRejectedValue(new Error('database is locked'));
    await typeASet();

    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Save failed', expect.any(String)));
    expect(screen.queryByLabelText('Saved')).toBeNull();
  });

  it('keeps the sets you typed, so the retry is one press', async () => {
    mocked.upsertLiftEntry.mockRejectedValueOnce(new Error('database is locked'));
    const scheduled = await typeASet();

    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());

    expect(screen.getByLabelText(`${scheduled}, weight in pounds`).props.value).toBe('60');
    expect(doneSets()).toBe(3);

    await fireEvent.press(screen.getByLabelText('Save'));
    expect(await screen.findByLabelText('Saved')).toBeTruthy();
  });

  it('still asks before discarding sets that never reached the database', async () => {
    // A failed save leaves the session unsaved, and switching the cut afterwards would throw
    // away the only copy of it.
    mocked.upsertLiftEntry.mockRejectedValue(new Error('database is locked'));
    await typeASet();
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Save failed', expect.any(String)));
    (Alert.alert as jest.Mock).mockClear();

    await pick('Variation B');

    expect(Alert.alert).toHaveBeenCalledWith(
      expect.stringMatching(/discard/i),
      expect.any(String),
      expect.any(Array)
    );
  });
});

describe('one exercise at a time', () => {
  const [first, second] = exercisesFor('Full Body', 'A');
  const last = (weight: number, reps: string) => ({
    id: 1,
    date: '2026-01-05',
    dayType: 'Full Body' as const,
    exerciseName: first.name,
    weight,
    loadLabel: null,
    reps,
    variation: 'A' as const,
    assisted: false,
    rir: null,
  });
  const saved = () => mocked.upsertLiftEntry.mock.calls.map(([, entry]) => entry);
  const save = async () => {
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(mocked.deleteLiftEntry).toHaveBeenCalled());
  };

  it('shows one exercise, a row per target set, and moves on with Next', async () => {
    await renderLifting();
    expect(screen.queryByLabelText(`${second.name}, how to do it`)).toBeNull();
    expect(screen.getAllByLabelText(/, tap when done$/)).toHaveLength(first.targetSets);

    await fireEvent.press(screen.getByLabelText(`Next: ${second.name}`));
    expect(screen.getByLabelText(`${second.name}, how to do it`)).toBeTruthy();
  });

  it('opens on the first exercise with nothing logged', async () => {
    mocked.listLiftEntriesForDate.mockResolvedValue([last(65, '8')]);
    await render(<LiftingScreen />);
    await pick('Full Body');

    await waitFor(() => expect(screen.getByLabelText(`${second.name}, how to do it`)).toBeTruthy());
  });

  it("saves a ticked set with last time's reps and weight", async () => {
    mocked.getPreviousLiftEntry.mockImplementation(async (_db, name) => (name === first.name ? last(65, '8,7') : null));
    await renderLifting();
    await waitFor(() => expect(screen.getByLabelText(`${first.name}, set 1, 8 reps, tap when done`)).toBeTruthy());
    await logSets(2);
    await save();

    expect(saved()).toEqual([expect.objectContaining({ weight: 65, reps: '8,7' })]);
  });

  it('writes nothing after the only set is ticked and then unticked', async () => {
    mocked.getPreviousLiftEntry.mockImplementation(async (_db, name) => (name === first.name ? last(65, '8') : null));
    await renderLifting();
    await waitFor(() => expect(screen.getByLabelText(`${first.name}, set 1, 8 reps, tap when done`)).toBeTruthy());
    await logSets(1);
    await fireEvent.press(screen.getByLabelText(`${first.name}, set 1, 8 reps, done`));
    await save();

    expect(saved()).toEqual([]);
  });

  it('keeps a weight you typed when the only set is unticked', async () => {
    await renderLifting();
    await fireEvent.changeText(screen.getByLabelText(`${first.name}, weight in pounds`), '60');
    await logSets(1);
    await fireEvent.press(screen.getByLabelText(`${first.name}, set 1, 6 reps, done`));

    expect(screen.getByLabelText(`${first.name}, weight in pounds`).props.value).toBe('60');
  });

  it('changes the reps of a ticked set, and the weight in fives', async () => {
    await renderLifting();
    await fireEvent.changeText(screen.getByLabelText(`${first.name}, weight in pounds`), '60');
    await fireEvent.press(screen.getByLabelText(`${first.name}, 5 pounds more`));
    await logSets(2);
    await fireEvent.press(screen.getByLabelText(`${first.name}, set 2, one more`));
    await save();

    expect(saved()).toEqual([expect.objectContaining({ weight: 65, reps: '6,7' })]);
  });

  it('asks for effort once every target set is ticked', async () => {
    await renderLifting();
    await logSets(first.targetSets - 1);
    expect(screen.queryByLabelText(`${first.name}, 2 reps left in reserve`)).toBeNull();
    await logSets(1);
    expect(screen.getByLabelText(`${first.name}, 2 reps left in reserve`)).toBeTruthy();
  });

  it('says which lifts beat last time on the done screen', async () => {
    mocked.getPreviousLiftEntry.mockImplementation(async (_db, name) => (name === first.name ? last(65, '8') : null));
    await renderLifting();
    await waitFor(() => expect(screen.getByLabelText(`${first.name}, set 1, 8 reps, tap when done`)).toBeTruthy());
    await fireEvent.changeText(screen.getByLabelText(`${first.name}, weight in pounds`), '70');
    for (const ex of exercisesFor('Full Body', 'A')) {
      await goTo(ex.name);
      await logSets(1);
    }
    await fireEvent.press(screen.getByLabelText('Finish session'));

    expect(screen.getByText('Full Body A done')).toBeTruthy();
    expect(screen.getByText('Stronger than last time')).toBeTruthy();
    expect(screen.getByText(`${first.name}: 70 lb × 8`)).toBeTruthy();
    expect(screen.queryByText(new RegExp(`^${second.name}:`))).toBeNull();
  });

  it("does not fill another day's weight when this day's last session cannot be read", async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mocked.getPreviousLiftEntry.mockImplementation(async (_db, name) => (name === first.name ? last(185, '8') : null));
    await renderLifting();
    await waitFor(() => expect(screen.getByLabelText(`${first.name}, set 1, 8 reps, tap when done`)).toBeTruthy());
    mocked.getPreviousLiftEntry.mockRejectedValue(new Error('database is locked'));
    await pick('Previous day');

    await waitFor(() => expect(screen.getByText('Last session unavailable')).toBeTruthy());
    await logSets(1);
    await save();
    expect(saved()).toEqual([expect.objectContaining({ weight: null, reps: '6' })]);
  });

  it("fills last time's band", async () => {
    const band = exercisesFor('Full Body', 'A').find((e) => exerciseByName(e.name)?.load === 'band')!.name;
    mocked.getPreviousLiftEntry.mockImplementation(async (_db, name) =>
      name === band ? { ...last(0, '12'), exerciseName: band, weight: null, loadLabel: 'Green' } : null
    );
    await renderLifting();
    await goTo(band);
    await waitFor(() => expect(screen.getByLabelText(`${band}, set 1, 12 reps, tap when done`)).toBeTruthy());
    await logSets(1);
    await save();

    expect(saved()).toEqual([expect.objectContaining({ loadLabel: 'Green' })]);
  });

  it('shows a stored rating before every set is done, so it can be cleared', async () => {
    mocked.listLiftEntriesForDate.mockResolvedValue([{ ...last(65, '8'), rir: 2 }]);
    await render(<LiftingScreen />);
    await pick('Full Body');
    await waitFor(() => expect(screen.getByLabelText(/^Exercise 2 of/)).toBeTruthy());
    await goTo(first.name);

    expect(screen.getByLabelText(`${first.name}, 2 reps left in reserve`)).toBeTruthy();
  });

  it('offers no finish until every exercise has a set', async () => {
    await renderLifting();
    await logSets(1);
    expect(screen.queryByLabelText('Finish session')).toBeNull();
  });
});

it('reads wait their turn behind a restore (item 46b)', async () => {
  mockQueueReads = true;
  let release = () => {};
  void serializeWrite(() => new Promise<void>((resolve) => (release = resolve)));
  await render(<LiftingScreen />);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(mocked.getSettings).not.toHaveBeenCalled();
  expect(mocked.listLiftEntriesForDate).not.toHaveBeenCalled();
  expect(mocked.getPreviousLiftEntry).not.toHaveBeenCalled();
  release();
  await waitFor(() => expect(mocked.getSettings).toHaveBeenCalled());
  await waitFor(() => expect(mocked.listLiftEntriesForDate).toHaveBeenCalled());
  await waitFor(() => expect(mocked.getPreviousLiftEntry).toHaveBeenCalled());
  mockQueueReads = false;
});

describe('the last session under this program (item 30a)', () => {
  it('asks for the program on screen', async () => {
    await renderLifting();

    await waitFor(() =>
      expect(mocked.getPreviousLiftEntry).toHaveBeenCalledWith(expect.anything(), firstOf('A'), expect.any(String), 'Full Body')
    );
  });

  it('does not show the other program’s row while this one’s is still being read', async () => {
    mocked.getPreviousLiftEntry.mockImplementation((_db, name, _date, dayType) => {
      if (dayType !== 'Full Body') return new Promise(() => {});
      return Promise.resolve(
        name === 'Plank'
          ? { id: 1, date: '2026-08-01', dayType: 'Full Body', exerciseName: 'Plank', weight: null, loadLabel: null, reps: '45s', variation: 'A', assisted: false, rir: null }
          : null
      );
    });
    await renderLifting();
    await goTo('Plank');
    await waitFor(() => expect(screen.getByText(/^Last: /)).toBeTruthy());

    await pick('Core');
    await goTo('Plank');

    expect(screen.getByText('Last session unavailable')).toBeTruthy();
  });
});

it('gives the session title 44pt (audit 2027-01-01 #10)', async () => {
  await renderLifting();

  expect(StyleSheet.flatten(screen.getByLabelText(/^Choose session, /).props.style).minHeight).toBe(44);
});
