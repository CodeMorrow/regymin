import { createTestDb } from '@/db/__tests__/test-db';
import { setHealthSyncEnabled, setWaterSettings, upsertDailyEntry } from '@/db/queries';
import { migrateDbIfNeeded } from '@/db/schema';
import { toDateKey } from '@/lib/dates';
import { isHealthAvailable, readWaterOz } from '@/lib/health-source';
import { reconcileRemindersFromDatabase, rescheduleReminders } from '@/lib/reminder-schedule';

const mockPending: { identifier: string; content: { body: string } }[] = [];
jest.mock('expo-notifications', () => ({
  SchedulableTriggerInputTypes: { DATE: 'date', WEEKLY: 'weekly' },
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setNotificationCategoryAsync: jest.fn(async () => {}),
  getAllScheduledNotificationsAsync: jest.fn(async () => [...mockPending]),
  cancelScheduledNotificationAsync: jest.fn(async (id: string) => {
    mockPending.splice(mockPending.findIndex((p) => p.identifier === id), 1);
  }),
  scheduleNotificationAsync: jest.fn(async (request: { identifier: string; content: { body: string } }) => {
    mockPending.push(request);
  }),
}));
jest.mock('@/lib/health-source', () => ({ isHealthAvailable: jest.fn(), readWaterOz: jest.fn() }));

let db: ReturnType<typeof createTestDb>;
let DAY: string;

const today = () => mockPending.filter((p) => p.identifier.startsWith(`regymin-water:${DAY}:`));
const water = () => mockPending.filter((p) => p.identifier.startsWith('regymin-water:'));

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 9, 22, 7, 0), doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
  DAY = toDateKey(new Date());
  mockPending.length = 0;
  db = createTestDb();
  await migrateDbIfNeeded(db);
  await setHealthSyncEnabled(db, true);
  await setWaterSettings(db, { goalOz: 100, reminders: true });
  jest.mocked(isHealthAvailable).mockReturnValue(true);
  jest.mocked(readWaterOz).mockReset().mockResolvedValue(28);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it("quotes today's total, from Health or from the saved day", async () => {
  await rescheduleReminders(db);
  expect(today()).toHaveLength(9);
  expect(today()[0].content.body).toBe('Drink about 8 oz. 28 of 100 oz so far.');
  expect(water()).toHaveLength(27);

  await upsertDailyEntry(db, { date: DAY, water: 64 });
  await rescheduleReminders(db);
  expect(today()[0].content.body).toBe('Drink about 4 oz. 64 of 100 oz so far.');
});

it('quotes no total for a day with nothing recorded, which is not the same as none drunk', async () => {
  jest.mocked(readWaterOz).mockResolvedValue(null);
  await rescheduleReminders(db);
  expect(today()[0].content.body).toBe("Drink about 11 oz. Today's goal is 100 oz.");
});

it('quotes no total when the water cannot be read', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.mocked(readWaterOz).mockRejectedValue(new Error('locked'));
  await rescheduleReminders(db);
  expect(today()[0].content.body).toBe("Drink about 11 oz. Today's goal is 100 oz.");
});

it.each([
  ['the switch is off', async () => setWaterSettings(db, { goalOz: 100, reminders: false })],
  ['there is no goal', async () => setWaterSettings(db, { goalOz: null, reminders: true })],
  ['Health sync is off', async () => setHealthSyncEnabled(db, false)],
  ['Health is not there', async () => void jest.mocked(isHealthAvailable).mockReturnValue(false)],
])('has none, and does not read Health, when %s', async (_, arrange) => {
  await arrange();
  await rescheduleReminders(db);
  expect(water()).toEqual([]);
  expect(readWaterOz).not.toHaveBeenCalled();
});

it('brings them back in step on a reconcile', async () => {
  await rescheduleReminders(db);
  expect(await reconcileRemindersFromDatabase(db)).toBe('ok');
  jest.mocked(readWaterOz).mockResolvedValue(100);
  expect(await reconcileRemindersFromDatabase(db)).toBe('synced');
  expect(today()).toEqual([]);
  expect(water()).toHaveLength(18);
});

it('keeps them when a time of the other reminders is passed in', async () => {
  await rescheduleReminders(db, { dailyMin: null, weeklyMin: null });
  expect(water()).toHaveLength(27);
});

it('quotes no total when the saved day cannot be read, rather than asking Health for a different one', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const real = db.getFirstAsync.bind(db);
  jest.spyOn(db, 'getFirstAsync').mockImplementation(async (sql, ...params) => {
    if (String(sql).includes('daily_entries')) throw new Error('disk');
    return real(sql, ...params);
  });
  await rescheduleReminders(db);
  expect(today()[0].content.body).toBe("Drink about 11 oz. Today's goal is 100 oz.");
});

it('does not bring back reminders cancelled at the goal when the water cannot then be read', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await rescheduleReminders(db);
  jest.mocked(readWaterOz).mockResolvedValue(100);
  await rescheduleReminders(db);
  expect(today()).toHaveLength(0);

  jest.mocked(readWaterOz).mockRejectedValue(new Error('locked'));
  await rescheduleReminders(db);
  await reconcileRemindersFromDatabase(db);
  expect(today()).toHaveLength(0);
  expect(water()).toHaveLength(18);
});

it('keeps the ones still pending today when the water cannot be read', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await rescheduleReminders(db);
  jest.mocked(readWaterOz).mockRejectedValue(new Error('locked'));
  await reconcileRemindersFromDatabase(db);
  expect(today()).toHaveLength(9);
  expect(today()[0].content.body).toBe("Drink about 11 oz. Today's goal is 100 oz.");
});

it('still adds the new third day when the water cannot be read', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await rescheduleReminders(db);
  jest.setSystemTime(new Date(2026, 9, 23, 7, 0));
  jest.mocked(readWaterOz).mockRejectedValue(new Error('locked'));
  await reconcileRemindersFromDatabase(db);
  expect(water().filter((p) => p.identifier.startsWith('regymin-water:2026-10-25:'))).toHaveLength(9);
});

it('leaves a settled schedule alone on a reconcile with the water unreadable', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await rescheduleReminders(db);
  jest.mocked(readWaterOz).mockResolvedValue(100);
  await rescheduleReminders(db);
  jest.mocked(readWaterOz).mockRejectedValue(new Error('locked'));
  await rescheduleReminders(db);
  expect(await reconcileRemindersFromDatabase(db)).toBe('ok');
});

it('does not bring cancelled reminders back when the saved day cannot be read', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.mocked(readWaterOz).mockResolvedValue(100);
  await rescheduleReminders(db);
  const real = db.getFirstAsync.bind(db);
  jest.spyOn(db, 'getFirstAsync').mockImplementation(async (sql, ...params) => {
    if (String(sql).includes('daily_entries')) throw new Error('disk');
    return real(sql, ...params);
  });
  await rescheduleReminders(db);
  expect(today()).toHaveLength(0);
});

it('says whether every reminder was accepted', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  expect(await rescheduleReminders(db)).toBe(true);
  jest.mocked(jest.requireMock<{ scheduleNotificationAsync: jest.Mock }>('expo-notifications').scheduleNotificationAsync).mockRejectedValueOnce(new Error('refused'));
  expect(await rescheduleReminders(db)).toBe(false);
});
