import { act, configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import HistoryScreen from '@/app/(tabs)/history';
import { Colors } from '@/constants/theme';
import { createTestDb } from '@/db/__tests__/test-db';
import { getSettings, updateSettings, upsertDailyEntry, upsertLiftEntry } from '@/db/queries';
import { migrateDbIfNeeded, type DayType, type Settings } from '@/db/schema';

/**
 * The History screen over a real, migrated database.
 *
 * history-screen-test mocks `@/db/queries`, so which sessions a day lists, which days count toward
 * the week and what a blank column reads as were not observed from the screen.
 */

// A row's visible text is hidden from VoiceOver (the row's button speaks it), but it is still on screen.
configure({ defaultIncludeHiddenElements: true });

let mockDb: ReturnType<typeof createTestDb>;
const mockPush = jest.fn();
/** One per mounted focus effect: running them all is leaving the tab and coming back. */
const mockVisits = new Set<(next: (visit: number) => number) => void>();

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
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

// Friday 14 August 2026, so the weekly list is two weeks long. Only Date is faked.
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

beforeEach(async () => {
  jest.clearAllMocks();
  mockDb = createTestDb();
  await migrateDbIfNeeded(mockDb);
});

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
const save = async (over: Partial<Settings>) => updateSettings(mockDb, { ...(await getSettings(mockDb)), ...over });
const rowLabels = () => screen.queryAllByLabelText(/^Edit /).map((row) => row.props.accessibilityLabel);
const links = () => screen.queryAllByRole('link').map((link) => link.props.accessibilityLabel);
const open = async () => {
  await render(<HistoryScreen />);
  // Settings and rows arrive together; neither list has anything to show before them.
  await waitFor(() => expect(rowLabels().length).toBeGreaterThan(0));
};
const weekly = () => fireEvent.press(screen.getByLabelText('Weekly'));
const comeBack = () => act(async () => mockVisits.forEach((setVisit) => setVisit((visit) => visit + 1)));

it('lists a day with sets and no daily entry, newest first, and opens its session', async () => {
  await upsertDailyEntry(mockDb, { date: '2026-08-13', weight: 228 });
  await upsertDailyEntry(mockDb, { date: '2026-08-10', weight: 229 });
  await lift('2026-08-11', 'Posterior');
  await open();

  expect(rowLabels()).toEqual([
    'Edit Thu, Aug 13, 228.0 lb',
    'Edit Tue, Aug 11',
    'Edit Mon, Aug 10, 229.0 lb',
  ]);
  await fireEvent.press(screen.getByLabelText('Edit Mon, Aug 10, 229.0 lb'));
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/log', params: { date: '2026-08-10' } });
  await fireEvent.press(screen.getByLabelText('See the Posterior session on Tue, Aug 11'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/lifting', params: { date: '2026-08-11', program: 'Posterior' } });
});

it('links each session a day holds, the training program first though the stretch was written last', async () => {
  await lift('2026-08-12', 'Full Body');
  await lift('2026-08-12', 'Mobility', 'Couch Stretch');
  await open();

  expect(links()).toEqual([
    'See the Full Body session on Wed, Aug 12',
    'See the Mobility session on Wed, Aug 12',
  ]);
  await fireEvent.press(screen.getByLabelText('See the Mobility session on Wed, Aug 12'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/lifting', params: { date: '2026-08-12', program: 'Mobility' } });
});

it('counts a lift and a run on one day once, and no stretch day, against the saved schedule', async () => {
  await save({ trainingDays: [1, 3], runDays: [2, 6] });
  await upsertDailyEntry(mockDb, { date: '2026-08-10', runDistanceMi: 3 });
  await lift('2026-08-10', 'Full Body');
  await lift('2026-08-11', 'Posterior');
  await lift('2026-08-12', 'Mobility', 'Couch Stretch');
  await lift('2026-08-13', 'Core', 'Plank');
  await open();
  await weekly();

  expect(screen.getByText('2/4')).toBeTruthy();
});

it('shows an unlogged number as a dash and leaves it out of the week’s averages', async () => {
  await upsertDailyEntry(mockDb, { date: '2026-08-10', weight: 229, calories: 2000 });
  await upsertDailyEntry(mockDb, { date: '2026-08-11' });
  await upsertDailyEntry(mockDb, { date: '2026-08-12', weight: 227 });
  await open();

  expect(rowLabels()).toContain('Edit Tue, Aug 11');
  expect(screen.getByText('—')).toBeTruthy();
  await weekly();
  expect(screen.getByText('228.0')).toBeTruthy();
  expect(screen.getByText('2,000')).toBeTruthy();
  // Protein was never logged.
  expect(screen.getByText('—')).toBeTruthy();
});

it.each([
  ['below', 180, Colors.light.goal],
  ['above', 250, Colors.light.accent],
])('colours a gain by the saved goal weight, %s it', async (_, goalWeight, color) => {
  await save({ goalWeight });
  await upsertDailyEntry(mockDb, { date: '2026-08-03', weight: 228 });
  await upsertDailyEntry(mockDb, { date: '2026-08-10', weight: 229 });
  await open();
  await weekly();

  expect(StyleSheet.flatten(screen.getByText('↑ 1.0 lb').props.style).color).toBe(color);
});

it('shows a day saved, and drops one deleted, while the tab was away', async () => {
  await upsertDailyEntry(mockDb, { date: '2026-08-10', weight: 229 });
  await lift('2026-08-11', 'Posterior');
  await open();

  await upsertDailyEntry(mockDb, { date: '2026-08-12', weight: 228 });
  await mockDb.runAsync("DELETE FROM lift_entries WHERE date = '2026-08-11'");
  await comeBack();

  await waitFor(() =>
    expect(rowLabels()).toEqual(['Edit Wed, Aug 12, 228.0 lb', 'Edit Mon, Aug 10, 229.0 lb'])
  );
  expect(links()).toEqual([]);
});

it('recounts the week against sessions and a schedule changed while the tab was away', async () => {
  await upsertDailyEntry(mockDb, { date: '2026-08-10', weight: 229 });
  await lift('2026-08-10', 'Full Body');
  await open();
  await weekly();
  expect(screen.getByText('1/3')).toBeTruthy();

  await lift('2026-08-11', 'Posterior');
  await save({ trainingDays: [1, 3], runDays: [2, 6] });
  await comeBack();

  await waitFor(() => expect(screen.getByText('2/4')).toBeTruthy());
});
