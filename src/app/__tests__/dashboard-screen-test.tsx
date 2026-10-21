import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { addDays, startOfWeek, subDays } from 'date-fns';

import DashboardScreen from '@/app/(tabs)/index';
import * as queries from '@/db/queries';
import type { DailyEntry } from '@/db/schema';
import type { StrengthSet } from '@/lib/strength';
import { toDateKey } from '@/lib/calculations';

/**
 * The dashboard, rendered.
 *
 * Every number on this screen is derived, and each one has a unit test behind it. What those
 * tests cannot see is whether the right number reaches the right place on the screen -- and
 * this is the screen where being wrong is most expensive, because it is the one that changes
 * a decision. A deload card that never appears is a deload that never happens.
 *
 * Fixtures are built relative to the real today rather than to a fixed date, because the
 * screen reads the clock through `useToday` and a frozen fixture would drift out of every
 * window it is meant to sit inside.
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
  listDailyEntriesInRange: jest.fn(),
  getFirstEntryDate: jest.fn(),
  getSettings: jest.fn(),
  listAllLiftDates: jest.fn(),
  listLiftDatesInRange: jest.fn(),
  listLiftSets: jest.fn(),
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
  trainingTime: null,
  trainingPlace: null,
  healthSyncEnabled: false,
};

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

/** `days` days ending today, each weighed at `weight`. */
function weighedDays(days: number, weight: number): DailyEntry[] {
  return Array.from({ length: days }, (_, i) => entry({ date: ago(days - 1 - i), weight }));
}

/** Three lifting days a week for `weeks` weeks *behind* the current one -- which is the only
 *  place the deload cycle reads from. */
function hardWeeksBehind(weeks: number): string[] {
  const dates: string[] = [];
  for (let week = 1; week <= weeks; week++) {
    for (const day of [0, 2, 4]) dates.push(weekDay(week, day));
  }
  return dates;
}

/** What the two queries return for the same logged training: every set, and the distinct dates
 *  of the training sessions among them. The dashboard reads the sets for the strength trends and
 *  the dates for the deload cycle, the way the Lifting screen reads the dates. */
function lifted(dates: string[], set: Partial<StrengthSet> = {}) {
  mocked.listLiftSets.mockResolvedValue(dates.map((date) => liftSet({ date, weight: 185, reps: '8,8,8', ...set })));
  mocked.listAllLiftDates.mockResolvedValue([...new Set(dates)].sort());
}

beforeEach(() => {
  jest.clearAllMocks();
  mocked.getSettings.mockResolvedValue(SETTINGS);
  mocked.listDailyEntriesInRange.mockResolvedValue([]);
  mocked.getFirstEntryDate.mockResolvedValue(null);
  mocked.listLiftDatesInRange.mockResolvedValue([]);
  mocked.listLiftSets.mockResolvedValue([]);
  mocked.listAllLiftDates.mockResolvedValue([]);
});

async function renderDashboard() {
  const view = await render(<DashboardScreen />);
  await waitFor(() => expect(mocked.getSettings).toHaveBeenCalled());
  return view;
}

describe('the dashboard', () => {
  it('says what to do instead of showing an average it cannot compute', async () => {
    // A fresh install has no seven days to average. Showing "0.0 lb" would be the app's
    // first act being to state something false.
    await renderDashboard();

    expect(await screen.findByText(/Log your weight for 7 days/)).toBeTruthy();
    expect(screen.queryByText('7-DAY AVERAGE')).toBeTruthy();
  });

  it('leads with the seven-day average once there is one', async () => {
    // The average and not this morning's number: weight fluctuates daily and means nothing
    // at that resolution, which is the reason this screen exists at all.
    // A week walking down from 231 to 225: the average is 228.0, which is a number that
    // appears nowhere in the data it came from -- so finding it on screen proves the screen
    // is showing the average rather than a reading.
    mocked.listDailyEntriesInRange.mockResolvedValue(
      [231, 230, 229, 228.5, 227, 226, 224.5].map((weight, i) => entry({ date: ago(6 - i), weight }))
    );
    mocked.getFirstEntryDate.mockResolvedValue(ago(6));
    await renderDashboard();

    expect(await screen.findByText('228.0')).toBeTruthy();
  });

  it('shows what has gone and what is left', async () => {
    mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(7, 220));
    mocked.getFirstEntryDate.mockResolvedValue(ago(6));
    await renderDashboard();

    await waitFor(() => expect(screen.getByText('Lost')).toBeTruthy());
    // 230 -> 220 is 10 down, with 25 still to go.
    expect(screen.getByText('10.0')).toBeTruthy();
    expect(screen.getByText('To go')).toBeTruthy();
    expect(screen.getByText('25.0')).toBeTruthy();
  });

  it('marks the goal rather than showing a negative number of pounds to go', async () => {
    // The single biggest moment in the plan, and it used to be rendered as "-3.0" under a
    // tile labelled "To go".
    mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(7, 192));
    mocked.getFirstEntryDate.mockResolvedValue(ago(6));
    await renderDashboard();

    await waitFor(() => expect(screen.getByText('Past goal')).toBeTruthy());
    expect(screen.getByText('3.0')).toBeTruthy();
    expect(screen.queryByText('To go')).toBeNull();
    expect(screen.getByText('You hit your goal weight.')).toBeTruthy();
  });

  it('counts the days logged, and never counts a streak', async () => {
    // A count prices a day away at one day. A streak prices it at everything before it,
    // which is the mechanism that turns a skipped day into a skipped fortnight.
    mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(30, 225).filter((_, i) => i % 5 !== 0));
    mocked.getFirstEntryDate.mockResolvedValue(ago(29));
    await renderDashboard();

    expect(await screen.findByText('24 of 30 days')).toBeTruthy();
    expect(screen.getByText(/costs one day and nothing else/)).toBeTruthy();
  });

  it('shortens the window to how long the app has been in use', async () => {
    // "3 of 30" on a fresh install reports a 90% miss rate for the 27 days before the app
    // existed.
    mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(4, 229));
    mocked.getFirstEntryDate.mockResolvedValue(ago(3));
    await renderDashboard();

    expect(await screen.findByText('4 of 4 days')).toBeTruthy();
  });

  it('says nothing about consistency before there is any history', async () => {
    await renderDashboard();
    expect(screen.queryByText('LOGGING')).toBeNull();
  });

  it('says the training plan back to you', async () => {
    // An implementation intention is only worth storing if it is visible somewhere you
    // actually look, and this is the screen you open.
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, trainingTime: '06:30', trainingPlace: 'the garage' });
    await renderDashboard();

    expect(await screen.findByText(/Training: /)).toBeTruthy();
    expect(screen.getByText(/the garage/)).toBeTruthy();
  });

  it('has nothing to say about a plan you have not made', async () => {
    await renderDashboard();
    expect(screen.queryByText(/^Training: /)).toBeNull();
  });

  it('calls the deload week when four hard weeks are behind you', async () => {
    lifted(hardWeeksBehind(4));
    await renderDashboard();

    expect(await screen.findByText(/deload week/i)).toBeTruthy();
  });

  it('gives a week of notice, because Friday is decided on Monday', async () => {
    lifted(hardWeeksBehind(3));
    await renderDashboard();

    expect(await screen.findByText(/Next week is a deload/)).toBeTruthy();
  });

  it('says nothing about a deload three weeks out', async () => {
    lifted(hardWeeksBehind(1));
    await renderDashboard();

    await waitFor(() => expect(mocked.listLiftSets).toHaveBeenCalled());
    expect(screen.queryByText(/deload/i)).toBeNull();
  });

  it('does not read a deload week as strength lost', async () => {
    // The trap this screen fell into: a deload session is lighter because the app said so,
    // and read at face value it is about a 5% drop -- past the threshold that warns the
    // deficit has gone too far. The app would be warning about its own prescription.
    const hard = hardWeeksBehind(4).map((date) => liftSet({ date, weight: 185, reps: '8,8,8' }));
    const deloadWeek = [0, 2, 4].map((day) => liftSet({ date: weekDay(0, day), weight: 185, reps: '6' }));
    mocked.listLiftSets.mockResolvedValue([...hard, ...deloadWeek]);
    mocked.listAllLiftDates.mockResolvedValue([...new Set([...hard, ...deloadWeek].map((l) => l.date))].sort());
    await renderDashboard();

    await waitFor(() => expect(screen.getByText(/deload week/i)).toBeTruthy());
    expect(screen.queryByText(/drifting down|losing strength/i)).toBeNull();
  });

  it('opens the log on today, not on whichever day the tab was last left on', async () => {
    // The Log tab stays mounted, and an Edit from History leaves it on that day. "Log today" has
    // to say which day it means, or it lands on the last one.
    await renderDashboard();
    await fireEvent.press(screen.getByLabelText('Log today'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/log', params: { date: toDateKey(new Date()) } });
  });

  describe('where the deload cycle reads its training days from', () => {
    // Mobility and core sessions are logged on the Lifting screen like any other, and the query for
    // training days leaves them out. The dashboard once derived the deload from the dates of every
    // logged set instead, so it could say "deload week" over weeks of stretching while the Lifting
    // tab, reading the filtered query, said it was an ordinary week and gave full sets.
    it('takes the training days from the query that leaves out mobility and core', async () => {
      await renderDashboard();

      await waitFor(() => expect(mocked.listAllLiftDates).toHaveBeenCalledTimes(1));
    });

    it('does not call a deload week over sets the training-days query does not count', async () => {
      // Four weeks of sets on the dashboard's list, none of them training days.
      mocked.listLiftSets.mockResolvedValue(
        hardWeeksBehind(4).map((date) => liftSet({ date, weight: null, reps: '10', exerciseName: 'Cat-Cow' }))
      );
      mocked.listAllLiftDates.mockResolvedValue([]);
      await renderDashboard();

      await waitFor(() => expect(mocked.listLiftSets).toHaveBeenCalled());
      await waitFor(() => expect(mocked.listAllLiftDates).toHaveBeenCalled());
      expect(screen.queryByText(/deload/i)).toBeNull();
    });

    it('calls the deload week from the training days, whatever the sets list says', async () => {
      mocked.listLiftSets.mockResolvedValue([]);
      mocked.listAllLiftDates.mockResolvedValue(hardWeeksBehind(4));
      await renderDashboard();

      expect(await screen.findByText(/deload week/i)).toBeTruthy();
    });

    it('leaves a deload week in the strength trend only when the training days say it was one', async () => {
      // The same lighter sessions as the test above, but the training-days query is empty, so
      // nothing marks the last week as a deload: it is read at face value, and strength has fallen.
      const hard = hardWeeksBehind(4).map((date) => liftSet({ date, weight: 185, reps: '8,8,8' }));
      const light = [0, 2, 4].map((day) => liftSet({ date: weekDay(0, day), weight: 185, reps: '6' }));
      mocked.listLiftSets.mockResolvedValue([...hard, ...light]);
      mocked.listAllLiftDates.mockResolvedValue([]);
      await renderDashboard();

      await waitFor(() => expect(mocked.listAllLiftDates).toHaveBeenCalled());
      await waitFor(() => expect(screen.getByText(/drifting down|losing strength/i)).toBeTruthy());
    });
  });

  it('waits for a finished week before reviewing one', async () => {
    // Nothing to say on a fresh install, and saying it anyway would fill the screen with
    // dashes on day one.
    await renderDashboard();
    expect(screen.queryByText(/WEEKLY REVIEW/)).toBeNull();
  });

  it('reviews the week once one has finished', async () => {
    mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(21, 224));
    mocked.getFirstEntryDate.mockResolvedValue(ago(20));
    await renderDashboard();

    expect(await screen.findByText(/WEEKLY REVIEW/)).toBeTruthy();
    expect(screen.getByText('THE THREE NON-NEGOTIABLES')).toBeTruthy();
    // Honest denominators: a week with two of three sessions says two of three, and a week
    // with none says none rather than being left out.
    expect(screen.getByText('Workouts')).toBeTruthy();
    expect(screen.getByText('0/3')).toBeTruthy();
  });

  it('never changes the plan on its own', async () => {
    // Five weeks flat with protein hit every day: two complete weeks of change is the
    // minimum a suggestion is entitled to speak from, and solid adherence is what makes a
    // flat fortnight a stall rather than a week of not following the plan.
    mocked.listDailyEntriesInRange.mockResolvedValue(
      weighedDays(35, 224).map((e) => ({ ...e, protein: 260, calories: 2200 }))
    );
    mocked.getFirstEntryDate.mockResolvedValue(ago(34));
    await renderDashboard();

    await waitFor(() => expect(screen.getByText('SUGGESTION')).toBeTruthy());
    expect(screen.getByText(/Nothing changes on its own/)).toBeTruthy();
  });
});

/** A logged set, with only the fields the strength and deload readings look at. */
function liftSet(over: Partial<StrengthSet> & { date: string }): StrengthSet {
  return {
    exerciseName: 'Barbell Deadlift',
    weight: null,
    loadLabel: null,
    reps: null,
    assisted: false,
    rir: null,
    ...over,
  };
}

describe('when the dashboard cannot be loaded', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  const FAILED = /Couldn.t load your numbers/;

  it('says so, instead of presenting an empty dashboard as the real one', async () => {
    mocked.listLiftSets.mockRejectedValue(new Error('database is locked'));
    await renderDashboard();

    expect(await screen.findByText(FAILED)).toBeTruthy();
  });

  it('shows your numbers after Try again, once the read works', async () => {
    mocked.listLiftSets.mockRejectedValueOnce(new Error('database is locked'));
    await renderDashboard();

    await fireEvent.press(await screen.findByLabelText('Try again'));

    await waitFor(() => expect(screen.queryByText(FAILED)).toBeNull());
    expect(mocked.listLiftSets).toHaveBeenCalledTimes(2);
  });

  it('says nothing when every read worked', async () => {
    await renderDashboard();

    expect(screen.queryByText(FAILED)).toBeNull();
  });
});

describe('the weekly review, as numbers', () => {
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
    mocked.listDailyEntriesInRange.mockResolvedValue([...prior, ...reviewed]);
    mocked.getFirstEntryDate.mockResolvedValue(weekDay(2, 0));
    mocked.listLiftDatesInRange.mockResolvedValue(lifts);
    await renderDashboard();
    await screen.findByText(/WEEKLY REVIEW/);
  }

  it('says two of three when two of three sessions were done, not "complete"', async () => {
    // The honest denominator: it is what you planned, not what you did.
    await renderReview({ lifts: [weekDay(1, 0), weekDay(1, 2)] });

    expect(screen.getByText('2/3')).toBeTruthy();
    expect(screen.getByText(/✗\s+Training/)).toBeTruthy();
    expect(screen.getByText('2 of 3 sessions')).toBeTruthy();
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
    expect(screen.getByText(/context, not an excuse/)).toBeTruthy();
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
