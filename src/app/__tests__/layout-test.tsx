import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

/**
 * The root layout, and what it does about the developer faults.
 *
 * The thing worth proving is the negative: in a build that was not made with the menu, the
 * database is not patched and nothing fault-related is rendered, so a production app cannot
 * be told to fail. Each case loads the layout fresh, because the patch is applied once, when
 * the module is first evaluated.
 */

type DevGlobal = { __DEV__?: boolean };
const devGlobal = globalThis as DevGlobal;
const ORIGINAL_DEV = devGlobal.__DEV__;
const ORIGINAL_ENV = process.env.EXPO_PUBLIC_FAULT_MENU;

const providerProps: { onInit?: unknown } = {};

function loadLayout({ dev, flag }: { dev: boolean; flag?: string }) {
  devGlobal.__DEV__ = dev;
  if (flag === undefined) delete process.env.EXPO_PUBLIC_FAULT_MENU;
  else process.env.EXPO_PUBLIC_FAULT_MENU = flag;
  jest.resetModules();

  class FakeDatabase {
    async getAllAsync() {
      return ['row'];
    }
    async getFirstAsync() {
      return 'row';
    }
    async runAsync() {
      return 'ran';
    }
    async execAsync() {}
    async withTransactionAsync() {}
    async withExclusiveTransactionAsync() {}
  }
  const original = FakeDatabase.prototype.getAllAsync;

  jest.doMock('expo-router', () => {
    const { Text: Label } = jest.requireActual<typeof import('react-native')>('react-native');
    const Stack = Object.assign(() => <Label>the stack</Label>, { Screen: () => null });
    return { Stack, ThemeProvider: ({ children }: { children: unknown }) => children, DarkTheme: {}, DefaultTheme: {} };
  });
  jest.doMock('expo-splash-screen', () => ({ preventAutoHideAsync: jest.fn(), hideAsync: jest.fn(async () => {}) }));
  jest.doMock('expo-sqlite', () => ({
    SQLiteDatabase: FakeDatabase,
    SQLiteProvider: ({ children, onInit }: { children: unknown; onInit: unknown }) => {
      providerProps.onInit = onInit;
      return children;
    },
  }));
  jest.doMock('@/components/animated-icon', () => ({ AnimatedSplashOverlay: () => null }));
  jest.doMock('@/components/reminder-keeper', () => {
    const { Text: Label } = jest.requireActual<typeof import('react-native')>('react-native');
    return { ReminderKeeper: () => <Label>the reminder keeper</Label> };
  });
  jest.doMock('@/components/water-responder', () => {
    const { Text: Label } = jest.requireActual<typeof import('react-native')>('react-native');
    return { WaterResponder: () => <Label>the water responder</Label> };
  });
  jest.doMock('@/db/schema', () => ({ DB_NAME: 'regymin.db', initDatabase: jest.fn() }));
  jest.doMock('@/dev/fault-ui', () => {
    const { Text: Label } = jest.requireActual<typeof import('react-native')>('react-native');
    return { FaultBanner: () => <Label>the banner</Label>, FaultCrash: () => <Label>the crash</Label> };
  });

  /* eslint-disable @typescript-eslint/no-require-imports */
  const Layout = (require('@/app/_layout') as typeof import('@/app/_layout')).default;
  const faults = require('@/dev/faults') as typeof import('@/dev/faults');
  const schema = require('@/db/schema') as typeof import('@/db/schema');
  /* eslint-enable @typescript-eslint/no-require-imports */
  return { Layout, faults, FakeDatabase, original, schema };
}

afterEach(() => {
  devGlobal.__DEV__ = ORIGINAL_DEV;
  if (ORIGINAL_ENV === undefined) delete process.env.EXPO_PUBLIC_FAULT_MENU;
  else process.env.EXPO_PUBLIC_FAULT_MENU = ORIGINAL_ENV;
});

it('opens the database with the init that closes it when the upgrade fails', async () => {
  const { Layout, schema } = loadLayout({ dev: false });
  await render(<Layout />);
  expect(providerProps.onInit).toBe(schema.initDatabase);
});

describe('a build with the menu', () => {
  it.each([
    ['a development build', { dev: true }],
    ['a release build made with the flag', { dev: false, flag: '1' }],
  ])('patches the database, in %s', async (_name, build) => {
    const { Layout, faults, FakeDatabase } = loadLayout(build);
    await render(<Layout />);
    faults.setFault('db-read', 'on');

    await expect(new FakeDatabase().getAllAsync()).rejects.toThrow('Injected fault: database read');
  });

  it('shows the banner and the crash trigger', async () => {
    const { Layout } = loadLayout({ dev: false, flag: '1' });
    await render(<Layout />);

    expect(screen.getByText('the banner')).toBeTruthy();
    expect(screen.getByText('the crash')).toBeTruthy();
  });

  it('still renders the app', async () => {
    const { Layout } = loadLayout({ dev: true });
    await render(<Layout />);

    expect(screen.getByText('the stack')).toBeTruthy();
  });

  it('keeps the reminders in step from the root, in every build', async () => {
    for (const build of [{ dev: true }, { dev: false }] as const) {
      const { Layout } = loadLayout(build);
      const view = await render(<Layout />);
      expect(screen.getByText('the reminder keeper')).toBeTruthy();
      await view.unmount();
    }
  });
});

describe('a build without the menu, which is what production is', () => {
  it('leaves the database exactly as it was', async () => {
    const { Layout, FakeDatabase, original } = loadLayout({ dev: false });
    await render(<Layout />);

    expect(FakeDatabase.prototype.getAllAsync).toBe(original);
  });

  it('cannot be made to fail, even by something that tries', async () => {
    const { Layout, faults, FakeDatabase } = loadLayout({ dev: false });
    await render(<Layout />);
    faults.setFault('db-read', 'on');
    faults.setFault('db-write', 'on');

    await expect(new FakeDatabase().getAllAsync()).resolves.toEqual(['row']);
    await expect(new FakeDatabase().runAsync()).resolves.toBe('ran');
  });

  it('renders neither the banner nor the crash trigger', async () => {
    const { Layout } = loadLayout({ dev: false });
    await render(<Layout />);

    expect(screen.queryByText('the banner')).toBeNull();
    expect(screen.queryByText('the crash')).toBeNull();
  });

  it('still renders the app', async () => {
    const { Layout } = loadLayout({ dev: false });
    await render(<Layout />);

    expect(screen.getByText('the stack')).toBeTruthy();
  });

  it.each(['0', 'true', ''])('is not turned on by the flag value %p', async (flag) => {
    const { Layout, FakeDatabase, original } = loadLayout({ dev: false, flag });
    await render(<Layout />);

    expect(FakeDatabase.prototype.getAllAsync).toBe(original);
    expect(screen.queryByText('the banner')).toBeNull();
  });
});

// Keeps the otherwise-unused import honest for the type checker.
void Text;

it('listens for the water buttons', async () => {
  const { Layout } = loadLayout({ dev: false });
  await render(<Layout />);
  expect(screen.getByText('the water responder')).toBeTruthy();
});
