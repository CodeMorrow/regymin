import {
  DAILY_HORIZON_DAYS,
  WATER_HORIZON_DAYS,
  plannedWaterReminders,
} from '@/lib/reminders';

/** Noon on Thursday 22 October 2026, local time. */
const NOON = new Date(2026, 9, 22, 12, 0, 0);
const plan = (over: Partial<Parameters<typeof plannedWaterReminders>[0]> = {}) =>
  plannedWaterReminders({ goal: 100, drunk: 40, now: NOON, ...over });
const on = (day: string, planned = plan()) => planned.filter((p) => p.id.startsWith(`regymin-water:${day}:`));
const clock = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;

describe('plannedWaterReminders', () => {
  it('runs from 8am to 8pm every 90 minutes, three days ahead', () => {
    const planned = plan();
    expect(on('2026-10-23', planned).map((p) => clock(p.at))).toEqual([
      '8:00', '9:30', '11:00', '12:30', '14:00', '15:30', '17:00', '18:30', '20:00',
    ]);
    expect(on('2026-10-23', planned)[1].id).toBe('regymin-water:2026-10-23:0930');
    expect(WATER_HORIZON_DAYS).toBe(3);
    expect(new Set(planned.map((p) => p.id.split(':')[1]))).toEqual(new Set(['2026-10-22', '2026-10-23', '2026-10-24']));
  });

  it('asks for what is left over the reminders left, at most 20 oz', () => {
    expect(on('2026-10-22').map((p) => p.oz)).toEqual([10, 12, 15, 20, 20, 20]);
    expect(on('2026-10-22')[0]).toMatchObject({ title: 'Water', body: 'Drink about 10 oz. 40 of 100 oz so far.' });
  });

  it('claims no total for a day it has not seen', () => {
    expect(on('2026-10-23')[0].body).toBe("Drink about 11 oz. Today's goal is 100 oz.");
    expect(on('2026-10-23').map((p) => p.oz)).toEqual([11, 13, 14, 17, 20, 20, 20, 20, 20]);
    expect(on('2026-10-22', plan({ drunk: null }))[0].body).toBe("Drink about 17 oz. Today's goal is 100 oz.");
  });

  it('stops for today once the goal is reached, and not for tomorrow', () => {
    for (const drunk of [100, 130]) {
      expect(on('2026-10-22', plan({ drunk }))).toEqual([]);
      expect(on('2026-10-23', plan({ drunk }))).toHaveLength(9);
    }
    expect(on('2026-10-22', plan({ drunk: 99.8 })).map((p) => p.oz)).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it('leaves out a time that has passed', () => {
    const at = (minute: number, second: number) => on('2026-10-22', plan({ now: new Date(2026, 9, 22, 12, minute, second) }));
    expect(at(29, 58)).toHaveLength(6);
    expect(on('2026-10-22', plan({ now: new Date(2026, 9, 22, 12, 29, 59, 500) }))).toHaveLength(5);
  });

  it('carries the offset it was planned for', () => {
    const [first] = plan();
    expect(first.offsetMin).toBe(-first.at.getTimezoneOffset());
  });

  it('never says what was missed', () => {
    for (const { title, body } of [...plan(), ...plan({ drunk: 0 }), ...plan({ drunk: null })]) {
      expect(`${title} ${body}`).not.toMatch(/miss|forg|behind|haven|still|yet|only/i);
    }
  });

  it('fits under the 64 pending notifications iOS keeps, with the daily and weekly ones', () => {
    expect(DAILY_HORIZON_DAYS).toBe(30);
    expect(DAILY_HORIZON_DAYS + 1 + plan({ now: new Date(2026, 9, 22, 0, 0) }).length).toBeLessThanOrEqual(64);
  });
});

describe('the OS schedule', () => {
  interface Request {
    identifier: string;
    content: { body: string; categoryIdentifier?: string; data?: { offsetMin?: number; oz?: number } };
  }

  function load() {
    jest.resetModules();
    const pending: Request[] = [];
    const notifications = {
      SchedulableTriggerInputTypes: { DATE: 'date', WEEKLY: 'weekly' },
      setNotificationHandler: jest.fn(),
      getPermissionsAsync: jest.fn(async () => ({ granted: true })),
      setNotificationCategoryAsync: jest.fn(async () => {}),
      getAllScheduledNotificationsAsync: jest.fn(async () => [...pending]),
      cancelScheduledNotificationAsync: jest.fn(async (id: string) => {
        pending.splice(pending.findIndex((p) => p.identifier === id), 1);
      }),
      scheduleNotificationAsync: jest.fn(async (request: Request) => {
        pending.push(request);
      }),
    };
    jest.doMock('expo-notifications', () => notifications);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const source = require('@/lib/reminder-source') as typeof import('@/lib/reminder-source');
    return { source, notifications, pending };
  }

  const OFF = { dailyMin: null, weeklyMin: null };
  const ctx = (drunk: number) => ({ now: NOON, water: { goal: 100, drunk } });
  const water = (pending: Request[]) => pending.filter((p) => p.identifier.startsWith('regymin-water:'));

  it('schedules each one with buttons naming its own amount', async () => {
    const { source, notifications, pending } = load();
    await source.syncReminders(OFF, ctx(40));

    const first = pending.find((p) => p.identifier === 'regymin-water:2026-10-22:1230')!;
    expect(first.content).toMatchObject({ categoryIdentifier: 'water10', data: { oz: 10 } });
    expect(notifications.setNotificationCategoryAsync).toHaveBeenCalledWith('water10', [
      { identifier: 'drank', buttonTitle: 'Drank 10 oz', options: { opensAppToForeground: true } },
      { identifier: 'half', buttonTitle: 'Drank half', options: { opensAppToForeground: true } },
    ]);
    const used = new Set(water(pending).map((p) => p.content.categoryIdentifier));
    expect(notifications.setNotificationCategoryAsync).toHaveBeenCalledTimes(used.size);
  });

  it('still reminds when the buttons cannot be set up', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { source, notifications, pending } = load();
    notifications.setNotificationCategoryAsync.mockRejectedValue(new Error('native'));
    await source.syncReminders(OFF, ctx(40));
    expect(water(pending)).toHaveLength(24);
  });

  it('clears them all when water reminders are off', async () => {
    const { source, pending } = load();
    await source.syncReminders(OFF, ctx(40));
    await source.syncReminders(OFF, { now: NOON, water: null });
    expect(pending).toEqual([]);
  });

  it('rewrites them when the amount drunk has moved, and otherwise leaves them', async () => {
    const { source, pending } = load();
    await source.syncReminders(OFF, ctx(40));

    expect(await source.reconcileReminders(OFF, ctx(40))).toBe('ok');
    expect(await source.reconcileReminders(OFF, ctx(52))).toBe('synced');
    expect(water(pending)[0].content.body).toContain('52 of 100 oz');
  });
});
