import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { WaterCard } from '@/components/water-card';
import { createTestDb } from '@/db/__tests__/test-db';
import { getDailyEntry, getSettings, setHealthSyncEnabled, upsertDailyEntry } from '@/db/queries';
import { migrateDbIfNeeded } from '@/db/schema';
import { toDateKey } from '@/lib/dates';
import { deleteWater, isHealthAvailable, readWaterOz, saveWater } from '@/lib/health-source';

let mockDb: ReturnType<typeof createTestDb>;
jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void | (() => void)) => jest.requireActual<typeof import('react')>('react').useEffect(callback, [callback]),
}));
jest.mock('@/lib/health-source', () => ({
  isHealthAvailable: jest.fn(),
  saveWater: jest.fn(),
  deleteWater: jest.fn(),
  readWaterOz: jest.fn(),
}));

const DAY = toDateKey(new Date());
/** What Health holds: the fake total moves when a drink is saved or deleted. */
let inHealth: number;

beforeEach(async () => {
  mockDb = createTestDb();
  await migrateDbIfNeeded(mockDb);
  await setHealthSyncEnabled(mockDb, true);
  inHealth = 20;
  jest.mocked(isHealthAvailable).mockReturnValue(true);
  jest.mocked(readWaterOz).mockReset().mockImplementation(async () => inHealth);
  jest.mocked(saveWater).mockReset().mockImplementation(async (oz) => {
    inHealth += oz;
    return 'drink-1';
  });
  jest.mocked(deleteWater).mockReset().mockImplementation(async () => {
    inHealth -= 16;
  });
});
afterEach(() => jest.restoreAllMocks());

const open = async () => {
  await render(<WaterCard today={DAY} />);
  await act(async () => {});
};
const type = async (text: string) => fireEvent.changeText(screen.getByLabelText('Drink size in ounces'), text);
const press = async (name: string) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await act(async () => {});
};

it('logs the typed amount, shows the new total, and undoes it', async () => {
  await open();
  expect(screen.getByText('20 oz today')).toBeTruthy();

  await type('16');
  await press('Log water');
  expect(saveWater).toHaveBeenCalledWith(16, expect.any(Date));
  expect(screen.getByText('36 oz today')).toBeTruthy();
  expect(screen.getByText('16 oz logged')).toBeTruthy();

  await press('Undo');
  expect(deleteWater).toHaveBeenCalledWith('drink-1');
  expect(screen.getByText('20 oz today')).toBeTruthy();
  expect(screen.queryByText('16 oz logged')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});

it('is not there without Health sync', async () => {
  await setHealthSyncEnabled(mockDb, false);
  await open();
  expect(screen.queryByText('Water')).toBeNull();
  expect(readWaterOz).not.toHaveBeenCalled();
});

it('is not there where Health is not', async () => {
  jest.mocked(isHealthAvailable).mockReturnValue(false);
  await open();
  expect(screen.queryByText('Water')).toBeNull();
});

it('says a failed read is a failed read, not nothing drunk', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.mocked(readWaterOz).mockRejectedValue(new Error('locked'));
  await open();
  expect(screen.getByText("Couldn't read today's water")).toBeTruthy();
});

it('refuses an amount that is not a drink', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await open();
  await type('500');
  await press('Log water');
  expect(saveWater).not.toHaveBeenCalled();
  expect(alert).toHaveBeenCalledWith('Check the amount', 'Enter between 0.1 and 128 oz.');
});

it('says a drink Health refused was not logged', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.mocked(saveWater).mockRejectedValue(new Error('denied'));
  await open();
  await press('Log water');
  expect(alert).toHaveBeenCalledWith('Water not logged', expect.stringContaining('Health'));
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});

it('adds to the saved day and shows its figure', async () => {
  await upsertDailyEntry(mockDb, { date: DAY, water: 40 });
  await open();
  expect(screen.getByText('40 oz today')).toBeTruthy();
  await press('Log water');
  expect(await screen.findByText('52 oz today')).toBeTruthy();
  expect((await getDailyEntry(mockDb, DAY))?.water).toBe(52);
  expect((await getSettings(mockDb)).healthSyncEnabled).toBe(true);
});
