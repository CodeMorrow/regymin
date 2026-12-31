import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import ExerciseScreen from '@/app/exercise';
import { createTestDb } from '@/db/__tests__/test-db';
import { upsertLiftEntry } from '@/db/queries';
import { migrateDbIfNeeded, type LiftEntry } from '@/db/schema';

/**
 * One exercise over a real, migrated database.
 *
 * exercise-screen-test mocks `@/db/queries`, so which rows the screen reads for a name, and what
 * the other lifts do to its trend, were not observed from the screen.
 */

let mockDb: ReturnType<typeof createTestDb>;
let mockName = '';
/** One per mounted focus effect: running them all is leaving the screen and coming back. */
const mockVisits = new Set<(next: (visit: number) => number) => void>();

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ name: mockName }),
  Stack: { Screen: () => null },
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

beforeEach(async () => {
  mockDb = createTestDb();
  await migrateDbIfNeeded(mockDb);
  mockName = 'Goblet Squat';
});

const lift = (date: string, over: Partial<LiftEntry> = {}) =>
  upsertLiftEntry(mockDb, {
    date,
    dayType: 'Full Body',
    exerciseName: mockName,
    weight: 100,
    loadLabel: null,
    reps: '8',
    variation: null,
    assisted: false,
    rir: null,
    ...over,
  });
const open = async () => {
  await render(<ExerciseScreen />);
  // Every logged line carries its date.
  await screen.findAllByText(/, 2026/);
};
/** The logged lines, in screen order. */
const sets = () => screen.queryAllByText(/×/).map((line) => line.props.children);
const comeBack = () => act(async () => mockVisits.forEach((setVisit) => setVisit((visit) => visit + 1)));

it('shows only this exercise, newest first, with a slash in its name', async () => {
  mockName = 'Walking Lunge w/ DBs';
  await lift('2026-08-03', { weight: 30 });
  await lift('2026-08-10', { weight: 35 });
  await lift('2026-08-10', { exerciseName: 'Goblet Squat', weight: 55 });
  await open();

  expect(sets()).toEqual(['35 lb × 8', '30 lb × 8']);
});

it('counts a date logged under two programs once, and names the program on each', async () => {
  await lift('2026-07-20');
  await lift('2026-07-27');
  await lift('2026-08-03');
  await lift('2026-08-03', { dayType: 'Posterior', weight: 90 });
  await open();

  expect(screen.getByText('Holding steady across 3 sessions')).toBeTruthy();
  expect(sets()).toHaveLength(4);
  expect(screen.getByText(/Aug 3, 2026, Full Body/)).toBeTruthy();
  expect(screen.getByText(/Aug 3, 2026, Posterior/)).toBeTruthy();
});

it('leaves a deload week out of the trend, going by every lift in those weeks', async () => {
  // Four weeks made hard by another lift, so the week of 3 August is a deload.
  for (const date of ['07-06', '07-08', '07-13', '07-15', '07-20', '07-22', '07-27', '07-29']) {
    await lift(`2026-${date}`, { exerciseName: 'Barbell Deadlift' });
  }
  await lift('2026-07-06');
  await lift('2026-07-13');
  await lift('2026-07-20');
  await lift('2026-08-03', { weight: 80 });
  await open();

  expect(screen.getByText('Holding steady across 3 sessions')).toBeTruthy();
  expect(sets()).toHaveLength(4);
});

it('reads the saved assisted flag and rating', async () => {
  mockName = 'Pull-ups';
  await lift('2026-08-03', { weight: null, reps: '5', assisted: true, rir: 2 });
  await open();

  expect(screen.getByText('Getting off the assistance')).toBeTruthy();
  expect(screen.getByText(/Aug 3, 2026, assisted, 2 left/)).toBeTruthy();
});

it('shows the sets of an exercise the programs dropped', async () => {
  mockName = 'DB Overhead Press';
  await lift('2026-06-01', { weight: 45 });
  await open();

  expect(screen.getByText(/no instructions for it/)).toBeTruthy();
  expect(sets()).toEqual(['45 lb × 8']);
});

it('rereads the sets on coming back to the screen', async () => {
  await lift('2026-08-03');
  await open();

  await lift('2026-08-10', { weight: 105 });
  await comeBack();

  await waitFor(() => expect(sets()).toEqual(['105 lb × 8', '100 lb × 8']));
});

it('does not say nothing is logged when it could not read, and reads again on Try again', async () => {
  await lift('2026-08-03');
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const read = jest.spyOn(mockDb, 'getAllAsync').mockRejectedValue(new Error('disk'));
  await render(<ExerciseScreen />);

  expect(await screen.findByText("Couldn't load your history")).toBeTruthy();
  expect(screen.queryByText(/Nothing logged yet/)).toBeNull();

  read.mockRestore();
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(sets()).toEqual(['100 lb × 8']));
  expect(screen.queryByText("Couldn't load your history")).toBeNull();
});
