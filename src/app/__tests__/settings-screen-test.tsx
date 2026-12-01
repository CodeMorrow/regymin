import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, AppState, type AppStateStatus } from 'react-native';

import SettingsScreen from '@/app/(tabs)/settings';
import { ALL_EQUIPMENT } from '@/constants/exercises';
import * as queries from '@/db/queries';
import * as exportFile from '@/lib/export-file';
import * as healthSource from '@/lib/health-source';
import * as reminderSchedule from '@/lib/reminder-schedule';
import * as reminderSource from '@/lib/reminder-source';

/**
 * The Settings screen, rendered.
 *
 * Two things here are dangerous in a way nothing else in the app is. The reset wipes
 * everything and cannot be undone. And Save writes the whole settings row at once, from text
 * fields that start empty -- so a Save that lands before the load does would quietly replace
 * every real setting with a null, which is the same wipe by a quieter route.
 *
 * The reminders are the third: they live in two places at once, the database column and the
 * schedule iOS holds, and any path that changes one without the other leaves the app looking
 * like it is ignoring you.
 */

const mockDb = {};

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));

jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    // Re-runs when the callback changes, as the real one does.
    useEffect(callback, [callback]);
  },
}));

// Firebase has no place in a render test, and the card is its own concern.
// It hands the screen a callback for when a restore has finished; the tests call it to stand in for one.
let mockOnRestored: (() => void | Promise<void>) | null = null;
/** Whether the screen told the cloud card to stand still, as it should while a Save is in flight. */
let mockCloudDisabled: boolean | undefined;
let mockOnRestoring: ((restoring: boolean) => void) | undefined;
jest.mock('@/components/cloud-backup-card', () => ({
  CloudBackupCard: (props: {
    onRestored: () => void | Promise<void>;
    onRestoring?: (restoring: boolean) => void;
    disabled?: boolean;
  }) => {
    mockOnRestored = props.onRestored;
    mockOnRestoring = props.onRestoring;
    mockCloudDisabled = props.disabled;
    return null;
  },
}));

jest.mock('@/db/queries', () => ({
  getSettings: jest.fn(),
  getFirstEntryDate: jest.fn(),
  listDailyEntries: jest.fn(),
  listAllLiftEntries: jest.fn(),
  updateSettings: jest.fn(),
  resetAllData: jest.fn(),
  setReminderTimes: jest.fn(),
  setHealthSyncEnabled: jest.fn(),
  serializeWrite: (task: () => Promise<unknown>) => task(),
}));

jest.mock('@/lib/reminder-source', () => ({
  ensureReminderPermission: jest.fn(),
  getReminderPermission: jest.fn(),
  clearReminders: jest.fn(),
}));
jest.mock('@/lib/reminder-schedule', () => ({
  rescheduleReminders: jest.fn(),
}));

// HealthKit does not exist under jest. Unavailable by default, which is also how the screen
// behaves in Expo Go and on Android, so existing cases are unaffected.
jest.mock('@/lib/health-source', () => ({
  isHealthAvailable: jest.fn(() => false),
  readHealthDay: jest.fn(),
  requestHealthAccess: jest.fn(),
}));

// Nothing here is about the share sheet, which does not exist under jest anyway.
jest.mock('@/lib/export-file', () => ({
  exportCsv: jest.fn().mockResolvedValue({ status: 'shared' }),
  exportDatabaseFile: jest.fn().mockResolvedValue({ status: 'shared' }),
}));
jest.mock('@/lib/db-backup', () => ({
  backupFileName: () => 'regymin.db',
  serializeDatabase: jest.fn().mockResolvedValue(new Uint8Array()),
}));

const mocked = queries as jest.Mocked<typeof queries>;
const reminders = reminderSource as jest.Mocked<typeof reminderSource>;
const schedule = reminderSchedule as jest.Mocked<typeof reminderSchedule>;
const exporting = exportFile as jest.Mocked<typeof exportFile>;
const health = healthSource as jest.Mocked<typeof healthSource>;

const SETTINGS = {
  id: 1 as const,
  startWeight: 230,
  goalWeight: 195,
  heightInches: 74,
  age: 37,
  deficitTarget: 500,
  trainingDays: [1, 3, 5],
  runDays: [],
  equipment: ['dumbbells' as const, 'bench' as const],
  variations: {},
  dailyReminderMin: null,
  weeklyReminderMin: null,
  trainingTime: null,
  trainingPlace: null,
  healthSyncEnabled: false,
};

/** What a wiped database holds: every personal value cleared, the rest at its default. */
const WIPED = {
  ...SETTINGS,
  startWeight: null,
  goalWeight: null,
  heightInches: null,
  age: null,
  equipment: [...ALL_EQUIPMENT],
};

beforeEach(() => {
  // The fault menu is its own concern, and its text would crowd the queries below.
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
  jest.clearAllMocks();
  mocked.getSettings.mockResolvedValue(SETTINGS);
  mocked.getFirstEntryDate.mockResolvedValue(null);
  mocked.listDailyEntries.mockResolvedValue([]);
  mocked.listAllLiftEntries.mockResolvedValue([]);
  mocked.updateSettings.mockResolvedValue(undefined);
  mocked.resetAllData.mockResolvedValue(undefined);
  mocked.setReminderTimes.mockResolvedValue(undefined);
  reminders.ensureReminderPermission.mockResolvedValue(true);
  reminders.getReminderPermission.mockResolvedValue(true);
  schedule.rescheduleReminders.mockResolvedValue(undefined);
  reminders.clearReminders.mockResolvedValue(undefined);
  mocked.setHealthSyncEnabled.mockResolvedValue(undefined);
  exporting.exportCsv.mockResolvedValue({ status: 'shared' });
  exporting.exportDatabaseFile.mockResolvedValue({ status: 'shared' });
  health.isHealthAvailable.mockReturnValue(false);
  health.requestHealthAccess.mockResolvedValue(true);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

async function renderSettings() {
  const view = await render(<SettingsScreen />);
  await waitFor(() => expect(screen.getByLabelText('Starting weight (lb)').props.value).toBe('230'));
  return view;
}

/** What the last Save actually wrote. */
const written = () => mocked.updateSettings.mock.calls[0][1];

describe('the Settings screen', () => {
  it('shows what is stored, not an empty form', async () => {
    await renderSettings();

    expect(screen.getByLabelText('Goal weight (lb)').props.value).toBe('195');
    expect(screen.getByLabelText('Daily calorie deficit').props.value).toBe('500');
  });

  it('will not save before it has read what it is about to overwrite', async () => {
    // Save writes the whole row from fields that start empty. Pressed while the load is
    // still in flight it would put a null on every setting you have.
    let release: (value: typeof SETTINGS) => void = () => {};
    mocked.getSettings.mockReturnValue(new Promise((resolve) => (release = resolve)));
    await render(<SettingsScreen />);

    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByLabelText('Save'));
    expect(mocked.updateSettings).not.toHaveBeenCalled();

    release(SETTINGS);
    await waitFor(() => expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(false));
  });

  it('saves the one knob the plan actually turns', async () => {
    // The deficit is the single lever, and it is also what tells the app which phase you are
    // in -- a flat fortnight is a stall while cutting and the plan working while maintaining.
    await renderSettings();

    await fireEvent.changeText(screen.getByLabelText('Daily calorie deficit'), '250');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.updateSettings).toHaveBeenCalled());
    expect(written()).toMatchObject({ deficitTarget: 250 });
  });

  it('offers a minus key for the deficit, so the gaining phase can be reached', async () => {
    // iOS's decimal-pad has no minus key, so "negative to gain" could not be typed (item 40).
    // inputMode would override keyboardType, so it must stay unset here.
    await renderSettings();

    const field = screen.getByLabelText('Daily calorie deficit');
    expect(field.props.keyboardType).toBe('numbers-and-punctuation');
    expect(field.props.inputMode).toBeUndefined();
    // The other fields never go negative, so they keep the plain number pad.
    expect(screen.getByLabelText('Age').props.keyboardType).toBe('decimal-pad');

    await fireEvent.changeText(field, '-300');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.updateSettings).toHaveBeenCalled());
    expect(written().deficitTarget).toBe(-300);
  });

  it('takes zero as a real answer, not as an empty field', async () => {
    // Zero deficit is maintenance, which is phase two and the whole second half of the plan.
    // Treated as blank it would fall back to the default and keep the app cutting forever.
    await renderSettings();

    await fireEvent.changeText(screen.getByLabelText('Daily calorie deficit'), '0');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.updateSettings).toHaveBeenCalled());
    expect(written().deficitTarget).toBe(0);
  });

  it('accepts a readable deficit with stray spaces around it', async () => {
    await renderSettings();

    await fireEvent.changeText(screen.getByLabelText('Daily calorie deficit'), ' -300 ');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.updateSettings).toHaveBeenCalled());
    expect(written().deficitTarget).toBe(-300);
  });

  it.each(['--300', '- 300', '-', '3,000', '300-', '', '  '])(
    'refuses to save a deficit it cannot read (%j) rather than guessing one (item 49)',
    async (text) => {
      // parseInt took what it could: "--300" was null (cut at 500 while you meant to gain), "3,000" was 3.
      await renderSettings();

      await fireEvent.changeText(screen.getByLabelText('Daily calorie deficit'), text);
      await fireEvent.press(screen.getByLabelText('Save'));

      expect(Alert.alert).toHaveBeenCalledWith(
        'Settings not saved',
        'Type the deficit as a whole number, like 500, 0 or -300. 500 is the default.'
      );
      expect(mocked.updateSettings).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Daily calorie deficit').props.value).toBe(text);
    }
  );

  it.each([
    [500, 'minus your 500 cal deficit'],
    [0, 'with no deficit'],
    [-300, 'plus a 300 cal surplus'],
  ])('describes a deficit of %d on the targets card as %j', async (deficitTarget, phrase) => {
    // A gain read "minus your -300 cal deficit" (item 49).
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, deficitTarget });
    await render(<SettingsScreen />);

    expect(await screen.findByText(new RegExp(phrase))).toBeTruthy();
  });

  it('stores when and where you train, in your own words', async () => {
    await renderSettings();

    await fireEvent.changeText(screen.getByLabelText('When'), '6pm');
    await fireEvent.changeText(screen.getByLabelText('Where'), 'the garage');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.updateSettings).toHaveBeenCalled());
    expect(written()).toMatchObject({ trainingTime: '6pm', trainingPlace: 'the garage' });
  });

  it('treats a plan of whitespace as no plan', async () => {
    // Null rather than a blank string, so the dashboard has one thing to check rather than
    // two, and never renders "Training: on ".
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, trainingTime: '6pm', trainingPlace: 'the garage' });
    await renderSettings();

    await fireEvent.changeText(screen.getByLabelText('When'), '   ');
    await fireEvent.changeText(screen.getByLabelText('Where'), '');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.updateSettings).toHaveBeenCalled());
    expect(written()).toMatchObject({ trainingTime: null, trainingPlace: null });
  });

  it('shows which program lands on which day before you commit to it', async () => {
    await renderSettings();
    expect(screen.getByText(/Mon Full Body/)).toBeTruthy();
    // A plan and not a rule: the schedule recommends, it never restricts.
    expect(screen.getByText(/it still counts toward the week/)).toBeTruthy();
  });

  describe('while a Save is in flight', () => {
    it('tells the cloud card to stand still, so a Restore cannot replace the settings mid-write', async () => {
      let finish!: () => void;
      mocked.updateSettings.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
      await renderSettings();
      expect(mockCloudDisabled).toBeFalsy();

      await fireEvent.press(screen.getByLabelText('Save'));
      await waitFor(() => expect(mockCloudDisabled).toBe(true));

      await act(async () => finish());
      await waitFor(() => expect(mockCloudDisabled).toBeFalsy());
    });
  });

  describe('the reminders and the database', () => {
    it('leaves the switch where it was when the write fails, rather than showing a time that was not saved', async () => {
      // The screen used to show the new time first. A failed write left the switch on, the database off,
      // and the next Save then wrote the unsaved time over it.
      jest.spyOn(console, 'error').mockImplementation(() => {});
      mocked.setReminderTimes.mockRejectedValue(new Error('database is locked'));
      await renderSettings();

      await fireEvent(screen.getByLabelText('Log today'), 'valueChange', true);

      expect(await screen.findByText(/could not be saved/)).toBeTruthy();
      expect(screen.getByLabelText('Log today').props.value).toBe(false);
      expect(schedule.rescheduleReminders).not.toHaveBeenCalled();
    });

    it('holds Save and the other switch while a reminder is being written, so neither can overwrite it', async () => {
      // Save captures the times it was drawn with, and a second flip builds its pair from the same state:
      // either, landing inside the write, would put the old value back over the new one.
      let finish!: () => void;
      mocked.setReminderTimes.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
      await renderSettings();

      // Not awaited: the handler's promise is the write, which stays pending until the test lets it go.
      void fireEvent(screen.getByLabelText('Log today'), 'valueChange', true);
      await waitFor(() => expect(mocked.setReminderTimes).toHaveBeenCalled());

      expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(true);
      expect(screen.getByLabelText('Weekly review').props.disabled).toBe(true);
      expect(mockCloudDisabled).toBe(true);

      await act(async () => finish());

      await waitFor(() => expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(false));
      expect(screen.getByLabelText('Weekly review').props.disabled).toBeFalsy();
    });

    it('lets go again after iOS refuses the permission, which leaves the function by its early return', async () => {
      reminders.ensureReminderPermission.mockResolvedValue(false);
      await renderSettings();

      await fireEvent(screen.getByLabelText('Log today'), 'valueChange', true);

      expect(await screen.findByText(/blocking notifications/)).toBeTruthy();
      expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(false);
      expect(screen.getByLabelText('Weekly review').props.disabled).toBeFalsy();
      expect(mockCloudDisabled).toBeFalsy();
      expect(mocked.setReminderTimes).not.toHaveBeenCalled();
    });

    it('lets go again after a failed write too', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      mocked.setReminderTimes.mockRejectedValueOnce(new Error('database is locked'));
      await renderSettings();

      await fireEvent(screen.getByLabelText('Log today'), 'valueChange', true);

      await screen.findByText(/could not be saved/);
      expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(false);
    });

    it('shows the new time only once it is written', async () => {
      await renderSettings();

      await fireEvent(screen.getByLabelText('Log today'), 'valueChange', true);

      await waitFor(() => expect(screen.getByLabelText('Log today').props.value).toBe(true));
      expect(mocked.setReminderTimes).toHaveBeenCalledTimes(1);
    });

    it('tells the phone about the reminders on every Save, so the schedule cannot drift from the settings', async () => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60, weeklyReminderMin: null });
      await renderSettings();
      schedule.rescheduleReminders.mockClear();

      await fireEvent.press(screen.getByLabelText('Save'));

      await waitFor(() => expect(schedule.rescheduleReminders).toHaveBeenCalledWith(mockDb, { dailyMin: 20 * 60, weeklyMin: null }));
    });

    it('does not tell the phone anything when the Save itself fails', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      mocked.updateSettings.mockRejectedValue(new Error('disk full'));
      await renderSettings();
      schedule.rescheduleReminders.mockClear();

      await fireEvent.press(screen.getByLabelText('Save'));

      await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Save failed', expect.any(String)));
      expect(schedule.rescheduleReminders).not.toHaveBeenCalled();
    });
  });

  describe('reminders that iOS is blocking', () => {
    // The note used to last one screen: it was set by the switch or the restore and gone on the next load,
    // leaving switches on that deliver nothing. It follows the truth now, every time the screen loads.
    it('says so when reminders are on and iOS will not deliver them', async () => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });
      reminders.getReminderPermission.mockResolvedValue(false);
      await renderSettings();

      expect(await screen.findByText(/blocking notifications/)).toBeTruthy();
    });

    it('takes the note away when you come back from iOS Settings having turned notifications on', async () => {
      // Returning from iOS Settings does not refocus the tab, so the screen checks again when the app comes forward.
      let onChange: ((state: AppStateStatus) => void) | null = null;
      jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, fn: (state: AppStateStatus) => void) => {
        onChange = fn;
        return { remove: jest.fn() };
      }) as unknown as typeof AppState.addEventListener);
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });
      reminders.getReminderPermission.mockResolvedValue(false);
      await renderSettings();
      expect(await screen.findByText(/blocking notifications/)).toBeTruthy();

      reminders.getReminderPermission.mockResolvedValue(true);
      await act(async () => onChange!('active'));

      await waitFor(() => expect(screen.queryByText(/blocking notifications/)).toBeNull());
    });

    it('stops listening when the screen goes away, and does not stack listeners as the times change', async () => {
      const remove = jest.fn();
      const add = jest.spyOn(AppState, 'addEventListener').mockImplementation((() => ({ remove })) as unknown as typeof AppState.addEventListener);
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });
      const view = await renderSettings();
      // `useToday` keeps its own subscription for the life of the screen, made once at mount; this test
      // is about the reminder note's listener, which is the one that must not stack.
      const TODAY_HOOK = 1;
      await waitFor(() => expect(add).toHaveBeenCalledTimes(1 + TODAY_HOOK));

      await fireEvent(screen.getByLabelText('Weekly review'), 'valueChange', true);
      await waitFor(() => expect(add).toHaveBeenCalledTimes(2 + TODAY_HOOK));
      // The first reminder subscription was removed before the second was added.
      expect(remove).toHaveBeenCalledTimes(1);

      await view.unmount();
      expect(remove).toHaveBeenCalledTimes(2 + TODAY_HOOK);
    });

    it('puts the note back if they are turned off again, and ignores the app going to the background', async () => {
      let onChange: ((state: AppStateStatus) => void) | null = null;
      jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, fn: (state: AppStateStatus) => void) => {
        onChange = fn;
        return { remove: jest.fn() };
      }) as unknown as typeof AppState.addEventListener);
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });
      reminders.getReminderPermission.mockResolvedValue(true);
      await renderSettings();
      await waitFor(() => expect(reminders.getReminderPermission).toHaveBeenCalledTimes(1));

      await act(async () => onChange!('background'));
      expect(reminders.getReminderPermission).toHaveBeenCalledTimes(1);

      reminders.getReminderPermission.mockResolvedValue(false);
      await act(async () => onChange!('active'));
      expect(await screen.findByText(/blocking notifications/)).toBeTruthy();
    });

    it('does not clear some other note when the app comes forward and notifications are fine', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      let onChange: ((state: AppStateStatus) => void) | null = null;
      jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, fn: (state: AppStateStatus) => void) => {
        onChange = fn;
        return { remove: jest.fn() };
      }) as unknown as typeof AppState.addEventListener);
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });
      mocked.setReminderTimes.mockRejectedValueOnce(new Error('database is locked'));
      await renderSettings();
      await fireEvent(screen.getByLabelText('Weekly review'), 'valueChange', true);
      expect(await screen.findByText(/could not be saved/)).toBeTruthy();

      await act(async () => onChange!('active'));

      expect(screen.getByText(/could not be saved/)).toBeTruthy();
    });

    it('does not check anything when the app comes forward and no reminder is on', async () => {
      let onChange: ((state: AppStateStatus) => void) | null = null;
      jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, fn: (state: AppStateStatus) => void) => {
        onChange = fn;
        return { remove: jest.fn() };
      }) as unknown as typeof AppState.addEventListener);
      reminders.getReminderPermission.mockResolvedValue(false);
      await renderSettings();

      await act(async () => onChange?.('active'));

      expect(reminders.getReminderPermission).not.toHaveBeenCalled();
      expect(screen.queryByText(/blocking notifications/)).toBeNull();
    });

    it('says nothing when they are on and delivered', async () => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });
      reminders.getReminderPermission.mockResolvedValue(true);
      await renderSettings();

      await waitFor(() => expect(reminders.getReminderPermission).toHaveBeenCalled());
      expect(screen.queryByText(/blocking notifications/)).toBeNull();
    });

    it('does not ask the OS, or say anything, when no reminder is on', async () => {
      reminders.getReminderPermission.mockResolvedValue(false);
      await renderSettings();

      expect(reminders.getReminderPermission).not.toHaveBeenCalled();
      expect(screen.queryByText(/blocking notifications/)).toBeNull();
    });
  });

  it('applies a reminder the moment you set it, without a Save', async () => {
    // A switch that needs a separate Save is a switch you will believe is on when it is not.
    await renderSettings();

    await fireEvent(screen.getByLabelText('Log today'), 'valueChange', true);

    await waitFor(() => expect(mocked.setReminderTimes).toHaveBeenCalled());
    expect(mocked.setReminderTimes).toHaveBeenCalledWith(mockDb, expect.objectContaining({ dailyMin: expect.any(Number) }));
    // The OS holds its own copy of the schedule, so the column alone is not enough.
    expect(schedule.rescheduleReminders).toHaveBeenCalled();
  });

  describe('while a restore is writing', () => {
    // A Save or a reminder switch tapped now queues behind the restore and writes the old form over it (item 43).
    it('locks Save and everything that writes, and lets go when the restore ends', async () => {
      // Sync on, so the Health switch is shown even where Health is missing.
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
      await renderSettings();
      const locked = () => [
        screen.getByLabelText('Save').props.accessibilityState.disabled,
        screen.getByLabelText('Log today').props.disabled,
        !!screen.getByLabelText('Weekly review').props.disabled,
        screen.getByLabelText('Sync from Apple Health').props.disabled,
        screen.getByLabelText('Reset all data').props.accessibilityState.disabled,
      ];
      expect(locked()).toEqual([false, false, false, false, false]);

      await act(async () => mockOnRestoring!(true));
      expect(locked()).toEqual([true, true, true, true, true]);

      await act(async () => mockOnRestoring!(false));
      expect(locked()).toEqual([false, false, false, false, false]);
    });
  });

  describe('after a restore', () => {
    // A restore replaces the settings column, but the OS holds its own copy of the schedule. Without
    // telling it, a new phone shows the reminders switched on and fires nothing, and a phone that
    // already had its own schedule keeps firing it against settings that say something else.
    const restoreWith = async (times: { dailyReminderMin: number | null; weeklyReminderMin: number | null }) => {
      await renderSettings();
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, ...times });
      schedule.rescheduleReminders.mockClear();
      reminders.ensureReminderPermission.mockClear();
      await act(async () => {
        await mockOnRestored!();
      });
    };

    it('schedules the reminders that came back, on the phone as well as in the settings', async () => {
      await restoreWith({ dailyReminderMin: 20 * 60, weeklyReminderMin: 9 * 60 });

      expect(schedule.rescheduleReminders).toHaveBeenCalledWith(mockDb, { dailyMin: 20 * 60, weeklyMin: 9 * 60 });
    });

    it('shows the restored times', async () => {
      await restoreWith({ dailyReminderMin: 20 * 60, weeklyReminderMin: null });

      await waitFor(() => expect(screen.getByLabelText('Log today').props.value).toBe(true));
    });

    it('asks iOS for permission first, since the settings now say reminders are on', async () => {
      await restoreWith({ dailyReminderMin: 20 * 60, weeklyReminderMin: null });

      expect(reminders.ensureReminderPermission).toHaveBeenCalledTimes(1);
      expect(reminders.ensureReminderPermission.mock.invocationCallOrder[0]).toBeLessThan(
        schedule.rescheduleReminders.mock.invocationCallOrder[0]
      );
    });

    it('shows what came back before it asks iOS anything, so Save cannot write the old phone\'s values over it', async () => {
      // The form is read back first. Reading it after the permission sheet and the scheduling left a
      // window in which the screen still showed the old values with Save enabled.
      let answer!: (granted: boolean) => void;
      reminders.ensureReminderPermission.mockImplementation(() => new Promise<boolean>((resolve) => (answer = resolve)));
      await renderSettings();
      expect(screen.getByLabelText('Log today').props.value).toBe(false);
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });

      let finished!: Promise<void>;
      await act(async () => {
        finished = Promise.resolve(mockOnRestored!());
      });

      // The permission question is still unanswered, and the screen already has the restored times.
      await waitFor(() => expect(reminders.ensureReminderPermission).toHaveBeenCalled());
      expect(screen.getByLabelText('Log today').props.value).toBe(true);
      expect(schedule.rescheduleReminders).not.toHaveBeenCalled();

      await act(async () => {
        answer(true);
        await finished;
      });
      expect(schedule.rescheduleReminders).toHaveBeenCalledWith(mockDb, { dailyMin: 20 * 60, weeklyMin: null });
    });

    it('says when iOS is blocking them, and still leaves the schedule matching the settings', async () => {
      reminders.ensureReminderPermission.mockResolvedValue(false);

      await restoreWith({ dailyReminderMin: 20 * 60, weeklyReminderMin: null });

      expect(await screen.findByText(/blocking notifications/)).toBeTruthy();
      expect(schedule.rescheduleReminders).toHaveBeenCalledWith(mockDb, { dailyMin: 20 * 60, weeklyMin: null });
    });

    it('clears the phone\'s own schedule when the backup has reminders off, without asking for anything', async () => {
      await restoreWith({ dailyReminderMin: null, weeklyReminderMin: null });

      expect(schedule.rescheduleReminders).toHaveBeenCalledWith(mockDb, { dailyMin: null, weeklyMin: null });
      expect(reminders.ensureReminderPermission).not.toHaveBeenCalled();
    });

    it('does not show the blocked note when permission was granted', async () => {
      await restoreWith({ dailyReminderMin: 20 * 60, weeklyReminderMin: null });

      expect(screen.queryByText(/blocking notifications/)).toBeNull();
    });

    it('says so, and does not fall over, when the restored settings cannot be read back', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      await renderSettings();
      mocked.getSettings.mockRejectedValue(new Error('database is locked'));

      await act(async () => {
        await mockOnRestored!();
      });

      expect(await screen.findByText(/restored, but the reminders could not be updated/i)).toBeTruthy();
    });
  });

  it('says so rather than silently failing when the phone refuses', async () => {
    reminders.ensureReminderPermission.mockResolvedValue(false);
    await renderSettings();

    await fireEvent(screen.getByLabelText('Log today'), 'valueChange', true);

    expect(await screen.findByText(/blocking notifications/)).toBeTruthy();
    expect(mocked.setReminderTimes).not.toHaveBeenCalled();
  });

  it('does not ask for permission to turn a reminder off', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });
    await renderSettings();

    await fireEvent(screen.getByLabelText('Log today'), 'valueChange', false);

    await waitFor(() => expect(mocked.setReminderTimes).toHaveBeenCalledWith(mockDb, { dailyMin: null, weeklyMin: null }));
    expect(reminders.ensureReminderPermission).not.toHaveBeenCalled();
  });

  it('steps a reminder by half an hour, and wraps rather than sticking', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 0 });
    await renderSettings();

    await fireEvent.press(screen.getByLabelText('Log today half an hour earlier'));

    // Back from midnight lands on 11:30pm rather than clamping to midnight forever.
    await waitFor(() =>
      expect(mocked.setReminderTimes).toHaveBeenCalledWith(mockDb, { dailyMin: 23 * 60 + 30, weeklyMin: null })
    );
  });

  it('promises nothing a reminder does not do', async () => {
    // Not a guilt mechanic, and the distinction is the whole design: a prompt says what is
    // waiting, never what you missed.
    await renderSettings();
    expect(screen.getByText(/never a note about what you\s+missed/)).toBeTruthy();
    expect(screen.getByText(/No badge, no sound/)).toBeTruthy();
  });

  it('asks twice before wiping everything', async () => {
    await renderSettings();

    await fireEvent.press(screen.getByLabelText('Reset all data'));

    expect(Alert.alert).toHaveBeenCalledWith(
      expect.stringMatching(/reset all data/i),
      expect.stringMatching(/cannot be undone/i),
      expect.arrayContaining([expect.objectContaining({ text: 'Cancel' })])
    );
    expect(mocked.resetAllData).not.toHaveBeenCalled();
  });

  describe('offering a backup before the wipe', () => {
    const pressReset = async () => {
      await renderSettings();
      await fireEvent.press(screen.getByLabelText('Reset all data'));
      return (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];
    };

    it('puts a backup between cancelling and wiping, and says it is there', async () => {
      const buttons = await pressReset();

      expect(buttons.map((b) => b.text)).toEqual(['Cancel', 'Back up first', 'Reset']);
      expect((Alert.alert as jest.Mock).mock.calls[0][1]).toMatch(/back up/i);
    });

    it('does not promise a restore the app cannot do from that file', async () => {
      // The file backup cannot be restored inside the app; only the cloud backup can.
      await pressReset();

      const message = (Alert.alert as jest.Mock).mock.calls[0][1] as string;
      expect(message).not.toMatch(/restore from/i);
      expect(message).toMatch(/cloud backup/i);
    });

    it('cannot be started while a backup is still being written', async () => {
      let finish!: () => void;
      exporting.exportDatabaseFile.mockReturnValue(new Promise((resolve) => (finish = () => resolve({ status: 'shared' }))));
      await renderSettings();

      await fireEvent.press(screen.getByLabelText('Back up database'));
      await waitFor(() => expect(screen.getByLabelText('Reset all data').props.accessibilityState.disabled).toBe(true));

      await act(async () => finish());
      await waitFor(() => expect(screen.getByLabelText('Reset all data').props.accessibilityState.disabled).toBe(false));
    });

    it('exports the database and wipes nothing when Back up first is chosen', async () => {
      const buttons = await pressReset();

      await act(async () => buttons.find((b) => b.text === 'Back up first')!.onPress!());

      await waitFor(() => expect(exporting.exportDatabaseFile).toHaveBeenCalled());
      expect(mocked.resetAllData).not.toHaveBeenCalled();
      expect(reminders.clearReminders).not.toHaveBeenCalled();
    });

    it('does not make Reset the default, so a stray tap does not wipe', async () => {
      const buttons = await pressReset();

      expect(buttons.find((b) => b.text === 'Reset')).toMatchObject({ style: 'destructive' });
      expect(buttons.find((b) => b.text === 'Reset')!).not.toHaveProperty('isPreferred', true);
      expect(buttons.find((b) => b.text === 'Cancel')).toMatchObject({ style: 'cancel' });
    });
  });

  it('takes the notifications down with the data', async () => {
    // The OS holds the schedule. A wipe that skipped this would leave the phone asking in the
    // evening for numbers that no longer exist.
    await renderSettings();

    await fireEvent.press(screen.getByLabelText('Reset all data'));
    const buttons = (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];
    // Through act, because this is the alert's own callback rather than a press the library
    // dispatched -- nothing else would flush the state it sets.
    await act(async () => buttons.find((b) => b.text === 'Reset')!.onPress!());

    await waitFor(() => expect(mocked.resetAllData).toHaveBeenCalled());
    expect(reminders.clearReminders).toHaveBeenCalled();
  });

  it('reads the form back after a reset, so the next Save cannot write the old settings back (item 39)', async () => {
    // Reset clears the columns, and Save writes the whole form. Any setting the form still held
    // after a reset -- run days, equipment, program cuts, when and where -- would go straight back
    // into the database the reset had just emptied. The mock follows the database: once the wipe
    // has run, `getSettings` returns what a wiped database holds.
    const STORED = {
      ...SETTINGS,
      trainingDays: [2, 4, 6],
      runDays: [2, 4],
      dailyReminderMin: 20 * 60,
      weeklyReminderMin: 9 * 60,
      equipment: ['dumbbells' as const],
      variations: { 'Full Body': 'B' as const },
      trainingTime: '6pm',
      trainingPlace: 'the garage',
    };
    mocked.getSettings.mockResolvedValue(STORED);
    mocked.resetAllData.mockImplementation(async () => {
      mocked.getSettings.mockResolvedValue(WIPED);
    });
    await renderSettings();

    await fireEvent.press(screen.getByLabelText('Reset all data'));
    const buttons = (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];
    await act(async () => buttons.find((b) => b.text === 'Reset')!.onPress!());
    await waitFor(() => expect(reminders.clearReminders).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(false));

    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(mocked.updateSettings).toHaveBeenCalled());
    expect(written()).toMatchObject({
      runDays: [],
      equipment: ALL_EQUIPMENT,
      variations: {},
      trainingTime: null,
      trainingPlace: null,
      trainingDays: [1, 3, 5],
      dailyReminderMin: null,
      weeklyReminderMin: null,
      startWeight: null,
    });
  });

  it('offers the backup that can actually restore you, and says which one it is', async () => {
    await renderSettings();

    expect(screen.getByLabelText('Back up database')).toBeTruthy();
    expect(screen.getByLabelText('Export daily log')).toBeTruthy();
    expect(screen.getByLabelText('Export lifts')).toBeTruthy();
    expect(screen.getByText(/The backup is the one that can restore/)).toBeTruthy();
  });

  it('says the backup was handed over, without claiming it was saved anywhere', async () => {
    // The share sheet never reports which target you picked, or whether you cancelled at all.
    await renderSettings();

    await fireEvent.press(screen.getByLabelText('Back up database'));

    expect(await screen.findByText(/Check that it saved somewhere that is not this phone/)).toBeTruthy();
  });
});

describe('when settings cannot be loaded', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  const FAILED = /Couldn.t load your settings/;

  it('says so, instead of showing blank fields as though they were the real settings', async () => {
    mocked.getSettings.mockRejectedValue(new Error('database is locked'));
    await render(<SettingsScreen />);

    expect(await screen.findByText(FAILED)).toBeTruthy();
  });

  it('will not save from the blank form, which would write nulls over every setting', async () => {
    // The gate that exists to prevent exactly this was released by the failure itself: the
    // load ended, so the screen decided it was no longer loading.
    mocked.getSettings.mockRejectedValue(new Error('database is locked'));
    await render(<SettingsScreen />);
    await screen.findByText(FAILED);

    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByLabelText('Save'));
    expect(mocked.updateSettings).not.toHaveBeenCalled();
  });

  it('locks the fields too', async () => {
    mocked.getSettings.mockRejectedValue(new Error('database is locked'));
    await render(<SettingsScreen />);
    await screen.findByText(FAILED);

    expect(screen.getByLabelText('Starting weight (lb)').props.editable).toBe(false);
  });

  it('loads the settings after Try again, and then lets you save', async () => {
    mocked.getSettings.mockRejectedValueOnce(new Error('database is locked'));
    await render(<SettingsScreen />);

    await fireEvent.press(await screen.findByLabelText('Try again'));

    await waitFor(() => expect(screen.getByLabelText('Starting weight (lb)').props.value).toBe('230'));
    expect(screen.queryByText(FAILED)).toBeNull();
    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(false);
  });

  it('stays locked when Try again fails too', async () => {
    mocked.getSettings.mockRejectedValue(new Error('database is locked'));
    await render(<SettingsScreen />);

    await fireEvent.press(await screen.findByLabelText('Try again'));

    await waitFor(() => expect(mocked.getSettings).toHaveBeenCalledTimes(2));
    expect(screen.getByText(FAILED)).toBeTruthy();
    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(true);
  });

  it('treats a failure of the entries list as a failed load too', async () => {
    // The three reads share one load, and a form that is half populated is no safer to save.
    mocked.listDailyEntries.mockRejectedValue(new Error('database is locked'));
    await render(<SettingsScreen />);

    expect(await screen.findByText(FAILED)).toBeTruthy();
    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(true);
  });
});

describe('Apple Health', () => {
  const availableAndLoaded = async () => {
    health.isHealthAvailable.mockReturnValue(true);
    await renderSettings();
  };

  it('is not offered where Health does not exist', async () => {
    await renderSettings();

    expect(screen.queryByLabelText('Check Health now')).toBeNull();
    expect(screen.queryByText('Apple Health')).toBeNull();
  });

  it('is still offered where Health is missing when sync is on, so a restored backup can be turned off', async () => {
    // A backup from an iPhone restored where Health does not exist brings the switch back on; the Log screen then
    // says it cannot read Health every day, and without the switch there would be no way to stop it.
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    await renderSettings();

    await fireEvent(await screen.findByLabelText('Sync from Apple Health'), 'valueChange', false);

    await waitFor(() => expect(mocked.setHealthSyncEnabled).toHaveBeenCalledWith(mockDb, false));
    expect(health.requestHealthAccess).not.toHaveBeenCalled();
  });

  it('saves the switch the moment it flips, and asks for access when turned on', async () => {
    // It used to wait for Save, and this screen reloads on focus, so the switch silently
    // reverted the moment you navigated away.
    await availableAndLoaded();

    await fireEvent(screen.getByLabelText('Sync from Apple Health'), 'valueChange', true);

    await waitFor(() => expect(mocked.setHealthSyncEnabled).toHaveBeenCalledWith(mockDb, true));
    expect(health.requestHealthAccess).toHaveBeenCalledTimes(1);
  });

  it('records the choice before asking, so the prompt cannot lose it', async () => {
    const order: string[] = [];
    mocked.setHealthSyncEnabled.mockImplementation(async () => void order.push('saved'));
    health.requestHealthAccess.mockImplementation(async () => (order.push('asked'), true));
    await availableAndLoaded();

    await fireEvent(screen.getByLabelText('Sync from Apple Health'), 'valueChange', true);

    await waitFor(() => expect(order).toEqual(['saved', 'asked']));
  });

  it('does not ask for access when turned off', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    await availableAndLoaded();

    await fireEvent(screen.getByLabelText('Sync from Apple Health'), 'valueChange', false);

    await waitFor(() => expect(mocked.setHealthSyncEnabled).toHaveBeenCalledWith(mockDb, false));
    expect(health.requestHealthAccess).not.toHaveBeenCalled();
  });

  it('says what came back when you check Health now, and only what came back', async () => {
    health.readHealthDay.mockResolvedValue({
      weightLb: 227.6,
      steps: 8410,
      sleepHours: null,
      calories: null,
      proteinG: 140,
      waterOz: null,
      runDistanceMi: null,
      runDurationSec: null,
    });
    await availableAndLoaded();

    await fireEvent.press(screen.getByLabelText('Check Health now'));

    expect(await screen.findByText('Today: weight 227.6, steps 8410, protein 140')).toBeTruthy();
  });

  it('says Health is read for runs too, not only the original five', async () => {
    // The copy has to say everything that is read: this is the text a person decides on.
    await availableAndLoaded();

    expect(screen.getByText(/weight, steps, sleep, runs, and/)).toBeTruthy();
  });

  it('says what it found of a run, so a Watch run can be checked on a phone', async () => {
    health.readHealthDay.mockResolvedValue({
      weightLb: null,
      steps: null,
      sleepHours: null,
      calories: null,
      proteinG: null,
      waterOz: null,
      runDistanceMi: 3.1,
      runDurationSec: 1620,
    });
    await availableAndLoaded();

    await fireEvent.press(screen.getByLabelText('Check Health now'));

    expect(await screen.findByText('Today: run mi 3.1, run sec 1620')).toBeTruthy();
  });

  it('says what it could not read, alongside what it found', async () => {
    health.readHealthDay.mockResolvedValue({
      weightLb: null,
      steps: 8410,
      sleepHours: null,
      calories: null,
      proteinG: null,
      waterOz: null,
      runDistanceMi: null,
      runDurationSec: null,
      unreadable: ['sleep'],
    });
    await availableAndLoaded();

    await fireEvent.press(screen.getByLabelText('Check Health now'));

    expect(await screen.findByText('Today: steps 8410. Could not read sleep')).toBeTruthy();
  });

  it('says it could not read, rather than that Health returned nothing, when that is what happened', async () => {
    // Nothing came back because something failed, which is not the same as nothing being there, and
    // not the same as a refused permission either.
    health.readHealthDay.mockResolvedValue({
      weightLb: null,
      steps: null,
      sleepHours: null,
      calories: null,
      proteinG: null,
      waterOz: null,
      runDistanceMi: null,
      runDurationSec: null,
      unreadable: ['steps', 'sleep'],
    });
    await availableAndLoaded();

    await fireEvent.press(screen.getByLabelText('Check Health now'));

    expect(await screen.findByText('Today: could not read steps and sleep')).toBeTruthy();
    expect(screen.queryByText(/returned nothing/)).toBeNull();
  });

  it('says Health returned nothing, which is how a refused permission looks', async () => {
    // iOS never reveals a denied read, so empty is the only signal there is.
    health.readHealthDay.mockResolvedValue({
      weightLb: null,
      steps: null,
      sleepHours: null,
      calories: null,
      proteinG: null,
      waterOz: null,
      runDistanceMi: null,
      runDurationSec: null,
    });
    await availableAndLoaded();

    await fireEvent.press(screen.getByLabelText('Check Health now'));

    expect(await screen.findByText('Today: Health returned nothing')).toBeTruthy();
  });

  it('says a recorded zero is a value, not an absence', async () => {
    health.readHealthDay.mockResolvedValue({
      weightLb: null,
      steps: 0,
      sleepHours: null,
      calories: null,
      proteinG: null,
      waterOz: null,
      runDistanceMi: null,
      runDurationSec: null,
    });
    await availableAndLoaded();

    await fireEvent.press(screen.getByLabelText('Check Health now'));

    expect(await screen.findByText('Today: steps 0')).toBeTruthy();
  });
});

describe('exporting', () => {
  it('exports the daily log as a dated CSV and says so', async () => {
    mocked.listDailyEntries.mockResolvedValue([]);
    await renderSettings();

    await fireEvent.press(screen.getByLabelText('Export daily log'));

    await waitFor(() => expect(exporting.exportCsv).toHaveBeenCalled());
    const [fileName, contents] = exporting.exportCsv.mock.calls[0];
    expect(fileName).toMatch(/^regymin-daily-\d{4}-\d{2}-\d{2}\.csv$/);
    // The BOM leads the file, or Excel mangles any accent in a note.
    expect(contents.startsWith('\uFEFFDate,')).toBe(true);
    expect(contents).toContain('Waist (in)');
    expect(mocked.listDailyEntries).toHaveBeenCalled();
    expect(await screen.findByText('Daily log exported.')).toBeTruthy();
  });

  it('exports the lifts as their own file', async () => {
    mocked.listAllLiftEntries.mockResolvedValue([]);
    await renderSettings();

    await fireEvent.press(screen.getByLabelText('Export lifts'));

    await waitFor(() => expect(exporting.exportCsv).toHaveBeenCalled());
    expect(exporting.exportCsv.mock.calls[0][0]).toMatch(/^regymin-lifts-\d{4}-\d{2}-\d{2}\.csv$/);
    // The lifts columns, not the daily ones: the two files have different headers.
    expect(exporting.exportCsv.mock.calls[0][1]).toContain('Exercise');
    expect(exporting.exportCsv.mock.calls[0][1]).not.toContain('Waist (in)');
    expect(await screen.findByText('Lifts exported.')).toBeTruthy();
  });

  it('says where the file is when there is no share sheet, instead of claiming it was shared', async () => {
    exporting.exportCsv.mockResolvedValue({ status: 'unavailable', uri: 'file:///cache/x.csv' });
    await renderSettings();

    await fireEvent.press(screen.getByLabelText('Export daily log'));

    expect(await screen.findByText('Sharing is unavailable here. File written to file:///cache/x.csv')).toBeTruthy();
    expect(screen.queryByText('Daily log exported.')).toBeNull();
  });

  it('alerts, and claims no export, when the export fails', async () => {
    exporting.exportCsv.mockRejectedValue(new Error('disk full'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderSettings();

    await fireEvent.press(screen.getByLabelText('Export daily log'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Export failed', expect.any(String)));
    expect(screen.queryByText('Daily log exported.')).toBeNull();
  });

  it('backs up the database as a file named for the day', async () => {
    await renderSettings();

    await fireEvent.press(screen.getByLabelText('Back up database'));

    await waitFor(() => expect(exporting.exportDatabaseFile).toHaveBeenCalledWith('regymin.db', expect.any(Uint8Array)));
    // Handed over, not saved: the share sheet never says whether it was kept or cancelled.
    expect(await screen.findByText(/Backup handed to the share sheet\. Check that it saved/)).toBeTruthy();
    expect(screen.queryByText(/Backup exported/)).toBeNull();
  });

  it('says where the database backup is when there is no share sheet', async () => {
    exporting.exportDatabaseFile.mockResolvedValue({ status: 'unavailable', uri: 'file:///cache/regymin.db' });
    await renderSettings();

    await fireEvent.press(screen.getByLabelText('Back up database'));

    expect(await screen.findByText('Sharing is unavailable here. File written to file:///cache/regymin.db')).toBeTruthy();
    expect(screen.queryByText(/Backup handed/)).toBeNull();
  });

  it('alerts when the database backup fails', async () => {
    exporting.exportDatabaseFile.mockRejectedValue(new Error('disk full'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderSettings();

    await fireEvent.press(screen.getByLabelText('Back up database'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Backup failed', expect.any(String)));
  });

  it('points at the cloud backup for restoring in the app, and does not claim there is no restore', async () => {
    // This used to say there was no in-app restore and that one was coming with the cloud
    // backup. The cloud backup exists, so the sentence was a promise already kept.
    await renderSettings();

    expect(screen.getByText(/restore in the app, use the cloud backup below/)).toBeTruthy();
    expect(screen.queryByText(/no in-app restore yet/)).toBeNull();
  });
});

describe('resetting everything', () => {
  const pressReset = async () => {
    await fireEvent.press(screen.getByLabelText('Reset all data'));
    const [title, , buttons] = (Alert.alert as jest.Mock).mock.calls[0] as [
      string,
      string,
      { text: string; onPress?: () => void }[],
    ];
    return { title, buttons };
  };

  it('asks first, and says it cannot be undone', async () => {
    await renderSettings();

    const { title, buttons } = await pressReset();

    expect(title).toBe('Reset all data?');
    expect((Alert.alert as jest.Mock).mock.calls[0][1]).toContain('cannot be undone');
    expect(buttons.map((b) => b.text)).toEqual(['Cancel', 'Back up first', 'Reset']);
    expect(mocked.resetAllData).not.toHaveBeenCalled();
  });

  it('wipes nothing when it is cancelled', async () => {
    await renderSettings();

    const { buttons } = await pressReset();
    await act(async () => buttons.find((b) => b.text === 'Cancel')!.onPress?.());

    expect(mocked.resetAllData).not.toHaveBeenCalled();
    expect(reminders.clearReminders).not.toHaveBeenCalled();
  });

  it('wipes the data and the scheduled notifications, which the OS holds separately', async () => {
    // Clearing the columns is only half of it. A wipe that skipped the schedule would leave
    // the phone asking in the evening for numbers that no longer exist.
    await renderSettings();

    const { buttons } = await pressReset();
    await act(async () => buttons.find((b) => b.text === 'Reset')!.onPress!());

    await waitFor(() => expect(mocked.resetAllData).toHaveBeenCalledWith(mockDb));
    expect(reminders.clearReminders).toHaveBeenCalledTimes(1);
  });

  it('empties the form, so the screen does not show what was just deleted', async () => {
    // The form is read back from the database after a reset, so the mock has to hold what a
    // wiped database holds; it used to pass only because the screen blanked the fields by hand.
    mocked.resetAllData.mockImplementation(async () => {
      mocked.getSettings.mockResolvedValue(WIPED);
    });
    await renderSettings();

    const { buttons } = await pressReset();
    await act(async () => buttons.find((b) => b.text === 'Reset')!.onPress!());

    await waitFor(() => expect(screen.getByLabelText('Starting weight (lb)').props.value).toBe(''));
  });

  it('leaves the notifications alone when the wipe itself fails', async () => {
    mocked.resetAllData.mockRejectedValue(new Error('database is locked'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderSettings();

    const { buttons } = await pressReset();
    await act(async () => buttons.find((b) => b.text === 'Reset')!.onPress!());

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Reset failed', expect.any(String)));
    expect(reminders.clearReminders).not.toHaveBeenCalled();
  });
});

describe('when a save fails', () => {
  it('says so, rather than showing Saved', async () => {
    mocked.updateSettings.mockRejectedValue(new Error('database is locked'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderSettings();

    await fireEvent.changeText(screen.getByLabelText('Daily calorie deficit'), '250');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Save failed', expect.any(String)));
    expect(screen.queryByLabelText('Saved')).toBeNull();
    // And the screen is usable again, so you can try once more.
    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(false);
  });
});

describe('the developer fault menu', () => {
  const MENU = 'Developer · fault injection';

  it('is not on the screen in a build made without it', async () => {
    await renderSettings();

    expect(screen.queryByText(MENU)).toBeNull();
    expect(screen.queryByLabelText('Clear all faults')).toBeNull();
  });

  it('is at the bottom of the screen in a build made with it', async () => {
    (globalThis as { __DEV__?: boolean }).__DEV__ = true;
    await renderSettings();

    expect(screen.getByText(MENU)).toBeTruthy();
    expect(screen.getByLabelText('Reads fail: On')).toBeTruthy();
  });

  it('is on the screen in a release build made with the flag', async () => {
    const original = process.env.EXPO_PUBLIC_FAULT_MENU;
    process.env.EXPO_PUBLIC_FAULT_MENU = '1';
    try {
      await renderSettings();
      expect(screen.getByText(MENU)).toBeTruthy();
    } finally {
      if (original === undefined) delete process.env.EXPO_PUBLIC_FAULT_MENU;
      else process.env.EXPO_PUBLIC_FAULT_MENU = original;
    }
  });
});
