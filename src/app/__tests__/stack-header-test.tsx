/**
 * From SDK 58 a Stack header on iOS 26 is transparent unless told otherwise, and the screen's
 * content starts underneath it. Every pushed screen here lays out below an opaque header.
 */
import { render } from '@testing-library/react-native';

import RootLayout from '@/app/_layout';
import SettingsLayout from '@/app/(tabs)/settings/_layout';

const mockStackOptions = jest.fn();

jest.mock('expo-router', () => {
  function Stack({ screenOptions }: { screenOptions: unknown }) {
    mockStackOptions(screenOptions);
    return null;
  }
  Stack.Screen = function Screen() {
    return null;
  };
  return { Stack, ThemeProvider: ({ children }: { children: unknown }) => children, DarkTheme: {}, DefaultTheme: {} };
});
jest.mock('expo-splash-screen', () => ({ preventAutoHideAsync: jest.fn(), hideAsync: jest.fn(async () => {}) }));
jest.mock('expo-sqlite', () => ({ SQLiteProvider: ({ children }: { children: unknown }) => children, SQLiteDatabase: class {} }));
jest.mock('@/components/animated-icon', () => ({ AnimatedSplashOverlay: () => null }));
jest.mock('@/components/reminder-keeper', () => ({ ReminderKeeper: () => null }));
jest.mock('@/components/water-responder', () => ({ WaterResponder: () => null }));
jest.mock('@/dev/fault-ui', () => ({ FaultBanner: () => null, FaultCrash: () => null }));
jest.mock('@/dev/db-faults', () => ({ installDbFaults: jest.fn() }));
jest.mock('@/db/schema', () => ({ DB_NAME: 'test.db', initDatabase: jest.fn() }));

beforeEach(() => mockStackOptions.mockClear());

it.each([
  ['root', RootLayout],
  ['Settings', SettingsLayout],
])('keeps the %s stack header opaque', async (_, Layout) => {
  await render(<Layout />);
  expect(mockStackOptions).toHaveBeenCalledWith(expect.objectContaining({ headerTransparent: false }));
});
