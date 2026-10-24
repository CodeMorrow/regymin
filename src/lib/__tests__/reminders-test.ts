import {
  DEFAULT_DAILY_REMINDER_MIN,
  DAILY_HORIZON_DAYS,
  DAILY_REMINDER_ID,
  DEFAULT_WEEKLY_REMINDER_MIN,
  REVIEW_WEEKDAY,
  dailyReminderContent,
  formatTimeOfDay,
  parseTimeOfDay,
  plannedDailyReminders,
  reminderTriggers,
  weeklyReminderContent,
} from '@/lib/reminders';

describe('parseTimeOfDay', () => {
  it('reads 24-hour clock time as minutes past midnight', () => {
    expect(parseTimeOfDay('19:30')).toBe(19 * 60 + 30);
    expect(parseTimeOfDay('00:00')).toBe(0);
  });

  it('accepts a single-digit hour', () => {
    expect(parseTimeOfDay('9:05')).toBe(9 * 60 + 5);
  });

  it('rejects a time that is not one', () => {
    expect(parseTimeOfDay('24:00')).toBeNull();
    expect(parseTimeOfDay('19:60')).toBeNull();
    expect(parseTimeOfDay('7pm')).toBeNull();
    expect(parseTimeOfDay('')).toBeNull();
    expect(parseTimeOfDay('-1:00')).toBeNull();
  });

  it('round-trips through the display format', () => {
    for (const minutes of [0, 5, 540, 1170, 1439]) {
      expect(parseTimeOfDay(formatTimeOfDay(minutes, { clock24: true }))).toBe(minutes);
    }
  });
});

describe('formatTimeOfDay', () => {
  it('writes a 12-hour clock by default, which is what the phone shows', () => {
    expect(formatTimeOfDay(1170)).toBe('7:30 PM');
    expect(formatTimeOfDay(540)).toBe('9:00 AM');
  });

  it('writes midnight and noon the way people say them', () => {
    // 0:00 AM and 12:00 PM are both wrong in one direction or the other.
    expect(formatTimeOfDay(0)).toBe('12:00 AM');
    expect(formatTimeOfDay(720)).toBe('12:00 PM');
  });

  it('pads the minutes', () => {
    expect(formatTimeOfDay(545)).toBe('9:05 AM');
  });

  it('has nothing to show when reminders are off', () => {
    // Null is off, rather than a separate boolean that could disagree with the time.
    expect(formatTimeOfDay(null)).toBe('Off');
  });
});

describe('reminderTriggers', () => {
  it('schedules nothing when both are off', () => {
    expect(reminderTriggers({ dailyMin: null, weeklyMin: null })).toEqual([]);
  });

  it('leaves the daily reminder to plannedDailyReminders, which knows about today', () => {
    // A repeating daily trigger cannot skip one day, so the daily reminder is planned a day at a time.
    expect(reminderTriggers({ dailyMin: 19 * 60 + 30, weeklyMin: null })).toEqual([]);
  });

  it('schedules the weekly one on the day the review actually becomes available', () => {
    // The review reports the *previous* complete week, so it only exists once the week has
    // ended. Reminding on any other day points at a screen that says "not enough history".
    const [trigger] = reminderTriggers({ dailyMin: null, weeklyMin: 9 * 60 });
    expect(trigger).toMatchObject({ kind: 'weekly', weekday: REVIEW_WEEKDAY, hour: 9, minute: 0 });
  });

  it('gives each trigger a stable identifier so it can be replaced rather than duplicated', () => {
    // Rescheduling happens on every save. Without stable ids the phone would accumulate a
    // new notification each time and fire a dozen at once.
    const first = reminderTriggers({ dailyMin: 1170, weeklyMin: 540 });
    const second = reminderTriggers({ dailyMin: 600, weeklyMin: 400 });
    expect(first.map((t) => t.id)).toEqual(second.map((t) => t.id));
    expect(first.map((t) => t.id)).toEqual(['regymin-weekly-review']);
  });

  it('refuses a time outside the day rather than scheduling something impossible', () => {
    expect(reminderTriggers({ dailyMin: null, weeklyMin: 1440 })).toEqual([]);
    expect(reminderTriggers({ dailyMin: null, weeklyMin: -30 })).toEqual([]);
  });
});

describe('plannedDailyReminders', () => {
  // Local time, as the phone's clock is: noon on Thursday 22 October 2026.
  const NOON = new Date(2026, 9, 22, 12, 0, 0);
  const plan = (over: Partial<Parameters<typeof plannedDailyReminders>[0]> = {}) =>
    plannedDailyReminders({ dailyMin: 20 * 60 + 15, now: NOON, todayLogged: false, ...over });

  it('is one reminder for each of the next days at the chosen time, starting today', () => {
    const planned = plan();
    expect(planned).toHaveLength(DAILY_HORIZON_DAYS);
    expect(planned[0]).toMatchObject({ id: `${DAILY_REMINDER_ID}:2026-10-22` });
    expect(planned[0].at).toEqual(new Date(2026, 9, 22, 20, 15, 0));
    expect(planned[1].at).toEqual(new Date(2026, 9, 23, 20, 15, 0));
    expect(planned[DAILY_HORIZON_DAYS - 1].id).toBe(`${DAILY_REMINDER_ID}:2026-12-05`);
  });

  it('records the UTC offset each one was planned for, so a timezone change can be noticed', () => {
    for (const p of plan()) expect(p.offsetMin).toBe(-p.at.getTimezoneOffset());
  });

  it('leaves today out once today is logged, and keeps tomorrow on', () => {
    const planned = plan({ todayLogged: true });
    expect(planned[0].id).toBe(`${DAILY_REMINDER_ID}:2026-10-23`);
    expect(planned).toHaveLength(DAILY_HORIZON_DAYS - 1);
  });

  it('leaves out an occurrence under a second away, which the OS would refuse as already past', () => {
    // Planned at 19:59:59.5 for 20:00:00, the native call can land after the instant and throw.
    const nearly = plan({ now: new Date(2026, 9, 22, 20, 14, 59, 500) });
    expect(nearly[0].id).toBe(`${DAILY_REMINDER_ID}:2026-10-23`);
    expect(plan({ now: new Date(2026, 9, 22, 20, 14, 58) })[0].id).toBe(`${DAILY_REMINDER_ID}:2026-10-22`);
  });

  it('leaves today out when its time has already passed, whether or not it is logged', () => {
    const late = plan({ now: new Date(2026, 9, 22, 21, 0, 0) });
    expect(late[0].id).toBe(`${DAILY_REMINDER_ID}:2026-10-23`);
    // Exactly at the time is not in the future either.
    expect(plan({ now: new Date(2026, 9, 22, 20, 15, 0) })[0].id).toBe(`${DAILY_REMINDER_ID}:2026-10-23`);
    expect(plan({ now: new Date(2026, 9, 22, 20, 14, 59) })[0].id).toBe(`${DAILY_REMINDER_ID}:2026-10-22`);
  });

  it('is empty when reminders are off or the time is not a real time of day', () => {
    expect(plan({ dailyMin: null })).toEqual([]);
    expect(plan({ dailyMin: 1440 })).toEqual([]);
    expect(plan({ dailyMin: -1 })).toEqual([]);
  });

  it('keeps the chosen clock time across a daylight-saving change', () => {
    // US clocks go back on 1 November 2026: a day is 25 hours long. Adding 24 hours would drift the
    // reminder an hour; it is built from the local calendar day instead.
    const planned = plan({ now: new Date(2026, 9, 30, 12, 0, 0) });
    const nov2 = planned.find((p) => p.id.endsWith('2026-11-02'))!;
    expect(nov2.at.getHours()).toBe(20);
    expect(nov2.at.getMinutes()).toBe(15);
  });

  it('says what is waiting and never what was missed, on every one', () => {
    for (const p of plan()) {
      expect(p.title).toBe(dailyReminderContent().title);
      expect(p.body).toBe(dailyReminderContent().body);
    }
  });
});

describe('what the reminders actually say', () => {
  it('asks rather than accuses', () => {
    // The one rule these have to follow. GOALS.md rules out "no notification asking where
    // you were", and a prompt is only compatible with that if it never implies a failure.
    const ACCUSING = /forgot|missed|still|haven't|didn't|again|behind|streak|don't lose/i;
    for (const content of [dailyReminderContent(), weeklyReminderContent()]) {
      expect(content.title.length).toBeGreaterThan(0);
      expect(content.body.length).toBeGreaterThan(0);
      expect(ACCUSING.test(content.title)).toBe(false);
      expect(ACCUSING.test(content.body)).toBe(false);
    }
  });

  it('says what is waiting rather than what you owe', () => {
    expect(weeklyReminderContent().body).toMatch(/ready|waiting|in/i);
  });

  it('keeps them short enough to read on a lock screen', () => {
    for (const content of [dailyReminderContent(), weeklyReminderContent()]) {
      expect(content.title.length).toBeLessThanOrEqual(40);
      expect(content.body.length).toBeLessThanOrEqual(110);
    }
  });
});

describe('the defaults', () => {
  it('suggests an evening time for the daily log', () => {
    // The day's numbers are not final until the day is over.
    expect(DEFAULT_DAILY_REMINDER_MIN).toBeGreaterThanOrEqual(17 * 60);
    expect(DEFAULT_DAILY_REMINDER_MIN).toBeLessThanOrEqual(21 * 60);
  });

  it('suggests a morning time for the weekly review', () => {
    expect(DEFAULT_WEEKLY_REMINDER_MIN).toBeGreaterThanOrEqual(7 * 60);
    expect(DEFAULT_WEEKLY_REMINDER_MIN).toBeLessThanOrEqual(11 * 60);
  });

  it('points the weekly reminder at Monday, matching the week the app measures', () => {
    // Every summary in the app keys off a Monday start, so the review for last week appears
    // on a Monday.
    expect(REVIEW_WEEKDAY).toBe(2);
  });
});
