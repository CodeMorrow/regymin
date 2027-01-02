import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';

import BackupScreen from '@/app/(tabs)/settings/backup';
import BodyScreen from '@/app/(tabs)/settings/body';
import ProgramScreen from '@/app/(tabs)/settings/program';
import RemindersScreen from '@/app/(tabs)/settings/reminders';
import ScheduleScreen from '@/app/(tabs)/settings/schedule';
import { EQUIPMENT } from '@/constants/exercises';
import { createTestDb } from '@/db/__tests__/test-db';
import {
  getSettings,
  listAllLiftEntries,
  listDailyEntries,
  setHealthSyncEnabled,
  setWaterSettings,
  upsertDailyEntry,
  upsertLiftEntry,
} from '@/db/queries';
import { migrateDbIfNeeded } from '@/db/schema';
import { buildBackup, encodeBackup, parseBackup, type BackupPayload } from '@/lib/cloud-backup';
import { rescheduleReminders } from '@/lib/reminder-schedule';
import { clearReminders, ensureReminderPermission } from '@/lib/reminder-source';

/**
 * The Settings screens over a real, migrated database.
 *
 * settings-screen-test mocks `@/db/queries`, so what a Save, Reset or restore leaves in the database,
 * and what the screens then read back, was not observed. Only the platform is faked here.
 */

let mockDb: ReturnType<typeof createTestDb>;
let mockFile: BackupPayload;
let mockHasHealth = true;
/** One per mounted focus effect: running them all is leaving the tab and coming back. */
const mockVisits = new Set<(next: (visit: number) => number) => void>();

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn() }),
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
jest.mock('@/components/cloud-backup-card', () => ({ CloudBackupCard: () => null }));
jest.mock('@/lib/cloud-auth', () => ({ recordBackupAt: jest.fn(async () => {}) }));
jest.mock('@/lib/upgrade-copy', () => ({ findUpgradeCopy: () => null, deleteUpgradeCopies: () => {} }));
jest.mock('@/lib/db-file', () => ({ pickDatabaseFile: async () => ({ ok: true, payload: mockFile }) }));
jest.mock('@/lib/reminder-schedule', () => ({ rescheduleReminders: jest.fn(async () => {}) }));
jest.mock('@/lib/reminder-source', () => ({
  isReminderPermissionUnasked: jest.fn(async () => false),
  ensureReminderPermission: jest.fn(async () => true),
  getReminderPermission: jest.fn(async () => true),
  clearReminders: jest.fn(async () => {}),
}));
jest.mock('@/lib/health-source', () => ({
  isHealthAvailable: () => mockHasHealth,
  requestHealthAccess: jest.fn(async () => true),
  readHealthDay: jest.fn(),
}));

const freshDb = async () => {
  const db = createTestDb();
  await migrateDbIfNeeded(db);
  return db;
};

beforeEach(async () => {
  jest.clearAllMocks();
  mockDb = await freshDb();
  mockHasHealth = true;
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

const field = (label: string) => screen.getByLabelText(label);
const type = (label: string, text: string) => fireEvent.changeText(field(label), text);
const press = (label: string) => fireEvent.press(field(label));
const flip = (label: string, on: boolean) => fireEvent(field(label), 'valueChange', on);
const ready = () => waitFor(() => expect(screen.getByRole('button', { name: /^Saved?$/ })).toBeEnabled());
const open = async (ui: React.ReactElement) => {
  await cleanup();
  await render(ui);
  await ready();
};
const openReminders = async () => {
  await cleanup();
  await render(<RemindersScreen />);
  await waitFor(() => expect(field('Log today')).toBeEnabled());
};
const comeBack = async () => {
  await act(async () => mockVisits.forEach((setVisit) => setVisit((visit) => visit + 1)));
  await ready();
};
const save = async () => {
  await fireEvent.press(screen.getByRole('button', { name: /^Saved?$/ }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Saved' })).toBeEnabled());
};
/** Presses a button on the last alert. */
const answer = (text: string) =>
  act(async () => {
    jest.mocked(Alert.alert).mock.calls.at(-1)![2]!.find((b) => b.text === text)!.onPress!();
  });
const everything = async () => ({
  days: await listDailyEntries(mockDb),
  lifts: await listAllLiftEntries(mockDb),
  settings: await getSettings(mockDb),
});

const log = async (db: typeof mockDb, date: string, weight: number) => {
  await upsertDailyEntry(db, { date, weight });
  await upsertLiftEntry(db, {
    date,
    dayType: 'Full Body',
    exerciseName: 'Goblet Squat',
    weight: 55,
    loadLabel: null,
    reps: '8',
    variation: null,
    assisted: false,
    rir: null,
  });
};

describe('Save', () => {
  it('keeps the body fields, a surplus and a blank included, and leaves the rest of the row alone', async () => {
    await mockDb.runAsync("UPDATE settings SET training_time = '6pm', health_sync_enabled = 1, start_weight = 240");
    await open(<BodyScreen />);
    await type('Daily deficit in cal', '-300');
    await type('Goal weight in lb', '195.5');
    await type('Starting weight in lb', '');
    await type('Height in in', '74');
    await type('Age in yr', '37');
    await save();

    expect(await getSettings(mockDb)).toMatchObject({
      deficitTarget: -300,
      goalWeight: 195.5,
      startWeight: null,
      heightInches: 74,
      age: 37,
      trainingTime: '6pm',
      healthSyncEnabled: true,
    });
    await open(<BodyScreen />);
    expect(field('Daily deficit in cal').props.value).toBe('-300');
    expect(field('Starting weight in lb').props.value).toBe('');

    await type('Daily deficit in cal', '0');
    await save();
    await open(<BodyScreen />);
    expect(field('Daily deficit in cal').props.value).toBe('0');
  });

  it('keeps the schedule, with run days that can be emptied again', async () => {
    await open(<ScheduleScreen />);
    await fireEvent.press(screen.getAllByLabelText('Tuesday')[0]);
    await fireEvent.press(screen.getAllByLabelText('Thursday')[1]);
    await type('When', '  6pm ');
    await type('Where', 'the garage');
    await save();

    expect(await getSettings(mockDb)).toMatchObject({
      trainingDays: [1, 2, 3, 5],
      runDays: [4],
      trainingTime: '6pm',
      trainingPlace: 'the garage',
    });
    // The screen reads back what was stored, without being reopened.
    expect(field('When').props.value).toBe('6pm');
    await open(<ScheduleScreen />);
    expect(field('When').props.value).toBe('6pm');

    await fireEvent.press(screen.getAllByLabelText('Thursday')[1]);
    await type('When', '');
    await save();
    expect(await getSettings(mockDb)).toMatchObject({ runDays: [], trainingTime: null, trainingPlace: 'the garage' });
  });

  it('keeps a variation and an empty kit list, which is not the default', async () => {
    await open(<ProgramScreen />);
    await press('Posterior variation C');
    for (const kit of EQUIPMENT) await press(kit);
    await save();

    expect(await getSettings(mockDb)).toMatchObject({ equipment: [], variations: { Posterior: 'C' } });
    await open(<ProgramScreen />);
    for (const kit of EQUIPMENT) expect(field(kit).props.accessibilityState.checked).toBe(false);
  });
});

describe('leaving the tab and coming back', () => {
  const checked = (label: string) => field(label).props.accessibilityState.checked;
  const weekday = (label: string, row: number) => screen.getAllByLabelText(label)[row];

  it.each([
    ['a body field', <BodyScreen key="b" />, () => type('Goal weight in lb', '190'), () => field('Goal weight in lb').props.value],
    ['a training day', <ScheduleScreen key="s" />, () => fireEvent.press(weekday('Tuesday', 0)), () => weekday('Tuesday', 0).props.accessibilityState],
    ['a run day', <ScheduleScreen key="s" />, () => fireEvent.press(weekday('Thursday', 1)), () => weekday('Thursday', 1).props.accessibilityState],
    ['When', <ScheduleScreen key="s" />, () => type('When', '7am'), () => field('When').props.value],
    ['Where', <ScheduleScreen key="s" />, () => type('Where', 'the gym'), () => field('Where').props.value],
    ['a variation', <ProgramScreen key="p" />, () => press('Posterior variation C'), () => field('Posterior variation C').props.accessibilityState],
    ['a piece of kit', <ProgramScreen key="p" />, () => press(EQUIPMENT[0]), () => checked(EQUIPMENT[0])],
  ])('keeps %s that is not saved', async (_what, ui, change, shown) => {
    await open(ui);
    const stored = shown();
    await change();
    const typed = shown();
    expect(typed).not.toEqual(stored);

    await comeBack();
    expect(shown()).toEqual(typed);
  });

  it('reads the stored values again when nothing is unsaved, after a Save too', async () => {
    await open(<BodyScreen />);
    await mockDb.runAsync('UPDATE settings SET goal_weight = 180');
    await comeBack();
    expect(field('Goal weight in lb').props.value).toBe('180');

    await type('Goal weight in lb', '190');
    await save();
    await mockDb.runAsync('UPDATE settings SET goal_weight = 185');
    await comeBack();
    expect(field('Goal weight in lb').props.value).toBe('185');
  });

  it('keeps what is typed when the Save failed', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await open(<BodyScreen />);
    await type('Goal weight in lb', '190');
    mockDb.__raw.exec("CREATE TRIGGER fail BEFORE UPDATE ON settings BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());

    await comeBack();
    expect(field('Goal weight in lb').props.value).toBe('190');
  });

  it('keeps what is typed through a failed read and Try again', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await open(<BodyScreen />);
    await type('Goal weight in lb', '190');
    const read = jest.spyOn(mockDb, 'getFirstAsync').mockRejectedValueOnce(new Error('locked'));
    await act(async () => mockVisits.forEach((setVisit) => setVisit((visit) => visit + 1)));
    await screen.findByText('Try again');
    read.mockRestore();

    await fireEvent.press(screen.getByText('Try again'));
    await ready();
    expect(field('Goal weight in lb').props.value).toBe('190');
  });
});

describe('switches', () => {
  it('are still set after reopening, on or off', async () => {
    await openReminders();
    await flip('Log today', true);
    await waitFor(() => expect(field('Log today').props.value).toBe(true));
    await flip('Sync from Apple Health', true);
    await waitFor(() => expect(field('Sync from Apple Health').props.value).toBe(true));

    await openReminders();
    expect(field('Log today').props.value).toBe(true);
    expect(field('Weekly review').props.value).toBe(false);
    expect(field('Sync from Apple Health').props.value).toBe(true);

    await flip('Log today', false);
    await waitFor(() => expect(field('Log today').props.value).toBe(false));
    await flip('Sync from Apple Health', false);
    await waitFor(() => expect(field('Sync from Apple Health').props.value).toBe(false));

    await openReminders();
    expect(field('Log today').props.value).toBe(false);
    expect(field('Sync from Apple Health').props.value).toBe(false);
  });
});

describe('Reset', () => {
  it('empties every table, and an open form shows the defaults and saves those', async () => {
    const defaults = await getSettings(mockDb);
    await log(mockDb, '2026-03-01', 229);
    await mockDb.runAsync(
      "UPDATE settings SET goal_weight = 195, deficit_target = -300, run_days = '2', equipment = '', training_time = '6pm', daily_reminder_min = 1200, health_sync_enabled = 1"
    );
    await render(
      <>
        <BodyScreen />
        <BackupScreen />
      </>
    );
    await waitFor(() => expect(field('Goal weight in lb').props.value).toBe('195'));
    await type('Goal weight in lb', '170');

    await press('Reset all data');
    await answer('Reset');
    await screen.findByText('All data was reset.');

    expect(await everything()).toEqual({ days: [], lifts: [], settings: defaults });
    expect(clearReminders).toHaveBeenCalled();
    await waitFor(() => expect(field('Goal weight in lb').props.value).toBe(''));
    await ready();
    await save();
    expect(await getSettings(mockDb)).toEqual(defaults);
  });
});

describe('Restore from file', () => {
  /** A file exported from another phone, through the backup's own checks. */
  const exported = async () => {
    const source = await freshDb();
    await log(source, '2026-01-05', 250);
    await source.runAsync("UPDATE settings SET goal_weight = 180, run_days = '6', daily_reminder_min = 1140");
    const { id: _id, ...settings } = await getSettings(source);
    const parsed = parseBackup(
      JSON.parse(
        encodeBackup(
          buildBackup({
            dailyEntries: await listDailyEntries(source),
            liftEntries: await listAllLiftEntries(source),
            settings,
            appVersion: '',
            createdAt: '',
          })
        )
      )
    );
    if (!parsed.ok) throw new Error(parsed.reason);
    return parsed.payload;
  };
  const restore = async () => {
    await render(
      <>
        <BodyScreen />
        <BackupScreen />
      </>
    );
    await ready();
    await type('Goal weight in lb', '170');
    await press('Restore from file');
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    await answer('Replace my data');
  };

  it("replaces the phone's days, lifts and settings, and the screens and reminders follow", async () => {
    await log(mockDb, '2026-03-01', 229);
    mockFile = await exported();
    await restore();
    await screen.findByText('Restored 1 days and 1 lifts.');

    const after = await everything();
    expect(after.days).toMatchObject([{ date: '2026-01-05', weight: 250 }]);
    expect(after.lifts).toMatchObject([{ date: '2026-01-05', exerciseName: 'Goblet Squat', weight: 55, reps: '8' }]);
    expect(after.settings).toMatchObject({ goalWeight: 180, runDays: [6], dailyReminderMin: 1140 });
    await waitFor(() => expect(field('Goal weight in lb').props.value).toBe('180'));
    expect(rescheduleReminders).toHaveBeenCalledWith(mockDb, { dailyMin: 1140, weeklyMin: null });
  });

  it('leaves everything already there when it fails partway', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await log(mockDb, '2026-03-01', 229);
    await mockDb.runAsync('UPDATE settings SET goal_weight = 195');
    const before = await everything();
    mockFile = await exported();
    // Fails on the file's lift, after the phone's rows have been deleted and the file's day written.
    mockDb.__raw.exec("CREATE TRIGGER fail BEFORE INSERT ON lift_entries BEGIN SELECT RAISE(ABORT, 'disk full'); END");

    await restore();
    await waitFor(() => expect(Alert.alert).toHaveBeenLastCalledWith('Restore failed', expect.any(String)));

    expect(await everything()).toEqual(before);
    expect(rescheduleReminders).not.toHaveBeenCalled();
  });
});

describe('Water', () => {
  const GOAL = 'Daily water goal in ounces';
  const water = async () => {
    const { waterGoalOz, waterReminders } = await getSettings(mockDb);
    return { waterGoalOz, waterReminders };
  };
  const show = async (health = true) => {
    if (health) await setHealthSyncEnabled(mockDb, true);
    await render(<RemindersScreen />);
    await waitFor(() => expect(field(GOAL)).toBeEnabled());
  };
  const tap = async (name: string) => {
    await act(async () => void fireEvent.press(screen.getByRole('button', { name })));
  };
  const turn = async (on: boolean) => {
    await act(async () => void flip('Water reminders', on));
  };

  it('suggests a starting goal without filling it in', async () => {
    await show();
    expect(field(GOAL).props.value).toBe('');
    expect(screen.getByText(/100 oz/)).toBeTruthy();
    expect(await water()).toEqual({ waterGoalOz: null, waterReminders: false });
  });

  it('saves a typed goal, comma decimal included, and tells the phone', async () => {
    await show();
    await type(GOAL, '90,5');
    await tap('Save goal');
    expect(await water()).toEqual({ waterGoalOz: 90.5, waterReminders: false });
    expect(rescheduleReminders).toHaveBeenCalled();
  });

  it('turns reminders on with the typed goal, asking permission, and off keeping the goal', async () => {
    await show();
    await type(GOAL, '96');
    await turn(true);
    expect(ensureReminderPermission).toHaveBeenCalled();
    expect(await water()).toEqual({ waterGoalOz: 96, waterReminders: true });

    await turn(false);
    expect(await water()).toEqual({ waterGoalOz: 96, waterReminders: false });
    expect(rescheduleReminders).toHaveBeenCalledTimes(2);
  });

  it('stays off, and says why, without a goal or without permission', async () => {
    await show();
    await turn(true);
    expect(screen.getByText('Type a daily goal first.')).toBeTruthy();

    await type(GOAL, '96');
    jest.mocked(ensureReminderPermission).mockResolvedValueOnce(false);
    await turn(true);
    expect(screen.getByText(/iOS is blocking notifications/)).toBeTruthy();
    expect(await water()).toEqual({ waterGoalOz: null, waterReminders: false });
  });

  it.each(['0', '301', 'lots'])('refuses a goal of %s', async (text) => {
    await show();
    await type(GOAL, text);
    await tap('Save goal');
    expect(screen.getByText('Enter a goal of up to 300 oz.')).toBeTruthy();
    expect((await water()).waterGoalOz).toBeNull();
  });

  it('clears the goal, and the reminders with it, on a blank Save', async () => {
    await setWaterSettings(mockDb, { goalOz: 80, reminders: true });
    await show();
    expect(field(GOAL).props.value).toBe('80');
    await type(GOAL, '  ');
    await tap('Save goal');
    expect(await water()).toEqual({ waterGoalOz: null, waterReminders: false });
  });

  it('keeps a typed goal over a tab return', async () => {
    await show();
    await type(GOAL, '70');
    await act(async () => mockVisits.forEach((setVisit) => setVisit((visit) => visit + 1)));
    expect(field(GOAL).props.value).toBe('70');
  });

  it('reads the stored goal again once the typed one is saved', async () => {
    await show();
    await type(GOAL, '70');
    await tap('Save goal');
    await setWaterSettings(mockDb, { goalOz: 120, reminders: false });
    await act(async () => mockVisits.forEach((setVisit) => setVisit((visit) => visit + 1)));
    expect(field(GOAL).props.value).toBe('120');
  });

  it('saves a new goal with reminders already on, whatever iOS says about notifications', async () => {
    await setWaterSettings(mockDb, { goalOz: 80, reminders: true });
    await show();
    jest.mocked(ensureReminderPermission).mockResolvedValue(false);
    await type(GOAL, '95');
    await tap('Save goal');
    expect(await water()).toEqual({ waterGoalOz: 95, waterReminders: true });
    jest.mocked(ensureReminderPermission).mockResolvedValue(true);
  });

  it('can be switched off over a typed goal that is not one, keeping the stored goal', async () => {
    await setWaterSettings(mockDb, { goalOz: 80, reminders: true });
    await show();
    await type(GOAL, 'lots');
    await turn(false);
    expect(await water()).toEqual({ waterGoalOz: 80, waterReminders: false });
    expect(field(GOAL).props.value).toBe('80');
  });

  it('falls back to the goal just saved when switched off over a bad one', async () => {
    await setWaterSettings(mockDb, { goalOz: 80, reminders: true });
    await show();
    await type(GOAL, '95');
    await tap('Save goal');
    await type(GOAL, 'lots');
    await turn(false);
    expect(await water()).toEqual({ waterGoalOz: 95, waterReminders: false });
  });

  it('cannot be switched on without Apple Health sync, and follows that switch', async () => {
    await show(false);
    expect(field('Water reminders').props.disabled).toBe(true);
    await act(async () => void flip('Sync from Apple Health', true));
    expect(field('Water reminders').props.disabled).toBe(false);
    expect(rescheduleReminders).toHaveBeenCalled();
  });

  it('is not offered where Health is not', async () => {
    mockHasHealth = false;
    await render(<RemindersScreen />);
    await act(async () => {});
    expect(screen.queryByLabelText(GOAL)).toBeNull();
  });

  it('asks permission after a restore that has them on', async () => {
    const source = await freshDb();
    await log(source, '2026-01-05', 250);
    await setWaterSettings(source, { goalOz: 88, reminders: true });
    const { id: _id, ...settings } = await getSettings(source);
    const parsed = parseBackup(
      JSON.parse(
        encodeBackup(
          buildBackup({
            dailyEntries: await listDailyEntries(source),
            liftEntries: [],
            settings,
            appVersion: '1.2.0',
            createdAt: '2026-08-12T18:00:00.000Z',
          })
        )
      )
    );
    if (!parsed.ok) throw new Error(parsed.reason);
    mockFile = parsed.payload;

    await render(<BackupScreen />);
    await press('Restore from file');
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    await answer('Replace my data');

    await waitFor(() => expect(ensureReminderPermission).toHaveBeenCalled());
    expect(await water()).toEqual({ waterGoalOz: 88, waterReminders: true });
  });
});
