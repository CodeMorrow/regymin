import { render, screen } from '@testing-library/react-native';
import { addDays, startOfWeek, subDays } from 'date-fns';

import ReviewScreen from '@/app/review';
import * as queries from '@/db/queries';
import type { DailyEntry } from '@/db/schema';
import { toDateKey } from '@/lib/calculations';

/** The weekly review's own screen, reached from the verdict card on Today. */

const mockPush = jest.fn();
const mockDb = {};

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    // Re-runs when the callback changes, as the real one does.
    useEffect(callback, [callback]);
  },
}));

jest.mock('@/db/queries', () => ({
  listDailyEntries: jest.fn(),
  listDailyEntriesInRange: jest.fn(),
  getFirstEntryDate: jest.fn(),
  getSettings: jest.fn(),
  listAllLiftDates: jest.fn(),
  listLiftDatesInRange: jest.fn(),
  listLiftSets: jest.fn(),
  getLastWeighInDate: jest.fn(),
}));

const mocked = queries as jest.Mocked<typeof queries>;

const ago = (days: number) => toDateKey(subDays(new Date(), days));

/**
 * A lifting day in the week `weeksBack` behind this one (Monday-start, as `deloadStatus`
 * reads it). Offsets from today would land in different calendar weeks depending on the
 * weekday the suite happens to run on.
 */
const weekDay = (weeksBack: number, dayOfWeek: number) =>
  toDateKey(addDays(startOfWeek(subDays(new Date(), weeksBack * 7), { weekStartsOn: 1 }), dayOfWeek));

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

const BLANK: Omit<DailyEntry, 'date'> = {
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

const entry = (over: Partial<DailyEntry> & { date: string }): DailyEntry => ({ ...BLANK, ...over });

beforeEach(() => {
  jest.clearAllMocks();
  mocked.getSettings.mockResolvedValue(SETTINGS);
  mocked.listDailyEntries.mockResolvedValue([]);
  mocked.listDailyEntriesInRange.mockResolvedValue([]);
  mocked.getFirstEntryDate.mockResolvedValue(null);
  mocked.listLiftDatesInRange.mockResolvedValue([]);
  mocked.listLiftSets.mockResolvedValue([]);
  mocked.listAllLiftDates.mockResolvedValue([]);
  mocked.getLastWeighInDate.mockResolvedValue(null);
});

describe('the weekly review, as numbers', () => {
  it('never changes the plan on its own', async () => {
    // Five weeks flat with protein hit every day, which is what makes a flat fortnight a stall.
    const days = Array.from({ length: 35 }, (_, i) => entry({ date: ago(34 - i), weight: 224, protein: 260, calories: 2200 }));
    mocked.listDailyEntriesInRange.mockResolvedValue(days);
    mocked.getFirstEntryDate.mockResolvedValue(ago(34));
    await render(<ReviewScreen />);

    expect(await screen.findByText('Suggestion')).toBeTruthy();
    expect(screen.getByText(/Nothing changes on its own/)).toBeTruthy();
    expect(screen.getByText('Ask yourself')).toBeTruthy();
  });

  /**
   * The week that finished most recently, Monday to Sunday, with the week before it behind
   * it. Built from calendar weeks and not from offsets from today, because which week gets
   * reviewed depends on the weekday the suite runs on.
   */
  const reviewedDay = (day: number, over: Partial<DailyEntry> = {}) =>
    entry({ date: weekDay(1, day), weight: 224, ...over });
  const priorDay = (day: number, over: Partial<DailyEntry> = {}) =>
    entry({ date: weekDay(2, day), weight: 226, ...over });

  const week = (build: (day: number) => DailyEntry) => [0, 1, 2, 3, 4, 5, 6].map(build);

  async function renderReview({
    reviewed = week((d) => reviewedDay(d)),
    prior = week((d) => priorDay(d)),
    lifts = [] as string[],
    settings = SETTINGS,
  } = {}) {
    mocked.getSettings.mockResolvedValue(settings);
    // Steps count from the starting weight, so the history begins there.
    const atStart = week((d) => entry({ date: weekDay(3, d), weight: 230 }));
    mocked.listDailyEntries.mockResolvedValue([...atStart, ...prior, ...reviewed]);
    mocked.listDailyEntriesInRange.mockResolvedValue([...prior, ...reviewed]);
    mocked.getFirstEntryDate.mockResolvedValue(weekDay(2, 0));
    mocked.listLiftDatesInRange.mockResolvedValue(lifts);
    await render(<ReviewScreen />);
    await screen.findByText(/The three non-negotiables/);
  }

  it('says met, not met or no data to VoiceOver, which the marks alone do not', async () => {
    await renderReview({ lifts: [weekDay(1, 0), weekDay(1, 2)] });
    const training = screen.getByText(/✗\s+Training/);
    expect(training.props.accessibilityLabel).toMatch(/^Not met: Training/);
  });

  it('says No data to VoiceOver for a rule with no target to score', async () => {
    await renderReview({ settings: { ...SETTINGS, heightInches: null as never, age: null as never } });
    expect(screen.getByText(/—\s+Protein/).props.accessibilityLabel).toMatch(/^No data: Protein/);
  });

  it('says Met to VoiceOver for a rule that was met', async () => {
    await renderReview({ lifts: [weekDay(1, 0), weekDay(1, 2), weekDay(1, 4)] });
    expect(screen.getByText(/✓\s+Training/).props.accessibilityLabel).toMatch(/^Met: Training/);
  });

  it('says two of three when two of three sessions were done, not "complete"', async () => {
    // The honest denominator: it is what you planned, not what you did.
    await renderReview({ lifts: [weekDay(1, 0), weekDay(1, 2)] });

    expect(screen.getByText('2/3')).toBeTruthy();
    expect(screen.getByText(/✗\s+Training/)).toBeTruthy();
    expect(screen.getByText('2 of 3 sessions')).toBeTruthy();
  });

  it('says which step was reached for the first time that week', async () => {
    await renderReview();
    expect(screen.getByText('Reached 225 lb.')).toBeTruthy();
  });

  it.each([0, 6])('names a step reached on day %i of the week', async (on) => {
    // 226 throughout the week before; one low weigh-in takes the average past 225 that day.
    await renderReview({ reviewed: week((d) => reviewedDay(d, { weight: d === on ? 218 : 226 })) });
    expect(screen.getByText('Reached 225 lb.')).toBeTruthy();
  });

  it('names two steps reached in one week together', async () => {
    await renderReview({ reviewed: week((d) => reviewedDay(d, { weight: 219 })) });
    expect(screen.getByText('Reached 225, 220 lb.')).toBeTruthy();
  });

  it('says nothing about a step reached in an earlier week', async () => {
    await renderReview({ prior: week((d) => priorDay(d, { weight: 224 })) });
    expect(screen.queryByText(/^Reached /)).toBeNull();
  });

  it('says nothing about a step reached after the week under review', async () => {
    // One very low Monday this week takes the average past 220 and 215.
    await renderReview({ reviewed: [...week((d) => reviewedDay(d, { weight: 226 })), entry({ date: weekDay(0, 0), weight: 150 })] });
    expect(screen.queryByText(/^Reached /)).toBeNull();
  });

  const pull = (date: string, weight: number) => ({
    date,
    exerciseName: 'Deadlift',
    weight,
    loadLabel: null,
    reps: '1',
    assisted: false,
    rir: null,
  });

  it('names the lifting bests set in the week under review', async () => {
    mocked.listLiftSets.mockResolvedValue([pull(weekDay(2, 0), 200), pull(weekDay(1, 2), 215)]);
    await renderReview();
    expect(screen.getByText('New best: Deadlift 215 lb est. max.')).toBeTruthy();
  });

  it('names a lift that went up twice once, at its higher figure', async () => {
    mocked.listLiftSets.mockResolvedValue([pull(weekDay(2, 0), 200), pull(weekDay(1, 0), 215), pull(weekDay(1, 2), 225)]);
    await renderReview();
    expect(screen.getByText('New best: Deadlift 225 lb est. max.')).toBeTruthy();
  });

  it('says bests when two lifts had one', async () => {
    const press = (date: string, weight: number) => ({ ...pull(date, weight), exerciseName: 'Press' });
    mocked.listLiftSets.mockResolvedValue([pull(weekDay(2, 0), 200), press(weekDay(2, 0), 100), pull(weekDay(1, 0), 215), press(weekDay(1, 2), 110)]);
    await renderReview();
    expect(screen.getByText('New bests: Deadlift 215 lb, Press 110 lb est. max.')).toBeTruthy();
  });

  it('leaves out a best from before or after that week', async () => {
    mocked.listLiftSets.mockResolvedValue([pull(weekDay(3, 0), 200), pull(weekDay(2, 2), 215), pull(weekDay(0, 0), 230)]);
    await renderReview();
    expect(screen.queryByText(/New best/)).toBeNull();
  });

  it('marks training met only when every planned session happened', async () => {
    await renderReview({ lifts: [weekDay(1, 0), weekDay(1, 2), weekDay(1, 4)] });

    expect(screen.getByText('3/3')).toBeTruthy();
    expect(screen.getByText(/✓\s+Training/)).toBeTruthy();
  });

  it('marks protein met on a week that hit the target, and says how many days', async () => {
    // Protein only, so the calories row reads differently and each line is unambiguous.
    await renderReview({ reviewed: week((d) => reviewedDay(d, { protein: 999 })) });

    expect(screen.getByText(/✓\s+Protein/)).toBeTruthy();
    expect(screen.getByText('7 of 7 days')).toBeTruthy();
    expect(screen.getByText(/✗\s+Calories/)).toBeTruthy();
    expect(screen.getByText('0 of 7 days')).toBeTruthy();
  });

  it('marks protein missed on a week that did not log it, rather than leaving it out', async () => {
    await renderReview();

    expect(screen.getByText(/✗\s+Protein/)).toBeTruthy();
    // Protein and calories both: nothing logged is nothing met, not a row that disappears.
    expect(screen.getAllByText('0 of 7 days')).toHaveLength(2);
  });

  it('shows a dash, not a cross, when there is no target to score against', async () => {
    // Unscoreable is not failed. A blank profile must not render as three broken promises.
    await renderReview({ settings: { ...SETTINGS, heightInches: null as never, age: null as never } });

    expect(screen.getByText(/—\s+Protein/)).toBeTruthy();
    expect(screen.getByText(/—\s+Calories/)).toBeTruthy();
    expect(screen.getAllByText('No target set')).toHaveLength(2);
    expect(screen.queryByText(/✗\s+Protein/)).toBeNull();
  });

  it('shows the change from the week before, signed', async () => {
    await renderReview();

    expect(screen.getByText('weight -2 lb')).toBeTruthy();
  });

  it('shows a gain with a plus', async () => {
    await renderReview({ reviewed: week((d) => reviewedDay(d, { weight: 227.5 })) });

    expect(screen.getByText('weight +1.5 lb')).toBeTruthy();
  });

  it('shows the waist change to two decimals, since a tape moves in quarter inches', async () => {
    await renderReview({
      reviewed: week((d) => reviewedDay(d, { waistInches: 33.75 })),
      prior: week((d) => priorDay(d, { waistInches: 34 })),
    });

    expect(screen.getByText('weight -2 lb · waist -0.25 in')).toBeTruthy();
  });

  it('shows dashes for an average it has nothing to average', async () => {
    await renderReview();

    // Sleep, quality and energy were never logged: blank, not 0.0.
    expect(screen.queryByText('0.0h')).toBeNull();
    expect(screen.queryByText('0.0/5')).toBeNull();
  });

  it('says how many days were marked "life happened", and that they count anyway', async () => {
    await renderReview({ reviewed: week((d) => reviewedDay(d, { lifeHappened: d < 2 })) });

    expect(screen.getByText(/2 days marked/)).toBeTruthy();
    expect(screen.getByText(/this is context only/)).toBeTruthy();
  });

  it('says "1 day" for a single day', async () => {
    await renderReview({ reviewed: week((d) => reviewedDay(d, { lifeHappened: d === 3 })) });

    expect(screen.getByText(/1 day marked/)).toBeTruthy();
  });

  it('says nothing about "life happened" when no day was marked', async () => {
    await renderReview();

    expect(screen.queryByText(/marked/)).toBeNull();
  });
});

it('says the review could not be loaded, rather than showing an empty screen', async () => {
  mocked.getSettings.mockRejectedValue(new Error('locked'));
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await render(<ReviewScreen />);

  expect(await screen.findByText(/Couldn.t load/)).toBeTruthy();
});

it('reads each grid stat as one thing, and a dash as unknown (audit 2027-01-01 #12)', async () => {
  // A week with protein logged and no weigh-in.
  mocked.listDailyEntriesInRange.mockResolvedValue(Array.from({ length: 14 }, (_, i) => entry({ date: ago(13 - i), protein: 200 })));
  mocked.getFirstEntryDate.mockResolvedValue(ago(13));
  await render(<ReviewScreen />);

  expect(await screen.findByLabelText('Avg weight unknown')).toBeTruthy();
  expect(screen.getByLabelText('Avg weight unknown').props.accessible).toBe(true);
});
