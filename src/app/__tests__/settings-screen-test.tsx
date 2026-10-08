import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';

import SettingsScreen from '@/app/(tabs)/settings';
import * as queries from '@/db/queries';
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
jest.mock('@/components/cloud-backup-card', () => ({ CloudBackupCard: () => null }));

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
  syncReminders: jest.fn(),
  clearReminders: jest.fn(),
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

beforeEach(() => {
  jest.clearAllMocks();
  mocked.getSettings.mockResolvedValue(SETTINGS);
  mocked.getFirstEntryDate.mockResolvedValue(null);
  mocked.listDailyEntries.mockResolvedValue([]);
  mocked.listAllLiftEntries.mockResolvedValue([]);
  mocked.updateSettings.mockResolvedValue(undefined);
  mocked.resetAllData.mockResolvedValue(undefined);
  mocked.setReminderTimes.mockResolvedValue(undefined);
  reminders.ensureReminderPermission.mockResolvedValue(true);
  reminders.syncReminders.mockResolvedValue(undefined);
  reminders.clearReminders.mockResolvedValue(undefined);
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

  it('takes zero as a real answer, not as an empty field', async () => {
    // Zero deficit is maintenance, which is phase two and the whole second half of the plan.
    // Treated as blank it would fall back to the default and keep the app cutting forever.
    await renderSettings();

    await fireEvent.changeText(screen.getByLabelText('Daily calorie deficit'), '0');
    await fireEvent.press(screen.getByLabelText('Save'));

    await waitFor(() => expect(mocked.updateSettings).toHaveBeenCalled());
    expect(written().deficitTarget).toBe(0);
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

  it('applies a reminder the moment you set it, without a Save', async () => {
    // A switch that needs a separate Save is a switch you will believe is on when it is not.
    await renderSettings();

    await fireEvent(screen.getByLabelText('Log today'), 'valueChange', true);

    await waitFor(() => expect(mocked.setReminderTimes).toHaveBeenCalled());
    expect(mocked.setReminderTimes).toHaveBeenCalledWith(mockDb, expect.objectContaining({ dailyMin: expect.any(Number) }));
    // The OS holds its own copy of the schedule, so the column alone is not enough.
    expect(reminders.syncReminders).toHaveBeenCalled();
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

  it('offers the backup that can actually restore you, and says which one it is', async () => {
    await renderSettings();

    expect(screen.getByLabelText('Back up database')).toBeTruthy();
    expect(screen.getByLabelText('Export daily log')).toBeTruthy();
    expect(screen.getByLabelText('Export lifts')).toBeTruthy();
    expect(screen.getByText(/The backup is the one that can restore/)).toBeTruthy();
  });

  it('confirms a backup was written without claiming it was saved anywhere', async () => {
    // The share sheet never reports which target you picked, or whether you cancelled at all.
    await renderSettings();

    await fireEvent.press(screen.getByLabelText('Back up database'));

    expect(await screen.findByText(/Keep it somewhere that is not this phone/)).toBeTruthy();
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
