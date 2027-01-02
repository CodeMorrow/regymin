import { DAILY_HORIZON_DAYS, DAILY_REMINDER_ID, WEEKLY_REMINDER_ID, REVIEW_WEEKDAY } from '@/lib/reminders';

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
/** Noon on Thursday 22 October 2026, local time: before the 20:15 reminder. */
const NOON = new Date(2026, 9, 22, 12, 0, 0);
const dailyId = (day: string) => `${DAILY_REMINDER_ID}:${day}`;

interface Pending {
  identifier: string;
  /** What comes back with a pending request. A date trigger is stored by iOS as an interval from now, so its
   *  own fire time is not reported; the content, with the `data` we attached, is. */
  content?: { data?: { offsetMin?: number } };
}

/** Lets other work run, as every call into the real native scheduler does. */
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function load(initial: Pending[] = []) {
  jest.resetModules();
  const calls: string[] = [];
  /** What the fake OS holds, kept up to date by schedule and cancel the way the real one is. */
  const pending: Pending[] = [...initial];
  const notifications = {
    SchedulableTriggerInputTypes: { DATE: 'date', WEEKLY: 'weekly' },
    setNotificationHandler: jest.fn(),
    getPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: true })),
    requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
    getAllScheduledNotificationsAsync: jest.fn(async () => {
      await tick();
      return pending.map((p) => ({ identifier: p.identifier, content: p.content }));
    }),
    cancelScheduledNotificationAsync: jest.fn(async (id: string) => {
      await tick();
      calls.push(`cancel:${id}`);
      const at = pending.findIndex((p) => p.identifier === id);
      if (at >= 0) pending.splice(at, 1);
    }),
    // The real one replaces a request with the same identifier, and reports a date trigger's fire time.
    scheduleNotificationAsync: jest.fn(async (request: { identifier: string; content: { data?: { offsetMin?: number } } }) => {
      await tick();
      calls.push(`schedule:${request.identifier}`);
      const at = pending.findIndex((p) => p.identifier === request.identifier);
      if (at >= 0) pending.splice(at, 1);
      pending.push({ identifier: request.identifier, content: { data: request.content.data } });
    }),
  };
  jest.doMock('expo-notifications', () => notifications);

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const source = require('@/lib/reminder-source') as typeof import('@/lib/reminder-source');
  return { source, notifications, calls, pending };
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

describe('isReminderPermissionUnasked', () => {
  it.each([
    ['undetermined', true],
    ['denied', false],
    ['granted', false],
  ])('reads %s as %p, without prompting', async (status, expected) => {
    const { source, notifications } = load();
    const response = { status, granted: status === 'granted', canAskAgain: true };
    notifications.getPermissionsAsync.mockResolvedValue(response);

    expect(await source.isReminderPermissionUnasked()).toBe(expected);
    expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('is false when the permission cannot be read', async () => {
    const { source, notifications } = load();
    notifications.getPermissionsAsync.mockRejectedValue(new Error('native'));

    expect(await source.isReminderPermissionUnasked()).toBe(false);
  });
});

describe('syncReminders', () => {
  const sync = (source: ReturnType<typeof load>['source'], times: { dailyMin: number | null; weeklyMin: number | null }, over = {}) =>
    source.syncReminders(times, { now: NOON, todayLogged: false, ...over });
  const scheduledIds = (calls: string[]) => calls.filter((c) => c.startsWith('schedule:')).map((c) => c.slice(9));

  it('schedules the daily reminder a day at a time, at the chosen time, starting today', async () => {
    const { source, notifications } = load();
    await sync(source, { dailyMin: DAILY, weeklyMin: null });

    expect(notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(DAILY_HORIZON_DAYS);
    expect(notifications.scheduleNotificationAsync).toHaveBeenCalledWith({
      identifier: dailyId('2026-10-22'),
      content: { title: expect.any(String), body: expect.any(String), data: { offsetMin: expect.any(Number) } },
      trigger: { type: 'date', date: new Date(2026, 9, 22, 20, 15, 0) },
    });
    expect(notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({ identifier: dailyId('2026-10-23'), trigger: { type: 'date', date: new Date(2026, 9, 23, 20, 15, 0) } })
    );
  });

  it('leaves today out once today is logged, so you are not asked for what you have done', async () => {
    const { source, calls } = load();
    await sync(source, { dailyMin: DAILY, weeklyMin: null }, { todayLogged: true });

    const ids = scheduledIds(calls);
    expect(ids).not.toContain(dailyId('2026-10-22'));
    expect(ids[0]).toBe(dailyId('2026-10-23'));
    expect(ids).toHaveLength(DAILY_HORIZON_DAYS - 1);
  });

  it('leaves today out when its time has already passed', async () => {
    const { source, calls } = load();
    await sync(source, { dailyMin: DAILY, weeklyMin: null }, { now: new Date(2026, 9, 22, 21, 0, 0) });

    expect(scheduledIds(calls)[0]).toBe(dailyId('2026-10-23'));
  });

  it('schedules the weekly review as a repeat on its weekday at the chosen time', async () => {
    const { source, notifications } = load();
    await sync(source, { dailyMin: null, weeklyMin: WEEKLY });

    expect(notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    expect(notifications.scheduleNotificationAsync).toHaveBeenCalledWith({
      identifier: WEEKLY_REMINDER_ID,
      content: { title: expect.any(String), body: expect.any(String) },
      trigger: { type: 'weekly', weekday: REVIEW_WEEKDAY, hour: 9, minute: 30 },
    });
  });

  it('schedules both when both are set', async () => {
    const { source, calls } = load();
    await sync(source, { dailyMin: DAILY, weeklyMin: WEEKLY });

    const ids = scheduledIds(calls);
    expect(ids).toContain(WEEKLY_REMINDER_ID);
    expect(ids.filter((id) => id.startsWith(`${DAILY_REMINDER_ID}:`))).toHaveLength(DAILY_HORIZON_DAYS);
  });

  it('clears every pending daily reminder, old kind and dated, and the weekly, before scheduling anything', async () => {
    // The pre-existing repeating id, yesterday's leftover, a future dated one, the weekly, and something
    // that is not ours and must be left alone.
    const { source, calls } = load([
      { identifier: DAILY_REMINDER_ID },
      { identifier: dailyId('2026-10-21') },
      { identifier: dailyId('2026-11-30') },
      { identifier: WEEKLY_REMINDER_ID },
      { identifier: 'someone-elses' },
    ]);
    await sync(source, { dailyMin: DAILY, weeklyMin: WEEKLY });

    const firstSchedule = calls.findIndex((c) => c.startsWith('schedule:'));
    expect(calls.slice(0, firstSchedule).sort()).toEqual(
      [
        `cancel:${DAILY_REMINDER_ID}`,
        `cancel:${dailyId('2026-10-21')}`,
        `cancel:${dailyId('2026-11-30')}`,
        `cancel:${WEEKLY_REMINDER_ID}`,
      ].sort()
    );
    expect(calls).not.toContain('cancel:someone-elses');
  });

  it('never stacks: syncing twice leaves one of each', async () => {
    const { source, pending } = load();
    await sync(source, { dailyMin: DAILY, weeklyMin: WEEKLY });
    await sync(source, { dailyMin: DAILY, weeklyMin: WEEKLY });

    expect(pending).toHaveLength(DAILY_HORIZON_DAYS + 1);
    expect(new Set(pending.map((p) => p.identifier)).size).toBe(pending.length);
  });

  it('cancels what is pending and schedules nothing when both are off', async () => {
    const { source, notifications, pending } = load([{ identifier: dailyId('2026-10-23') }, { identifier: WEEKLY_REMINDER_ID }]);
    await sync(source, { dailyMin: null, weeklyMin: null });

    expect(pending).toEqual([]);
    expect(notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('drops a time that is not a real time of day rather than scheduling hour 24', async () => {
    // Scheduling an out-of-range hour fails silently, not loudly.
    const { source, notifications } = load();
    await sync(source, { dailyMin: 24 * 60, weeklyMin: -5 });

    expect(notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('does not schedule on top of a cancel that failed', async () => {
    const { source, notifications } = load([{ identifier: WEEKLY_REMINDER_ID }]);
    notifications.cancelScheduledNotificationAsync.mockRejectedValue(new Error('native'));

    await expect(sync(source, { dailyMin: DAILY, weeklyMin: WEEKLY })).resolves.toBeUndefined();
    expect(notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('does not schedule on top of a list it could not read', async () => {
    const { source, notifications } = load();
    notifications.getAllScheduledNotificationsAsync.mockRejectedValue(new Error('native'));

    await expect(sync(source, { dailyMin: DAILY, weeklyMin: WEEKLY })).resolves.toBeUndefined();
    expect(notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('never takes a settings save down when scheduling fails', async () => {
    const { source, notifications } = load();
    notifications.scheduleNotificationAsync.mockRejectedValue(new Error('native'));

    await expect(sync(source, { dailyMin: DAILY, weeklyMin: WEEKLY })).resolves.toBeUndefined();
  });
});

describe('overlapping work', () => {
  // Each sync lists, cancels and then makes 46 native calls. Started together they interleaved freely: both
  // listed, both cancelled, both scheduled, and the end state was the union of the two plans -- a reminder
  // switched off that still fired, or today's back after it was logged. Work is now one at a time, in the
  // order it was asked for, so the last request decides.
  const sync = (source: ReturnType<typeof load>['source'], times: { dailyMin: number | null; weeklyMin: number | null }, over = {}) =>
    source.syncReminders(times, { now: NOON, todayLogged: false, ...over });

  it('lets the last request win when a switch is turned on and then straight off', async () => {
    const { source, pending } = load();

    await Promise.all([sync(source, { dailyMin: DAILY, weeklyMin: WEEKLY }), source.clearReminders()]);

    expect(pending).toEqual([]);
  });

  it('lets the last request win when today is logged during an earlier sync', async () => {
    const { source, pending } = load();

    await Promise.all([
      sync(source, { dailyMin: DAILY, weeklyMin: null }, { todayLogged: false }),
      sync(source, { dailyMin: DAILY, weeklyMin: null }, { todayLogged: true }),
    ]);

    expect(pending.map((p) => p.identifier)).not.toContain(dailyId('2026-10-22'));
    expect(pending).toHaveLength(DAILY_HORIZON_DAYS - 1);
  });

  it('lets a reconcile that started first not undo a sync asked for after it', async () => {
    const { source, notifications, pending } = load();
    notifications.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });

    await Promise.all([
      source.reconcileReminders({ dailyMin: DAILY, weeklyMin: null }, { now: NOON, todayLogged: false }),
      source.clearReminders(),
    ]);

    expect(pending).toEqual([]);
  });

  it('keeps going after a piece of work REJECTS, which a settings read that throws really does', async () => {
    // syncRemindersUnlocked catches everything, so the test above never produces a rejecting piece. The database
    // read in front of a sync can, and with a queue that stayed rejected it would jam every later change.
    const { source, pending } = load();

    await expect(source.runReminderWork(() => Promise.reject(new Error('database is locked')))).rejects.toThrow('database is locked');
    await sync(source, { dailyMin: DAILY, weeklyMin: null });

    expect(pending).toHaveLength(DAILY_HORIZON_DAYS);
  });

  it('moves on from a piece that never finishes, so one hung native call cannot block every later change', async () => {
    // A hang is very unlikely, but the cost would be the rest of the app run: Save stuck on "Saving", the switches
    // held, the keeper silent. A piece gets REMINDER_WORK_TIMEOUT_MS and then the queue goes on.
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    try {
      const { source, notifications, pending } = load();
      notifications.getAllScheduledNotificationsAsync.mockImplementationOnce(() => new Promise(() => {}));

      const stuck = sync(source, { dailyMin: DAILY, weeklyMin: null });
      const stuckResult = stuck.catch((e: Error) => e);
      const next = sync(source, { dailyMin: DAILY, weeklyMin: null });

      await jest.advanceTimersByTimeAsync(source.REMINDER_WORK_TIMEOUT_MS);

      expect(((await stuckResult) as Error).message).toMatch(/timed out/i);
      await next;
      expect(pending).toHaveLength(DAILY_HORIZON_DAYS);
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not let a piece that timed out schedule anything when it wakes up', async () => {
    // The stalled piece is abandoned, not stopped. If it woke after a later piece had cleared the schedule, it
    // would put the old plan back.
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    try {
      const { source, notifications, pending } = load();
      let wake!: () => void;
      notifications.getAllScheduledNotificationsAsync.mockImplementationOnce(
        () => new Promise((resolve) => { wake = () => resolve([]); })
      );

      const stuck = sync(source, { dailyMin: DAILY, weeklyMin: null }).catch(() => {});
      const next = sync(source, { dailyMin: null, weeklyMin: null });
      await jest.advanceTimersByTimeAsync(source.REMINDER_WORK_TIMEOUT_MS);
      await next;
      wake();
      await stuck;
      for (let i = 0; i < 5; i++) await tick();

      expect(pending).toEqual([]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not let a piece that timed out cancel what the next piece scheduled when it wakes', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    try {
      const { source, notifications, pending } = load();
      let wake!: () => void;
      // What the stalled piece listed before it stalled: the very ids the next piece is about to schedule.
      const listed = ['2026-10-22', '2026-10-23'].map((day) => ({ identifier: dailyId(day), content: undefined }));
      notifications.getAllScheduledNotificationsAsync.mockImplementationOnce(
        () => new Promise((resolve) => { wake = () => resolve(listed); })
      );

      const stuck = sync(source, { dailyMin: DAILY, weeklyMin: null }).catch(() => {});
      const next = sync(source, { dailyMin: DAILY, weeklyMin: null });
      await jest.advanceTimersByTimeAsync(source.REMINDER_WORK_TIMEOUT_MS);
      await next;
      wake();
      await stuck;
      for (let i = 0; i < 5; i++) await tick();

      expect(pending).toHaveLength(DAILY_HORIZON_DAYS);
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not time out work that finishes, or leave a timer behind', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    try {
      const { source } = load();

      await sync(source, { dailyMin: DAILY, weeklyMin: null });

      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps going after a piece of work fails, so one failure cannot jam every later one', async () => {
    const { source, notifications, pending } = load();
    notifications.getAllScheduledNotificationsAsync.mockRejectedValueOnce(new Error('native'));

    await sync(source, { dailyMin: DAILY, weeklyMin: null });
    await sync(source, { dailyMin: DAILY, weeklyMin: null });

    expect(pending).toHaveLength(DAILY_HORIZON_DAYS);
  });

  it('never leaves a duplicate identifier pending, however the calls overlap', async () => {
    const { source, pending } = load();

    await Promise.all([
      sync(source, { dailyMin: DAILY, weeklyMin: WEEKLY }),
      sync(source, { dailyMin: DAILY + 30, weeklyMin: WEEKLY }),
      sync(source, { dailyMin: DAILY, weeklyMin: WEEKLY }),
    ]);

    expect(new Set(pending.map((p) => p.identifier)).size).toBe(pending.length);
  });
});

describe('a reminder that fails to schedule', () => {
  it('does not strand the ones after it', async () => {
    // Today's time can pass between planning and the native call, which the OS refuses; the rest must go on.
    const { source, notifications, pending } = load();
    notifications.scheduleNotificationAsync.mockRejectedValueOnce(new Error('trigger in the past'));

    await source.syncReminders({ dailyMin: DAILY, weeklyMin: WEEKLY }, { now: NOON, todayLogged: false });

    expect(pending).toHaveLength(DAILY_HORIZON_DAYS);
  });
});

describe('a window that crosses a daylight-saving change', () => {
  // The offset differs between days inside the horizon, so a reconcile that compared the wrong things would find a
  // mismatch on every foreground and rewrite 46 notifications each time.
  const granted = (n: ReturnType<typeof load>['notifications']) =>
    n.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });

  // Runs in whatever zone the suite runs in (CI runs UTC, Tokyo and Los Angeles); jest's process.env is a copy, so
  // setting TZ inside a test would not change the real zone.
  it('settles after one sync and is quiet from then on', async () => {
    const offsets = new Set<number>();
    for (const start of [new Date(2026, 9, 22, 12, 0, 0), new Date(2027, 1, 20, 12, 0, 0)]) {
      const { source, notifications, calls, pending } = load();
      granted(notifications);
      await source.syncReminders({ dailyMin: DAILY, weeklyMin: WEEKLY }, { now: start, todayLogged: false });
      for (const p of pending) if (p.content?.data?.offsetMin != null) offsets.add(p.content.data.offsetMin);
      calls.length = 0;

      expect(await source.reconcileReminders({ dailyMin: DAILY, weeklyMin: WEEKLY }, { now: start, todayLogged: false })).toBe('ok');
      expect(await source.reconcileReminders({ dailyMin: DAILY, weeklyMin: WEEKLY }, { now: start, todayLogged: false })).toBe('ok');
      expect(calls).toEqual([]);
    }
    // Where the zone has daylight saving, the two windows differ in offset, so the compare was made across a change.
    const hasDst = new Date(2026, 0, 1).getTimezoneOffset() !== new Date(2026, 6, 1).getTimezoneOffset();
    expect(offsets.size).toBe(hasDst ? 2 : 1);
  });
});

describe('the clock a reminder was planned for', () => {
  // The daily reminders are scheduled at an absolute instant (iOS keeps a date trigger as an interval from now).
  // If the phone changes timezone, the same ids are pending at the wrong wall-clock time. A pending request does
  // not report its own fire time, so each reminder carries the UTC offset it was planned for, and reconcile
  // compares that.
  const granted = (n: ReturnType<typeof load>['notifications']) =>
    n.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
  const offsetNow = () => -new Date(2026, 9, 22, 20, 15).getTimezoneOffset();

  it('stamps each daily reminder with the offset it was planned for', async () => {
    const { source, pending } = load();
    await source.syncReminders({ dailyMin: DAILY, weeklyMin: WEEKLY }, { now: NOON, todayLogged: false });

    const daily = pending.filter((p) => p.identifier.startsWith(`${DAILY_REMINDER_ID}:`));
    expect(daily).toHaveLength(DAILY_HORIZON_DAYS);
    expect(daily[0].content!.data!.offsetMin).toBe(offsetNow());
  });

  it('rewrites the schedule when the phone is in another timezone, though the days are the same', async () => {
    const { source, notifications, pending } = load();
    granted(notifications);
    await source.syncReminders({ dailyMin: DAILY, weeklyMin: null }, { now: NOON, todayLogged: false });
    // As if scheduled while the phone was an hour east.
    for (const p of pending) p.content = { data: { offsetMin: p.content!.data!.offsetMin! + 60 } };

    const result = await source.reconcileReminders({ dailyMin: DAILY, weeklyMin: null }, { now: NOON, todayLogged: false });

    expect(result).toBe('synced');
    expect(pending[0].content!.data!.offsetMin).toBe(offsetNow());
  });

  it('leaves it alone when the offset still matches', async () => {
    const { source, notifications, calls } = load();
    granted(notifications);
    await source.syncReminders({ dailyMin: DAILY, weeklyMin: null }, { now: NOON, todayLogged: false });
    calls.length = 0;

    expect(await source.reconcileReminders({ dailyMin: DAILY, weeklyMin: null }, { now: NOON, todayLogged: false })).toBe('ok');
    expect(calls).toEqual([]);
  });

  it('does not thrash on a pending request that carries no offset, such as one scheduled by an older build', async () => {
    const { source, notifications, pending, calls } = load();
    granted(notifications);
    await source.syncReminders({ dailyMin: DAILY, weeklyMin: null }, { now: NOON, todayLogged: false });
    for (const p of pending) p.content = undefined;
    calls.length = 0;

    expect(await source.reconcileReminders({ dailyMin: DAILY, weeklyMin: null }, { now: NOON, todayLogged: false })).toBe('ok');
    expect(calls).toEqual([]);
  });
});

describe('getReminderPermission', () => {
  it('reports what the OS already says, without ever prompting', async () => {
    const { source, notifications } = load();
    notifications.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    expect(await source.getReminderPermission()).toBe(true);

    notifications.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
    expect(await source.getReminderPermission()).toBe(false);
    expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('is false, not a crash, when the permission API throws', async () => {
    const { source, notifications } = load();
    notifications.getPermissionsAsync.mockRejectedValue(new Error('native'));
    expect(await source.getReminderPermission()).toBe(false);
  });
});

describe('reconcileReminders', () => {
  // Run at launch and when the app returns to the foreground. It never asks for permission: a prompt
  // before you have any reason to want one is the fastest route to a permanent denial.
  const reconcile = (source: ReturnType<typeof load>['source'], times: { dailyMin: number | null; weeklyMin: number | null }, over = {}) =>
    source.reconcileReminders(times, { now: NOON, todayLogged: false, ...over });
  const granted = (n: ReturnType<typeof load>['notifications']) =>
    n.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });

  it('schedules what is missing when the phone has nothing, as after a restore from another device', async () => {
    const { source, notifications, pending } = load();
    granted(notifications);

    expect(await reconcile(source, { dailyMin: DAILY, weeklyMin: WEEKLY })).toBe('synced');

    expect(pending).toHaveLength(DAILY_HORIZON_DAYS + 1);
  });

  it('does nothing when what is pending already matches', async () => {
    const { source, notifications, calls } = load();
    granted(notifications);
    await source.syncReminders({ dailyMin: DAILY, weeklyMin: WEEKLY }, { now: NOON, todayLogged: false });
    calls.length = 0;

    expect(await reconcile(source, { dailyMin: DAILY, weeklyMin: WEEKLY })).toBe('ok');

    expect(calls).toEqual([]);
  });

  it('rolls the window forward when a day has passed', async () => {
    const { source, notifications, pending } = load();
    granted(notifications);
    await source.syncReminders({ dailyMin: DAILY, weeklyMin: null }, { now: NOON, todayLogged: false });

    const result = await reconcile(source, { dailyMin: DAILY, weeklyMin: null }, { now: new Date(2026, 9, 23, 12, 0, 0) });

    expect(result).toBe('synced');
    expect(pending.map((p) => p.identifier)).toContain(dailyId('2026-11-21'));
    expect(pending.map((p) => p.identifier)).not.toContain(dailyId('2026-10-22'));
  });

  it('takes today off once today has been logged, and puts it back if the day is cleared', async () => {
    const { source, notifications, pending } = load();
    granted(notifications);
    await source.syncReminders({ dailyMin: DAILY, weeklyMin: null }, { now: NOON, todayLogged: false });
    expect(pending.map((p) => p.identifier)).toContain(dailyId('2026-10-22'));

    await reconcile(source, { dailyMin: DAILY, weeklyMin: null }, { todayLogged: true });
    expect(pending.map((p) => p.identifier)).not.toContain(dailyId('2026-10-22'));

    await reconcile(source, { dailyMin: DAILY, weeklyMin: null }, { todayLogged: false });
    expect(pending.map((p) => p.identifier)).toContain(dailyId('2026-10-22'));
  });

  it('cancels what is pending when the settings say off, as after a restore with reminders off', async () => {
    const { source, notifications, pending } = load([{ identifier: dailyId('2026-10-23') }, { identifier: WEEKLY_REMINDER_ID }]);
    granted(notifications);

    expect(await reconcile(source, { dailyMin: null, weeklyMin: null })).toBe('synced');

    expect(pending).toEqual([]);
  });

  it('says it is blocked, and schedules nothing, when reminders are wanted but iOS has refused', async () => {
    const { source, notifications, calls } = load();
    notifications.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });

    expect(await reconcile(source, { dailyMin: DAILY, weeklyMin: null })).toBe('blocked');

    expect(calls).toEqual([]);
    expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('does not touch permission, or anything, when nothing is wanted and nothing is pending', async () => {
    const { source, notifications, calls } = load();

    expect(await reconcile(source, { dailyMin: null, weeklyMin: null })).toBe('ok');

    expect(calls).toEqual([]);
    expect(notifications.getPermissionsAsync).not.toHaveBeenCalled();
  });

  it('leaves something that is not ours alone', async () => {
    const { source, notifications, pending } = load([{ identifier: 'someone-elses' }]);
    granted(notifications);

    await reconcile(source, { dailyMin: DAILY, weeklyMin: null });

    expect(pending.map((p) => p.identifier)).toContain('someone-elses');
  });

  it('never throws, and says it did nothing, when the OS fails', async () => {
    const { source, notifications } = load();
    granted(notifications);
    notifications.getAllScheduledNotificationsAsync.mockRejectedValue(new Error('native'));

    await expect(reconcile(source, { dailyMin: DAILY, weeklyMin: null })).resolves.toBe('ok');
  });
});

describe('clearReminders', () => {
  it('removes every pending reminder of ours and schedules none', async () => {
    const { source, notifications, pending } = load([
      { identifier: DAILY_REMINDER_ID },
      { identifier: dailyId('2026-10-23') },
      { identifier: WEEKLY_REMINDER_ID },
    ]);
    await source.clearReminders();

    expect(pending).toEqual([]);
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

    await source.syncReminders({ dailyMin: DAILY, weeklyMin: null }, { now: NOON, todayLogged: false });

    expect(notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(DAILY_HORIZON_DAYS);
  });
});
