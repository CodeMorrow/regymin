import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { addDays, parseISO } from 'date-fns';

import DashboardScreen from '@/app/(tabs)/index';
import { createTestDb } from '@/db/__tests__/test-db';
import { getSettings, updateSettings, upsertDailyEntry, upsertLiftEntry } from '@/db/queries';
import { migrateDbIfNeeded, type DailyEntry, type DayType, type Settings } from '@/db/schema';
import { toDateKey } from '@/lib/dates';

/**
 * Today over a real, migrated database.
 *
 * dashboard-screen-test mocks `@/db/queries`, so which rows the screen reads, how far back, and
 * which saved settings it shows them against were not observed from the screen.
 */

let mockDb: ReturnType<typeof createTestDb>;
/** One per mounted focus effect: running them all is leaving the screen and coming back. */
const mockVisits = new Set<(next: (visit: number) => number) => void>();

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn() }),
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect, useState } = jest.requireActual<typeof import('react')>('react');
    const [visit, setVisit] = useState(0);
    useEffect(() => {
      mockVisits.add(setVisit);
      return () => void mockVisits.delete(setVisit);
    }, []);
    useEffect(callback, [callback, visit]);
  },
}));

// Friday 14 August 2026. Only Date is faked.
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
  await save({ startWeight: 240, goalWeight: 200, heightInches: 74, age: 37, deficitTarget: 500, trainingDays: [1, 3, 5], runDays: [] });
});

const day = (from: string, offset: number) => toDateKey(addDays(parseISO(from), offset));
const log = (date: string, over: Partial<DailyEntry> = {}) => upsertDailyEntry(mockDb, { date, weight: 224, ...over });
const logDays = async (from: string, count: number, over: Partial<DailyEntry> = {}) => {
  for (let i = 0; i < count; i++) await log(day(from, i), over);
};
const lift = (date: string, dayType: DayType = 'Full Body', weight = 100, exerciseName = 'Goblet Squat') =>
  upsertLiftEntry(mockDb, {
    date,
    dayType,
    exerciseName,
    weight,
    loadLabel: null,
    reps: '8',
    variation: null,
    assisted: false,
    rir: null,
  });
/** A Monday and a Wednesday in each of `weeks` weeks: what makes a week a hard one. */
const hardWeeks = async (monday: string, weeks: number, dayType: DayType = 'Full Body') => {
  for (let week = 0; week < weeks; week++) {
    await lift(day(monday, week * 7), dayType);
    await lift(day(monday, week * 7 + 2), dayType);
  }
};
const open = async () => {
  await render(<DashboardScreen />);
  await screen.findByText(/^(Weigh|One weigh-in)/);
};
const comeBack = () => act(async () => mockVisits.forEach((setVisit) => setVisit((visit) => visit + 1)));

it('averages the last seven days and measures them against the saved start and goal', async () => {
  await logDays('2026-08-08', 7);
  await log('2026-08-07', { weight: 300 });
  await log('2026-08-15', { weight: 300 });
  await open();

  expect(screen.getByText('224.0')).toBeTruthy();
  expect(screen.getByText('Start 240.0')).toBeTruthy();
  expect(screen.getByText('Goal 200.0')).toBeTruthy();
  expect(screen.getByLabelText('16.0 pounds lost, 24.0 to go, next milestone 220 pounds, 4.0 away, 3 of 8 steps done, last reached 225 pounds on Aug 14')).toBeTruthy();
  expect(screen.getByText('224.0 lb today')).toBeTruthy();
});

it('reaches back past the fetch window for the last average there was', async () => {
  // The average is over 3 to 9 May: four days at 240 and three at 230.
  await logDays('2026-05-01', 6, { weight: 240 });
  await logDays('2026-05-07', 3, { weight: 230 });
  await open();

  expect(screen.getByText('Last 7-day average')).toBeTruthy();
  expect(screen.getByText('235.7')).toBeTruthy();
  expect(screen.getByText('May 9')).toBeTruthy();
  expect(screen.getByText('One weigh-in restarts your trend')).toBeTruthy();
});

it('counts days with a weight or calories in them, from the first one saved', async () => {
  await log('2026-08-05');
  await log('2026-08-10', { weight: null, calories: 2000 });
  await log('2026-08-12', { weight: null, water: 90 });
  await open();

  expect(screen.getByText('2 of 10 days')).toBeTruthy();
});

it('scores last week against the saved targets, training days and lifts', async () => {
  // Not the defaults, so the screen has to have read them.
  await save({ trainingDays: [1, 2, 3, 5], runDays: [6] });
  await logDays('2026-07-20', 21, { protein: 210, calories: 2000 });
  await lift('2026-08-03');
  await lift('2026-08-03', 'Posterior', 100, 'Barbell Deadlift');
  await lift('2026-08-04', 'Core', 0, 'Plank');
  await open();

  expect(screen.getByText('Consider a small cut')).toBeTruthy();
  expect(screen.getByLabelText('Protein, 7 of 7, met')).toBeTruthy();
  expect(screen.getByLabelText('Training, 1 of 5, missed')).toBeTruthy();
});

it('scores calories against the saved deficit', async () => {
  // A 1000 deficit puts the target under 2000; the default 500 would not.
  await save({ deficitTarget: 1000 });
  await logDays('2026-08-03', 7, { calories: 2000 });
  await open();

  expect(screen.getByLabelText('Calories, 0 of 7, missed')).toBeTruthy();
});

it('gives a week’s notice of a deload', async () => {
  await hardWeeks('2026-07-20', 3);
  await open();

  expect(screen.getByText('Next week is a deload — week 4 of 5')).toBeTruthy();
});

it('counts deload weeks over every training week, however far back', async () => {
  // Nine hard weeks, 8 June to 3 August: further back than the days the screen fetches.
  await hardWeeks('2026-06-08', 9);
  await open();

  expect(screen.getByText('Deload week')).toBeTruthy();
  expect(screen.getByText(/after 9 hard ones/)).toBeTruthy();
});

it('does not count mobility or core days as hard weeks', async () => {
  await hardWeeks('2026-07-13', 4, 'Mobility');
  await open();

  expect(screen.queryByText(/deload/i)).toBeNull();
});

it('warns about a lift that fell, from sessions months apart, in the words of the saved phase', async () => {
  await lift('2026-05-04');
  await lift('2026-05-11');
  await lift('2026-08-03', 'Full Body', 80);
  await open();

  expect(screen.getByText('Strength is drifting down')).toBeTruthy();
  expect(screen.getByText(/^Goblet Squat is below.*During a deficit/)).toBeTruthy();

  await save({ deficitTarget: 0 });
  await comeBack();
  await waitFor(() => expect(screen.getByText(/The food is level/)).toBeTruthy());
});

it('does not read a lighter deload session as strength lost', async () => {
  await hardWeeks('2026-07-06', 4);
  await lift('2026-08-03', 'Full Body', 80);
  await open();

  expect(screen.queryByText('Strength is drifting down')).toBeNull();
});

it('says the saved plan back', async () => {
  await save({ trainingTime: 'after work', trainingPlace: 'the garage' });
  await open();

  expect(screen.getByText(/after work.*the garage/)).toBeTruthy();
});

it('rereads entries, lifts and settings on coming back to the screen', async () => {
  await logDays('2026-08-08', 7);
  await open();
  expect(screen.getByText('Goal 200.0')).toBeTruthy();

  await log('2026-08-14', { weight: 217 });
  await save({ goalWeight: 190 });
  await comeBack();

  await waitFor(() => expect(screen.getByText('Goal 190.0')).toBeTruthy());
  expect(screen.getByText('223.0')).toBeTruthy();
});

it('claims nothing when the database cannot be read, and reads again on Try again', async () => {
  await logDays('2026-08-08', 7);
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const read = jest.spyOn(mockDb, 'getAllAsync').mockRejectedValue(new Error('disk'));
  await render(<DashboardScreen />);

  expect(await screen.findByText("Couldn't load your numbers")).toBeTruthy();
  expect(screen.queryByText('7-day average')).toBeNull();
  expect(screen.queryByText('Weigh in')).toBeNull();

  read.mockRestore();
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.getByText('224.0')).toBeTruthy());
  expect(screen.queryByText("Couldn't load your numbers")).toBeNull();
});

it('notes a long run only when the saved schedule puts Posterior today', async () => {
  for (const date of ['2026-07-24', '2026-07-31', '2026-08-07']) await log(date, { runDistanceMi: 3 });
  await log('2026-08-13', { runDistanceMi: 5.2 });
  // Wednesday and Friday: Friday, today, is the second session, so Posterior.
  await save({ trainingDays: [3, 5] });
  await open();
  expect(screen.getByText('Long run yesterday, Posterior today')).toBeTruthy();

  // Monday, Wednesday, Friday deals Push/Pull today.
  await save({ trainingDays: [1, 3, 5] });
  await comeBack();
  await waitFor(() => expect(screen.queryByText('Long run yesterday, Posterior today')).toBeNull());
});

it('suggests a distance on a run day, shorter in a deload week', async () => {
  // Mocked today is Friday 14 August: the last of Tue and Fri, so the longer run.
  await save({ trainingDays: [1, 3, 5], runDays: [2, 5] });
  for (const date of ['2026-07-14', '2026-07-16', '2026-07-21', '2026-07-23', '2026-07-28', '2026-07-30', '2026-08-04', '2026-08-06']) {
    await log(date, { runDistanceMi: 5 });
  }
  await open();
  expect(await screen.findByText('Suggested run: 6 mi, easy (the longer one)')).toBeTruthy();

  await hardWeeks('2026-07-13', 4);
  await comeBack();
  expect(await screen.findByText('Suggested run: 3.8 mi, easy (the longer one). Deload week')).toBeTruthy();
});

it('leaves deload-week runs out of what a long run is measured against', async () => {
  // Lifting weeks from 13 July make the week of 10 August the fifth, so 6 July's runs are ordinary and
  // 10 August's are deload runs. Friday the 14th is the second day of Mon/Fri/Sat, so Posterior.
  await save({ trainingDays: [1, 5, 6] });
  await hardWeeks('2026-07-13', 4);
  for (const date of ['2026-07-21', '2026-07-28', '2026-08-04']) await log(date, { runDistanceMi: 3 });
  for (const date of ['2026-08-10', '2026-08-11']) await log(date, { runDistanceMi: 1 });
  await log('2026-08-13', { runDistanceMi: 3.6 });
  await open();
  expect(screen.queryByText('Long run yesterday, Posterior today')).toBeNull();

  await log('2026-08-13', { runDistanceMi: 4 });
  await comeBack();
  expect(await screen.findByText('Long run yesterday, Posterior today')).toBeTruthy();
});
