import { act, screen } from '@testing-library/react-native';
import { router, Stack, Tabs, usePathname, useRootNavigationState } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Text } from 'react-native';

import { WaterResponder } from '@/components/water-responder';

/** Where a button press lands, on the real router: a mocked one accepts any call. */

let mockListener: (response: unknown) => void;
jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => ({}) }));
jest.mock('expo-notifications', () => ({
  getLastNotificationResponse: () => null,
  clearLastNotificationResponse: jest.fn(),
  addNotificationResponseReceivedListener: (listener: (response: unknown) => void) => {
    mockListener = listener;
    return { remove: jest.fn() };
  },
}));
jest.mock('@/db/queries', () => ({ getSettings: async () => ({ healthSyncEnabled: true }) }));
jest.mock('@/lib/water', () => ({
  drinkOz: () => 12,
  logDrink: async () => ({ uuid: 'drink-1', oz: 12, date: '2026-10-22', dayFailed: false }),
  setLastDrink: jest.fn(),
}));
jest.mock('@/lib/reminder-schedule', () => ({ rescheduleReminders: async () => {} }));

/** The path the real router is on, and the screens stacked under it, as text. */
function Path() {
  const state = useRootNavigationState();
  const routes = state?.routes[0]?.state?.routes ?? state?.routes ?? [];
  return (
    <>
      <Text>{`at ${usePathname()}`}</Text>
      <Text>{`stack ${routes.map((r) => r.name).join()}`}</Text>
    </>
  );
}

const page = (name: string) => function Page() {
  return <Text>{name}</Text>;
};

it.each(['/log', '/exercise'])('comes to Today from %s', async (from) => {
  await renderRouter(
    {
      _layout: () => (
        <>
          <WaterResponder />
          <Path />
          <Stack />
        </>
      ),
      '(tabs)/_layout': () => <Tabs />,
      '(tabs)/index': page('today'),
      '(tabs)/log': page('log'),
      exercise: page('exercise'),
    },
    { initialUrl: '/log' }
  );
  if (from !== '/log') await act(async () => router.push('/exercise'));
  expect(screen.getByText(`at ${from}`)).toBeTruthy();

  await act(async () =>
    mockListener({
      actionIdentifier: 'drank',
      notification: { date: 1, request: { identifier: from, content: { data: { oz: 12 } } } },
    })
  );
  expect(screen.getByText('at /')).toBeTruthy();
  // One set of tabs: a second one on top would hide whatever was unsaved in the first.
  expect(screen.getByText('stack (tabs)')).toBeTruthy();
});
