import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, AccessibilityInfo } from 'react-native';

import DashboardScreen from '@/app/(tabs)/index';
import { WaterCard } from '@/components/water-card';
import { bumpDataGeneration } from '@/db/data-generation';
import { createTestDb } from '@/db/__tests__/test-db';
import { getDailyEntry, getSettings, setHealthSyncEnabled, setWaterSettings, upsertDailyEntry } from '@/db/queries';
import { migrateDbIfNeeded } from '@/db/schema';
import { toDateKey } from '@/lib/dates';
import { logDrink, setLastDrink } from '@/lib/water';
import { deleteWater, isHealthAvailable, readWaterOz, saveWater } from '@/lib/health-source';
import { rescheduleReminders } from '@/lib/reminder-schedule';

let mockDb: ReturnType<typeof createTestDb>;
jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn() }),
  useFocusEffect: (callback: () => void | (() => void)) => jest.requireActual<typeof import('react')>('react').useEffect(callback, [callback]),
}));
jest.mock('@/lib/health-source', () => ({
  isHealthAvailable: jest.fn(),
  saveWater: jest.fn(),
  deleteWater: jest.fn(),
  readWaterOz: jest.fn(),
}));

jest.mock('@/lib/reminder-schedule', () => ({ rescheduleReminders: jest.fn(async () => {}) }));

const DAY = toDateKey(new Date());
/** What Health holds: the fake total moves when a drink is saved or deleted. */
let inHealth: number;

beforeEach(async () => {
  mockDb = createTestDb();
  await migrateDbIfNeeded(mockDb);
  await setHealthSyncEnabled(mockDb, true);
  inHealth = 20;
  setLastDrink(null);
  jest.mocked(rescheduleReminders).mockClear();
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

it('offers no undo for yesterday’s drink', async () => {
  setLastDrink({ uuid: 'drink-1', oz: 12, date: '2000-01-01', dayFailed: false });
  await open();
  expect(screen.queryByText('12 oz logged')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});

it('still confirms a drink dated after the card’s day, just past midnight', async () => {
  setLastDrink({ uuid: 'drink-1', oz: 12, date: '2999-01-01', dayFailed: false });
  await open();
  expect(screen.getByText('12 oz logged')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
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
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  await open();
  expect(screen.getByText("Couldn't read today's water")).toBeTruthy();
  expect(announce).toHaveBeenCalledWith("Couldn't read today's water");
  expect(screen.getByRole('header', { name: 'Water' })).toBeTruthy();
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

it('claims nothing about the water until it has been read', async () => {
  jest.mocked(readWaterOz).mockReturnValue(new Promise(() => {}));
  await open();
  expect(screen.getByText("Reading today's water…")).toBeTruthy();
  expect(screen.queryByText('Nothing logged today')).toBeNull();
});

it("does not show yesterday's total as today's while today is read", async () => {
  await open();
  jest.mocked(readWaterOz).mockReturnValue(new Promise(() => {}));
  await screen.rerender(<WaterCard today="2099-01-01" />);
  await act(async () => {});
  expect(screen.queryByText('20 oz today')).toBeNull();
  expect(screen.getByText("Reading today's water…")).toBeTruthy();
});

it('offers a retry after a failed read', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.mocked(readWaterOz).mockRejectedValueOnce(new Error('locked'));
  await open();
  await press('Try again');
  expect(screen.getByText('20 oz today')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});

it('says when the saved day did not get the drink, or did not lose it', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await upsertDailyEntry(mockDb, { date: DAY, water: 40 });
  await open();

  jest.spyOn(mockDb, 'runAsync').mockRejectedValueOnce(new Error('disk'));
  await press('Log water');
  expect(alert).toHaveBeenLastCalledWith('Saved to Health only', expect.stringContaining('that day'));

  await press('Log water');
  jest.spyOn(mockDb, 'runAsync').mockRejectedValueOnce(new Error('disk'));
  await press('Undo');
  expect(alert).toHaveBeenLastCalledWith('Removed from Health only', expect.stringContaining('that day'));
});

it('takes one drink for a double tap', async () => {
  jest.mocked(saveWater).mockReturnValue(new Promise(() => {}));
  await open();
  await press('Log water');
  await press('Log water');
  expect(saveWater).toHaveBeenCalledTimes(1);
});

it('is on Today', async () => {
  await render(<DashboardScreen />);
  expect(await screen.findByText('20 oz today')).toBeTruthy();
});

const deferred = () => {
  let resolve!: (oz: number) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<number>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};

it('keeps today on screen when the read of the old day comes back late', async () => {
  const old = deferred();
  jest.mocked(readWaterOz).mockReturnValueOnce(old.promise);
  await open();
  await screen.rerender(<WaterCard today="2099-01-01" />);
  await act(async () => {});
  await act(async () => old.resolve(5));
  expect(screen.getByText('20 oz today')).toBeTruthy();
});

it("does not lay the old day's failed read over today", async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const old = deferred();
  jest.mocked(readWaterOz).mockReturnValueOnce(old.promise);
  await open();
  await screen.rerender(<WaterCard today="2099-01-01" />);
  await act(async () => {});
  await act(async () => old.reject(new Error('locked')));
  expect(screen.getByText('20 oz today')).toBeTruthy();
});

it("does not call today unreadable on yesterday's failure", async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.mocked(readWaterOz).mockRejectedValueOnce(new Error('locked'));
  await open();
  jest.mocked(readWaterOz).mockReturnValue(new Promise(() => {}));
  await screen.rerender(<WaterCard today="2099-01-01" />);
  await act(async () => {});
  expect(screen.getByText("Reading today's water…")).toBeTruthy();
});

it('shows the total against the goal, without calling an unread or empty day zero', async () => {
  await setWaterSettings(mockDb, { goalOz: 100, reminders: false });
  await open();
  expect(screen.getByText('20 of 100 oz today')).toBeTruthy();

  jest.mocked(readWaterOz).mockResolvedValue(null);
  await screen.rerender(<WaterCard today="2099-01-01" />);
  await act(async () => {});
  expect(screen.getByText('Nothing logged today. Goal 100 oz.')).toBeTruthy();
});

it('replans the reminders after a drink and after its undo', async () => {
  await open();
  await press('Log water');
  expect(rescheduleReminders).toHaveBeenCalledTimes(1);
  await press('Undo');
  expect(rescheduleReminders).toHaveBeenCalledTimes(2);
});

it('speaks a logged drink, and a second of the same size (audit 2027-01-01 #8)', async () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  await open();
  announce.mockClear();

  await press('Log water');
  await press('Log water');

  expect(announce.mock.calls).toEqual([['12 oz logged'], ['12 oz logged']]);
});

it('moves to the new day at midnight with the app left open', async () => {
  jest.useFakeTimers({ now: new Date(2026, 7, 14, 23, 59), doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
  try {
    setLastDrink({ uuid: 'drink-1', oz: 12, date: '2026-08-14', dayFailed: false });
    await render(<WaterCard today="2026-08-14" />);
    await act(async () => {});
    expect(screen.getByText('20 oz today')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();

    inHealth = 0;
    await act(async () => void jest.advanceTimersByTime(61_000));
    await act(async () => {});
    expect(readWaterOz).toHaveBeenLastCalledWith('2026-08-15');
    expect(screen.getByText('0 oz today')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();

    // And again the night after.
    await act(async () => void jest.advanceTimersByTime(86_400_000));
    await act(async () => {});
    expect(readWaterOz).toHaveBeenLastCalledWith('2026-08-16');
  } finally {
    jest.useRealTimers();
  }
});

it('reads again for a drink that is not offered for undo', async () => {
  await open();
  await act(async () => {
    inHealth += 12;
    jest.mocked(saveWater).mockImplementationOnce(async () => {
      bumpDataGeneration();
      return 'late';
    });
    setLastDrink(await logDrink(mockDb, 0.1));
  });
  await act(async () => {});
  expect(screen.getByText('32 oz today')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});
