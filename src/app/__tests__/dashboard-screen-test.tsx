import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { addDays, startOfWeek, subDays } from 'date-fns';
import { StyleSheet } from 'react-native';

import DashboardScreen from '@/app/(tabs)/index';
import * as screenLayout from '@/components/screen';
import * as queries from '@/db/queries';
import type { DailyEntry } from '@/db/schema';
import type { StrengthSet } from '@/lib/strength';
import { toDateKey } from '@/lib/calculations';
import { formatDay } from '@/lib/dates';
import * as trainingSchedule from '@/lib/schedule';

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
  listDailyEntries: jest.fn(),
  listDailyEntriesInRange: jest.fn(),
  getFirstEntryDate: jest.fn(),
  getSettings: jest.fn(),
  listAllLiftDates: jest.fn(),
  listLiftDatesInRange: jest.fn(),
  listLiftSets: jest.fn(),
  getLastWeighInDate: jest.fn(),
}));

jest.mock('@/lib/reminder-source', () => ({ ensureReminderPermission: jest.fn(), isReminderPermissionUnasked: jest.fn(async () => true) }));
jest.mock('@/lib/reminder-schedule', () => ({ rescheduleReminders: jest.fn() }));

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
  mocked.listDailyEntries.mockResolvedValue([]);
  mocked.listDailyEntriesInRange.mockResolvedValue([]);
  mocked.getFirstEntryDate.mockResolvedValue(null);
  mocked.listLiftDatesInRange.mockResolvedValue([]);
  mocked.listLiftSets.mockResolvedValue([]);
  mocked.listAllLiftDates.mockResolvedValue([]);
  mocked.getLastWeighInDate.mockResolvedValue(null);
});

async function renderDashboard() {
  const view = await render(<DashboardScreen />);
  await waitFor(() => expect(mocked.getSettings).toHaveBeenCalled());
  return view;
}

describe('a long run before deadlifts', () => {
  it('states both facts on a Posterior day', async () => {
    // Which weekday today is depends on when the suite runs; the schedule rule is tested in long-run-test.
    const spy = jest.spyOn(trainingSchedule, 'programForDate').mockReturnValue('Posterior');
    mocked.listDailyEntriesInRange.mockResolvedValue([
      ...[20, 14, 8].map((n) => entry({ date: ago(n), runDistanceMi: 3 })),
      entry({ date: ago(1), runDistanceMi: 5.2 }),
    ]);
    await renderDashboard();

    expect(await screen.findByText('Long run yesterday, Posterior today')).toBeTruthy();
    expect(screen.getByText('You ran 5.2 mi yesterday. Your runs in the 28 days before averaged 3.0 mi.')).toBeTruthy();
    spy.mockRestore();
  });
});

describe('a hard run before deadlifts', () => {
  const posterior = () => jest.spyOn(trainingSchedule, 'programForDate').mockReturnValue('Posterior');

  it('cautions on the mark alone', async () => {
    const spy = posterior();
    mocked.listDailyEntriesInRange.mockResolvedValue([entry({ date: ago(1), runEffort: 'Hard' })]);
    await renderDashboard();

    expect(await screen.findByText('Hard run yesterday, Posterior today')).toBeTruthy();
    expect(screen.getByText('You marked yesterday\'s run as hard.')).toBeTruthy();
    spy.mockRestore();
  });

  it('shows one card for a run both long and hard', async () => {
    const spy = posterior();
    mocked.listDailyEntriesInRange.mockResolvedValue([
      ...[20, 14, 8].map((n) => entry({ date: ago(n), runDistanceMi: 3 })),
      entry({ date: ago(1), runDistanceMi: 5.2, runEffort: 'Hard' }),
    ]);
    await renderDashboard();

    expect(await screen.findByText('Long run yesterday, Posterior today')).toBeTruthy();
    expect(screen.getByText('You ran 5.2 mi yesterday. Your runs in the 28 days before averaged 3.0 mi. You marked it hard.')).toBeTruthy();
    expect(screen.queryByText('Hard run yesterday, Posterior today')).toBeNull();
    spy.mockRestore();
  });
});

describe('the dashboard', () => {
  it('says what to do instead of showing an average it cannot compute', async () => {
    // A fresh install has no seven days to average. Showing "0.0 lb" would be the app's
    // first act being to state something false.
    await renderDashboard();

    expect(await screen.findByText(/Log your weight for 7 days/)).toBeTruthy();
    expect(screen.queryByText('7-day average')).toBeTruthy();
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

  it('shows where you started, what is left and the goal', async () => {
    mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(14, 220));
    mocked.getFirstEntryDate.mockResolvedValue(ago(13));
    await renderDashboard();

    expect(await screen.findByText('25.0 lb to go')).toBeTruthy();
    expect(screen.getByText('Start 230.0')).toBeTruthy();
    expect(screen.getByText('Goal 195.0')).toBeTruthy();
    // What has gone is spoken with the bar, so VoiceOver is not left with three fragments.
    expect(screen.getByLabelText('10.0 pounds lost, 25.0 to go, next milestone 215 pounds, 5.0 away, 2 of 7 steps done')).toBeTruthy();
  });

  it('names the next 5 lb step on the way to the goal', async () => {
    mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(7, 223.4));
    mocked.getFirstEntryDate.mockResolvedValue(ago(6));
    await renderDashboard();

    expect(await screen.findByText('Next: 220 lb, 3.4 to go')).toBeTruthy();
  });

  it.each([
    [220, '2 of 7 steps done'],
    // Past the last multiple of 5 and at the goal there is no next step, but the count stays.
    [198, '6 of 7 steps done'],
    [192, '7 of 7 steps done'],
  ])('counts the steps done from an average of %s', async (weight, done) => {
    mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(7, weight));
    mocked.getFirstEntryDate.mockResolvedValue(ago(6));
    await renderDashboard();

    expect(await screen.findByText(done)).toBeTruthy();
  });

  it('says step when there is only one', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, startWeight: 230, goalWeight: 228 });
    mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(7, 229));
    mocked.getFirstEntryDate.mockResolvedValue(ago(6));
    await renderDashboard();

    expect(await screen.findByText('0 of 1 step done')).toBeTruthy();
  });

  it('rounds what is left to the milestone, not down', async () => {
    // A mean of 223.457..., which is 3.5 over 220 to the nearest tenth and 3.4 if cut short.
    mocked.listDailyEntriesInRange.mockResolvedValue(
      [223.5, 223.5, 223.5, 223.5, 223.4, 223.4, 223.4].map((weight, i) => entry({ date: ago(6 - i), weight }))
    );
    mocked.getFirstEntryDate.mockResolvedValue(ago(6));
    await renderDashboard();

    expect(await screen.findByText('Next: 220 lb, 3.5 to go')).toBeTruthy();
  });

  it('marks the goal rather than showing a negative number of pounds to go', async () => {
    // The single biggest moment in the plan, and it used to be rendered as "-3.0" under a
    // tile labelled "To go".
    mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(7, 192));
    mocked.getFirstEntryDate.mockResolvedValue(ago(6));
    await renderDashboard();

    expect(await screen.findByText('3.0 lb past goal')).toBeTruthy();
    expect(screen.queryByText(/to go/)).toBeNull();
    expect(screen.getByText('You hit your goal weight')).toBeTruthy();
  });

  it.each([
    [155.4, '14.6 lb to go', '5.4 pounds gained, 14.6 to go, next milestone 160 pounds, 4.6 away, 1 of 4 steps done'],
    [148, '22.0 lb to go', '2.0 pounds lost, 22.0 to go, next milestone 150 pounds, 2.0 away, 0 of 4 steps done'],
    [150, '20.0 lb to go', '0.0 pounds lost, 20.0 to go, next milestone 155 pounds, 5.0 away, 0 of 4 steps done'],
  ])('counts up to a goal above the starting weight from %s', async (weight, toGo, spoken) => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, startWeight: 150, goalWeight: 170 });
    mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(7, weight));
    mocked.getFirstEntryDate.mockResolvedValue(ago(6));
    await renderDashboard();

    expect(await screen.findByText(toGo)).toBeTruthy();
    expect(screen.getByLabelText(spoken)).toBeTruthy();
    expect(screen.queryByText('You hit your goal weight')).toBeNull();
  });

  it('still counts weight put on against a cut as a negative loss', async () => {
    mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(7, 232));
    mocked.getFirstEntryDate.mockResolvedValue(ago(6));
    await renderDashboard();

    expect(await screen.findByLabelText('-2.0 pounds lost, 37.0 to go, next milestone 230 pounds, 2.0 away, 0 of 7 steps done')).toBeTruthy();
  });

  it('marks a goal above the starting weight once the average climbs past it', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, startWeight: 150, goalWeight: 170 });
    mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(7, 172));
    mocked.getFirstEntryDate.mockResolvedValue(ago(6));
    await renderDashboard();

    expect(await screen.findByText('2.0 lb past goal')).toBeTruthy();
    // The card speaks of the deficit having done its job, which a gain had no part in.
    expect(screen.queryByText('You hit your goal weight')).toBeNull();
  });

  it('counts the days logged, and never counts a streak', async () => {
    // A count prices a day away at one day. A streak prices it at everything before it,
    // which is the mechanism that turns a skipped day into a skipped fortnight.
    mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(30, 225).filter((_, i) => i % 5 !== 0));
    mocked.getFirstEntryDate.mockResolvedValue(ago(29));
    await renderDashboard();

    expect(await screen.findByText('24 of 30 days')).toBeTruthy();
    expect(screen.getByLabelText(/costs one day and nothing else/)).toBeTruthy();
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
    expect(screen.queryByText('Logged')).toBeNull();
  });

  it('says the training plan back to you', async () => {
    // An implementation intention is only worth storing if it is visible somewhere you
    // actually look, and this is the screen you open.
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, trainingTime: '06:30', trainingPlace: 'the garage' });
    await renderDashboard();

    expect(await screen.findByRole('header', { name: 'Your plan' })).toBeTruthy();
    expect(screen.getByText(/the garage/)).toBeTruthy();
  });

  it('has nothing to say about a plan you have not made', async () => {
    await renderDashboard();
    expect(screen.queryByText('Your plan')).toBeNull();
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
    // The Log tab stays mounted, and an Edit from History leaves it on that day. the card has
    // to say which day it means, or it lands on the last one.
    await renderDashboard();
    await fireEvent.press(screen.getByText('Weigh in'));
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
    expect(screen.queryByText(/Week of/)).toBeNull();
  });

  it('sums up a finished week in one card that opens the review', async () => {
    mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(21, 224));
    mocked.getFirstEntryDate.mockResolvedValue(ago(20));
    await renderDashboard();

    await fireEvent.press(await screen.findByText(/Week of/));

    expect(mockPush).toHaveBeenCalledWith('/review');
    expect(screen.getByLabelText('Training, 0 of 3, missed')).toBeTruthy();
  });
});

describe('coming back after a break', () => {
  const stale = () => {
    const days = Array.from({ length: 10 }, (_, i) => entry({ date: ago(18 - i), weight: 220 }));
    mocked.listDailyEntriesInRange.mockImplementation(async (_db, from, to) => days.filter((e) => e.date >= from && e.date <= to));
    mocked.getFirstEntryDate.mockResolvedValue(ago(18));
    mocked.getLastWeighInDate.mockResolvedValue(ago(9));
  };

  it('shows the last average and when it was, not the first-week copy', async () => {
    stale();
    await renderDashboard();

    expect(await screen.findByText('Last 7-day average')).toBeTruthy();
    expect(screen.getByText('220.0')).toBeTruthy();
    expect(screen.getByText(formatDay(ago(9)))).toBeTruthy();
    expect(screen.getByText('One weigh-in restarts your trend')).toBeTruthy();
    // An old average is shown dated, but is not distance left to a milestone.
    expect(screen.queryByText(/^Next:/)).toBeNull();
    expect(screen.queryByText(/steps? done/)).toBeNull();
    expect(screen.queryByText(/Log your weight for 7 days/)).toBeNull();
  });

  it('does not celebrate a goal on a stale average', async () => {
    stale();
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, goalWeight: 225 });
    await renderDashboard();

    await screen.findByText('Last 7-day average');
    expect(screen.queryByText('You hit your goal weight')).toBeNull();
  });
});

/** Styles of every host node, so a test can read a bar width or a ring's dash. */
function nodes(view: { toJSON: () => unknown }) {
  const all: { type: string; props: Record<string, any> }[] = [];
  const walk = (n: any) => {
    if (!n || typeof n === 'string') return;
    if (Array.isArray(n)) return n.forEach(walk);
    all.push(n);
    n.children?.forEach(walk);
  };
  walk(view.toJSON());
  return all;
}
const fills = (view: { toJSON: () => unknown }) =>
  nodes(view)
    .map((n) => StyleSheet.flatten(n.props.style)?.width)
    .filter((w) => typeof w === 'string' && w.endsWith('%'));

describe('the numbers on Today', () => {
  const steady = (days: number, weight: number) => {
    mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(days, weight));
    mocked.getFirstEntryDate.mockResolvedValue(ago(days - 1));
  };

  it('does not greet someone who weighed in this week as a returning user, even with a stale last-weigh-in', async () => {
    steady(14, 220);
    mocked.getLastWeighInDate.mockResolvedValue(ago(0));
    await renderDashboard();

    expect(await screen.findByText('7-day average')).toBeTruthy();
    expect(screen.queryByText('Good to see you')).toBeNull();
    expect(screen.queryByText('Last 7-day average')).toBeNull();
  });

  it.each([
    ['↓ 2.0 last week', 226, 224],
    ['↑ 2.0 last week', 224, 226],
  ])('shows the change over the finished week as %s', async (badge, before, after) => {
    const days = [0, 1, 2, 3, 4, 5, 6];
    mocked.listDailyEntriesInRange.mockResolvedValue([
      ...days.map((d) => entry({ date: weekDay(2, d), weight: before })),
      ...days.map((d) => entry({ date: weekDay(1, d), weight: after })),
      // The badge sits beside a current average, and on a Sunday or Monday last week may be all there is.
      entry({ date: ago(0), weight: after }),
    ]);
    mocked.getFirstEntryDate.mockResolvedValue(weekDay(2, 0));
    await renderDashboard();

    expect(await screen.findByText(badge)).toBeTruthy();
  });

  it('fills the goal bar by the distance covered', async () => {
    steady(14, 216); // 14 of the 35 lb from 230 to 195
    const view = await renderDashboard();
    await screen.findByText('21.0 lb to go');

    expect(fills(view)).toContain('40%');
  });

  it('fills the ring by what was done, and says which rules were met', async () => {
    const days = [0, 1, 2, 3, 4, 5, 6];
    mocked.listDailyEntriesInRange.mockResolvedValue(
      days.map((d) => entry({ date: weekDay(1, d), weight: 224, protein: d < 5 ? 999 : 0, calories: d < 4 ? 1000 : 9000 }))
    );
    mocked.getFirstEntryDate.mockResolvedValue(weekDay(1, 0));
    const view = await renderDashboard();

    expect(await screen.findByLabelText('Protein, 5 of 7, met')).toBeTruthy();
    expect(screen.getByLabelText('Calories, 4 of 7, missed')).toBeTruthy();
    // Visible without colour: a tick on what was met, none on what was not.
    expect(screen.getByText('✓ Protein')).toBeTruthy();
    expect(screen.getByText('Calories')).toBeTruthy();
    // Amber for met, though the ring is not full.
    const strokes = nodes(view).filter((n) => n.props.strokeDasharray).map((n) => JSON.stringify(n.props.stroke));
    expect(strokes[0]).not.toBe(strokes[1]);
    const dashes = nodes(view).map((n) => String(n.props.strokeDasharray ?? '')).filter(Boolean);
    const around = 2 * Math.PI * 26;
    expect(dashes.map((d) => Number(d.split(/[ ,]+/)[0]) / around).map((x) => x.toFixed(2))).toEqual(['0.71', '0.57']);
  });

  it('gives the goal the last average after a break, and draws the line up to that day', async () => {
    const days = Array.from({ length: 30 }, (_, i) => entry({ date: ago(45 - i), weight: i < 23 ? 230 : i === 29 ? 222 : 215 }));
    mocked.listDailyEntriesInRange.mockImplementation(async (_db, from, to) => days.filter((e) => e.date >= from && e.date <= to));
    mocked.getFirstEntryDate.mockResolvedValue(ago(45));
    mocked.getLastWeighInDate.mockResolvedValue(ago(16));
    const view = await renderDashboard();

    expect(await screen.findByText('21.0 lb to go')).toBeTruthy();
    expect(fills(view)).toContain('40%');
    // The spoken label names the window the line really covers.
    expect(screen.getByLabelText(new RegExp(`30 days to ${formatDay(ago(16))}`))).toBeTruthy();
    // No range: the axis bounds are padded and are not weights you had.
    expect(screen.queryByLabelText(/between/)?.props.accessibilityLabel ?? '').not.toMatch(/Seven day/);
  });
});

describe('when the first load fails', () => {
  it('claims nothing about what has been logged', async () => {
    mocked.getSettings.mockRejectedValue(new Error('locked'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderDashboard();

    await screen.findByText(/Couldn.t load/);
    expect(screen.queryByText('Not logged yet today')).toBeNull();
    expect(screen.queryByText(/Log your weight for 7 days/)).toBeNull();
    expect(screen.queryByText('Weigh in')).toBeNull();
  });
});

describe('the weigh-in card', () => {
  it('asks for a weigh-in until today has one', async () => {
    await renderDashboard();
    expect(await screen.findByText('Not logged yet today')).toBeTruthy();
  });

  it('says what today weighed once it is in', async () => {
    mocked.listDailyEntriesInRange.mockResolvedValue([entry({ date: ago(0), weight: 219.4 })]);
    mocked.getFirstEntryDate.mockResolvedValue(ago(0));
    await renderDashboard();

    expect(await screen.findByText('219.4 lb today')).toBeTruthy();
    expect(screen.getByText('Edit')).toBeTruthy();
    expect(screen.queryByText('Not logged yet today')).toBeNull();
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

it('lifts the water field above the keyboard (audit 2027-01-01 #11)', async () => {
  const drawn = jest.spyOn(screenLayout, 'Screen');
  await renderDashboard();

  expect(drawn.mock.calls.at(-1)![0].avoidKeyboard).toBe(true);
  drawn.mockRestore();
});

describe('the last step reached', () => {
  it('is named with its date under the goal bar', async () => {
    const entries = weighedDays(14, 224);
    const atStart = Array.from({ length: 7 }, (_, i) => entry({ date: ago(20 - i), weight: 230 }));
    mocked.listDailyEntries.mockResolvedValue([...atStart, ...entries]);
    mocked.listDailyEntriesInRange.mockResolvedValue(entries);
    mocked.getFirstEntryDate.mockResolvedValue(ago(13));
    await renderDashboard();
    // Start 230: six days at 224 take the average to 225.
    expect(await screen.findByText(`Last reached: 225 lb on ${formatDay(ago(8), { year: ago(8).slice(0, 4) !== ago(0).slice(0, 4) })}`)).toBeTruthy();
    expect(screen.getByLabelText(new RegExp('last reached 225 pounds on'))).toBeTruthy();
  });

  it('is not claimed before one is', async () => {
    const entries = weighedDays(14, 229);
    mocked.listDailyEntries.mockResolvedValue(entries);
    mocked.listDailyEntriesInRange.mockResolvedValue(entries);
    mocked.getFirstEntryDate.mockResolvedValue(ago(13));
    await renderDashboard();
    await screen.findByText(/lb to go/);
    expect(screen.queryByText(/Last reached/)).toBeNull();
  });
});

it('gives a step reached in an earlier year its year', async () => {
  const old = (from: number, length: number, weight: number) => Array.from({ length }, (_, i) => entry({ date: ago(from - i), weight }));
  const entries = [...old(750, 7, 230), ...old(743, 14, 224), ...weighedDays(14, 224)];
  mocked.listDailyEntries.mockResolvedValue(entries);
  mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(14, 224));
  mocked.getFirstEntryDate.mockResolvedValue(ago(743));
  await renderDashboard();
  const on = formatDay(ago(738), { year: true });
  expect(await screen.findByText(`Last reached: 225 lb on ${on}`)).toBeTruthy();
  expect(screen.getByLabelText(new RegExp(`last reached 225 pounds on ${on}`))).toBeTruthy();
});

describe('the last lifting best', () => {
  it('is named with its date, and said aloud with the goal', async () => {
    mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(14, 224));
    mocked.getFirstEntryDate.mockResolvedValue(ago(13));
    mocked.listLiftSets.mockResolvedValue([
      liftSet({ date: ago(16), weight: 190, reps: '1' }),
      liftSet({ date: ago(9), weight: 200, reps: '1' }),
      liftSet({ date: ago(2), weight: 215, reps: '1' }),
    ]);
    await renderDashboard();
    const name = liftSet({ date: ago(2) }).exerciseName;
    expect(await screen.findByText(`Best: ${name}, 215 lb est. max on ${formatDay(ago(2), { year: ago(2).slice(0, 4) !== ago(0).slice(0, 4) })}`)).toBeTruthy();
    expect(screen.getByLabelText(new RegExp(`latest best ${name} 215 pounds`))).toBeTruthy();
  });

  it('is not claimed from a single session', async () => {
    lifted([ago(2)]);
    await renderDashboard();
    await screen.findByText('Today');
    expect(screen.queryByText(/est\. max on/)).toBeNull();
  });
});

it('gives a best from an earlier year its year', async () => {
  mocked.listDailyEntriesInRange.mockResolvedValue(weighedDays(14, 224));
  mocked.getFirstEntryDate.mockResolvedValue(ago(13));
  mocked.listLiftSets.mockResolvedValue([
    liftSet({ date: ago(800), weight: 200, reps: '1' }),
    liftSet({ date: ago(730), weight: 215, reps: '1' }),
  ]);
  await renderDashboard();
  expect(await screen.findByText(new RegExp(formatDay(ago(730), { year: true })))).toBeTruthy();
});

describe('the reminder prompt', () => {
  const OFF = 'Reminders are off on this phone';

  it.each([
    [{ dailyReminderMin: 480 }],
    [{ dailyReminderMin: 0 }],
    [{ weeklyReminderMin: 480 }],
    [{ weeklyReminderMin: 0 }],
    [{ waterReminders: true, waterGoalOz: 100, healthSyncEnabled: true }],
  ])('shows for %p', async (over) => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, ...over });
    await renderDashboard();
    expect(await screen.findByText(OFF)).toBeTruthy();
  });

  it.each([
    [{}],
    [{ waterReminders: true, waterGoalOz: 100 }],
    [{ waterGoalOz: 100, healthSyncEnabled: true }],
    [{ waterReminders: true, healthSyncEnabled: true }],
  ])('stays away for %p', async (over) => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, ...over });
    await renderDashboard();
    expect(screen.queryByText(OFF)).toBeNull();
  });
});
