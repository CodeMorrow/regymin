import { render } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';

import { ReminderKeeper } from '@/components/reminder-keeper';
import * as reminderSchedule from '@/lib/reminder-schedule';

/**
 * Keeps the phone's reminders in step with the settings without anyone opening Settings: at launch, and
 * whenever the app comes back to the foreground. Both matter. A restore from another device brings the
 * settings back without the pending notifications, and the window of daily reminders rolls forward a day
 * at a time, so an app left open in the background across midnight would otherwise run it down.
 */

const mockDb = {};
jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('@/lib/reminder-schedule', () => ({ reconcileRemindersFromDatabase: jest.fn() }));

const schedule = reminderSchedule as jest.Mocked<typeof reminderSchedule>;

let listener: ((state: AppStateStatus) => void) | null = null;
const remove = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  listener = null;
  schedule.reconcileRemindersFromDatabase.mockResolvedValue('ok');
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, fn: (state: AppStateStatus) => void) => {
    listener = fn;
    return { remove };
  }) as unknown as typeof AppState.addEventListener);
});

describe('the reminder keeper', () => {
  it('reconciles once when the app starts', async () => {
    await render(<ReminderKeeper />);

    expect(schedule.reconcileRemindersFromDatabase).toHaveBeenCalledTimes(1);
    expect(schedule.reconcileRemindersFromDatabase).toHaveBeenCalledWith(mockDb);
  });

  it('reconciles again each time the app comes back to the foreground', async () => {
    await render(<ReminderKeeper />);

    listener!('active');
    listener!('active');

    expect(schedule.reconcileRemindersFromDatabase).toHaveBeenCalledTimes(3);
  });

  it('does nothing when the app goes to the background or becomes inactive', async () => {
    await render(<ReminderKeeper />);

    listener!('background');
    listener!('inactive');

    expect(schedule.reconcileRemindersFromDatabase).toHaveBeenCalledTimes(1);
  });

  it('stops listening when it unmounts, so a closed screen does not keep scheduling', async () => {
    const view = await render(<ReminderKeeper />);

    await view.unmount();

    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('renders nothing', async () => {
    const view = await render(<ReminderKeeper />);
    expect(view.toJSON()).toBeNull();
  });

  it('survives the reconcile failing, since a reminder problem must not break the app', async () => {
    schedule.reconcileRemindersFromDatabase.mockRejectedValue(new Error('native'));
    jest.spyOn(console, 'error').mockImplementation(() => {});

    await expect(render(<ReminderKeeper />)).resolves.toBeTruthy();
  });
});
