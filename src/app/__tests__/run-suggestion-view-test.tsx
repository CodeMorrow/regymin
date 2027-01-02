import { act, render, screen } from '@testing-library/react-native';
import { subDays } from 'date-fns';

import { RunSuggestion } from '@/components/run-suggestion';
import { createTestDb } from '@/db/__tests__/test-db';
import { getSettings, updateSettings, upsertDailyEntry } from '@/db/queries';
import { migrateDbIfNeeded } from '@/db/schema';
import { toDateKey } from '@/lib/dates';

let mockDb: ReturnType<typeof createTestDb>;
jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void | (() => void)) =>
    jest.requireActual<typeof import('react')>('react').useEffect(callback, [callback]),
}));

const now = new Date();
const TODAY = toDateKey(now);
const setRunDays = async (runDays: number[]) => updateSettings(mockDb, { ...(await getSettings(mockDb)), runDays });
const open = async () => {
  await render(<RunSuggestion today={TODAY} />);
  await act(async () => {});
};

beforeEach(async () => {
  mockDb = createTestDb();
  await migrateDbIfNeeded(mockDb);
  for (const weeks of [1, 2, 3, 4]) await upsertDailyEntry(mockDb, { date: toDateKey(subDays(now, weeks * 7)), runDistanceMi: 10 });
});

it('suggests a distance on a run day', async () => {
  await setRunDays([now.getDay(), (now.getDay() + 1) % 7]);
  await open();
  expect(screen.getByText(/^Suggested run: \d+(\.\d)? mi, easy/)).toBeTruthy();
});

it('is not there off a run day', async () => {
  await setRunDays([(now.getDay() + 1) % 7, (now.getDay() + 2) % 7]);
  await open();
  expect(screen.queryByText(/Suggested run/)).toBeNull();
});
