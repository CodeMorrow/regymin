import { DAILY_REMINDER_ID, WEEKLY_REMINDER_ID, REVIEW_WEEKDAY } from '@/lib/reminders';

/**
 * The thin layer between the reminder decisions and the OS scheduler.
 *
 * `reminders.ts` decides when and what; this is where a mistake silently stops the
 * notifications, or doubles them. The failure that matters most is accumulation -- every
 * settings save adding another copy until the phone fires a dozen at once -- so the
 * cancel-then-replace order is pinned, along with the two rules a failure must follow:
 * never take a settings save down, and never schedule on top of a cancel that failed.
 */

const DAILY = 20 * 60 + 15;
const WEEKLY = 9 * 60 + 30;

function load() {
  jest.resetModules();
  const calls: string[] = [];
  const notifications = {
    SchedulableTriggerInputTypes: { DAILY: 'daily', WEEKLY: 'weekly' },
    setNotificationHandler: jest.fn(),
    getPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: true })),
    requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
    cancelScheduledNotificationAsync: jest.fn(async (id: string) => void calls.push(`cancel:${id}`)),
    scheduleNotificationAsync: jest.fn(async (request: { identifier: string }) => void calls.push(`schedule:${request.identifier}`)),
  };
  jest.doMock('expo-notifications', () => notifications);

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const source = require('@/lib/reminder-source') as typeof import('@/lib/reminder-source');
  return { source, notifications, calls };
}

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('the notification handler', () => {
  it('shows a banner and the list entry, with no sound and no badge', async () => {
    // A badge is a permanent accusation -- the mechanic GOALS.md rules out.
    const { notifications } = load();

    const handler = notifications.setNotificationHandler.mock.calls[0][0];
    expect(await handler.handleNotification()).toEqual({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    });
  });
});

describe('ensureReminderPermission', () => {
  it('is true without prompting when already granted', async () => {
    const { source, notifications } = load();
    notifications.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });

    expect(await source.ensureReminderPermission()).toBe(true);
    expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('is false without prompting once the OS has been told no for good', async () => {
    // Asking again resolves instantly as denied and makes the switch look broken.
    const { source, notifications } = load();
    notifications.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });

    expect(await source.ensureReminderPermission()).toBe(false);
    expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('asks for alerts only, never a badge or a sound', async () => {
    const { source, notifications } = load();
    await source.ensureReminderPermission();

    expect(notifications.requestPermissionsAsync).toHaveBeenCalledWith({
      ios: { allowAlert: true, allowBadge: false, allowSound: false },
    });
  });

  it('is true when the prompt is accepted and false when it is refused', async () => {
    const accepted = load();
    expect(await accepted.source.ensureReminderPermission()).toBe(true);

    const refused = load();
    refused.notifications.requestPermissionsAsync.mockResolvedValue({ granted: false });
    expect(await refused.source.ensureReminderPermission()).toBe(false);
  });

  it('is false, not a crash, when the permission APIs throw', async () => {
    const { source, notifications } = load();
    notifications.getPermissionsAsync.mockRejectedValue(new Error('native'));

    expect(await source.ensureReminderPermission()).toBe(false);
  });
});

describe('syncReminders', () => {
  it('schedules a daily reminder at the chosen time', async () => {
    const { source, notifications } = load();
    await source.syncReminders({ dailyMin: DAILY, weeklyMin: null });

    expect(notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    expect(notifications.scheduleNotificationAsync).toHaveBeenCalledWith({
      identifier: DAILY_REMINDER_ID,
      content: { title: expect.any(String), body: expect.any(String) },
      trigger: { type: 'daily', hour: 20, minute: 15 },
    });
  });

  it('schedules the weekly review on its weekday at the chosen time', async () => {
    const { source, notifications } = load();
    await source.syncReminders({ dailyMin: null, weeklyMin: WEEKLY });

    expect(notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    expect(notifications.scheduleNotificationAsync).toHaveBeenCalledWith({
      identifier: WEEKLY_REMINDER_ID,
      content: { title: expect.any(String), body: expect.any(String) },
      trigger: { type: 'weekly', weekday: REVIEW_WEEKDAY, hour: 9, minute: 30 },
    });
  });

  it('schedules both when both are set', async () => {
    const { source, calls } = load();
    await source.syncReminders({ dailyMin: DAILY, weeklyMin: WEEKLY });

    expect(calls.filter((c) => c.startsWith('schedule:'))).toEqual([
      `schedule:${DAILY_REMINDER_ID}`,
      `schedule:${WEEKLY_REMINDER_ID}`,
    ]);
  });

  it('cancels both fixed ids before scheduling anything, so a save never stacks duplicates', async () => {
    const { source, calls } = load();
    await source.syncReminders({ dailyMin: DAILY, weeklyMin: WEEKLY });

    const firstSchedule = calls.findIndex((c) => c.startsWith('schedule:'));
    expect(calls.slice(0, firstSchedule).sort()).toEqual(
      [`cancel:${DAILY_REMINDER_ID}`, `cancel:${WEEKLY_REMINDER_ID}`].sort()
    );
  });

  it('cancels and schedules nothing more when both are off', async () => {
    const { source, notifications, calls } = load();
    await source.syncReminders({ dailyMin: null, weeklyMin: null });

    expect(calls).toHaveLength(2);
    expect(notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('drops a time that is not a real time of day rather than scheduling hour 24', async () => {
    // Scheduling an out-of-range hour fails silently, not loudly.
    const { source, notifications } = load();
    await source.syncReminders({ dailyMin: 24 * 60, weeklyMin: -5 });

    expect(notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('does not schedule on top of a cancel that failed', async () => {
    const { source, notifications } = load();
    notifications.cancelScheduledNotificationAsync.mockRejectedValue(new Error('native'));

    await expect(source.syncReminders({ dailyMin: DAILY, weeklyMin: WEEKLY })).resolves.toBeUndefined();
    expect(notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('never takes a settings save down when scheduling fails', async () => {
    const { source, notifications } = load();
    notifications.scheduleNotificationAsync.mockRejectedValue(new Error('native'));

    await expect(source.syncReminders({ dailyMin: DAILY, weeklyMin: WEEKLY })).resolves.toBeUndefined();
  });
});

describe('clearReminders', () => {
  it('removes both reminders and schedules none', async () => {
    const { source, notifications, calls } = load();
    await source.clearReminders();

    expect(calls.sort()).toEqual([`cancel:${DAILY_REMINDER_ID}`, `cancel:${WEEKLY_REMINDER_ID}`].sort());
    expect(notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });
});

describe('injected faults', () => {
  const arm = (mode: 'on' | 'once') =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('@/dev/faults') as typeof import('@/dev/faults')).setFault('reminder-denied', mode);

  it('refuses the permission, without asking the OS', async () => {
    const { source, notifications } = load();
    notifications.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    arm('on');

    expect(await source.ensureReminderPermission()).toBe(false);
    expect(notifications.getPermissionsAsync).not.toHaveBeenCalled();
    expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('refuses only once when it is a one-shot, and then grants as the OS would', async () => {
    const { source, notifications } = load();
    notifications.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    arm('once');

    expect(await source.ensureReminderPermission()).toBe(false);
    expect(await source.ensureReminderPermission()).toBe(true);
  });

  it('does not stop reminders already scheduled from being changed', async () => {
    const { source, notifications } = load();
    arm('on');

    await source.syncReminders({ dailyMin: DAILY, weeklyMin: null });

    expect(notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  });
});
