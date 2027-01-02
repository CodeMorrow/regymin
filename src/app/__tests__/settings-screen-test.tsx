import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, type AlertButton, AppState, type AppStateStatus, StyleSheet, AccessibilityInfo } from 'react-native';

import BackupScreen from '@/app/(tabs)/settings/backup';
import BodyScreen from '@/app/(tabs)/settings/body';
import MenuScreen from '@/app/(tabs)/settings/index';
import ProgramScreen from '@/app/(tabs)/settings/program';
import RemindersScreen from '@/app/(tabs)/settings/reminders';
import ScheduleScreen from '@/app/(tabs)/settings/schedule';
import { getIsRestoring, bumpDataGeneration } from '@/db/data-generation';
import * as screenLayout from '@/components/screen';
import * as queries from '@/db/queries';
import { makeEntry } from '@/lib/__tests__/fixtures';
import { calculateTargets } from '@/lib/calculations';
import * as cloudAuth from '@/lib/cloud-auth';
import * as exportFile from '@/lib/export-file';
import * as healthSource from '@/lib/health-source';
import * as reminderSchedule from '@/lib/reminder-schedule';
import * as reminderSource from '@/lib/reminder-source';
import { serializeWrite } from '@/db/write-queue';

/**
 * The Settings screen, rendered.
 *
 * Two things here are dangerous in a way nothing else in the app is. The reset wipes
 * everything and cannot be undone. And the settings are one row that five screens now share: a
 * Save that writes more than its own screen shows, or from a form read before a restore or a
 * Reset, quietly replaces real settings.
 *
 * The reminders are the third: they live in two places at once, the database column and the
 * schedule iOS holds, and any path that changes one without the other leaves the app looking
 * like it is ignoring you.
 */

const mockDb = {};

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));

const mockPush = jest.fn();
/** Every focus effect the screens registered, so a test can come back to a screen. */
const mockFocus: (() => void)[] = [];
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    // Re-runs when the callback changes, as the real one does.
    useEffect(callback, [callback]);
    mockFocus.push(callback as () => void);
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
  setWaterSettings: jest.fn(),
  setHealthSyncEnabled: jest.fn(),
  serializeWrite: jest.fn((task: () => Promise<unknown>) => task()),
}));

jest.mock('@/lib/reminder-source', () => ({
  isReminderPermissionUnasked: jest.fn(),
  ensureReminderPermission: jest.fn(),
  getReminderPermission: jest.fn(),
  clearReminders: jest.fn(),
}));
jest.mock('@/lib/reminder-schedule', () => ({
  rescheduleReminders: jest.fn(),
}));

jest.mock('@/lib/cloud-auth', () => ({ lastBackupAt: jest.fn() }));

// HealthKit does not exist under jest. Unavailable by default, which is also how the screen
// behaves in Expo Go and on Android, so existing cases are unaffected.
jest.mock('@/lib/health-source', () => ({
  isHealthAvailable: jest.fn(() => false),
  readHealthDay: jest.fn(),
  requestHealthAccess: jest.fn(),
}));

// Nothing here is about the share sheet, which does not exist under jest anyway.
const mockDeleteExports = jest.fn();
jest.mock('@/lib/export-file', () => ({
  deleteExports: () => mockDeleteExports(),
  exportCsv: jest.fn().mockResolvedValue({ status: 'shared' }),
  exportDatabaseFile: jest.fn().mockResolvedValue({ status: 'shared' }),
}));
jest.mock('@/lib/db-backup', () => ({
  backupFileName: () => 'regymin.db',
  serializeDatabase: jest.fn().mockResolvedValue(new Uint8Array()),
}));

let mockUpgradeCopy: { bytes: () => Promise<Uint8Array> } | null = null;
const mockDeleteCopies = jest.fn();
jest.mock('@/lib/upgrade-copy', () => ({
  findUpgradeCopy: () => mockUpgradeCopy,
  deleteUpgradeCopies: () => mockDeleteCopies(),
}));
const mockPickFile = jest.fn();
jest.mock('@/lib/db-file', () => ({ pickDatabaseFile: () => mockPickFile() }));
const mockRestore = jest.fn();
const mockDevice = jest.fn();
jest.mock('@/lib/cloud-sync', () => ({
  restoreBackup: (...args: unknown[]) => mockRestore(...args),
  summarizeDevice: () => mockDevice(),
}));

const mocked = queries as jest.Mocked<typeof queries>;
const reminders = reminderSource as jest.Mocked<typeof reminderSource>;
const schedule = reminderSchedule as jest.Mocked<typeof reminderSchedule>;
const exporting = exportFile as jest.Mocked<typeof exportFile>;
const health = healthSource as jest.Mocked<typeof healthSource>;
const auth = cloudAuth as jest.Mocked<typeof cloudAuth>;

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
  waterGoalOz: null,
  waterReminders: false,
  trainingTime: null,
  trainingPlace: null,
  healthSyncEnabled: false,
};

beforeEach(() => {
  // The fault menu is its own concern, and its text would crowd the queries below.
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
  jest.clearAllMocks();
  mockFocus.length = 0;
  auth.lastBackupAt.mockResolvedValue(null);
  mocked.getSettings.mockResolvedValue(SETTINGS);
  mocked.getFirstEntryDate.mockResolvedValue(null);
  mocked.listDailyEntries.mockResolvedValue([]);
  mocked.listAllLiftEntries.mockResolvedValue([]);
  mocked.updateSettings.mockResolvedValue(undefined);
  mocked.resetAllData.mockResolvedValue(undefined);
  mocked.setReminderTimes.mockResolvedValue(undefined);
  reminders.ensureReminderPermission.mockResolvedValue(true);
  reminders.getReminderPermission.mockResolvedValue(true);
  reminders.isReminderPermissionUnasked.mockResolvedValue(false);
  schedule.rescheduleReminders.mockResolvedValue(true);
  reminders.clearReminders.mockResolvedValue(undefined);
  mocked.setHealthSyncEnabled.mockResolvedValue(undefined);
  exporting.exportCsv.mockResolvedValue({ status: 'shared' });
  exporting.exportDatabaseFile.mockResolvedValue({ status: 'shared' });
  health.isHealthAvailable.mockReturnValue(false);
  health.requestHealthAccess.mockResolvedValue(true);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

const idle = (label: string) =>
  waitFor(() => expect(screen.getByLabelText(label).props.accessibilityState?.disabled ?? screen.getByLabelText(label).props.disabled).toBeFalsy());

async function renderBody() {
  const view = await render(<BodyScreen />);
  await idle('Save');
  return view;
}
async function renderSchedule() {
  const view = await render(<ScheduleScreen />);
  await idle('Save');
  return view;
}
async function renderProgram() {
  const view = await render(<ProgramScreen />);
  await idle('Save');
  return view;
}
async function renderReminders() {
  const view = await render(<RemindersScreen />);
  await idle('Log today');
  return view;
}
const renderBackup = () => render(<BackupScreen />);

/** What the last Save actually wrote. */
const written = () => mocked.updateSettings.mock.calls[0][1];

describe('the Settings screen', () => {
  it('shows what is stored, not an empty form', async () => {
    await renderBody();

    expect(screen.getByLabelText('Goal weight in lb').props.value).toBe('195');
    expect(screen.getByLabelText('Daily deficit in cal').props.value).toBe('500');
  });

  it('will not save before it has read what it is about to overwrite', async () => {
    // Save writes the whole row from fields that start empty. Pressed while the load is
    // still in flight it would put a null on every setting you have.
    let release: (value: typeof SETTINGS) => void = () => {};
    mocked.getSettings.mockReturnValue(new Promise((resolve) => (release = resolve)));
    await render(<BodyScreen />);

    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByLabelText('Save'));
    expect(mocked.updateSettings).not.toHaveBeenCalled();

    release(SETTINGS);
    await waitFor(() => expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(false));
  });

  it('saves the one knob the plan actually turns', async () => {
    // The deficit is the single lever, and it is also what tells the app which phase you are
    // in -- a flat fortnight is a stall while cutting and the plan working while maintaining.
    await renderBody();

    await fireEvent.changeText(screen.getByLabelText('Daily deficit in cal'), '250');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.updateSettings).toHaveBeenCalled());
    expect(written()).toMatchObject({ deficitTarget: 250 });
  });

  it('offers a minus key for the deficit, so the gaining phase can be reached', async () => {
    // iOS's decimal-pad has no minus key, so "negative to gain" could not be typed (item 40).
    // inputMode would override keyboardType, so it must stay unset here.
    await renderBody();

    const field = screen.getByLabelText('Daily deficit in cal');
    expect(field.props.keyboardType).toBe('numbers-and-punctuation');
    expect(field.props.inputMode).toBeUndefined();
    // The other fields never go negative. Age is a whole number; the rest take a decimal.
    expect(screen.getByLabelText('Age in yr').props.keyboardType).toBe('number-pad');
    for (const label of ['Goal weight in lb', 'Starting weight in lb', 'Height in in']) {
      expect(screen.getByLabelText(label).props.keyboardType).toBe('decimal-pad');
    }

    await fireEvent.changeText(field, '-300');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.updateSettings).toHaveBeenCalled());
    expect(written().deficitTarget).toBe(-300);
  });

  it('takes zero as a real answer, not as an empty field', async () => {
    // Zero deficit is maintenance, which is phase two and the whole second half of the plan.
    // Treated as blank it would fall back to the default and keep the app cutting forever.
    await renderBody();

    await fireEvent.changeText(screen.getByLabelText('Daily deficit in cal'), '0');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.updateSettings).toHaveBeenCalled());
    expect(written().deficitTarget).toBe(0);
  });

  it('accepts a readable deficit with stray spaces around it', async () => {
    await renderBody();

    await fireEvent.changeText(screen.getByLabelText('Daily deficit in cal'), ' -300 ');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.updateSettings).toHaveBeenCalled());
    expect(written().deficitTarget).toBe(-300);
  });

  it.each(['--300', '- 300', '-', '3,000', '300-', '', '  '])(
    'refuses to save a deficit it cannot read (%j) rather than guessing one (item 49)',
    async (text) => {
      // parseInt took what it could: "--300" was null (cut at 500 while you meant to gain), "3,000" was 3.
      await renderBody();

      await fireEvent.changeText(screen.getByLabelText('Daily deficit in cal'), text);
      await fireEvent.press(screen.getByLabelText('Save'));

      expect(Alert.alert).toHaveBeenCalledWith(
        'Settings not saved',
        'Type the deficit as a whole number, like 500, 0 or -300. 500 is the default.'
      );
      expect(mocked.updateSettings).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Daily deficit in cal').props.value).toBe(text);
    }
  );

  it.each([
    ['Goal weight in lb', '1800', 'Goal weight has to be between 70 and 600 lb.'],
    ['Starting weight in lb', '22', 'Starting weight has to be between 70 and 600 lb.'],
    ['Height in in', '6', 'Height has to be between 36 and 96 in.'],
    ['Age in yr', '1984', 'Age has to be between 13 and 120 years.'],
  ])('refuses to save %s of %s (item 45)', async (label, text, message) => {
    await renderBody();

    await fireEvent.changeText(screen.getByLabelText(label), text);
    await fireEvent.press(screen.getByLabelText('Save'));

    expect(Alert.alert).toHaveBeenCalledWith('Settings not saved', message);
    expect(mocked.updateSettings).not.toHaveBeenCalled();
  });

  it.each([
    [500, 'minus your 500 cal deficit'],
    [0, 'with no deficit'],
    [-300, 'plus a 300 cal surplus'],
  ])('describes a deficit of %d on the targets card as %j', async (deficitTarget, phrase) => {
    // A gain read "minus your -300 cal deficit" (item 49).
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, deficitTarget });
    await render(<BodyScreen />);

    expect(await screen.findByText(new RegExp(phrase))).toBeTruthy();
  });

  it('stores when and where you train, in your own words', async () => {
    await renderSchedule();

    await fireEvent.changeText(screen.getByLabelText('When'), '6pm');
    await fireEvent.changeText(screen.getByLabelText('Where'), 'the garage');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.updateSettings).toHaveBeenCalled());
    expect(written()).toMatchObject({ trainingTime: '6pm', trainingPlace: 'the garage' });
  });

  it('stacks When and Where, each the full width', async () => {
    // Side by side, only When had a hint (unequal cards) and "the garage" was cut off.
    await renderSchedule();

    for (const label of ['When', 'Where']) {
      for (let node = screen.getByText(label).parent; node; node = node.parent) {
        expect(StyleSheet.flatten(node.props.style)?.flexDirection).not.toBe('row');
      }
    }
  });

  it('treats a plan of whitespace as no plan', async () => {
    // Null rather than a blank string, so the dashboard has one thing to check rather than
    // two, and never renders "Training: on ".
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, trainingTime: '6pm', trainingPlace: 'the garage' });
    await renderSchedule();

    await fireEvent.changeText(screen.getByLabelText('When'), '   ');
    await fireEvent.changeText(screen.getByLabelText('Where'), '');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.updateSettings).toHaveBeenCalled());
    expect(written()).toMatchObject({ trainingTime: null, trainingPlace: null });
  });

  it('shows which program lands on which day before you commit to it', async () => {
    await renderSchedule();
    expect(screen.getByText(/Mon Full Body/)).toBeTruthy();
    // A plan and not a rule: the schedule recommends, it never restricts.
    expect(screen.getByText(/it still counts toward the week/)).toBeTruthy();
  });

  describe('the reminders and the database', () => {
    it('leaves the switch where it was when the write fails, rather than showing a time that was not saved', async () => {
      // The screen used to show the new time first. A failed write left the switch on, the database off,
      // and the next Save then wrote the unsaved time over it.
      jest.spyOn(console, 'error').mockImplementation(() => {});
      mocked.setReminderTimes.mockRejectedValue(new Error('database is locked'));
      await renderReminders();

      await fireEvent(screen.getByLabelText('Log today'), 'valueChange', true);

      expect(await screen.findByText(/could not be saved/)).toBeTruthy();
      expect(screen.getByLabelText('Log today').props.value).toBe(false);
      expect(schedule.rescheduleReminders).not.toHaveBeenCalled();
    });

    it('lets go again after iOS refuses the permission, which leaves the function by its early return', async () => {
      reminders.ensureReminderPermission.mockResolvedValue(false);
      await renderReminders();

      await fireEvent(screen.getByLabelText('Log today'), 'valueChange', true);

      expect(await screen.findByText(/blocking notifications/)).toBeTruthy();
      expect(screen.getByLabelText('Weekly review').props.disabled).toBeFalsy();
      expect(mocked.setReminderTimes).not.toHaveBeenCalled();
    });

    it('shows the new time only once it is written', async () => {
      await renderReminders();

      await fireEvent(screen.getByLabelText('Log today'), 'valueChange', true);

      await waitFor(() => expect(screen.getByLabelText('Log today').props.value).toBe(true));
      expect(mocked.setReminderTimes).toHaveBeenCalledTimes(1);
    });

    it('does not tell the phone anything when the Save itself fails', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      mocked.updateSettings.mockRejectedValue(new Error('disk full'));
      await renderBody();
      schedule.rescheduleReminders.mockClear();

      await fireEvent.press(screen.getByLabelText('Save'));

      await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Save failed', expect.any(String)));
      expect(schedule.rescheduleReminders).not.toHaveBeenCalled();
    });
  });

  describe('reminders on a phone iOS has never asked', () => {
    beforeEach(() => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });
      reminders.getReminderPermission.mockResolvedValue(false);
      reminders.isReminderPermissionUnasked.mockResolvedValue(true);
    });

    it('does not claim iOS is blocking them, and asks only on a tap', async () => {
      await renderReminders();

      expect(await screen.findByText(/has not been asked/)).toBeTruthy();
      expect(screen.queryByText(/blocking notifications/)).toBeNull();
      expect(reminders.ensureReminderPermission).not.toHaveBeenCalled();
    });

    it('asks on Turn on, then schedules and drops the note', async () => {
      await renderReminders();
      await screen.findByText(/has not been asked/);
      schedule.rescheduleReminders.mockClear();
      reminders.getReminderPermission.mockResolvedValue(true);

      await fireEvent.press(screen.getByText('Turn on'));

      await waitFor(() => expect(screen.queryByText(/has not been asked/)).toBeNull());
      expect(reminders.ensureReminderPermission).toHaveBeenCalled();
      expect(schedule.rescheduleReminders).toHaveBeenCalled();
    });

    it('says iOS is blocking them once the question is refused', async () => {
      await renderReminders();
      await screen.findByText(/has not been asked/);
      schedule.rescheduleReminders.mockClear();
      reminders.ensureReminderPermission.mockResolvedValue(false);
      reminders.isReminderPermissionUnasked.mockResolvedValue(false);

      await fireEvent.press(screen.getByText('Turn on'));

      expect(await screen.findByText(/blocking notifications/)).toBeTruthy();
      expect(screen.queryByText('Turn on')).toBeNull();
      expect(schedule.rescheduleReminders).not.toHaveBeenCalled();
    });

    it('says when the reminders could not be scheduled after allowing', async () => {
      await renderReminders();
      await screen.findByText(/has not been asked/);
      reminders.getReminderPermission.mockResolvedValue(true);
      schedule.rescheduleReminders.mockResolvedValue(false);

      await fireEvent.press(screen.getByText('Turn on'));

      expect(await screen.findByText(/could not be scheduled/)).toBeTruthy();
    });

    it('still says so after a time is changed', async () => {
      await renderReminders();
      await screen.findByText(/has not been asked/);

      await fireEvent.press(screen.getByLabelText('Log today half an hour later'));

      await waitFor(() => expect(schedule.rescheduleReminders).toHaveBeenCalled());
      expect(screen.getByText(/has not been asked/)).toBeTruthy();
      expect(screen.queryByText(/blocking notifications/)).toBeNull();
    });

    it('drops the note when water reminders are switched on and that allows them', async () => {
      health.isHealthAvailable.mockReturnValue(true);
      mocked.getSettings.mockResolvedValue({
        ...SETTINGS, dailyReminderMin: 20 * 60, healthSyncEnabled: true, waterGoalOz: 80,
      });
      await renderReminders();
      await screen.findByText(/has not been asked/);
      reminders.getReminderPermission.mockResolvedValue(true);

      await fireEvent(screen.getByLabelText('Water reminders'), 'valueChange', true);

      await waitFor(() => expect(screen.queryByText(/has not been asked/)).toBeNull());
    });

    it('drops the note when the app comes forward with them allowed', async () => {
      const listeners: ((state: AppStateStatus) => void)[] = [];
      jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, fn: (state: AppStateStatus) => void) => {
        listeners.push(fn);
        return { remove: jest.fn() };
      }) as unknown as typeof AppState.addEventListener);
      await renderReminders();
      await screen.findByText(/has not been asked/);
      reminders.getReminderPermission.mockResolvedValue(true);

      await act(async () => listeners.forEach((listener) => listener('active')));

      await waitFor(() => expect(screen.queryByText(/has not been asked/)).toBeNull());
    });

    it('drops the note and the button when a reload finds every reminder off', async () => {
      await renderReminders();
      await screen.findByText(/has not been asked/);
      mocked.getSettings.mockResolvedValue(SETTINGS);

      await act(async () => mockFocus.forEach((focus) => focus()));

      await waitFor(() => expect(screen.queryByText(/has not been asked/)).toBeNull());
      expect(screen.queryByText('Turn on')).toBeNull();
    });
  });

  describe('reminders that iOS is blocking', () => {
    // The note used to last one screen: it was set by the switch or the restore and gone on the next load,
    // leaving switches on that deliver nothing. It follows the truth now, every time the screen loads.
    it('says so when reminders are on and iOS will not deliver them', async () => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });
      reminders.getReminderPermission.mockResolvedValue(false);
      await renderReminders();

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
      await renderReminders();
      expect(await screen.findByText(/blocking notifications/)).toBeTruthy();

      reminders.getReminderPermission.mockResolvedValue(true);
      await act(async () => onChange!('active'));

      await waitFor(() => expect(screen.queryByText(/blocking notifications/)).toBeNull());
    });

    it('stops listening when the screen goes away, and does not stack listeners as the times change', async () => {
      const remove = jest.fn();
      const add = jest.spyOn(AppState, 'addEventListener').mockImplementation((() => ({ remove })) as unknown as typeof AppState.addEventListener);
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });
      const view = await renderReminders();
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

    it('says when the phone refused to schedule some reminders', async () => {
      reminders.getReminderPermission.mockResolvedValue(true);
      reminders.ensureReminderPermission.mockResolvedValue(true);
      schedule.rescheduleReminders.mockResolvedValueOnce(false);
      await renderReminders();
      await fireEvent(screen.getByLabelText('Weekly review'), 'valueChange', true);
      expect(await screen.findByText(/Some reminders could not be scheduled/)).toBeTruthy();
    });

    it('says so when the Health switch leaves the water reminders unscheduled', async () => {
      health.isHealthAvailable.mockReturnValue(true);
      schedule.rescheduleReminders.mockResolvedValueOnce(false);
      await renderReminders();
      await fireEvent(await screen.findByLabelText('Sync from Apple Health'), 'valueChange', true);
      expect(await screen.findByText(/Some reminders could not be scheduled/)).toBeTruthy();
    });

    it('says so under the water switch when its reminders are not scheduled', async () => {
      health.isHealthAvailable.mockReturnValue(true);
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true, waterGoalOz: 80, waterReminders: true });
      reminders.getReminderPermission.mockResolvedValue(true);
      schedule.rescheduleReminders.mockResolvedValueOnce(false);
      await renderReminders();
      await fireEvent(screen.getByLabelText('Water reminders'), 'valueChange', false);
      expect(await screen.findByText(/Some reminders could not be scheduled/)).toBeTruthy();
    });

    it('puts the note back if they are turned off again, and ignores the app going to the background', async () => {
      let onChange: ((state: AppStateStatus) => void) | null = null;
      jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, fn: (state: AppStateStatus) => void) => {
        onChange = fn;
        return { remove: jest.fn() };
      }) as unknown as typeof AppState.addEventListener);
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });
      reminders.getReminderPermission.mockResolvedValue(true);
      await renderReminders();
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
      await renderReminders();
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
      await renderReminders();

      await act(async () => onChange?.('active'));

      expect(reminders.getReminderPermission).not.toHaveBeenCalled();
      expect(screen.queryByText(/blocking notifications/)).toBeNull();
    });

    it('says nothing when they are on and delivered', async () => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });
      reminders.getReminderPermission.mockResolvedValue(true);
      await renderReminders();

      await waitFor(() => expect(reminders.getReminderPermission).toHaveBeenCalled());
      expect(screen.queryByText(/blocking notifications/)).toBeNull();
    });

    it('does not ask the OS, or say anything, when no reminder is on', async () => {
      reminders.getReminderPermission.mockResolvedValue(false);
      await renderReminders();

      expect(reminders.getReminderPermission).not.toHaveBeenCalled();
      expect(screen.queryByText(/blocking notifications/)).toBeNull();
    });
  });

  it('applies a reminder the moment you set it, without a Save', async () => {
    // A switch that needs a separate Save is a switch you will believe is on when it is not.
    await renderReminders();

    await fireEvent(screen.getByLabelText('Log today'), 'valueChange', true);

    await waitFor(() => expect(mocked.setReminderTimes).toHaveBeenCalled());
    expect(mocked.setReminderTimes).toHaveBeenCalledWith(mockDb, expect.objectContaining({ dailyMin: expect.any(Number) }));
    // The OS holds its own copy of the schedule, so the column alone is not enough.
    expect(schedule.rescheduleReminders).toHaveBeenCalled();
  });

  describe('after a restore', () => {
    // A restore replaces the settings column, but the OS holds its own copy of the schedule. Without
    // telling it, a new phone shows the reminders switched on and fires nothing, and a phone that
    // already had its own schedule keeps firing it against settings that say something else.
    const restoreWith = async (times: { dailyReminderMin: number | null; weeklyReminderMin: number | null }) => {
      await renderBackup();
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

    it('asks iOS for permission first, since the settings now say reminders are on', async () => {
      await restoreWith({ dailyReminderMin: 20 * 60, weeklyReminderMin: null });

      expect(reminders.ensureReminderPermission).toHaveBeenCalledTimes(1);
      expect(reminders.ensureReminderPermission.mock.invocationCallOrder[0]).toBeLessThan(
        schedule.rescheduleReminders.mock.invocationCallOrder[0]
      );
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
      await renderBackup();
      mocked.getSettings.mockRejectedValue(new Error('database is locked'));

      await act(async () => {
        await mockOnRestored!();
      });

      expect(await screen.findByText(/restored, but the reminders could not be updated/i)).toBeTruthy();
    });
  });

  it('says so rather than silently failing when the phone refuses', async () => {
    reminders.ensureReminderPermission.mockResolvedValue(false);
    await renderReminders();

    await fireEvent(screen.getByLabelText('Log today'), 'valueChange', true);

    expect(await screen.findByText(/blocking notifications/)).toBeTruthy();
    expect(mocked.setReminderTimes).not.toHaveBeenCalled();
  });

  it('does not ask for permission to turn a reminder off', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });
    await renderReminders();

    await fireEvent(screen.getByLabelText('Log today'), 'valueChange', false);

    await waitFor(() => expect(mocked.setReminderTimes).toHaveBeenCalledWith(mockDb, { dailyMin: null, weeklyMin: null }));
    expect(reminders.ensureReminderPermission).not.toHaveBeenCalled();
  });

  describe('with notifications blocked (audit 2027-01-01 #5)', () => {
    const BOTH = { ...SETTINGS, dailyReminderMin: 20 * 60, weeklyReminderMin: 9 * 60 };
    beforeEach(() => {
      mocked.getSettings.mockResolvedValue(BOTH);
      reminders.ensureReminderPermission.mockResolvedValue(false);
      reminders.getReminderPermission.mockResolvedValue(false);
    });

    it.each([
      ['Log today', { dailyMin: null, weeklyMin: 9 * 60 }],
      ['Weekly review', { dailyMin: 20 * 60, weeklyMin: null }],
    ])('switches %s off while the other stays on, and still says iOS is blocking', async (label, times) => {
      await renderReminders();

      await fireEvent(screen.getByLabelText(label), 'valueChange', false);

      await waitFor(() => expect(mocked.setReminderTimes).toHaveBeenCalledWith(mockDb, times));
      await waitFor(() => expect(screen.getByLabelText(label).props.value).toBe(false));
      expect(reminders.ensureReminderPermission).not.toHaveBeenCalled();
      expect(screen.getByText(/blocking notifications/)).toBeTruthy();
    });

    it('takes the note away once the last reminder is off', async () => {
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });
      await renderReminders();
      expect(await screen.findByText(/blocking notifications/)).toBeTruthy();

      await fireEvent(screen.getByLabelText('Log today'), 'valueChange', false);

      await waitFor(() => expect(screen.queryByText(/blocking notifications/)).toBeNull());
    });

    it('keeps the note when water reminders are still on after the last timed one goes off', async () => {
      mocked.getSettings.mockResolvedValue({
        ...SETTINGS,
        dailyReminderMin: 20 * 60,
        waterGoalOz: 90,
        waterReminders: true,
      });
      await renderReminders();
      expect(await screen.findByText(/blocking notifications/)).toBeTruthy();

      await fireEvent(screen.getByLabelText('Log today'), 'valueChange', false);

      await waitFor(() => expect(screen.getByLabelText('Log today').props.value).toBe(false));
      expect(screen.getByText(/blocking notifications/)).toBeTruthy();
    });

    it('takes the note away when water reminders, the last ones on, go off', async () => {
      health.isHealthAvailable.mockReturnValue(true); // or the Water card leaves with the switch
      mocked.getSettings.mockResolvedValue({ ...SETTINGS, waterGoalOz: 90, waterReminders: true });
      await renderReminders();
      expect(await screen.findByText(/blocking notifications/)).toBeTruthy();

      await fireEvent(screen.getByLabelText('Water reminders'), 'valueChange', false);

      await waitFor(() => expect(screen.queryByText(/blocking notifications/)).toBeNull());
    });

    it.each([
      ['daily', { dailyReminderMin: 20 * 60 }],
      ['weekly', { weeklyReminderMin: 9 * 60 }],
    ])('keeps the note when water reminders go off and the %s one is still on', async (_, timed) => {
      health.isHealthAvailable.mockReturnValue(true); // or the Water card leaves with the switch
      mocked.getSettings.mockResolvedValue({
        ...SETTINGS,
        ...timed,
        waterGoalOz: 90,
        waterReminders: true,
      });
      await renderReminders();
      expect(await screen.findByText(/blocking notifications/)).toBeTruthy();

      await fireEvent(screen.getByLabelText('Water reminders'), 'valueChange', false);

      await waitFor(() => expect(screen.getByLabelText('Water reminders').props.value).toBe(false));
      expect(screen.getByText(/blocking notifications/)).toBeTruthy();
    });

    it('says nothing about blocking after a change when iOS is delivering', async () => {
      reminders.getReminderPermission.mockResolvedValue(true);
      await renderReminders();

      await fireEvent.press(screen.getByLabelText('Log today half an hour later'));

      await waitFor(() => expect(schedule.rescheduleReminders).toHaveBeenCalled());
      expect(screen.queryByText(/blocking notifications/)).toBeNull();
    });

    it('changes the time of a reminder already on without asking', async () => {
      await renderReminders();

      await fireEvent.press(screen.getByLabelText('Log today half an hour later'));

      await waitFor(() =>
        expect(mocked.setReminderTimes).toHaveBeenCalledWith(mockDb, { dailyMin: 20 * 60 + 30, weeklyMin: 9 * 60 })
      );
      expect(reminders.ensureReminderPermission).not.toHaveBeenCalled();
    });

    it.each([
      ['Log today', { ...SETTINGS, weeklyReminderMin: 9 * 60 }],
      ['Weekly review', { ...SETTINGS, dailyReminderMin: 20 * 60 }],
    ])('still asks before switching %s on beside the other', async (label, settings) => {
      mocked.getSettings.mockResolvedValue(settings);
      await renderReminders();

      await fireEvent(screen.getByLabelText(label), 'valueChange', true);

      await waitFor(() => expect(reminders.ensureReminderPermission).toHaveBeenCalledTimes(1));
      expect(mocked.setReminderTimes).not.toHaveBeenCalled();
    });
  });

  it('steps a reminder by half an hour, and wraps rather than sticking', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 0 });
    await renderReminders();

    await fireEvent.press(screen.getByLabelText('Log today half an hour earlier'));

    // Back from midnight lands on 11:30pm rather than clamping to midnight forever.
    await waitFor(() =>
      expect(mocked.setReminderTimes).toHaveBeenCalledWith(mockDb, { dailyMin: 23 * 60 + 30, weeklyMin: null })
    );
  });

  it('promises nothing a reminder does not do', async () => {
    // Not a guilt mechanic, and the distinction is the whole design: a prompt says what is
    // waiting, never what you missed.
    await renderReminders();
    expect(screen.getByText(/never a note about what you\s+missed/)).toBeTruthy();
    expect(screen.getByText(/No badge, no sound/)).toBeTruthy();
  });

  it('asks twice before wiping everything', async () => {
    await renderBackup();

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
      await renderBackup();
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
      await renderBackup();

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
    await renderBackup();

    await fireEvent.press(screen.getByLabelText('Reset all data'));
    const buttons = (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];
    // Through act, because this is the alert's own callback rather than a press the library
    // dispatched -- nothing else would flush the state it sets.
    await act(async () => buttons.find((b) => b.text === 'Reset')!.onPress!());

    await waitFor(() => expect(mocked.resetAllData).toHaveBeenCalled());
    expect(reminders.clearReminders).toHaveBeenCalled();
  });

  it('offers the backup that can actually restore you, and says which one it is', async () => {
    await renderBackup();

    expect(screen.getByLabelText('Back up database')).toBeTruthy();
    expect(screen.getByLabelText('Export daily log')).toBeTruthy();
    expect(screen.getByLabelText('Export lifts')).toBeTruthy();
    expect(screen.getByText(/The backup is the one that can restore/)).toBeTruthy();
  });

  it('says the backup was handed over, without claiming it was saved anywhere', async () => {
    // The share sheet never reports which target you picked, or whether you cancelled at all.
    await renderBackup();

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
    await render(<BodyScreen />);

    expect(await screen.findByText(FAILED)).toBeTruthy();
  });

  it('will not save from the blank form, which would write nulls over every setting', async () => {
    // The gate that exists to prevent exactly this was released by the failure itself: the
    // load ended, so the screen decided it was no longer loading.
    mocked.getSettings.mockRejectedValue(new Error('database is locked'));
    await render(<BodyScreen />);
    await screen.findByText(FAILED);

    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByLabelText('Save'));
    expect(mocked.updateSettings).not.toHaveBeenCalled();
  });

  it('locks the fields too', async () => {
    mocked.getSettings.mockRejectedValue(new Error('database is locked'));
    await render(<BodyScreen />);
    await screen.findByText(FAILED);

    expect(screen.getByLabelText('Starting weight in lb').props.editable).toBe(false);
  });

  it('loads the settings after Try again, and then lets you save', async () => {
    mocked.getSettings.mockRejectedValueOnce(new Error('database is locked'));
    await render(<BodyScreen />);

    await fireEvent.press(await screen.findByLabelText('Try again'));

    await waitFor(() => expect(screen.getByLabelText('Starting weight in lb').props.value).toBe('230'));
    expect(screen.queryByText(FAILED)).toBeNull();
    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(false);
  });

  it('stays locked when Try again fails too', async () => {
    mocked.getSettings.mockRejectedValue(new Error('database is locked'));
    await render(<BodyScreen />);

    await fireEvent.press(await screen.findByLabelText('Try again'));

    await waitFor(() => expect(mocked.getSettings).toHaveBeenCalledTimes(2));
    expect(screen.getByText(FAILED)).toBeTruthy();
    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(true);
  });

  it('treats a failure of the entries list as a failed load too', async () => {
    // The three reads share one load, and a form that is half populated is no safer to save.
    mocked.listDailyEntries.mockRejectedValue(new Error('database is locked'));
    await render(<BodyScreen />);

    expect(await screen.findByText(FAILED)).toBeTruthy();
    expect(screen.getByLabelText('Save').props.accessibilityState.disabled).toBe(true);
  });
});

describe('Apple Health', () => {
  const availableAndLoaded = async () => {
    health.isHealthAvailable.mockReturnValue(true);
    await renderReminders();
  };

  it('is not offered where Health does not exist', async () => {
    await renderReminders();

    expect(screen.queryByLabelText('Check Health now')).toBeNull();
    expect(screen.queryByText('Apple Health')).toBeNull();
  });

  it('is still offered where Health is missing when sync is on, so a restored backup can be turned off', async () => {
    // A backup from an iPhone restored where Health does not exist brings the switch back on; the Log screen then
    // says it cannot read Health every day, and without the switch there would be no way to stop it.
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    await renderReminders();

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

  const healthSwitch = () => screen.getByLabelText('Sync from Apple Health');

  it('moves the switch only once the write lands, and holds it meanwhile', async () => {
    let finish!: () => void;
    mocked.setHealthSyncEnabled.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    await availableAndLoaded();

    await act(async () => void fireEvent(healthSwitch(), 'valueChange', true));
    expect(healthSwitch().props.value).toBe(false);
    expect(healthSwitch().props.disabled).toBe(true);

    await act(async () => finish());
    await waitFor(() => expect(healthSwitch().props.value).toBe(true));
    expect(healthSwitch().props.disabled).toBeFalsy();
  });

  it('leaves the switch where it was and says so when the write fails, until a retry', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mocked.setHealthSyncEnabled.mockRejectedValueOnce(new Error('database is locked'));
    await availableAndLoaded();

    await fireEvent(healthSwitch(), 'valueChange', true);

    expect(await screen.findByText('That setting could not be saved. Please try again.')).toBeTruthy();
    expect(healthSwitch().props.value).toBe(false);
    expect(healthSwitch().props.disabled).toBeFalsy();
    expect(health.requestHealthAccess).not.toHaveBeenCalled();

    await fireEvent(healthSwitch(), 'valueChange', true);
    await waitFor(() => expect(healthSwitch().props.value).toBe(true));
    expect(screen.queryByText('That setting could not be saved. Please try again.')).toBeNull();
  });

  it('frees the switch while the permission sheet is still up', async () => {
    health.requestHealthAccess.mockReturnValue(new Promise<boolean>(() => {}));
    await availableAndLoaded();

    await act(async () => void fireEvent(healthSwitch(), 'valueChange', true));

    await waitFor(() => expect(health.requestHealthAccess).toHaveBeenCalled());
    expect(healthSwitch().props.disabled).toBeFalsy();
  });

  it('clears the last check result when the switch is flipped', async () => {
    health.readHealthDay.mockRejectedValue(new Error('no'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await availableAndLoaded();
    await fireEvent.press(screen.getByLabelText('Check Health now'));
    await screen.findByText('Health could not be read. Please try again.');

    await fireEvent(healthSwitch(), 'valueChange', true);

    expect(screen.queryByText('Health could not be read. Please try again.')).toBeNull();
  });

  it('does not leave Check Health now reading for good when the read throws', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    health.readHealthDay.mockRejectedValue(new Error('no'));
    await availableAndLoaded();

    await fireEvent.press(screen.getByLabelText('Check Health now'));

    expect(await screen.findByText('Health could not be read. Please try again.')).toBeTruthy();
    expect(screen.queryByText('Reading…')).toBeNull();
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
    await renderBackup();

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
    await renderBackup();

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
    await renderBackup();

    await fireEvent.press(screen.getByLabelText('Export daily log'));

    expect(await screen.findByText('Sharing is unavailable here. File written to file:///cache/x.csv')).toBeTruthy();
    expect(screen.queryByText('Daily log exported.')).toBeNull();
  });

  it('alerts, and claims no export, when the export fails', async () => {
    exporting.exportCsv.mockRejectedValue(new Error('disk full'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderBackup();

    await fireEvent.press(screen.getByLabelText('Export daily log'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Export failed', expect.any(String)));
    expect(screen.queryByText('Daily log exported.')).toBeNull();
  });

  it('backs up the database as a file named for the day', async () => {
    await renderBackup();

    await fireEvent.press(screen.getByLabelText('Back up database'));

    await waitFor(() => expect(exporting.exportDatabaseFile).toHaveBeenCalledWith('regymin.db', expect.any(Uint8Array)));
    // Handed over, not saved: the share sheet never says whether it was kept or cancelled.
    expect(await screen.findByText(/Backup handed to the share sheet\. Check that it saved/)).toBeTruthy();
    expect(screen.queryByText(/Backup exported/)).toBeNull();
  });

  it('says where the database backup is when there is no share sheet', async () => {
    exporting.exportDatabaseFile.mockResolvedValue({ status: 'unavailable', uri: 'file:///cache/regymin.db' });
    await renderBackup();

    await fireEvent.press(screen.getByLabelText('Back up database'));

    expect(await screen.findByText('Sharing is unavailable here. File written to file:///cache/regymin.db')).toBeTruthy();
    expect(screen.queryByText(/Backup handed/)).toBeNull();
  });

  it('alerts when the database backup fails', async () => {
    exporting.exportDatabaseFile.mockRejectedValue(new Error('disk full'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderBackup();

    await fireEvent.press(screen.getByLabelText('Back up database'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Backup failed', expect.any(String)));
  });

  it('says the file can be put back, and does not claim there is no restore', async () => {
    // This used to say there was no in-app restore and that one was coming with the cloud
    // backup. The cloud backup exists, so the sentence was a promise already kept.
    await renderBackup();

    expect(screen.getByText(/Restore from file puts it back/)).toBeTruthy();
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
    await renderBackup();

    const { title, buttons } = await pressReset();

    expect(title).toBe('Reset all data?');
    expect((Alert.alert as jest.Mock).mock.calls[0][1]).toContain('cannot be undone');
    expect(buttons.map((b) => b.text)).toEqual(['Cancel', 'Back up first', 'Reset']);
    expect(mocked.resetAllData).not.toHaveBeenCalled();
  });

  it('wipes nothing when it is cancelled', async () => {
    await renderBackup();

    const { buttons } = await pressReset();
    await act(async () => buttons.find((b) => b.text === 'Cancel')!.onPress?.());

    expect(mocked.resetAllData).not.toHaveBeenCalled();
    expect(reminders.clearReminders).not.toHaveBeenCalled();
  });

  it('wipes the data and the scheduled notifications, which the OS holds separately', async () => {
    // Clearing the columns is only half of it. A wipe that skipped the schedule would leave
    // the phone asking in the evening for numbers that no longer exist.
    await renderBackup();

    const { buttons } = await pressReset();
    await act(async () => buttons.find((b) => b.text === 'Reset')!.onPress!());

    await waitFor(() => expect(mocked.resetAllData).toHaveBeenCalledWith(mockDb));
    expect(reminders.clearReminders).toHaveBeenCalledTimes(1);
  });

  it('leaves the notifications alone when the wipe itself fails', async () => {
    mocked.resetAllData.mockRejectedValue(new Error('database is locked'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderBackup();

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
    await renderBody();

    await fireEvent.changeText(screen.getByLabelText('Daily deficit in cal'), '250');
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
    await render(<MenuScreen />);

    expect(screen.queryByText(MENU)).toBeNull();
    expect(screen.queryByLabelText('Clear all faults')).toBeNull();
  });

  it('is at the bottom of the screen in a build made with it', async () => {
    (globalThis as { __DEV__?: boolean }).__DEV__ = true;
    await render(<MenuScreen />);

    expect(screen.getByText(MENU)).toBeTruthy();
    expect(screen.getByLabelText('Reads fail: On')).toBeTruthy();
  });

  it('is on the screen in a release build made with the flag', async () => {
    const original = process.env.EXPO_PUBLIC_FAULT_MENU;
    process.env.EXPO_PUBLIC_FAULT_MENU = '1';
    try {
      await render(<MenuScreen />);
      expect(screen.getByText(MENU)).toBeTruthy();
    } finally {
      if (original === undefined) delete process.env.EXPO_PUBLIC_FAULT_MENU;
      else process.env.EXPO_PUBLIC_FAULT_MENU = original;
    }
  });
});

describe('the menu', () => {
  const STORED = { ...SETTINGS, trainingTime: '6pm', variations: { Posterior: 'B' as const } };

  it('says what each screen holds, and opens it', async () => {
    mocked.getSettings.mockResolvedValue(STORED);
    // Local noon, so it is Dec 17 in every zone.
    auth.lastBackupAt.mockResolvedValue(new Date(2026, 11, 17, 12).toISOString());
    await render(<MenuScreen />);

    for (const [row, path] of [
      ['Body and targets, Goal 195 lb, deficit 500', '/settings/body'],
      ['Schedule, Mon, Wed, Fri, 6pm', '/settings/schedule'],
      ['Program variation, Full Body A, Posterior B, Push/Pull A', '/settings/program'],
      ['Equipment, 2 of 6', '/settings/program'],
      ['Reminders, Off', '/settings/reminders'],
      ['Backup and export, Last cloud backup Dec 17', '/settings/backup'],
    ]) {
      await fireEvent.press(await screen.findByLabelText(row));
      expect(mockPush).toHaveBeenLastCalledWith(path);
    }
    expect(screen.queryByLabelText(/^Apple Health/)).toBeNull();
  });

  it('offers Apple Health where it exists', async () => {
    health.isHealthAvailable.mockReturnValue(true);
    await render(<MenuScreen />);

    await fireEvent.press(await screen.findByLabelText('Apple Health, Off'));
    expect(mockPush).toHaveBeenLastCalledWith('/settings/reminders');
  });

  it('shows no summaries it could not read, rather than defaults', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mocked.getSettings.mockRejectedValue(new Error('database is locked'));
    await render(<MenuScreen />);

    expect(await screen.findByText(/Couldn.t load your settings/)).toBeTruthy();
    expect(screen.getByLabelText('Body and targets')).toBeTruthy();
    expect(screen.getByLabelText('Reminders')).toBeTruthy();
  });
});

describe('each screen saves only its own settings', () => {
  // Save used to write the whole row from one form. Split up, a screen must keep what it does not show.
  const STORED = {
    ...SETTINGS,
    runDays: [2],
    trainingTime: '6pm',
    trainingPlace: 'the garage',
    variations: { 'Full Body': 'B' as const },
    dailyReminderMin: 20 * 60,
    healthSyncEnabled: true,
  };

  it.each([
    ['body', renderBody, async () => fireEvent.changeText(screen.getByLabelText('Age in yr'), '38'), { age: 38 }],
    ['schedule', renderSchedule, async () => fireEvent.changeText(screen.getByLabelText('When'), '7am'), { trainingTime: '7am' }],
    ['program', renderProgram, async () => fireEvent.press(screen.getByLabelText('barbell')), { equipment: ['dumbbells', 'bench', 'barbell'] }],
  ])('%s', async (_name, open, edit, changed) => {
    mocked.getSettings.mockResolvedValue(STORED);
    await open();
    await edit();
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.updateSettings).toHaveBeenCalled());
    expect(written()).toEqual({ ...STORED, ...changed });
    // The OS holds its own copy of the reminder schedule, so every Save tells it again.
    await waitFor(() => expect(schedule.rescheduleReminders).toHaveBeenCalled());
  });
});

describe('when the data is replaced under a screen (restore or Reset)', () => {
  // The guard that replaced item 43's one-screen lock: a restore now runs on a different screen.
  it('reads the form again', async () => {
    await renderBody();
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, age: 50 });

    await act(async () => bumpDataGeneration());

    await waitFor(() => expect(screen.getByLabelText('Age in yr').props.value).toBe('50'));
  });

  it('writes nothing from a Save that was tapped before the replacement', async () => {
    await renderBody();
    // The restore is ahead of this Save in the write queue: it lands before the Save's turn.
    mocked.serializeWrite.mockImplementationOnce((task) => {
      bumpDataGeneration();
      return task();
    });

    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Not saved', expect.any(String)));
    expect(mocked.updateSettings).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Saved')).toBeNull();
  });

  it.each([
    ['a reminder switch', 'Log today', () => mocked.setReminderTimes],
    ['the Health switch', 'Sync from Apple Health', () => mocked.setHealthSyncEnabled],
  ])('writes nothing from %s flipped before the replacement', async (_name, label, write) => {
    health.isHealthAvailable.mockReturnValue(true);
    await renderReminders();
    mocked.serializeWrite.mockImplementationOnce((task) => {
      bumpDataGeneration();
      return task();
    });

    await act(async () => void fireEvent(screen.getByLabelText(label), 'valueChange', true));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Not saved', expect.any(String)));
    expect(write()).not.toHaveBeenCalled();
    expect(schedule.rescheduleReminders).not.toHaveBeenCalled();
    expect(health.requestHealthAccess).not.toHaveBeenCalled();
  });

  it('holds the cloud card while a Reset is writing, so a restore cannot interleave with it', async () => {
    let finish!: () => void;
    mocked.resetAllData.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    await renderBackup();
    expect(mockCloudDisabled).toBeFalsy();

    await fireEvent.press(screen.getByLabelText('Reset all data'));
    const buttons = (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];
    // Not returned: the handler's promise is the wipe, which stays pending until the test lets it go.
    await act(async () => void buttons.find((b) => b.text === 'Reset')!.onPress!());
    await waitFor(() => expect(mockCloudDisabled).toBe(true));

    await act(async () => finish());
    await waitFor(() => expect(mockCloudDisabled).toBeFalsy());
  });

  it('holds Reset while a restore is writing', async () => {
    await renderBackup();
    const locked = () => screen.getByLabelText('Reset all data').props.accessibilityState.disabled;

    await act(async () => mockOnRestoring!(true));
    expect(locked()).toBe(true);
    expect(screen.getByLabelText('Restore from file').props.accessibilityState.disabled).toBe(true);
    await act(async () => mockOnRestoring!(false));
    expect(locked()).toBe(false);
  });
});

describe('the deficit that clears the calorie floor', () => {
  it('is named when the target is under it, rounded down to a ten', async () => {
    // 200 lb, 74 in, 37 yr: maintenance 2,9xx. A 900 deficit is under 2200.
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, deficitTarget: 900 });
    await renderBody();
    const tdee = calculateTargets({ weightLb: 230, heightInches: 74, age: 37, deficitCalories: 900 })!.tdee;

    expect(screen.getByText(new RegExp(`A deficit of ${Math.floor((tdee - 2200) / 10) * 10} or less clears it`))).toBeTruthy();
  });

  it('is not mentioned above the floor', async () => {
    await renderBody();

    expect(screen.queryByText(/clears it/)).toBeNull();
  });
});

describe('found by review', () => {
  const holdNextWrite = () => {
    let release!: () => void;
    mocked.serializeWrite.mockImplementationOnce(
      (task) => new Promise((resolve, reject) => (release = () => void task().then(resolve, reject)))
    );
    return () => release();
  };
  const disabled = (label: string) => {
    const { props } = screen.getByLabelText(label);
    return !!(props.accessibilityState?.disabled ?? props.disabled);
  };

  it('saves from the form read after a replacement', async () => {
    await renderBody();
    await act(async () => bumpDataGeneration());
    await idle('Save');

    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.updateSettings).toHaveBeenCalled());
  });

  it('refuses a Save tapped before a replacement even when the screen has reloaded by its turn', async () => {
    await renderBody();
    const release = holdNextWrite();
    await fireEvent.press(screen.getByLabelText('Save'));
    await act(async () => bumpDataGeneration());

    await act(async () => release());

    expect(mocked.updateSettings).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith('Not saved', expect.any(String));
  });

  it('refuses a reminder whose data was replaced while iOS was asking for permission', async () => {
    let answer!: (granted: boolean) => void;
    reminders.ensureReminderPermission.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await renderReminders();
    await act(async () => void fireEvent(screen.getByLabelText('Log today'), 'valueChange', true));
    await act(async () => bumpDataGeneration());

    await act(async () => answer(true));

    expect(mocked.setReminderTimes).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith('Not saved', expect.any(String));
  });

  it('holds both reminder switches while one is being written', async () => {
    let finish!: () => void;
    mocked.setReminderTimes.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    await renderReminders();

    void fireEvent(screen.getByLabelText('Log today'), 'valueChange', true);
    await waitFor(() => expect(mocked.setReminderTimes).toHaveBeenCalled());
    expect([disabled('Log today'), disabled('Weekly review')]).toEqual([true, true]);

    await act(async () => finish());
    await waitFor(() => expect([disabled('Log today'), disabled('Weekly review')]).toEqual([false, false]));
  });

  it('locks the fields and the variations while a Save is in flight', async () => {
    let finish!: () => void;
    mocked.updateSettings.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    const body = await renderBody();
    await fireEvent.press(screen.getByLabelText('Save'));
    expect(screen.getByLabelText('Age in yr').props.editable).toBe(false);
    await act(async () => finish());
    await body.unmount();

    mocked.updateSettings.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    await renderProgram();
    // Not awaited: this handler's promise is the Save, which stays pending until the test lets it go.
    void fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(disabled('Full Body variation B')).toBe(true));
    await act(async () => finish());
  });

  it('locks When and Where while a Save is in flight, since the reload after it would replace what was typed', async () => {
    let finish!: () => void;
    mocked.updateSettings.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    await renderSchedule();
    // Not awaited: this handler's promise is the Save, which stays pending until the test lets it go.
    void fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(screen.getByLabelText('When').props.editable).toBe(false));
    expect(screen.getByLabelText('Where').props.editable).toBe(false);
    await act(async () => finish());
  });

  it('writes every field each screen shows', async () => {
    const body = await renderBody();
    for (const [label, text] of [['Daily deficit in cal', '300'], ['Goal weight in lb', '190'], ['Starting weight in lb', '231'], ['Height in in', '73'], ['Age in yr', '38']]) {
      await fireEvent.changeText(screen.getByLabelText(label), text);
    }
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(written()).toMatchObject({ deficitTarget: 300, goalWeight: 190, startWeight: 231, heightInches: 73, age: 38 }));
    await body.unmount();

    mocked.updateSettings.mockClear();
    const days = await renderSchedule();
    // Training days come first, run days second.
    await fireEvent.press(screen.getAllByLabelText('Tuesday')[0]);
    await fireEvent.press(screen.getAllByLabelText('Thursday')[1]);
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(mocked.updateSettings).toHaveBeenCalled());
    expect([...written().trainingDays].sort()).toEqual([1, 2, 3, 5]);
    expect(written().runDays).toEqual([4]);
    await days.unmount();

    mocked.updateSettings.mockClear();
    await renderProgram();
    await fireEvent.press(screen.getByLabelText('Posterior variation C'));
    await fireEvent.press(screen.getByLabelText('Save'));
    await waitFor(() => expect(written().variations).toEqual({ Posterior: 'C' }));
  });

  it('stops saying Saved when you come back to the screen', async () => {
    await renderBody();
    await fireEvent.press(screen.getByLabelText('Save'));
    await screen.findByLabelText('Saved');

    await act(async () => mockFocus.forEach((focus) => focus()));

    await screen.findByLabelText('Save');
  });

  it('keeps the restore lock when you leave the backup screen and come back', async () => {
    const first = await renderBackup();
    const restoring = mockOnRestoring!;
    await act(async () => restoring(true));
    await first.unmount();

    await renderBackup();
    expect(disabled('Reset all data')).toBe(true);
    expect(mockCloudDisabled).toBe(true);

    // The restore that started on the old screen is the one that lets go.
    await act(async () => restoring(false));
    expect(disabled('Reset all data')).toBe(false);
    expect(mockCloudDisabled).toBeFalsy();
  });

  it('queues the wipe with the other writes, and says when it is done', async () => {
    await renderBackup();
    await fireEvent.press(screen.getByLabelText('Reset all data'));
    const buttons = (Alert.alert as jest.Mock).mock.calls[0][2] as { text: string; onPress?: () => void }[];
    await act(async () => buttons.find((b) => b.text === 'Reset')!.onPress!());

    expect(mocked.serializeWrite).toHaveBeenCalled();
    expect(await screen.findByText('All data was reset.')).toBeTruthy();
  });

  it('drops the menu summaries once a reload fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await render(<MenuScreen />);
    await screen.findByLabelText('Reminders, Off');

    mocked.getSettings.mockRejectedValue(new Error('database is locked'));
    await act(async () => bumpDataGeneration());

    expect(await screen.findByLabelText('Reminders')).toBeTruthy();
  });

  it('offers the Health row where Health is missing but sync is on', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, healthSyncEnabled: true });
    await render(<MenuScreen />);

    expect(await screen.findByLabelText('Apple Health, On')).toBeTruthy();
  });

  it('shows no targets card over a failed load', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mocked.getSettings.mockRejectedValue(new Error('database is locked'));
    await render(<BodyScreen />);
    await screen.findByText(/Couldn.t load your settings/);

    expect(screen.queryByText(/Set your height and age/)).toBeNull();
  });
});

describe('restoring from a database file', () => {
  const payload = {
    createdAt: '',
    dailyEntries: [{ date: '2026-03-01' }, { date: '2026-03-04' }],
    liftEntries: [{ date: '2026-03-02' }],
  };
  const phone = { days: 9, lifts: 4, firstDate: '2026-04-01', lastDate: '2026-04-09', createdAt: '' };

  beforeEach(() => {
    mockPickFile.mockResolvedValue({ ok: true, payload });
    mockDevice.mockResolvedValue(phone);
    mockRestore.mockResolvedValue(undefined);
  });

  async function press() {
    await renderBackup();
    await fireEvent.press(screen.getByLabelText('Restore from file'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    return jest.mocked(Alert.alert).mock.calls[0];
  }
  // Braces: the press must not be awaited, or a test cannot look at the screen while it runs.
  const confirm = (buttons: AlertButton[]) =>
    act(async () => {
      buttons.find((b) => b.text === 'Replace my data')!.onPress!();
    });

  it('says so when the restored reminders are not scheduled', async () => {
    schedule.rescheduleReminders.mockResolvedValueOnce(false);
    const [, , buttons] = await press();
    await confirm(buttons!);
    expect(await screen.findByText(/restored, but the reminders could not be updated/)).toBeTruthy();
  });

  it('says iOS is blocking them, not the general line, when they are also not scheduled', async () => {
    reminders.ensureReminderPermission.mockResolvedValueOnce(false);
    schedule.rescheduleReminders.mockResolvedValueOnce(false);
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });
    const [, , buttons] = await press();
    await confirm(buttons!);
    expect(await screen.findByText(/blocking notifications/)).toBeTruthy();
    expect(screen.queryByText(/reminders could not be updated/)).toBeNull();
  });

  it('reads the restored settings for the reminders in its turn on the queue (item 46b)', async () => {
    let release = () => {};
    mockRestore.mockImplementation(async () => {
      void serializeWrite(() => new Promise<void>((resolve) => (release = resolve)));
    });
    const [, , buttons] = await press();
    mocked.getSettings.mockClear();
    await confirm(buttons!);
    expect(mocked.getSettings).not.toHaveBeenCalled();
    release();
    await waitFor(() => expect(mocked.getSettings).toHaveBeenCalled());
  });

  it('names what is in the file and on the phone, and writes nothing until confirmed', async () => {
    const [title, message, buttons] = await press();

    expect(title).toBe('Restore from this file?');
    expect(message).toContain('The file holds 2 days and 1 lifts covering Mar 1, 2026 to Mar 4, 2026.');
    expect(message).toContain('This phone holds 9 days and 4 lifts covering Apr 1, 2026 to Apr 9, 2026.');
    expect(message).toContain('will be replaced');
    expect(buttons!.map((b) => [b.text, b.style])).toEqual([['Cancel', 'cancel'], ['Replace my data', 'destructive']]);
    expect(mockRestore).not.toHaveBeenCalled();
  });

  it('replaces the data, then resyncs the reminders the file brought', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 1200 });
    const [, , buttons] = await press();
    await confirm(buttons!);

    expect(mockRestore).toHaveBeenCalledWith(mockDb, payload);
    expect(schedule.rescheduleReminders).toHaveBeenCalledWith(mockDb, { dailyMin: 1200, weeklyMin: null });
    expect(screen.getByText('Restored 2 days and 1 lifts.')).toBeTruthy();
  });

  it('holds Reset and Restore still while the rows are being replaced', async () => {
    let release: () => void = () => {};
    mockRestore.mockReturnValue(new Promise<void>((resolve) => (release = resolve)));
    const [, , buttons] = await press();
    await confirm(buttons!);

    expect(screen.getByLabelText('Reset all data').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByLabelText('Restore from file').props.accessibilityState.disabled).toBe(true);
    expect(mockCloudDisabled).toBe(true);
    // The other screens read this to refuse a Save while the rows are being replaced.
    expect(getIsRestoring()).toBe(true);
    await act(async () => release());
    await waitFor(() => expect(screen.getByLabelText('Reset all data').props.accessibilityState.disabled).toBe(false));
    expect(getIsRestoring()).toBe(false);
  });

  it('says why a file is refused, and offers nothing to confirm', async () => {
    mockPickFile.mockResolvedValue({ ok: false, reason: 'That file is not a Regymin database.' });
    const [title, message, buttons] = await press();

    expect([title, message, buttons]).toEqual(['Cannot restore that file', 'That file is not a Regymin database.', undefined]);
    expect(mockRestore).not.toHaveBeenCalled();
  });

  it('does nothing when the picker is cancelled', async () => {
    mockPickFile.mockResolvedValue(null);
    await renderBackup();
    await fireEvent.press(screen.getByLabelText('Restore from file'));
    await act(async () => {});

    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('reports a restore that fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockRestore.mockRejectedValue(new Error('disk full'));
    const [, , buttons] = await press();
    await confirm(buttons!);

    await waitFor(() => expect(Alert.alert).toHaveBeenLastCalledWith('Restore failed', expect.stringMatching(/nothing was changed/i)));
    expect(screen.queryByText(/^Restored/)).toBeNull();
  });
});

it('the menu reads wait their turn behind a restore (item 46b)', async () => {
  let release = () => {};
  void serializeWrite(() => new Promise<void>((resolve) => (release = resolve)));
  await render(<MenuScreen />);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(mocked.getSettings).not.toHaveBeenCalled();
  release();
  await waitFor(() => expect(mocked.getSettings).toHaveBeenCalled());
});

it('Export daily log waits its turn behind a restore (item 46b)', async () => {
  let release = () => {};
  void serializeWrite(() => new Promise<void>((resolve) => (release = resolve)));
  await render(<BackupScreen />);
  await fireEvent.press(screen.getByLabelText('Export daily log'));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(mocked.listDailyEntries).not.toHaveBeenCalled();
  release();
  await waitFor(() => expect(mocked.listDailyEntries).toHaveBeenCalled());
});

it('Export lifts waits its turn behind a restore (item 46b)', async () => {
  let release = () => {};
  void serializeWrite(() => new Promise<void>((resolve) => (release = resolve)));
  await render(<BackupScreen />);
  await fireEvent.press(screen.getByLabelText('Export lifts'));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(mocked.listAllLiftEntries).not.toHaveBeenCalled();
  release();
  await waitFor(() => expect(mocked.listAllLiftEntries).toHaveBeenCalled());
});

it('Back up database waits its turn behind a restore (item 46b)', async () => {
  let release = () => {};
  void serializeWrite(() => new Promise<void>((resolve) => (release = resolve)));
  await render(<BackupScreen />);
  await fireEvent.press(screen.getByLabelText('Back up database'));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(jest.requireMock<{ serializeDatabase: jest.Mock }>('@/lib/db-backup').serializeDatabase).not.toHaveBeenCalled();
  release();
  await waitFor(() => expect(jest.requireMock<{ serializeDatabase: jest.Mock }>('@/lib/db-backup').serializeDatabase).toHaveBeenCalled());
});

describe('the copy from before an update', () => {
  const EXPORT = 'Export copy from before last update';
  const exported = () => jest.requireMock<{ exportDatabaseFile: jest.Mock }>('@/lib/export-file').exportDatabaseFile;

  afterEach(() => {
    mockUpgradeCopy = null;
  });

  it('offers no export when there is none', async () => {
    await renderBackup();
    expect(screen.queryByLabelText(EXPORT)).toBeNull();
  });

  it('hands the copy to the share sheet', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    mockUpgradeCopy = { bytes: async () => bytes };
    await renderBackup();
    await fireEvent.press(screen.getByLabelText(EXPORT));
    await waitFor(() => expect(exported()).toHaveBeenCalledWith('regymin-before-update.db', bytes));
    await screen.findByText(/handed to the share sheet/);
  });

  it('is deleted by Reset, and no longer offered', async () => {
    mockUpgradeCopy = { bytes: async () => new Uint8Array() };
    await renderBackup();
    await fireEvent.press(screen.getByLabelText('Reset all data'));
    await act(async () => jest.mocked(Alert.alert).mock.calls.at(-1)![2]!.find((b) => b.text === 'Reset')!.onPress!());
    await screen.findByText('All data was reset.');
    expect(mockDeleteCopies).toHaveBeenCalled();
    expect(screen.queryByLabelText(EXPORT)).toBeNull();
  });

  const reset = async () => {
    await fireEvent.press(screen.getByLabelText('Reset all data'));
    await act(async () => jest.mocked(Alert.alert).mock.calls.at(-1)![2]!.find((b) => b.text === 'Reset')!.onPress!());
  };

  it('deletes the exports left in the cache, only once the wipe has happened', async () => {
    mockDeleteExports.mockClear();
    mocked.resetAllData.mockRejectedValueOnce(new Error('disk'));
    await renderBackup();
    await reset();
    expect(mockDeleteExports).not.toHaveBeenCalled();

    await reset();
    await screen.findByText('All data was reset.');
    expect(mockDeleteExports).toHaveBeenCalled();
  });

  it('says so when an export cannot be deleted', async () => {
    mockDeleteExports.mockImplementationOnce(() => {
      throw new Error('locked');
    });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderBackup();
    await reset();
    expect(await screen.findByText(/All data was reset, but a copy/)).toBeTruthy();
    expect(reminders.clearReminders).toHaveBeenCalled();
  });
  it('cannot be exported while a Reset is running', async () => {
    mockUpgradeCopy = { bytes: async () => new Uint8Array() };
    let finish!: () => void;
    mocked.resetAllData.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
    await renderBackup();

    await fireEvent.press(screen.getByLabelText('Reset all data'));
    // Not awaited: the Reset stays in flight for the press below.
    await act(async () => void jest.mocked(Alert.alert).mock.calls.at(-1)![2]!.find((x) => x.text === 'Reset')!.onPress!());
    await fireEvent.press(screen.getByLabelText(EXPORT));

    expect(exported()).not.toHaveBeenCalled();
    await act(async () => finish());
  });

  it('keeps the copy when the wipe fails', async () => {
    mockUpgradeCopy = { bytes: async () => new Uint8Array() };
    mocked.resetAllData.mockRejectedValueOnce(new Error('database is locked'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderBackup();

    await reset();

    await waitFor(() => expect(Alert.alert).toHaveBeenLastCalledWith('Reset failed', expect.any(String)));
    expect(mockDeleteCopies).not.toHaveBeenCalled();
    expect(screen.getByLabelText(EXPORT)).toBeTruthy();
  });

  it('says the data is gone but the copy is not, when the copy cannot be deleted', async () => {
    mockUpgradeCopy = { bytes: async () => new Uint8Array() };
    mockDeleteCopies.mockImplementationOnce(() => {
      throw new Error('locked');
    });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderBackup();

    await reset();

    expect(await screen.findByText(/All data was reset, but a copy/)).toBeTruthy();
    expect(mocked.resetAllData).toHaveBeenCalled();
    expect(reminders.clearReminders).toHaveBeenCalled();
    expect(screen.getByLabelText(EXPORT)).toBeTruthy();
  });
});

describe('VoiceOver and touch targets on Settings (audit 2027-01-01)', () => {
  const size = (label: string) => StyleSheet.flatten(screen.getByLabelText(label).props.style);

  it('lifts the water goal above the keyboard (#11)', async () => {
    const drawn = jest.spyOn(screenLayout, 'Screen');
    await renderReminders();

    expect(drawn.mock.calls.at(-1)![0].avoidKeyboard).toBe(true);
    drawn.mockRestore();
  });

  it('gives the reminder steppers 44pt both ways (#10)', async () => {
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });
    await renderReminders();

    for (const label of ['Log today half an hour earlier', 'Log today half an hour later']) {
      expect(size(label)).toMatchObject({ minWidth: 44, minHeight: 44 });
    }
  });

  it('gives the equipment chips 44pt (#10)', async () => {
    await renderProgram();

    expect(size('dumbbells').minHeight).toBe(44);
  });

  it('speaks a Health check result and a blocked note (#8)', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    health.isHealthAvailable.mockReturnValue(true);
    health.readHealthDay.mockRejectedValue(new Error('no'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mocked.getSettings.mockResolvedValue({ ...SETTINGS, dailyReminderMin: 20 * 60 });
    reminders.getReminderPermission.mockResolvedValue(false);
    await renderReminders();

    await fireEvent.press(screen.getByLabelText('Check Health now'));

    await waitFor(() => expect(announce).toHaveBeenCalledWith('Health could not be read. Please try again.'));
    expect(announce).toHaveBeenCalledWith(expect.stringMatching(/blocking notifications/));
  });

  it('speaks a water goal error and an export result (#8)', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    health.isHealthAvailable.mockReturnValue(true);
    const view = await renderReminders();
    await fireEvent.changeText(screen.getByLabelText('Daily water goal in ounces'), '99999');
    await fireEvent.press(screen.getByLabelText('Save goal'));
    expect(announce).toHaveBeenCalledWith(expect.stringMatching(/^Enter a goal of up to/));
    await view.unmount();

    await renderBackup();
    await fireEvent.press(screen.getByLabelText('Export daily log'));
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Daily log exported.'));
  });

  it('reads each target as one thing (#12)', async () => {
    mocked.listDailyEntries.mockResolvedValue([makeEntry('2026-08-10', { weight: 224 })]);
    await render(<MenuScreen />);

    expect(await screen.findByLabelText(/^Calories \d+$/)).toBeTruthy();
  expect(screen.getByLabelText(/^Calories \d+$/).props.accessible).toBe(true);
  });

});
