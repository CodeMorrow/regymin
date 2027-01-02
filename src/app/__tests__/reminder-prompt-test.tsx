import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { ReminderPrompt } from '@/components/reminder-prompt';
import { rescheduleReminders } from '@/lib/reminder-schedule';
import { ensureReminderPermission, isReminderPermissionUnasked } from '@/lib/reminder-source';

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => ({}) }));
jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void | (() => void)) =>
    jest.requireActual<typeof import('react')>('react').useEffect(callback, [callback]),
}));
jest.mock('@/lib/reminder-source', () => ({ ensureReminderPermission: jest.fn(), isReminderPermissionUnasked: jest.fn() }));
jest.mock('@/lib/reminder-schedule', () => ({ rescheduleReminders: jest.fn(async () => {}) }));

const unasked = jest.mocked(isReminderPermissionUnasked);
const open = async (wanted = true) => {
  await render(<ReminderPrompt wanted={wanted} />);
  await act(async () => {});
};
const button = () => screen.queryByRole('button', { name: 'Turn on' });

beforeEach(() => {
  unasked.mockReset().mockResolvedValue(true);
  jest.mocked(ensureReminderPermission).mockReset();
  jest.mocked(rescheduleReminders).mockClear();
});

it('offers to turn reminders on when one is set and iOS has never been asked', async () => {
  await open();
  expect(screen.getByText('Reminders are off on this phone')).toBeTruthy();
  expect(button()).toBeTruthy();
  expect(ensureReminderPermission).not.toHaveBeenCalled();
});

it('says nothing with no reminder set, or once iOS has been asked', async () => {
  await open(false);
  expect(button()).toBeNull();

  unasked.mockResolvedValue(false);
  await screen.rerender(<ReminderPrompt wanted />);
  await act(async () => {});
  expect(button()).toBeNull();
});

it('appears when a reminder is switched on while it is mounted', async () => {
  await open(false);
  await screen.rerender(<ReminderPrompt wanted />);
  await act(async () => {});
  expect(button()).toBeTruthy();
});

it('goes once the reminders are switched off', async () => {
  await open();
  await screen.rerender(<ReminderPrompt wanted={false} />);
  expect(button()).toBeNull();
});

it.each([true, false])('asks on the tap, schedules, and goes away (allowed: %p)', async (allowed) => {
  jest.mocked(ensureReminderPermission).mockImplementation(async () => {
    unasked.mockResolvedValue(false);
    return allowed;
  });
  await open();
  await fireEvent.press(button()!);
  await act(async () => {});
  expect(ensureReminderPermission).toHaveBeenCalledTimes(1);
  expect(rescheduleReminders).toHaveBeenCalledTimes(allowed ? 1 : 0);
  expect(button()).toBeNull();
});

it('stays when the question could not be put', async () => {
  jest.mocked(ensureReminderPermission).mockResolvedValue(false);
  await open();
  await fireEvent.press(button()!);
  await act(async () => {});
  expect(button()).toBeTruthy();
});
