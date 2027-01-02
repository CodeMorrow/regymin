import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { addDays, subDays } from 'date-fns';
import { Alert, StyleSheet } from 'react-native';

import LogScreen from '@/app/(tabs)/log';
import * as queries from '@/db/queries';
import type { DailyEntry } from '@/db/schema';
import { toDateKey, workoutTypeForDate } from '@/lib/calculations';
import * as health from '@/lib/health-source';
import * as reminderSchedule from '@/lib/reminder-schedule';
import { serializeWrite } from '@/db/write-queue';

/**
 * The Log screen, rendered.
 *
 * This is the screen the whole app rests on -- job one is making the daily entry cheap
 * enough to actually do -- and it is also where the worst bug of the project lived: saving
 * a day wrote a null over a finisher spun on the Lifting screen, silently, on a column this
 * screen does not own. That class of bug is invisible to a unit test of the maths, because
 * the maths was right. It is only visible from the outside, which is what these are.
 *
 * `render` and `fireEvent` are async in this version of the library and must be awaited.
 */

const mockPush = jest.fn();
const mockSetParams = jest.fn();
const mockDb = {};
const mockRouter = { push: mockPush, setParams: mockSetParams };
/** What `useLocalSearchParams` returns. Changed between renders to stand in for a link arriving
 *  while the tab is already open. */
let mockParams: { date?: string } = {};
/** The screen's latest focus callback, so a test can come back to the tab the way the real one does. */
let mockFocus: (() => void | (() => void)) | null = null;

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));

jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    mockFocus = callback;
    // Re-runs when the callback changes, as the real one does -- which is how a new `date`
    // reloads the day. Run once only, this mock would hide every reload.
    useEffect(callback, [callback]);
  },
}));

// Reanimated's native side does not exist under jest, and nothing here is about the wheel
// itself -- only about what the screen does with the name it lands on.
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
  getDailyEntry: jest.fn(),
  getSettings: jest.fn(),
  getLastWeightBefore: jest.fn(),
  upsertDailyEntry: jest.fn(),
  deleteDailyEntry: jest.fn(),
  setFinisher: jest.fn(),
  serializeWrite: (task: () => Promise<unknown>) => task(),
}));

// The merge is real logic with its own tests; only the read is faked, because there is no
// HealthKit under jest.
jest.mock('@/lib/health-source', () => ({
  ...jest.requireActual<typeof import('@/lib/health-source')>('@/lib/health-source'),
  readHealthDay: jest.fn(),
}));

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

// The scheduler has its own tests; this screen only has to say when today's entry appears or goes.
jest.mock('@/lib/reminder-schedule', () => ({ rescheduleReminders: jest.fn() }));

const mocked = queries as jest.Mocked<typeof queries>;
const mockedHealth = health as jest.Mocked<typeof health>;
const schedule = reminderSchedule as jest.Mocked<typeof reminderSchedule>;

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

const EMPTY_DAY: Omit<DailyEntry, 'date'> = {
  weight: null,
  waistInches: null,
  sleepQuality: null,
  runEffort: null,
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

/** A stored day, for the cases that need one to already exist. */
const day = (over: Partial<DailyEntry> & { date: string }): DailyEntry => ({ ...EMPTY_DAY, ...over });

/** A day Health knows nothing about. Its field names are HealthKit's, not the database's. */
const NO_HEALTH = {
  weightLb: null,
  steps: null,
  sleepHours: null,
  calories: null,
  proteinG: null,
  waterOz: null,
  runDistanceMi: null,
  runDurationSec: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  mockToday = toDateKey(new Date());
  mocked.getSettings.mockResolvedValue(SETTINGS);
  mocked.getDailyEntry.mockResolvedValue(null);
  mocked.getLastWeightBefore.mockResolvedValue(null);
  mocked.upsertDailyEntry.mockResolvedValue(undefined);
  mocked.deleteDailyEntry.mockResolvedValue(undefined);
  mockedHealth.readHealthDay.mockResolvedValue(NO_HEALTH);
  schedule.rescheduleReminders.mockResolvedValue(true);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

/** Renders and waits for the load effect to settle, so nothing asserts against the frame
 *  before the one it means. */
async function renderLog() {
  const view = await render(<LogScreen />);
  await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenCalled());
  return view;
}

/** Waist, sleep quality, life happened, notes and Clear sit behind More. */
const openMore = () => fireEvent.press(screen.getByLabelText(/^More/));

/** The workout chips sit behind their row and close on a pick. */
async function pickWorkout(option: string) {
  await fireEvent.press(screen.getByLabelText(/^Workout,/));
  await fireEvent.press(screen.getByLabelText(option));
}

/** The single entry the screen wrote. */
const written = () => mocked.upsertDailyEntry.mock.calls[0][1];

describe('after midnight', () => {
  // The tab stays mounted overnight. Its date was seeded from today once, so a morning weigh-in
  // typed on a screen left open last night was saved over yesterday, and today stayed empty.
  const TODAY = toDateKey(new Date());
  const TOMORROW = toDateKey(addDays(new Date(), 1));

  it('moves to the new day when nothing is typed, and saves there', async () => {
    await renderLog();
    await rollOver(TOMORROW);

    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, TOMORROW));
    expect(screen.getByText('Today')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '229');
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ date: TOMORROW, weight: 229 });
  });

  it('keeps the day and what you typed, and says so, when something is typed', async () => {
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await rollOver(TOMORROW);

    expect(screen.getByLabelText('Weight in lb').props.value).toBe('231');
    expect(screen.getByText(/not today/)).toBeTruthy();
    expect(mocked.getDailyEntry).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ date: TODAY, weight: 231 });
  });

  it('asks before moving to today from the note, and moves once you agree', async () => {
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await rollOver(TOMORROW);

    await fireEvent.press(screen.getByLabelText('Move to today'));
    expect(Alert.alert).toHaveBeenCalledWith('Discard what you typed?', expect.any(String), expect.any(Array));
    const discard = (Alert.alert as jest.Mock).mock.calls[0][2].find((b: { text: string }) => b.text === 'Discard');
    await act(async () => discard.onPress());

    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, TOMORROW));
    expect(screen.queryByText(/not today/)).toBeNull();
  });

  it('does not say it is off today once you moved away and came back by choice', async () => {
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await rollOver(TOMORROW);
    await fireEvent.press(screen.getByLabelText('Move to today'));
    const discard = (Alert.alert as jest.Mock).mock.calls[0][2].find((b: { text: string }) => b.text === 'Discard');
    await act(async () => discard.onPress());
    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, TOMORROW));

    await fireEvent.press(screen.getByLabelText('Previous day'));

    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, TODAY));
    expect(screen.queryByText(/not today/)).toBeNull();
  });

  it('lets you step back to the day that ended after following to the new one', async () => {
    await renderLog();
    await rollOver(TOMORROW);
    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, TOMORROW));

    await fireEvent.press(screen.getByLabelText('Previous day'));

    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, TODAY));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, TODAY);
  });

  it('leaves a day you stepped to on purpose where it is', async () => {
    await renderLog();
    await fireEvent.press(screen.getByLabelText('Previous day'));
    const yesterday = toDateKey(subDays(new Date(), 1));
    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, yesterday));
    await rollOver(TOMORROW);

    expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, yesterday);
    expect(screen.queryByText(/not today/)).toBeNull();
  });
});

describe('a link to another day', () => {
  // History's Edit pushes /log?date=... and the Log tab stays mounted, so the screen is already
  // open when the link arrives. The date used to be read from the link once, at mount, so a Log tab
  // opened earlier ignored it and went on showing the day it was on -- under a link that said another.
  const LINKED = '2026-08-12';
  const buttons = () => (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];
  /** A link arriving at an open screen: the params change and the screen renders again. */
  const arrive = async (view: Awaited<ReturnType<typeof renderLog>>, date: string | undefined) => {
    mockParams = date ? { date } : {};
    await view.rerender(<LogScreen />);
  };

  it('opens on the linked day when the link is there from the start', async () => {
    mockParams = { date: LINKED };
    await renderLog();

    expect(mocked.getDailyEntry).toHaveBeenCalledWith(mockDb, LINKED);
    expect(screen.queryByText('Today')).toBeNull();
    // Not today first and then the linked day: a flash of the wrong day, and a read for nothing.
    expect(mocked.getDailyEntry).not.toHaveBeenCalledWith(mockDb, toDateKey(new Date()));
  });

  it('follows a link that arrives while the screen is open, and reads that day', async () => {
    mocked.getDailyEntry.mockResolvedValueOnce(null).mockResolvedValue(day({ date: LINKED, weight: 229.5 }));
    const view = await renderLog();
    expect(screen.getByText('Today')).toBeTruthy();

    await arrive(view, LINKED);

    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, LINKED));
    await waitFor(() => expect(screen.getByLabelText('Weight in lb').props.value).toBe('229.5'));
    expect(screen.queryByText('Today')).toBeNull();
  });

  it('saves to the linked day after following the link, not to the day it was on', async () => {
    const view = await renderLog();
    await arrive(view, LINKED);
    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, LINKED));

    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ date: LINKED, weight: 228 });
  });

  it('marks the link as used, so the same link can be followed again', async () => {
    // Two taps on the same day's Edit are two identical sets of params, and an unchanged param is
    // not a change a screen can see. Clearing it once it has been acted on makes the next one new.
    const view = await renderLog();
    await arrive(view, LINKED);

    await waitFor(() => expect(mockSetParams).toHaveBeenCalledWith({ date: undefined }));
  });

  it('follows the same link again after you have stepped away from it', async () => {
    const view = await renderLog();
    await arrive(view, LINKED);
    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, LINKED));
    await arrive(view, undefined);
    await fireEvent.press(screen.getByLabelText('Next day'));
    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, '2026-08-13'));

    await arrive(view, LINKED);

    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, LINKED));
  });

  it('does not pull you back to the link once you have stepped away from it', async () => {
    // The link is cleared after it is used, but not in the same instant. Until it is, the screen
    // must not read it as a second request every time something else about it changes.
    const view = await renderLog();
    await arrive(view, LINKED);
    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, LINKED));

    await fireEvent.press(screen.getByLabelText('Next day'));

    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, '2026-08-13'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, '2026-08-13');
  });

  it('does not ask about a link to the day you are already on, whatever you have typed', async () => {
    const view = await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');

    await arrive(view, toDateKey(new Date()));

    expect(Alert.alert).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Weight in lb').props.value).toBe('231');
  });

  it('does nothing for a link to the day already showing', async () => {
    const view = await renderLog();
    const calls = mocked.getDailyEntry.mock.calls.length;

    await arrive(view, toDateKey(new Date()));

    expect(mocked.getDailyEntry.mock.calls.length).toBe(calls);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('asks before following it when something is typed, and stays put until you say', async () => {
    const view = await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');

    await arrive(view, LINKED);

    expect(Alert.alert).toHaveBeenCalledWith('Discard what you typed?', expect.any(String), expect.any(Array));
    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.getByLabelText('Weight in lb').props.value).toBe('231');
    expect(mocked.getDailyEntry).toHaveBeenCalledTimes(1);
  });

  it('follows it once you agree to discard what you typed', async () => {
    mocked.getDailyEntry.mockResolvedValueOnce(null).mockResolvedValue(day({ date: LINKED, weight: 229.5 }));
    const view = await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await arrive(view, LINKED);

    await act(async () => buttons().find((b) => b.text === 'Discard')!.onPress!());

    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, LINKED));
    await waitFor(() => expect(screen.getByLabelText('Weight in lb').props.value).toBe('229.5'));
  });

  it('keeps what you typed, and saves it to the day it is for, when you decline', async () => {
    // The reason the guard exists: following the link without asking would put the typed text
    // under another date and Save would write it there.
    const view = await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await arrive(view, LINKED);
    await act(async () => buttons().find((b) => b.text === 'Keep editing')!.onPress?.());

    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ date: toDateKey(new Date()), weight: 231 });
  });

  it('does not ask when the only thing on screen came from Health', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, weightLb: 227.6 });
    const view = await renderLog();
    await waitFor(() => expect(screen.getByLabelText('Weight in lb').props.value).toBe('227.6'));

    await arrive(view, LINKED);

    expect(Alert.alert).not.toHaveBeenCalled();
    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, LINKED));
  });

  it.each([
    ['not a date', 'banana'],
    ['a date that does not exist', '2026-02-30'],
    ['a date with the wrong shape', '8/12/2026'],
    ['a date with no dashes', '20260812'],
    ['a date with a time on it', '2026-08-12T10:00:00'],
  ])('ignores a link that is %s, when it arrives', async (_name, link) => {
    // Links come from outside the screen, and a day called "banana" would be saved as one.
    const view = await renderLog();
    const calls = mocked.getDailyEntry.mock.calls.length;

    await arrive(view, link);

    expect(mocked.getDailyEntry.mock.calls.length).toBe(calls);
    expect(screen.getByText('Today')).toBeTruthy();
    // Used up all the same, or the next real link to the same day would look unchanged.
    expect(mockSetParams).toHaveBeenCalledWith({ date: undefined });
  });

  it('opens on today, not on a link that is not a date', async () => {
    mockParams = { date: 'banana' };
    await renderLog();

    expect(mocked.getDailyEntry).toHaveBeenCalledWith(mockDb, toDateKey(new Date()));
    expect(screen.getByText('Today')).toBeTruthy();
  });

  it('opens a stored day that is dated after today, from its own Edit link', async () => {
    // A day logged in Tokyo and then viewed from Los Angeles is ahead of local today, and History
    // lists it. Its Edit button has to open it: your data is not unreachable for being ahead.
    const ahead = toDateKey(new Date(Date.now() + 2 * 24 * 3600 * 1000));
    const view = await renderLog();

    await arrive(view, ahead);

    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, ahead));
  });

  it('does not fall over on a date that is not a single string', async () => {
    // A repeated query parameter arrives as an array, and the type on the hook says string.
    mockParams = { date: [LINKED] as unknown as string };
    await renderLog();

    expect(screen.getByText('Today')).toBeTruthy();
    expect(mocked.getDailyEntry).toHaveBeenCalledWith(mockDb, toDateKey(new Date()));
  });

  it('follows a link to today from another day', async () => {
    const view = await renderLog();
    await arrive(view, LINKED);
    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, LINKED));
    await arrive(view, undefined);

    await arrive(view, toDateKey(new Date()));

    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, toDateKey(new Date())));
    await waitFor(() => expect(screen.getByText('Today')).toBeTruthy());
  });

  it('uses up a link to the day already showing as well, so the next one is a change', async () => {
    // Edit today's row while on today, step away, tap Edit on it again: the param is the same
    // one as before, and unless the first was cleared nothing would happen.
    const view = await renderLog();

    await arrive(view, toDateKey(new Date()));

    await waitFor(() => expect(mockSetParams).toHaveBeenCalledWith({ date: undefined }));
  });

  it('asks again about the same link, once it has come round again, after you kept editing', async () => {
    const view = await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await arrive(view, LINKED);
    await act(async () => buttons().find((b) => b.text === 'Keep editing')!.onPress?.());
    (Alert.alert as jest.Mock).mockClear();
    await arrive(view, undefined);

    await arrive(view, LINKED);

    expect(Alert.alert).toHaveBeenCalledWith('Discard what you typed?', expect.any(String), expect.any(Array));
  });

  it('does not act on a link a second time after you kept editing and saved, while it is still in the params', async () => {
    // The link is cleared as it is used, but not in the same instant, and a save finishing re-runs
    // the effect. The link has been dealt with -- you said to keep editing -- and it must stay so.
    // A deferred save, so the saving state is really rendered and the effect really does run again.
    let finish!: () => void;
    mocked.upsertDailyEntry.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    const view = await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await arrive(view, LINKED);
    await act(async () => buttons().find((b) => b.text === 'Keep editing')!.onPress?.());
    (Alert.alert as jest.Mock).mockClear();
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(screen.getByText('Saving…')).toBeTruthy());

    await act(async () => finish());
    await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(Alert.alert).not.toHaveBeenCalled();
    expect(mocked.getDailyEntry).toHaveBeenCalledTimes(1);
    expect(written().date).toBe(toDateKey(new Date()));
  });

  it('waits for a save to finish before following a link, then follows it', async () => {
    // The fields are locked and the stepper disabled while a write is in flight, so a link that
    // landed on the new day in the middle of one would set "Saved" on the wrong day.
    let finish!: () => void;
    mocked.upsertDailyEntry.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    const view = await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await fireEvent.press(screen.getByLabelText('Save'));

    await arrive(view, LINKED);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocked.getDailyEntry).toHaveBeenCalledTimes(1);
    expect(mockSetParams).not.toHaveBeenCalled();

    await act(async () => finish());

    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, LINKED));
  });

  it('waits for the day to finish clearing before following a link, so the new day is not wiped', async () => {
    let finish!: () => void;
    mocked.getDailyEntry.mockResolvedValueOnce(day({ date: '2026-08-14', weight: 228 }));
    mocked.deleteDailyEntry.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    const view = await renderLog();
    await openMore();
    await fireEvent.press(await screen.findByLabelText('Clear this day'));
    const clear = (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];
    await act(async () => {
      clear.find((b) => b.text === 'Clear')!.onPress!();
    });
    mocked.getDailyEntry.mockResolvedValue(day({ date: LINKED, weight: 229.5 }));

    await arrive(view, LINKED);
    await act(async () => finish());

    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, LINKED));
    await waitFor(() => expect(screen.getByLabelText('Weight in lb').props.value).toBe('229.5'));
  });
});

describe('the discard prompt', () => {
  // Following a second link while the first prompt is still up used to stack another alert on top of it.
  it('asks once, however many times it is asked while it is up', async () => {
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228.4');

    await fireEvent.press(screen.getByLabelText('Previous day'));
    await fireEvent.press(screen.getByLabelText('Previous day'));
    await fireEvent.press(screen.getByLabelText('Next day'));

    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });

  it('asks again after it has been answered, either way', async () => {
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228.4');
    await fireEvent.press(screen.getByLabelText('Previous day'));
    const first = (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];
    await act(async () => first.find((b) => b.text === 'Keep editing')!.onPress?.());

    await fireEvent.press(screen.getByLabelText('Previous day'));
    expect(Alert.alert).toHaveBeenCalledTimes(2);

    // Discarding goes to the day, and the next unsaved change is a new question.
    const second = (Alert.alert as jest.Mock).mock.calls[1][2] as { text: string; onPress?: () => void }[];
    await act(async () => second.find((b) => b.text === 'Discard')!.onPress!());
    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenCalledTimes(2));
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '229');
    await fireEvent.press(screen.getByLabelText('Previous day'));
    expect(Alert.alert).toHaveBeenCalledTimes(3);
  });
});

describe('the daily reminder, and logging today', () => {
  // The daily reminder is scheduled a day at a time so that today's can come off once today is logged.
  // This screen is where an entry for today appears or goes, so it says so.
  it('reschedules after today is saved, so today\'s reminder comes off', async () => {
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228.4');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(schedule.rescheduleReminders).toHaveBeenCalledWith(mockDb));
    expect(schedule.rescheduleReminders).toHaveBeenCalledTimes(1);
    // After the write, not before: the scheduler reads the database to see whether today is logged.
    expect(mocked.upsertDailyEntry.mock.invocationCallOrder[0]).toBeLessThan(
      schedule.rescheduleReminders.mock.invocationCallOrder[0]
    );
  });

  it('does not reschedule after saving some other day, which changes nothing about today', async () => {
    await renderLog();
    await fireEvent.press(screen.getByLabelText('Previous day'));
    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenCalledTimes(2));
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228.4');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(schedule.rescheduleReminders).not.toHaveBeenCalled();
  });

  it('does not reschedule when the save fails, since nothing was logged', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mocked.upsertDailyEntry.mockRejectedValue(new Error('database is locked'));
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228.4');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Save failed', expect.any(String)));
    expect(schedule.rescheduleReminders).not.toHaveBeenCalled();
  });

  it('reschedules after today is cleared, so today\'s reminder comes back', async () => {
    mocked.getDailyEntry.mockResolvedValue(day({ date: toDateKey(new Date()), weight: 228 }));
    await renderLog();
    await openMore();
    await fireEvent.press(await screen.findByLabelText('Clear this day'));
    const buttons = (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];
    await act(async () => buttons.find((b) => b.text === 'Clear')!.onPress!());

    await waitFor(() => expect(schedule.rescheduleReminders).toHaveBeenCalledWith(mockDb));
  });

  it('does not reschedule after clearing some other day', async () => {
    mocked.getDailyEntry.mockResolvedValue(day({ date: '2026-08-12', weight: 228 }));
    const view = await renderLog();
    mockParams = { date: '2026-08-12' };
    await view.rerender(<LogScreen />);
    await openMore();
    await fireEvent.press(await screen.findByLabelText('Clear this day'));
    const buttons = (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];
    await act(async () => buttons.find((b) => b.text === 'Clear')!.onPress!());

    await waitFor(() => expect(mocked.deleteDailyEntry).toHaveBeenCalledWith(mockDb, '2026-08-12'));
    expect(schedule.rescheduleReminders).not.toHaveBeenCalled();
  });

  it('does not let a scheduling problem undo a save that worked', async () => {
    schedule.rescheduleReminders.mockRejectedValue(new Error('native'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228.4');
    await fireEvent.press(screen.getByLabelText('Save'));

    expect(await screen.findByText('Saved')).toBeTruthy();
  });
});

describe('coming back to the tab while a write is running', () => {
  // The focus reload re-reads the day, and a read that lands before the write does shows the older snapshot, so a
  // Health fill (or an edit) looks saved when the database still holds what it did before.
  it('does not reload the day under a save that has not landed', async () => {
    let finish!: () => void;
    mocked.upsertDailyEntry.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    await renderLog();
    // Nothing typed: saving what Health filled in, so nothing marks the screen as holding unsaved work.
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(screen.getByText('Saving…')).toBeTruthy());

    await act(async () => void mockFocus?.());
    expect(mocked.getDailyEntry).toHaveBeenCalledTimes(1);

    await act(async () => finish());
    await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
    await act(async () => void mockFocus?.());
    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenCalledTimes(2));
  });

  it('does not reload the day under a clear that has not landed', async () => {
    let finish!: () => void;
    mocked.getDailyEntry.mockResolvedValue(day({ date: toDateKey(new Date()), weight: 228 }));
    mocked.deleteDailyEntry.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    await renderLog();
    await openMore();
    await fireEvent.press(await screen.findByLabelText('Clear this day'));
    const clear = (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];
    await act(async () => {
      clear.find((b) => b.text === 'Clear')!.onPress!();
    });

    await act(async () => void mockFocus?.());
    expect(mocked.getDailyEntry).toHaveBeenCalledTimes(1);

    await act(async () => finish());
  });
});

describe('after a successful save', () => {
  // Save used to push to the home screen 400 ms after "Saved". That left a window in which text typed
  // was in the form, dirty and unsaved, with the screen already on its way elsewhere, and it cut off
  // anything opened in the meantime. Saving now stays where it is; leaving is the person's choice.
  it('stays on the Log screen, however long you wait', async () => {
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228.4');
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());

    await act(async () => new Promise((resolve) => setTimeout(resolve, 600)));

    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.getByText('Saved')).toBeTruthy();
  });

  it('keeps what was saved on screen, and lets you keep going', async () => {
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228.4');
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());

    expect(screen.getByLabelText('Weight in lb').props.value).toBe('228.4');
    expect(screen.getByLabelText('Weight in lb').props.editable).toBe(true);
    // Changing something after is a new, unsaved edit and the button says so.
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228.0');
    expect(screen.queryByText('Saved')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalledTimes(2));
  });

  it('opens a finisher circuit pressed right after saving, and is not taken away from it', async () => {
    mocked.getDailyEntry.mockResolvedValue(day({ date: toDateKey(new Date()), finisher: 'Core Circuit' }));
    await renderLog();
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());

    await fireEvent.press(screen.getByLabelText('Core Circuit, see the circuit'));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 600)));

    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/finisher', params: { name: 'Core Circuit' } });
    expect(mockPush).not.toHaveBeenCalledWith('/');
  });

  it('stops saying Saved once something is changed after the save', async () => {
    // After "Saved" the fields are free again. What is typed then is not in the database, so the
    // button must not go on claiming it is.
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());

    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '999');

    expect(screen.queryByText('Saved')).toBeNull();
    expect(screen.getByLabelText('Save')).toBeTruthy();
  });
});

describe('typing while a save is in flight', () => {
  // A save writes what was on screen when it was pressed, then marks the form as saved. Anything
  // typed in between would show on screen, be missing from the database, and be called saved.
  let finish!: () => void;
  beforeEach(() => {
    mocked.upsertDailyEntry.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
  });

  it('locks every text field until the write is done, then frees them', async () => {
    mocked.getDailyEntry.mockResolvedValue(day({ date: toDateKey(new Date()), runDistanceMi: 3, runDurationSec: 1500 }));
    await renderLog();
    await waitFor(() => expect(screen.getByLabelText('Weight in lb').props.editable).toBe(true));
    await openMore();
    const inputs = () => [
      screen.getByLabelText('Weight in lb'),
      screen.getByLabelText('Notes for today'),
      screen.getByLabelText(/Distance/),
      screen.getByLabelText(/Time/),
    ];
    expect(inputs().map((i) => i.props.editable)).toEqual([true, true, true, true]);

    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(screen.getByText('Saving…')).toBeTruthy());

    expect(inputs().map((i) => i.props.editable)).toEqual([false, false, false, false]);

    await act(async () => finish());
    await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
    expect(inputs().map((i) => i.props.editable)).toEqual([true, true, true, true]);
  });
});

describe('stepping to another day', () => {
  // The bug: typing marks the screen as holding unsaved work, and the reload that follows a date
  // change is skipped while it does, so the old day's text stayed on screen under the new date and
  // Save wrote it there -- over whatever that day really held.
  const yesterday = () => toDateKey(subDays(new Date(), 1));
  const buttons = () => (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];

  it('asks before leaving a day you have typed into, and stays put until you say', async () => {
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');

    await fireEvent.press(screen.getByLabelText('Previous day'));

    expect(Alert.alert).toHaveBeenCalledWith('Discard what you typed?', expect.any(String), expect.any(Array));
    expect(screen.getByText('Today')).toBeTruthy();
    expect(mocked.getDailyEntry).toHaveBeenCalledTimes(1);
  });

  it('makes staying the safe answer: Keep editing is the cancel button, Discard the destructive one', async () => {
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await fireEvent.press(screen.getByLabelText('Previous day'));

    expect(buttons()).toEqual([
      expect.objectContaining({ text: 'Keep editing', style: 'cancel' }),
      expect.objectContaining({ text: 'Discard', style: 'destructive' }),
    ]);
  });

  it('never writes a typed day to another date, whatever the alert is left showing', async () => {
    // The original symptom, without going through either button: step back, then Save. The alert
    // is up and nobody has answered it; the day on screen is still today, and so is the write.
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await fireEvent.press(screen.getByLabelText('Previous day'));

    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written().date).toBe(toDateKey(new Date()));
  });

  it('still asks the next time, after you chose to keep editing', async () => {
    // Choosing to stay must not forget that there is something to lose.
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await fireEvent.press(screen.getByLabelText('Previous day'));
    await act(async () => buttons().find((b) => b.text === 'Keep editing')!.onPress?.());
    (Alert.alert as jest.Mock).mockClear();

    await fireEvent.press(screen.getByLabelText('Previous day'));

    expect(Alert.alert).toHaveBeenCalledWith('Discard what you typed?', expect.any(String), expect.any(Array));
    expect(screen.getByText('Today')).toBeTruthy();
  });

  it('still asks after a save that failed, because nothing was saved', async () => {
    mocked.upsertDailyEntry.mockRejectedValue(new Error('disk full'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Save failed', expect.any(String)));
    (Alert.alert as jest.Mock).mockClear();

    await fireEvent.press(screen.getByLabelText('Previous day'));

    expect(Alert.alert).toHaveBeenCalledWith('Discard what you typed?', expect.any(String), expect.any(Array));
  });

  it('does not ask after the day has been cleared, since there is nothing left to lose', async () => {
    mocked.getDailyEntry.mockResolvedValue(day({ date: '2026-08-14', weight: 228 }));
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await openMore();
    await fireEvent.press(await screen.findByLabelText('Clear this day'));
    const clear = (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];
    await act(async () => clear.find((b) => b.text === 'Clear')!.onPress!());
    await waitFor(() => expect(screen.getByLabelText('Weight in lb').props.value).toBe(''));
    (Alert.alert as jest.Mock).mockClear();

    await fireEvent.press(screen.getByLabelText('Previous day'));

    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it.each([
    ['a rating', 'Energy 2 of 5'],
    ['a sleep rating', 'Sleep quality 5 of 5'],
    ['the day type', 'Run'],
  ])('asks when the only thing changed is %s, not only after typing a number', async (_name, label) => {
    await renderLog();
    if (label.startsWith('Sleep')) await openMore();
    if (label === 'Run') await pickWorkout(label);
    else await fireEvent.press(screen.getByLabelText(label));

    await fireEvent.press(screen.getByLabelText('Previous day'));

    expect(Alert.alert).toHaveBeenCalledWith('Discard what you typed?', expect.any(String), expect.any(Array));
  });

  it('keeps editing the same day, and saves it as that day, when you decline', async () => {
    // The exact path that lost data: step back, then save.
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await fireEvent.press(screen.getByLabelText('Previous day'));

    await act(async () => buttons().find((b) => b.text === 'Keep editing')!.onPress?.());
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ date: toDateKey(new Date()), weight: 231 });
    expect(screen.getByLabelText('Weight in lb').props.value).toBe('231');
  });

  it('moves to the earlier day and reads it, when you agree to discard', async () => {
    mocked.getDailyEntry.mockResolvedValueOnce(null).mockResolvedValue(day({ date: yesterday(), weight: 229.5 }));
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await fireEvent.press(screen.getByLabelText('Previous day'));

    await act(async () => buttons().find((b) => b.text === 'Discard')!.onPress!());

    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, yesterday()));
    // What is on screen is that day's, not the text typed on the other one.
    await waitFor(() => expect(screen.getByLabelText('Weight in lb').props.value).toBe('229.5'));
    expect(screen.queryByText('Today')).toBeNull();
  });

  it('writes to the day it is showing after you discard and type again', async () => {
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await fireEvent.press(screen.getByLabelText('Previous day'));
    await act(async () => buttons().find((b) => b.text === 'Discard')!.onPress!());
    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, yesterday()));

    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ date: yesterday(), weight: 228 });
  });

  it('does not ask when nothing has been typed', async () => {
    await renderLog();

    await fireEvent.press(screen.getByLabelText('Previous day'));

    expect(Alert.alert).not.toHaveBeenCalled();
    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, yesterday()));
  });

  it('does not count numbers Health filled in as something you typed', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, weightLb: 227.6, runDistanceMi: 3.1 });
    await renderLog();
    await waitFor(() => expect(screen.getByLabelText('Weight in lb').props.value).toBe('227.6'));

    await fireEvent.press(screen.getByLabelText('Previous day'));

    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('does not ask once what you typed has been saved', async () => {
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());

    await fireEvent.press(screen.getByLabelText('Previous day'));

    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('asks again for the next day, after discarding, if you type there too', async () => {
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '231');
    await fireEvent.press(screen.getByLabelText('Previous day'));
    await act(async () => buttons().find((b) => b.text === 'Discard')!.onPress!());
    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, yesterday()));
    (Alert.alert as jest.Mock).mockClear();

    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '230');
    await fireEvent.press(screen.getByLabelText('Next day'));

    expect(Alert.alert).toHaveBeenCalledWith('Discard what you typed?', expect.any(String), expect.any(Array));
  });
});

describe('the Log screen', () => {
  it('writes what was typed', async () => {
    await renderLog();

    await openMore();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228.4');
    await fireEvent.changeText(screen.getByLabelText('Protein in g'), '190');
    await fireEvent.changeText(screen.getByLabelText('Notes for today'), 'Slept badly, lifted anyway');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ weight: 228.4, protein: 190, notes: 'Slept badly, lifted anyway' });
  });

  it('leaves a field you did not fill in as unknown, not as zero', async () => {
    // The principle the whole database is built on: a day with no weight recorded is not a
    // day you weighed nothing. A zero here would be averaged, charted and trended.
    await renderLog();

    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228.4');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ calories: null, protein: null, steps: null, energyRating: null });
  });

  it('does not write the finisher column when you save a day', async () => {
    // The bug: the wheel writes the finisher from the Lifting screen the moment it lands,
    // and this screen sent its own copy of that column on every save. Logging your weight
    // after a session erased the circuit you had already spun.
    mocked.getDailyEntry.mockResolvedValue(day({ date: '2026-08-14', finisher: 'Core Ladder' }));
    await renderLog();

    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).not.toHaveProperty('finisher');
  });

  it('shows a finisher spun elsewhere for this day', async () => {
    mocked.getDailyEntry.mockResolvedValue(day({ date: '2026-08-14', finisher: 'Core Ladder' }));
    await renderLog();

    // "Spun", not "done": nothing asks whether you did it, so saying otherwise would be the
    // app claiming something it never checked.
    expect(await screen.findByLabelText('Core Ladder, see the circuit')).toBeTruthy();
    expect(screen.getByText(/Spun for this day/)).toBeTruthy();
  });

  it('clears a rating back to unrated when the same chip is tapped again', async () => {
    // Optional means undoable. Without this a mis-tap on an optional field is permanent
    // short of clearing the whole day.
    await renderLog();

    await fireEvent.press(screen.getByLabelText('Energy 4 of 5'));
    await fireEvent.press(screen.getByLabelText('Energy 4 of 5'));
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ energyRating: null });
  });

  it('records the two ratings separately', async () => {
    // A watch can say how long you slept; only you can say whether it was any good.
    await renderLog();

    await openMore();
    await fireEvent.press(screen.getByLabelText('Energy 2 of 5'));
    await fireEvent.press(screen.getByLabelText('Sleep quality 5 of 5'));
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ energyRating: 2, sleepQuality: 5 });
  });

  it('asks for distance and time once the day is a run', async () => {
    await renderLog();
    expect(screen.queryByLabelText('Distance in mi')).toBeNull();

    await pickWorkout('Run');

    expect(await screen.findByLabelText('Distance in mi')).toBeTruthy();
    expect(screen.getByLabelText('Time in mm:ss')).toBeTruthy();
  });

  it('keeps the run fields for a run logged on a day that was not one', async () => {
    // The schedule recommends and never restricts. A run on a rest day is still a run.
    mocked.getDailyEntry.mockResolvedValue(
      day({ date: '2026-08-14', workoutType: 'Rest/Walk', runDistanceMi: 3.1, runDurationSec: 1680 })
    );
    await renderLog();

    expect(await screen.findByLabelText('Distance in mi')).toBeTruthy();
  });

  it('works the pace out rather than asking for it', async () => {
    // Derived, never stored: a saved pace could disagree with the two numbers it came from.
    await renderLog();
    await pickWorkout('Run');

    expect(await screen.findByText(/Pace shows once/)).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText('Distance in mi'), '3');
    await fireEvent.changeText(screen.getByLabelText('Time in mm:ss'), '27:00');

    expect(await screen.findByText('9:00 /mi pace')).toBeTruthy();
  });

  it('saves a run as distance and seconds', async () => {
    await renderLog();
    await pickWorkout('Run');
    await fireEvent.changeText(await screen.findByLabelText('Distance in mi'), '3');
    await fireEvent.changeText(screen.getByLabelText('Time in mm:ss'), '27:00');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ workoutType: 'Run', runDistanceMi: 3, runDurationSec: 1620 });
  });

  it('offers the wheel after a run, and only after one', async () => {
    // A run is a session, so it earns the same optional finisher a lifting day does -- but
    // a wheel sitting on an empty run card reads as something you owe before you have run.
    await renderLog();
    await pickWorkout('Run');
    expect(screen.queryByLabelText('Spin for a finisher')).toBeNull();

    await fireEvent.changeText(await screen.findByLabelText('Distance in mi'), '3');
    await fireEvent.changeText(screen.getByLabelText('Time in mm:ss'), '27:00');

    expect(await screen.findByLabelText('Spin for a finisher')).toBeTruthy();
  });

  it('offers to clear a day that exists', async () => {
    mocked.getDailyEntry.mockResolvedValue(day({ date: '2026-08-14', weight: 228 }));
    await renderLog();

    await openMore();
    await fireEvent.press(await screen.findByLabelText('Clear this day'));

    // Asked, not done: this is the one destructive action on the screen.
    expect(Alert.alert).toHaveBeenCalledWith(
      expect.stringMatching(/clear this day/i),
      expect.any(String),
      expect.arrayContaining([expect.objectContaining({ text: 'Cancel' })])
    );
    expect(mocked.deleteDailyEntry).not.toHaveBeenCalled();
  });

  it('does not offer to clear a day that was never logged', async () => {
    await renderLog();
    await openMore();
    expect(screen.queryByLabelText('Clear this day')).toBeNull();
  });

  it('removes the day once you confirm', async () => {
    mocked.getDailyEntry.mockResolvedValue(day({ date: '2026-08-14', weight: 228 }));
    await renderLog();

    await openMore();
    await fireEvent.press(await screen.findByLabelText('Clear this day'));
    const buttons = (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];
    // Through act, because this is the alert's own callback rather than a press the library
    // dispatched -- nothing else would flush the state it sets.
    await act(async () => buttons.find((b) => b.text === 'Clear')!.onPress!());

    await waitFor(() => expect(mocked.deleteDailyEntry).toHaveBeenCalled());
    // And the fields it was holding are emptied, rather than sitting there over a row that
    // no longer exists.
    await waitFor(() => expect(screen.getByLabelText('Weight in lb').props.value).toBe(''));
  });

  it('says which numbers came from Health', async () => {
    // Provenance matters here: a weight you typed and a weight your scale sent are worth the
    // same to the average, but not to you when one of them looks wrong.
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, weightLb: 227.6, steps: 8410 });
    await renderLog();

    // Two, because two fields were filled: the weight and the step count, and not the five
    // that stayed blank.
    await waitFor(() => expect(screen.getAllByText('From Health')).toHaveLength(2));
    expect(screen.getByLabelText('Weight in lb').props.value).toBe('227.6');
    expect(screen.getByLabelText('Steps').props.value).toBe('8410');
  });

  it('fills a run Health recorded, on a day that was not planned as one, and says so', async () => {
    // A run you did not plan is still a run, and your Watch recorded it whether or not the
    // schedule expected it. The card appears because there is something to put in it.
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, runDistanceMi: 3.1, runDurationSec: 1620 });
    await renderLog();

    expect(await screen.findByLabelText('Distance in mi')).toBeTruthy();
    expect(screen.getByLabelText('Distance in mi').props.value).toBe('3.1');
    expect(screen.getByLabelText('Time in mm:ss').props.value).toBe('27:00');
    // One note for each of the two fields it filled.
    expect(screen.getAllByText('From Health')).toHaveLength(2);
  });

  it('stops calling a run number Health’s once you have edited it, and only that one', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, runDistanceMi: 3.1, runDurationSec: 1620 });
    await renderLog();

    await waitFor(() => expect(screen.getAllByText('From Health')).toHaveLength(2));
    await fireEvent.changeText(screen.getByLabelText('Distance in mi'), '3.2');

    await waitFor(() => expect(screen.getAllByText('From Health')).toHaveLength(1));
    expect(screen.getByLabelText('Time in mm:ss').props.value).toBe('27:00');
  });

  it('stops calling the time Health’s once you have edited it, and leaves the distance’s note', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, runDistanceMi: 3.1, runDurationSec: 1620 });
    await renderLog();

    await waitFor(() => expect(screen.getAllByText('From Health')).toHaveLength(2));
    await fireEvent.changeText(screen.getByLabelText('Time in mm:ss'), '28:00');

    await waitFor(() => expect(screen.getAllByText('From Health')).toHaveLength(1));
    expect(screen.getByLabelText('Distance in mi').props.value).toBe('3.1');
  });

  it('never overwrites a run you typed with the one Health recorded, a field at a time', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mocked.getDailyEntry.mockResolvedValue(day({ date: '2026-08-14', runDistanceMi: 4 }));
    mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, runDistanceMi: 3.1, runDurationSec: 1620 });
    await renderLog();

    await waitFor(() => expect(screen.getByLabelText('Time in mm:ss').props.value).toBe('27:00'));
    expect(screen.getByLabelText('Distance in mi').props.value).toBe('4');
    // Only the time came from Health.
    expect(screen.getAllByText('From Health')).toHaveLength(1);
  });

  it('does not call a typed zero Health’s, nor fill over it', async () => {
    // Zero miles typed is a statement. It is not blank, so Health does not fill it and nothing
    // says it did; the time, which was blank, is filled and labelled.
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mocked.getDailyEntry.mockResolvedValue(day({ date: '2026-08-14', runDistanceMi: 0, runDurationSec: 0 }));
    mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, runDistanceMi: 3.1, runDurationSec: 1620 });
    await renderLog();

    await waitFor(() => expect(screen.getByLabelText('Distance in mi').props.value).toBe('0'));
    expect(screen.queryByText('From Health')).toBeNull();
  });

  it.each([
    ['only a distance', { runDistanceMi: 3.1 }],
    ['only a time', { runDurationSec: 1620 }],
  ])('opens the run card for a run with %s', async (_name, run) => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, ...run });
    await renderLog();

    expect(await screen.findByLabelText('Distance in mi')).toBeTruthy();
    expect(screen.getAllByText('From Health')).toHaveLength(1);
  });

  it('does not change what the day is called because Health found a run', async () => {
    // A rest day with a run on it is still a rest day by name: the schedule recommends and the
    // name is yours. Only the distance and time arrive.
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mocked.getDailyEntry.mockResolvedValue(day({ date: '2026-08-14', workoutType: 'Rest/Walk', weight: 230 }));
    mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, runDistanceMi: 3.1, runDurationSec: 1620 });
    await renderLog();

    await waitFor(() => expect(screen.getByLabelText('Distance in mi').props.value).toBe('3.1'));
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ workoutType: 'Rest/Walk' });
    // Today's run may not be over, so Save leaves the numbers out until the day is (item 31).
    expect('runDistanceMi' in written()).toBe(false);
    expect('runDurationSec' in written()).toBe(false);
  });

  it('leaves a day that was never named to the schedule, not to the run Health found', async () => {
    // Nothing stored names this day, so the schedule does -- and a Watch run does not rename it.
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mocked.getDailyEntry.mockResolvedValue(day({ date: '2026-08-14', weight: 230 }));
    mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, runDistanceMi: 3.1, runDurationSec: 1620 });
    await renderLog();

    await waitFor(() => expect(screen.getByLabelText('Distance in mi').props.value).toBe('3.1'));
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    // The screen is on today, whatever the stored row's date says, so ask the schedule about today.
    // No run days are set, so whichever day it is the schedule never names it a run.
    const scheduled = workoutTypeForDate(toDateKey(new Date()), SETTINGS.trainingDays, SETTINGS.runDays);
    expect(scheduled).not.toBe('Run');
    // The chip stays on what the schedule suggests, not on the run Health found...
    expect(screen.getByLabelText(`Workout, ${scheduled}`)).toBeTruthy();
    // ...and that suggestion is not stored: it is not a statement that you trained (item 32).
    expect('workoutType' in written()).toBe(false);
  });

  it('shows no run card, and no note, when Health recorded no run', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    await renderLog();

    await waitFor(() => expect(mockedHealth.readHealthDay).toHaveBeenCalled());
    expect(screen.queryByLabelText('Distance in mi')).toBeNull();
    expect(screen.queryByText('From Health')).toBeNull();
  });

  it('stops calling a value Health’s once you have edited it', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, weightLb: 227.6 });
    await renderLog();

    await waitFor(() => expect(screen.getByText('From Health')).toBeTruthy());
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228');

    await waitFor(() => expect(screen.queryByText('From Health')).toBeNull());
  });

  it('never overwrites something you typed with a number from Health', async () => {
    // Health fills blanks only. Your scale is one source among several, and the value in the
    // row is the one you decided on.
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mocked.getDailyEntry.mockResolvedValue(day({ date: '2026-08-14', weight: 230 }));
    mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, weightLb: 227.6 });
    await renderLog();

    await waitFor(() => expect(screen.getByLabelText('Weight in lb').props.value).toBe('230'));
    expect(screen.queryByText('From Health')).toBeNull();
  });

  it('does not go near Health when the sync is off', async () => {
    await renderLog();
    expect(mockedHealth.readHealthDay).not.toHaveBeenCalled();
  });

  it('carries a day that went sideways as context and nothing more', async () => {
    // "Life happened" changes no maths. It is recorded so the weekly review can say what the
    // week was like, not so the percentages can be softened.
    await renderLog();

    await openMore();
    await fireEvent(screen.getByRole('switch'), 'valueChange', true);
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ lifeHappened: true });
    expect(screen.getByText(/still counts in your adherence numbers/)).toBeTruthy();
  });
});

describe('when the day cannot be loaded', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('says so, instead of showing an empty day as though it were the real one', async () => {
    mocked.getDailyEntry.mockRejectedValue(new Error('database is locked'));
    await renderLog();

    expect(await screen.findByText(/Couldn.t load this day/)).toBeTruthy();
  });

  it('will not save from the empty form, which would write blanks over the stored day', async () => {
    mocked.getDailyEntry.mockRejectedValue(new Error('database is locked'));
    await renderLog();
    await screen.findByText(/Couldn.t load this day/);

    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByLabelText('Save'));
    expect(mocked.upsertDailyEntry).not.toHaveBeenCalled();
  });

  it('locks the fields, so nothing can be typed that Save would then be unable to keep', async () => {
    mocked.getDailyEntry.mockRejectedValue(new Error('database is locked'));
    await renderLog();
    await screen.findByText(/Couldn.t load this day/);

    expect(screen.getByLabelText('Weight in lb').props.editable).toBe(false);
  });

  it('shows the day after Try again, once the read works', async () => {
    mocked.getDailyEntry.mockRejectedValueOnce(new Error('database is locked'));
    mocked.getDailyEntry.mockResolvedValue(day({ date: '2026-08-14', weight: 229.4 }));
    await renderLog();

    await fireEvent.press(await screen.findByLabelText('Try again'));

    await waitFor(() => expect(screen.getByLabelText('Weight in lb').props.value).toBe('229.4'));
    expect(screen.queryByText(/Couldn.t load this day/)).toBeNull();
    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(false);
  });

  it('stays failed, and still paused, when Try again fails too', async () => {
    mocked.getDailyEntry.mockRejectedValue(new Error('database is locked'));
    await renderLog();

    await fireEvent.press(await screen.findByLabelText('Try again'));

    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenCalledTimes(2));
    expect(screen.getByText(/Couldn.t load this day/)).toBeTruthy();
    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(true);
  });

  it('lets you step to another day, which is the other way out', async () => {
    mocked.getDailyEntry.mockRejectedValueOnce(new Error('database is locked'));
    await renderLog();
    await screen.findByText(/Couldn.t load this day/);

    expect(screen.getByLabelText('Previous day').props.accessibilityState?.disabled).toBeFalsy();
    await fireEvent.press(screen.getByLabelText('Previous day'));

    await waitFor(() => expect(screen.queryByText(/Couldn.t load this day/)).toBeNull());
  });

  describe('when Health could not be read', () => {
    // Blank is not the same as empty. A read that failed used to leave fields blank with nothing said,
    // exactly as a day with nothing recorded would, so there was no telling "Health has nothing" from
    // "Health could not be reached". It is still not a failure of the day, which loaded from the
    // database; it is a note.
    const note = (what: string) => new RegExp(`Couldn.t read ${what} from Health`);

    it('says which parts it could not read, and that blank here is not the same as nothing recorded', async () => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
      mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, unreadable: ['steps', 'sleep'] });
      await renderLog();

      expect(await screen.findByText(note('steps and sleep'))).toBeTruthy();
      expect(screen.getByText(/not because nothing was recorded/)).toBeTruthy();
      expect(screen.queryByText(/Couldn.t load this day/)).toBeNull();
    });

    it('does not promise a retry it will not make while there are unsaved changes', async () => {
      // The reload on coming back is skipped while anything on screen is unsaved, so the note says so.
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
      mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, unreadable: ['steps'] });
      await renderLog();

      expect(await screen.findByText(/unless you have unsaved changes/)).toBeTruthy();
    });

    it('offers a retry that reads Health again and fills what it could not before', async () => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
      mockedHealth.readHealthDay
        .mockResolvedValueOnce({ ...NO_HEALTH, unreadable: ['weight'] })
        .mockResolvedValue({ ...NO_HEALTH, weightLb: 227.6 });
      await renderLog();
      await screen.findByText(note('weight'));

      await fireEvent.press(screen.getByLabelText('Read Health again'));

      await waitFor(() => expect(screen.getByLabelText('Weight in lb').props.value).toBe('227.6'));
      expect(screen.queryByText(note('weight'))).toBeNull();
      expect(mockedHealth.readHealthDay).toHaveBeenCalledTimes(2);
    });

    it('does not let a retry still reading Health write over a day a link has since opened', async () => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
      mockedHealth.readHealthDay.mockResolvedValueOnce({ ...NO_HEALTH, unreadable: ['weight'] });
      const view = await renderLog();
      await screen.findByText(note('weight'));
      let finish!: (day: Awaited<ReturnType<typeof mockedHealth.readHealthDay>>) => void;
      mockedHealth.readHealthDay.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
      mockedHealth.readHealthDay.mockResolvedValue(NO_HEALTH);
      await fireEvent.press(screen.getByLabelText('Read Health again'));

      const LINKED = '2026-08-12';
      mocked.getDailyEntry.mockResolvedValue(day({ date: LINKED, weight: 229.5 }));
      mockParams = { date: LINKED };
      await view.rerender(<LogScreen />);
      await act(async () => finish({ ...NO_HEALTH, weightLb: 111.1 }));

      await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, LINKED));
      await waitFor(() => expect(screen.getByLabelText('Weight in lb').props.value).toBe('229.5'));
    });

    it('asks before a retry would discard what you typed, and does nothing if you keep editing', async () => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
      mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, unreadable: ['steps'] });
      await renderLog();
      await screen.findByText(note('steps'));
      await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228.4');

      await fireEvent.press(screen.getByLabelText('Read Health again'));

      expect(Alert.alert).toHaveBeenCalledTimes(1);
      const buttons = (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];
      await act(async () => buttons.find((b) => b.text === 'Keep editing')!.onPress?.());
      expect(mockedHealth.readHealthDay).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText('Weight in lb').props.value).toBe('228.4');

      await fireEvent.press(screen.getByLabelText('Read Health again'));
      const again = (Alert.alert as jest.Mock).mock.calls[1][2] as { text: string; onPress?: () => void }[];
      await act(async () => again.find((b) => b.text === 'Discard')!.onPress!());
      await waitFor(() => expect(mockedHealth.readHealthDay).toHaveBeenCalledTimes(2));
    });

    it('still fills what it could read, and labels it', async () => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
      mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, weightLb: 227.6, unreadable: ['steps'] });
      await renderLog();

      expect(await screen.findByText(note('steps'))).toBeTruthy();
      expect(screen.getByLabelText('Weight in lb').props.value).toBe('227.6');
      expect(screen.getAllByText('From Health')).toHaveLength(1);
    });

    it('lists three or more the way a sentence does', async () => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
      mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, unreadable: ['weight', 'steps', 'sleep'] });
      await renderLog();

      expect(await screen.findByText(note('weight, steps and sleep'))).toBeTruthy();
    });

    it('says nothing when every read worked, or when there was simply nothing', async () => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
      mockedHealth.readHealthDay.mockResolvedValue(NO_HEALTH);
      await renderLog();

      await waitFor(() => expect(mockedHealth.readHealthDay).toHaveBeenCalled());
      expect(screen.queryByText(/from Health/)).toBeNull();
    });

    it('says nothing when Health sync is off, since it is not asked', async () => {
      mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, unreadable: ['steps'] });
      await renderLog();

      expect(mockedHealth.readHealthDay).not.toHaveBeenCalled();
      expect(screen.queryByText(note('steps'))).toBeNull();
    });

    it('goes away on a day it could read, rather than staying over the wrong day', async () => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
      mockedHealth.readHealthDay
        .mockResolvedValueOnce({ ...NO_HEALTH, unreadable: ['steps'] })
        .mockResolvedValue(NO_HEALTH);
      await renderLog();
      expect(await screen.findByText(note('steps'))).toBeTruthy();

      await fireEvent.press(screen.getByLabelText('Previous day'));

      await waitFor(() => expect(screen.queryByText(note('steps'))).toBeNull());
    });

    it('does not carry over to a day that failed to load', async () => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
      mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, unreadable: ['steps'] });
      await renderLog();
      await screen.findByText(note('steps'));

      mocked.getDailyEntry.mockRejectedValue(new Error('database is locked'));
      await fireEvent.press(screen.getByLabelText('Previous day'));

      await screen.findByText(/Couldn.t load this day/);
      expect(screen.queryByText(note('steps'))).toBeNull();
    });

    it('does not count as something you typed, so stepping away does not ask', async () => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
      mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, unreadable: ['steps'] });
      await renderLog();
      await screen.findByText(note('steps'));

      await fireEvent.press(screen.getByLabelText('Previous day'));

      expect(Alert.alert).not.toHaveBeenCalled();
    });
  });

  it('does not report a failure when Health is the only thing that failed', async () => {
    // Health is an optional extra; a day that loaded from the database is a real day.
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mockedHealth.readHealthDay.mockResolvedValue(NO_HEALTH);
    await renderLog();

    expect(screen.queryByText(/Couldn.t load this day/)).toBeNull();
  });
});

describe('when a finisher cannot be recorded', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  /** Opens the wheel, and lands it on `name` unless that is null. */
  async function landOn(name: string | null) {
    await renderLog();
    await pickWorkout('Run');
    await fireEvent.changeText(screen.getByLabelText('Distance in mi'), '3');
    await fireEvent.changeText(screen.getByLabelText('Time in mm:ss'), '27:00');
    await fireEvent.press(await screen.findByLabelText('Spin for a finisher'));
    if (name) await act(async () => mockOnLand!({ name }));
  }

  it('says so, rather than leaving a result you watched land unrecorded without a word', async () => {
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

  it('says so, and does not say Saved', async () => {
    mocked.upsertDailyEntry.mockRejectedValue(new Error('database is locked'));
    await renderLog();

    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228.4');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Save failed', expect.any(String)));
    expect(screen.queryByLabelText('Saved')).toBeNull();
  });

  it('does not leave the screen, which would walk away from what you typed', async () => {
    mocked.upsertDailyEntry.mockRejectedValue(new Error('database is locked'));
    await renderLog();

    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228.4');
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    // Long enough that a delayed navigation, were there one, would have fired.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 500)));

    expect(mockPush).not.toHaveBeenCalled();
  });

  it('keeps what you typed and lets you try again', async () => {
    mocked.upsertDailyEntry.mockRejectedValueOnce(new Error('database is locked'));
    await renderLog();

    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228.4');
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());

    expect(screen.getByLabelText('Weight in lb').props.value).toBe('228.4');
    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(false);

    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalledTimes(2));
    expect(await screen.findByLabelText('Saved')).toBeTruthy();
  });
});

// Item 31. A day's calories, protein, water, steps and runs keep growing until it is over. Save used to
// write whatever Health had said at that moment, and Health only fills blanks, so a 7am total stayed.
describe('saving a day that is still counting', () => {
  const PARTIAL = { ...NO_HEALTH, weightLb: 227.6, calories: 450, proteinG: 30, steps: 1200 };
  /** A day that is over, whatever today is. */
  const PAST = '2026-08-12';

  beforeEach(() => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mockedHealth.readHealthDay.mockResolvedValue(PARTIAL);
  });

  it('leaves the running totals out of today’s save, and keeps the weigh-in', async () => {
    await renderLog();
    await waitFor(() => expect(screen.getByLabelText('Steps').props.value).toBe('1200'));

    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ date: toDateKey(new Date()), weight: 227.6 });
    for (const field of ['calories', 'protein', 'steps']) expect(field in written()).toBe(false);
  });

  it('says what it left out, and why', async () => {
    await renderLog();

    expect(await screen.findByText(/Today is still counting, so Save leaves out the calories, protein and steps from Health/)).toBeTruthy();
  });

  it('still shows the totals on screen, so you can see what Health said', async () => {
    await renderLog();

    await waitFor(() => expect(screen.getByLabelText('Steps').props.value).toBe('1200'));
  });

  it('saves a total you typed over, and stops listing it as left out', async () => {
    await renderLog();
    await waitFor(() => expect(screen.getByLabelText('Steps').props.value).toBe('1200'));

    await fireEvent.changeText(screen.getByLabelText('Steps'), '9000');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ steps: 9000 });
    expect('calories' in written()).toBe(false);
    expect(screen.queryByText(/steps from Health/)).toBeNull();
  });

  it('leaves out the new day’s totals after following to it, read on that day', async () => {
    // The screen moves to the new day and reads Health there. Those totals are as partial as any
    // read on a day still running, so they stay out; this needs the clock moved too, not only today.
    jest.useFakeTimers({ advanceTimers: true });
    try {
      await renderLog();
      await waitFor(() => expect(screen.getByLabelText('Steps').props.value).toBe('1200'));
      const tomorrow = addDays(new Date(), 1);
      jest.setSystemTime(tomorrow);
      await rollOver(toDateKey(tomorrow));
      await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenLastCalledWith(mockDb, toDateKey(tomorrow)));
      await waitFor(() => expect(screen.getByLabelText('Steps').props.value).toBe('1200'));

      expect(screen.getByText(/still counting/)).toBeTruthy();
      await fireEvent.press(screen.getByLabelText('Save'));
      await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
      expect(written()).toMatchObject({ date: toDateKey(tomorrow), weight: 227.6 });
      for (const field of ['calories', 'protein', 'steps']) expect(field in written()).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('still leaves out totals read before midnight on a screen kept on that day for what you typed', async () => {
    // They were read while the day was running, so they are as partial after midnight as before it.
    await renderLog();
    await waitFor(() => expect(screen.getByLabelText('Steps').props.value).toBe('1200'));
    await openMore();
    await fireEvent.changeText(screen.getByLabelText('Waist in in'), '40');
    await rollOver(toDateKey(addDays(new Date(), 1)));

    expect(screen.getByText(/still counting/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ date: toDateKey(new Date()), weight: 227.6, waistInches: 40 });
    for (const field of ['calories', 'protein', 'steps']) expect(field in written()).toBe(false);
  });

  it('writes the totals for a day that is over, which are final', async () => {
    mockParams = { date: PAST };
    await renderLog();
    await waitFor(() => expect(screen.getByLabelText('Steps').props.value).toBe('1200'));

    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ date: PAST, calories: 450, protein: 30, steps: 1200 });
    expect(screen.queryByText(/still counting/)).toBeNull();
  });

  it('writes the run Health recorded on a day that is over', async () => {
    mockParams = { date: PAST };
    mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, runDistanceMi: 3.1, runDurationSec: 1620 });
    await renderLog();
    await waitFor(() => expect(screen.getByLabelText('Distance in mi').props.value).toBe('3.1'));

    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ date: PAST, runDistanceMi: 3.1, runDurationSec: 1620 });
  });

  it('has no note, and writes what you typed, when nothing came from Health', async () => {
    mockedHealth.readHealthDay.mockResolvedValue(NO_HEALTH);
    await renderLog();
    await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenCalled());

    await fireEvent.changeText(screen.getByLabelText('Steps'), '4000');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ steps: 4000 });
    expect(screen.queryByText(/still counting/)).toBeNull();
  });
});

// Item 32. The scheduled program is pre-selected as a suggestion. Saved, it counted as a completed
// training session, so weighing in on a scheduled day read as "Training 3 of 3" with nothing lifted.
describe('the workout label on a scheduled day', () => {
  const scheduled = () => workoutTypeForDate(toDateKey(new Date()), SETTINGS.trainingDays, SETTINGS.runDays);
  /** A label that is not the suggested one, whatever day it is. */
  const other = () => (scheduled() === 'Core' ? 'Mobility' : 'Core');

  it('does not store the suggestion when you only weigh in', async () => {
    await renderLog();

    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ weight: 228 });
    expect('workoutType' in written()).toBe(false);
  });

  it('stores the label you pick', async () => {
    await renderLog();

    await pickWorkout(other());
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written().workoutType).toBe(other());
  });

  it('stores the suggested label when you tap it yourself', async () => {
    // Tapping the one that is already selected is still saying it.
    await renderLog();

    await pickWorkout(scheduled());
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written().workoutType).toBe(scheduled());
  });

  it('keeps the label a day already holds', async () => {
    mocked.getDailyEntry.mockResolvedValue(day({ date: toDateKey(new Date()), workoutType: other(), weight: 230 }));
    await renderLog();
    await waitFor(() => expect(screen.getByLabelText('Weight in lb').props.value).toBe('230'));

    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written().workoutType).toBe(other());
  });

  it('does not store the label of a day you cleared, which is a suggestion again', async () => {
    mocked.getDailyEntry.mockResolvedValue(day({ date: toDateKey(new Date()), workoutType: other(), weight: 230 }));
    await renderLog();
    await openMore();
    await fireEvent.press(await screen.findByLabelText('Clear this day'));
    const clear = (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];
    await act(async () => {
      clear.find((b) => b.text === 'Clear')!.onPress!();
    });
    await waitFor(() => expect(mocked.deleteDailyEntry).toHaveBeenCalled());

    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect('workoutType' in written()).toBe(false);
  });
});

describe('the redesigned layout', () => {
  const weight = () => screen.getByLabelText('Weight in lb');

  it('steps a typed weight by 0.2 either way, and saves the result', async () => {
    await renderLog();
    await fireEvent.changeText(weight(), '197.9');
    await fireEvent.press(screen.getByLabelText('0.2 lb more'));
    expect(weight().props.value).toBe('198.1');
    await fireEvent.press(screen.getByLabelText('0.2 lb less'));
    await fireEvent.press(screen.getByLabelText('0.2 lb less'));
    expect(weight().props.value).toBe('197.7');
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ weight: 197.7 });
  });

  it('starts from the last weigh-in before this day, only while the field is blank', async () => {
    mocked.getLastWeightBefore.mockResolvedValue(197.5);
    await renderLog();
    expect(mocked.getLastWeightBefore).toHaveBeenCalledWith(mockDb, mockToday);
    await fireEvent.press(await screen.findByLabelText('Start from 197.5'));
    expect(weight().props.value).toBe('197.5');
    expect(screen.queryByLabelText('Start from 197.5')).toBeNull();
  });

  it('steps from the last weigh-in when nothing is typed', async () => {
    mocked.getLastWeightBefore.mockResolvedValue(197.5);
    await renderLog();
    await fireEvent.press(await screen.findByLabelText('0.2 lb more'));
    expect(weight().props.value).toBe('197.7');
  });

  it('does not step over text it cannot read', async () => {
    mocked.getLastWeightBefore.mockResolvedValue(197.5);
    await renderLog();
    await fireEvent.changeText(weight(), '.');
    await fireEvent.press(screen.getByLabelText('0.2 lb more'));
    expect(weight().props.value).toBe('.');
  });

  it('invents no weight when there is none to start from', async () => {
    await renderLog();
    expect(screen.queryByLabelText(/^Start from/)).toBeNull();
    await fireEvent.press(screen.getByLabelText('0.2 lb more'));
    expect(weight().props.value).toBe('');
  });

  it('keeps the workout chips behind the row, and closes them on a pick', async () => {
    await renderLog();
    expect(screen.queryByLabelText('Run')).toBeNull();
    await fireEvent.press(screen.getByLabelText(/^Workout,/));
    await fireEvent.press(screen.getByLabelText('Run'));
    expect(screen.getByLabelText('Workout, Run')).toBeTruthy();
    expect(screen.queryByLabelText('Run')).toBeNull();
  });

  it('keeps waist, sleep quality, life happened and notes behind More', async () => {
    await renderLog();
    for (const label of ['Waist in in', 'Sleep quality 1 of 5', 'Life happened', 'Notes for today']) {
      expect(screen.queryByLabelText(label)).toBeNull();
    }
    await fireEvent.press(screen.getByLabelText(/^More/));
    for (const label of ['Waist in in', 'Sleep quality 1 of 5', 'Life happened', 'Notes for today']) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
  });

  it('shows weight as a row, without the steppers, on a run day', async () => {
    await renderLog();
    await fireEvent.press(screen.getByLabelText(/^Workout,/));
    await fireEvent.press(screen.getByLabelText('Run'));
    expect(screen.queryByLabelText('0.2 lb more')).toBeNull();
    expect(weight()).toBeTruthy();
  });

  it('marks a blank field Health could not read', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, unreadable: ['steps', 'sleep'] });
    await renderLog();
    await waitFor(() => expect(screen.getAllByText('Not read')).toHaveLength(2));
    await fireEvent.changeText(screen.getByLabelText('Steps'), '900');
    expect(screen.getAllByText('Not read')).toHaveLength(1);
  });
});

describe('the redesigned controls while locked or on another day', () => {
  it('locks the steps, start-from, workout, energy and life happened during a save', async () => {
    mocked.getLastWeightBefore.mockResolvedValue(197.5);
    let finish!: () => void;
    mocked.upsertDailyEntry.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    await renderLog();
    await fireEvent.press(screen.getByLabelText(/^Workout,/));
    await openMore();
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(screen.getByText('Saving…')).toBeTruthy());

    for (const label of ['0.2 lb more', '0.2 lb less', 'Start from 197.5', /^Workout,/, 'Run', 'Energy 2 of 5']) {
      expect(screen.getByLabelText(label)).toBeDisabled();
    }
    expect(screen.getByRole('switch').props.disabled).toBe(true);
    await act(async () => finish());
  });

  it('offers the last weight of the day you moved to, not of the one you left', async () => {
    mocked.getLastWeightBefore.mockResolvedValueOnce(197.5).mockResolvedValue(199);
    await renderLog();
    await screen.findByLabelText('Start from 197.5');
    await fireEvent.press(screen.getByLabelText('Previous day'));
    expect(await screen.findByLabelText('Start from 199')).toBeTruthy();
  });
});

describe('numbers Save will not take (item 45)', () => {
  it('refuses a weight out of range, naming it, and keeps what was typed', async () => {
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '2285');
    await fireEvent.press(screen.getByLabelText('Save'));

    expect(Alert.alert).toHaveBeenCalledWith('Entry not saved', 'Weight has to be between 70 and 600 lb.');
    expect(mocked.upsertDailyEntry).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Weight in lb').props.value).toBe('2285');
  });

  it('says a refused number came from Health', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, weightLb: 40 });
    await renderLog();
    await screen.findByText('From Health');
    await fireEvent.press(screen.getByLabelText('Save'));

    expect(Alert.alert).toHaveBeenCalledWith(
      'Entry not saved',
      'Weight has to be between 70 and 600 lb. This number came from Apple Health. Type the right one over it.'
    );
    expect(mocked.upsertDailyEntry).not.toHaveBeenCalled();
  });

  it('opens More when it refuses the waist hidden under it', async () => {
    await renderLog();
    await openMore();
    await fireEvent.changeText(screen.getByLabelText('Waist in in'), '228');
    await openMore();
    expect(screen.queryByLabelText('Waist in in')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Save'));

    expect(screen.getByLabelText('Waist in in').props.value).toBe('228');
  });

  it('leaves More closed when it refuses something else', async () => {
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '2285');
    await fireEvent.press(screen.getByLabelText('Save'));

    expect(screen.queryByLabelText('Waist in in')).toBeNull();
  });

  it('does not blame Health for a typed number because Health filled another', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    mockedHealth.readHealthDay.mockResolvedValue({ ...NO_HEALTH, steps: 8410 });
    await renderLog();
    await screen.findByText('From Health');
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '2285');
    await fireEvent.press(screen.getByLabelText('Save'));

    expect(Alert.alert).toHaveBeenCalledWith('Entry not saved', 'Weight has to be between 70 and 600 lb.');
  });

  it('keeps More open when the refused waist is already showing', async () => {
    await renderLog();
    await openMore();
    await fireEvent.changeText(screen.getByLabelText('Waist in in'), '228');
    await fireEvent.press(screen.getByLabelText('Save'));

    expect(screen.getByLabelText('Waist in in')).toBeTruthy();
  });

  it('saves a comma decimal with its tenth', async () => {
    await renderLog();
    await fireEvent.changeText(screen.getByLabelText('Weight in lb'), '228,5');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
    expect(written()).toMatchObject({ weight: 228.5 });
  });
});

it('reads wait their turn behind a restore (item 46b)', async () => {
  let release = () => {};
  void serializeWrite(() => new Promise<void>((resolve) => (release = resolve)));
  await render(<LogScreen />);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(mocked.getDailyEntry).not.toHaveBeenCalled();
  expect(mocked.getSettings).not.toHaveBeenCalled();
  expect(mocked.getLastWeightBefore).not.toHaveBeenCalled();
  release();
  await waitFor(() => expect(mocked.getDailyEntry).toHaveBeenCalled());
});

describe('how hard a run was', () => {
  const save = async () => {
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(mocked.upsertDailyEntry).toHaveBeenCalled());
  };

  it('saves the choice', async () => {
    await renderLog();
    await pickWorkout('Run');
    await fireEvent.press(await screen.findByLabelText('Hard run'));
    await save();

    expect(written()).toMatchObject({ runEffort: 'Hard' });
  });

  it('is not rated until chosen, and a second tap clears it', async () => {
    await renderLog();
    await pickWorkout('Run');
    await fireEvent.press(await screen.findByLabelText('Easy run'));
    await fireEvent.press(screen.getByLabelText('Easy run'));
    await save();

    expect(written()).toMatchObject({ runEffort: null });
  });

  it('counts as unsaved until Save', async () => {
    await renderLog();
    await pickWorkout('Run');
    await save();
    await screen.findByLabelText('Saved');
    await fireEvent.press(screen.getByLabelText('Hard run'));

    expect(screen.getByLabelText('Save')).toBeTruthy();
  });

  it('is not reloaded over on tab return while unsaved', async () => {
    await renderLog();
    await pickWorkout('Run');
    await save();
    await screen.findByLabelText('Saved');
    await fireEvent.press(screen.getByLabelText('Hard run'));
    const reads = mocked.getDailyEntry.mock.calls.length;
    await act(async () => void mockFocus?.());

    expect(mocked.getDailyEntry.mock.calls).toHaveLength(reads);
  });

  it('cannot be changed while a save is in flight', async () => {
    mocked.upsertDailyEntry.mockReturnValue(new Promise(() => {}));
    await renderLog();
    await pickWorkout('Run');
    await fireEvent.press(screen.getByLabelText('Save'));

    expect(screen.getByLabelText('Hard run').props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('is not asked on a day with no run', async () => {
    await renderLog();

    expect(screen.queryByLabelText('Hard run')).toBeNull();
  });
});

it('gives the finisher link 44pt (audit 2027-01-01 #10)', async () => {
  mocked.getDailyEntry.mockResolvedValue(day({ date: toDateKey(new Date()), finisher: 'Core Circuit' }));
  await renderLog();

  const link = await screen.findByLabelText('Core Circuit, see the circuit');
  expect(StyleSheet.flatten(link.props.style).minHeight).toBe(44);
});
