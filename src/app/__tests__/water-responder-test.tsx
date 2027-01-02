import { act, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { Alert } from 'react-native';

import { WaterCard } from '@/components/water-card';
import { WaterResponder } from '@/components/water-responder';
import { createTestDb } from '@/db/__tests__/test-db';
import { getDailyEntry, setHealthSyncEnabled, upsertDailyEntry } from '@/db/queries';
import { migrateDbIfNeeded } from '@/db/schema';
import { toDateKey } from '@/lib/dates';
import { isHealthAvailable, readWaterOz, saveWater } from '@/lib/health-source';
import { rescheduleReminders } from '@/lib/reminder-schedule';
import { setLastDrink } from '@/lib/water';

let mockDb: ReturnType<typeof createTestDb>;
let mockListener: (response: unknown) => void;
jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('expo-router', () => ({
  router: { dismissTo: jest.fn(), navigate: jest.fn() },
  useFocusEffect: (callback: () => void | (() => void)) => jest.requireActual<typeof import('react')>('react').useEffect(callback, [callback]),
}));
jest.mock('expo-notifications', () => ({
  getLastNotificationResponse: jest.fn(),
  clearLastNotificationResponse: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn((listener: (response: unknown) => void) => {
    mockListener = listener;
    return { remove: jest.fn() };
  }),
}));
jest.mock('@/lib/health-source', () => ({
  isHealthAvailable: jest.fn(),
  saveWater: jest.fn(),
  deleteWater: jest.fn(),
  readWaterOz: jest.fn(),
}));
jest.mock('@/lib/reminder-schedule', () => ({ rescheduleReminders: jest.fn(async () => {}) }));

const DAY = toDateKey(new Date());
const answer = (actionIdentifier: string, { oz = 15 as unknown, date = 1 } = {}) => ({
  actionIdentifier,
  notification: { date, request: { identifier: 'regymin-water:x:0800', content: { data: { oz } } } },
});
const press = async (response: unknown) => {
  await act(async () => mockListener(response));
};
const open = async () => {
  await render(
    <>
      <WaterResponder />
      <WaterCard today={DAY} />
    </>
  );
  await act(async () => {});
};

beforeEach(async () => {
  jest.clearAllMocks();
  setLastDrink(null);
  mockDb = createTestDb();
  await migrateDbIfNeeded(mockDb);
  await setHealthSyncEnabled(mockDb, true);
  jest.mocked(isHealthAvailable).mockReturnValue(true);
  jest.mocked(readWaterOz).mockResolvedValue(20);
  jest.mocked(saveWater).mockReset().mockResolvedValue('drink-1');
  jest.mocked(Notifications.getLastNotificationResponse).mockReturnValue(null);
});
afterEach(() => jest.restoreAllMocks());

it('logs what the button named, shows it with Undo, replans, and comes to Today', async () => {
  await upsertDailyEntry(mockDb, { date: DAY, water: 40 });
  await open();
  await press(answer('drank'));

  expect(saveWater).toHaveBeenCalledWith(15, expect.any(Date));
  expect((await getDailyEntry(mockDb, DAY))?.water).toBe(55);
  expect(screen.getByText('15 oz logged')).toBeTruthy();
  expect(screen.getByText('55 oz today')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
  expect(rescheduleReminders).toHaveBeenCalled();
  expect(router.navigate).toHaveBeenCalledWith('/');
  expect(Notifications.clearLastNotificationResponse).toHaveBeenCalled();
});

it('logs half, to a tenth', async () => {
  await open();
  await press(answer('half'));
  expect(saveWater).toHaveBeenCalledWith(7.5, expect.any(Date));
});

it('takes the button that opened the app, without navigating, and only once', async () => {
  jest.mocked(Notifications.getLastNotificationResponse).mockReturnValue(answer('drank') as never);
  await open();
  await press(answer('drank'));

  expect(saveWater).toHaveBeenCalledTimes(1);
  expect(router.navigate).not.toHaveBeenCalled();
  expect(screen.getByText('15 oz logged')).toBeTruthy();
});

it('takes the same reminder again when it is a new delivery', async () => {
  await open();
  await press(answer('drank', { date: 1 }));
  await press(answer('drank', { date: 2 }));
  expect(saveWater).toHaveBeenCalledTimes(2);
});

it('logs nothing for a tap on the notification itself, or an amount that is not one', async () => {
  await open();
  await press(answer('expo.modules.notifications.actions.DEFAULT'));
  await press(answer('drank', { oz: null }));
  await press(answer('drank', { oz: 5000 }));
  expect(saveWater).not.toHaveBeenCalled();
});

it('says a drink was not logged when Health refuses it, or sync is off', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await open();
  jest.mocked(saveWater).mockRejectedValueOnce(new Error('denied'));
  await press(answer('drank'));
  expect(alert).toHaveBeenLastCalledWith('Water not logged', expect.stringContaining('Health'));
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();

  await setHealthSyncEnabled(mockDb, false);
  jest.mocked(saveWater).mockClear();
  await press(answer('drank', { date: 2 }));
  expect(saveWater).not.toHaveBeenCalled();
  expect(alert).toHaveBeenLastCalledWith('Water not logged', expect.stringContaining('Apple Health'));
});

it('says when the saved day did not get the drink', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await upsertDailyEntry(mockDb, { date: DAY, water: 40 });
  await open();
  jest.spyOn(mockDb, 'runAsync').mockRejectedValueOnce(new Error('disk'));
  await press(answer('drank'));
  expect(alert).toHaveBeenLastCalledWith('Saved to Health only', expect.stringContaining('that day'));
});

it('clears the response before logging it, so a launch cut short cannot log it twice', async () => {
  jest.mocked(saveWater).mockReturnValue(new Promise(() => {}));
  await open();
  await press(answer('drank'));
  expect(Notifications.clearLastNotificationResponse).toHaveBeenCalled();
  const cleared = jest.mocked(Notifications.clearLastNotificationResponse).mock.invocationCallOrder[0];
  expect(cleared).toBeLessThan(jest.mocked(saveWater).mock.invocationCallOrder[0]);
});

it('comes to Today without waiting for the reminders to be replanned', async () => {
  jest.mocked(rescheduleReminders).mockReturnValueOnce(new Promise(() => {}));
  await open();
  await press(answer('drank'));
  expect(router.navigate).toHaveBeenCalledWith('/');
});

it('does not blame Apple Health when the settings cannot be read', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await open();
  jest.spyOn(mockDb, 'getFirstAsync').mockRejectedValue(new Error('disk'));
  await press(answer('drank'));
  expect(alert).toHaveBeenLastCalledWith('Water not logged', "Regymin couldn't read its settings, so nothing was logged. Log it on Today.");
  expect(saveWater).not.toHaveBeenCalled();
});
