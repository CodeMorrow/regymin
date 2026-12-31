import { act, render, screen, waitFor } from '@testing-library/react-native';
import { addDays, parseISO } from 'date-fns';

import ReviewScreen from '@/app/review';
import { createTestDb } from '@/db/__tests__/test-db';
import { getSettings, updateSettings, upsertDailyEntry, upsertLiftEntry } from '@/db/queries';
import { migrateDbIfNeeded, type DailyEntry, type DayType, type Settings } from '@/db/schema';
import { toDateKey } from '@/lib/dates';

/**
 * The weekly review over a real, migrated database.
 *
 * review-screen-test mocks `@/db/queries`, so which rows the review reads and which saved settings
 * it scores them against were not observed from the screen.
 */

let mockDb: ReturnType<typeof createTestDb>;
/** One per mounted focus effect: running them all is leaving the screen and coming back. */
const mockVisits = new Set<(next: (visit: number) => number) => void>();

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('expo-router', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    Stack: { Screen: ({ options }: { options: { title: string } }) => <Text>{options.title}</Text> },
    useFocusEffect: (callback: () => void | (() => void)) => {
      const { useEffect, useState } = jest.requireActual<typeof import('react')>('react');
      const [visit, setVisit] = useState(0);
      useEffect(() => {
        mockVisits.add(setVisit);
        return () => void mockVisits.delete(setVisit);
      }, []);
      useEffect(callback, [callback, visit]);
    },
  };
});

// Friday 14 August 2026: the week under review is 3-9 August. Only Date is faked.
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

const save = async (over: Partial<Settings>) => updateSettings(mockDb, { ...(await getSettings(mockDb)), ...over });

beforeEach(async () => {
  mockDb = createTestDb();
  await migrateDbIfNeeded(mockDb);
  // At 224 lb these give 2420 cal and 202 g of protein.
  await save({ heightInches: 74, age: 37, deficitTarget: 500, trainingDays: [1, 3, 5], runDays: [] });
});

const THIRD = '2026-07-20';
const PRIOR = '2026-07-27';
const REVIEWED = '2026-08-03';
const day = (monday: string, offset: number) => toDateKey(addDays(parseISO(monday), offset));
const log = (date: string, over: Partial<DailyEntry> = {}) => upsertDailyEntry(mockDb, { date, weight: 224, ...over });
const logWeek = async (monday: string, build: (offset: number) => Partial<DailyEntry> = () => ({})) => {
  for (let i = 0; i < 7; i++) await log(day(monday, i), build(i));
};
const lift = (date: string, dayType: DayType, exerciseName = 'Goblet Squat') =>
  upsertLiftEntry(mockDb, {
    date,
    dayType,
    exerciseName,
    weight: 55,
    loadLabel: null,
    reps: '8',
    variation: null,
    assisted: false,
    rir: null,
  });
const open = async () => {
  await render(<ReviewScreen />);
  await screen.findByText('Suggestion');
};

it('reviews the last full Monday to Sunday, leaving out the week in progress', async () => {
  await logWeek(PRIOR, () => ({ weight: 226 }));
  await logWeek(REVIEWED);
  await log('2026-08-10', { weight: 300 });
  await log('2026-08-14', { weight: 300 });
  await open();

  expect(screen.getByText('Week of Aug 3')).toBeTruthy();
  expect(screen.getByText('224.0')).toBeTruthy();
  expect(screen.getByText('weight -2 lb')).toBeTruthy();
});

it('counts days trained against the saved training and run days', async () => {
  await save({ trainingDays: [1, 3], runDays: [2, 6] });
  // Only a lift on Monday, under two programs.
  await lift('2026-08-03', 'Full Body');
  await lift('2026-08-03', 'Posterior');
  await lift('2026-08-04', 'Mobility', 'Couch Stretch');
  await lift('2026-08-05', 'Core', 'Plank');
  await upsertDailyEntry(mockDb, { date: '2026-08-06', runDistanceMi: 3 });
  // A label that is not a training program.
  await upsertDailyEntry(mockDb, { date: '2026-08-07', workoutType: 'Rest/Walk' });
  // The week in progress.
  await lift('2026-08-10', 'Full Body');
  await open();

  expect(screen.getByText('2/4')).toBeTruthy();
  expect(screen.getByText('2 of 4 sessions')).toBeTruthy();
});

it('scores protein and calories against targets from the saved profile', async () => {
  // Five days exactly on target, one a gram and a calorie over the wrong side, one blank.
  await logWeek(REVIEWED, (i) =>
    i < 5 ? { protein: 202, calories: 2420 } : i === 5 ? { protein: 201, calories: 2421 } : {}
  );
  await open();

  expect(screen.getByText(/✓\s+Protein/)).toBeTruthy();
  expect(screen.getByText(/✓\s+Calories/)).toBeTruthy();
  expect(screen.getAllByText('5 of 7 days')).toHaveLength(2);
  expect(screen.getByText('71%')).toBeTruthy();
});

it('moves the calorie target with the saved deficit', async () => {
  await save({ deficitTarget: 700 });
  await logWeek(REVIEWED, () => ({ calories: 2420 }));
  await open();

  expect(screen.getByText(/✗\s+Calories/)).toBeTruthy();
});

it('shows a dash, not a cross, when the profile has no height', async () => {
  await save({ heightInches: null });
  await logWeek(REVIEWED, () => ({ protein: 202, calories: 2000 }));
  await open();

  expect(screen.getByText(/—\s+Protein/)).toBeTruthy();
  expect(screen.getByText(/—\s+Calories/)).toBeTruthy();
});

it('leaves blank values out of the averages, and compares with the week before', async () => {
  await log('2026-07-27', { weight: 226, waistInches: 34 });
  await log('2026-08-03', { weight: 224, waistInches: 33.75, sleepHours: 8, sleepQuality: 4, energyRating: 2 });
  await log('2026-08-04', { weight: null, sleepHours: 6 });
  await log('2026-08-05', { weight: 226 });
  await open();

  expect(screen.getByText('225.0')).toBeTruthy();
  expect(screen.getByText('33.8"')).toBeTruthy();
  expect(screen.getByText('7.0h')).toBeTruthy();
  expect(screen.getByText('4.0/5')).toBeTruthy();
  expect(screen.getByText('2.0/5')).toBeTruthy();
  expect(screen.getByText('weight -1 lb · waist -0.25 in')).toBeTruthy();
});

it('offers a cut after a flat fortnight with solid protein, from the saved deficit', async () => {
  // Not the default 500, so the screen has to have read it.
  await save({ deficitTarget: 400 });
  for (const monday of [THIRD, PRIOR, REVIEWED]) await logWeek(monday, () => ({ protein: 210 }));
  await open();

  expect(screen.getByText('Consider a small cut')).toBeTruthy();
  expect(screen.getByText('2520 → 2370-2420 cal/day (deficit 400 → 500-550 cal/day)')).toBeTruthy();
});

it('says there are not enough weigh-ins, rather than suggest from them', async () => {
  for (const monday of [THIRD, PRIOR, REVIEWED]) await log(monday, { protein: 210 });
  await open();

  expect(screen.getByText('Not enough weigh-ins')).toBeTruthy();
  expect(screen.queryByText(/cal\/day/)).toBeNull();
});

it('rereads entries, sessions and settings on coming back to the screen', async () => {
  await log('2026-08-03', { protein: 202 });
  await lift('2026-08-03', 'Full Body');
  await open();
  expect(screen.getByText('1/3')).toBeTruthy();

  await log('2026-08-04', { weight: 226 });
  await lift('2026-08-05', 'Full Body');
  await save({ trainingDays: [1, 3] });
  await act(async () => mockVisits.forEach((setVisit) => setVisit((visit) => visit + 1)));

  await waitFor(() => expect(screen.getByText('2/2')).toBeTruthy());
  expect(screen.getByText('225.0')).toBeTruthy();
});

it('states a week of running well above the four before it', async () => {
  for (const monday of [THIRD, PRIOR]) await log(monday, { runDistanceMi: 6 });
  await log(REVIEWED, { runDistanceMi: 9 });
  await open();

  expect(screen.getByText('Running 9.0 mi, up from a 6.0 mi average.')).toBeTruthy();
});

it("shows the week's total load over the four weeks before", async () => {
  for (const monday of ['2026-07-06', '2026-07-13']) await log(monday, { runDistanceMi: 2, runEffort: 'Easy' });
  await lift('2026-07-20', 'Full Body');
  await log(REVIEWED, { runDistanceMi: 3.5, runEffort: 'Hard', finisher: 'Ladder' });
  await log(day(REVIEWED, 1), { runDistanceMi: 2 });
  await open();

  expect(screen.getByLabelText('Lifts 0, 4-week average 0.3')).toBeTruthy();
  expect(screen.getByLabelText('Runs 2, 4-week average 0.5')).toBeTruthy();
  expect(screen.getByLabelText('Miles 5.5, 4-week average 1.0')).toBeTruthy();
  // One of this week's runs is unrated, so how many were hard is not known.
  expect(screen.getByLabelText('Hard runs unknown, 4-week average 0')).toBeTruthy();
  expect(screen.getByLabelText('Finishers 1, 4-week average 0')).toBeTruthy();
});

it('says how far next week can go and stay gradual', async () => {
  for (const monday of [PRIOR, REVIEWED]) await log(monday, { runDistanceMi: 6 });
  // The week in progress is not part of the average.
  await log('2026-08-10', { runDistanceMi: 30 });
  await open();

  expect(screen.getByText('Up to about 6.6 mi next week keeps the build gradual.')).toBeTruthy();
});

it('counts a week with nothing logged as zero for next week, as in the average', async () => {
  for (const monday of ['2026-07-13', THIRD]) await log(monday, { runDistanceMi: 6 });
  await open();

  expect(screen.getByText('Up to about 3.3 mi next week keeps the build gradual.')).toBeTruthy();
});

it('takes a lift before the first entry as the start of records', async () => {
  await lift('2026-07-13', 'Full Body');
  for (const monday of [PRIOR, REVIEWED]) await log(monday, { runDistanceMi: 6 });
  await open();

  expect(screen.getByText('Up to about 3.3 mi next week keeps the build gradual.')).toBeTruthy();
});
