import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';

import { ErrorBoundary } from '@/components/error-boundary';
import { FAULTS, activeFaults, clearFaults, getFault, setFault, takeFault } from '@/dev/faults';
import { FaultBanner, FaultCrash, FaultMenu } from '@/dev/fault-ui';

/**
 * What you see and press to fail things on purpose.
 *
 * The menu is a way of seeing an error state without waiting for a real failure, so the part
 * that matters is that it is honest about what is switched on: a fault left armed looks, to
 * anyone who does not remember arming it, exactly like a broken app.
 */

jest.mock('expo-splash-screen', () => ({ hideAsync: jest.fn(async () => {}) }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: unknown }) => children,
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

beforeEach(() => {
  (globalThis as { __DEV__?: boolean }).__DEV__ = true;
  clearFaults();
});

afterEach(() => clearFaults());

describe('FaultMenu', () => {
  it('lists every fault with what it does and what you should then see', async () => {
    await render(<FaultMenu />);

    for (const fault of FAULTS) {
      expect(screen.getByText(fault.label)).toBeTruthy();
      expect(screen.getByText(fault.expect)).toBeTruthy();
    }
  });

  it('groups them, so thirteen switches are not one long list', async () => {
    await render(<FaultMenu />);

    for (const group of new Set(FAULTS.map((f) => f.group))) {
      expect(screen.getByText(group.toUpperCase())).toBeTruthy();
    }
  });

  it('says it is for testing, so it is not mistaken for a setting', async () => {
    await render(<FaultMenu />);

    expect(screen.getByText(/Developer/i)).toBeTruthy();
    expect(screen.getByText(/reset when the app restarts/i)).toBeTruthy();
  });

  it('offers Off, Once and On for each fault', async () => {
    await render(<FaultMenu />);

    for (const { label } of FAULTS) {
      expect(screen.getByLabelText(`${label}: Off`)).toBeTruthy();
      expect(screen.getByLabelText(`${label}: Once`)).toBeTruthy();
      expect(screen.getByLabelText(`${label}: On`)).toBeTruthy();
    }
  });

  it('starts with everything off', async () => {
    await render(<FaultMenu />);

    for (const { label } of FAULTS) {
      expect(screen.getByLabelText(`${label}: Off`).props.accessibilityState.selected).toBe(true);
    }
    expect(screen.getByText('No faults active')).toBeTruthy();
  });

  it('arms a fault when a mode is pressed', async () => {
    await render(<FaultMenu />);

    await fireEvent.press(screen.getByLabelText('Reads fail: On'));
    await fireEvent.press(screen.getByLabelText('Writes fail: Once'));

    expect(getFault('db-read')).toBe('on');
    expect(getFault('db-write')).toBe('once');
  });

  it('shows the mode that is selected', async () => {
    await render(<FaultMenu />);

    await fireEvent.press(screen.getByLabelText('Reads fail: On'));

    expect(screen.getByLabelText('Reads fail: On').props.accessibilityState.selected).toBe(true);
    expect(screen.getByLabelText('Reads fail: Off').props.accessibilityState.selected).toBe(false);
  });

  it('turns a fault back off', async () => {
    await render(<FaultMenu />);
    await fireEvent.press(screen.getByLabelText('Reads fail: On'));

    await fireEvent.press(screen.getByLabelText('Reads fail: Off'));

    expect(getFault('db-read')).toBe('off');
  });

  it('says how many are active', async () => {
    await render(<FaultMenu />);

    await fireEvent.press(screen.getByLabelText('Reads fail: On'));
    expect(screen.getByText('1 fault active')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Writes fail: On'));
    expect(screen.getByText('2 faults active')).toBeTruthy();
  });

  it('counts a one-shot fault as active until it fires', async () => {
    await render(<FaultMenu />);

    await fireEvent.press(screen.getByLabelText('Reads fail: Once'));

    expect(screen.getByText('1 fault active')).toBeTruthy();
  });

  it('puts every fault away at once', async () => {
    await render(<FaultMenu />);
    await fireEvent.press(screen.getByLabelText('Reads fail: On'));
    await fireEvent.press(screen.getByLabelText('No connection: On'));

    await fireEvent.press(screen.getByLabelText('Clear all faults'));

    expect(activeFaults()).toEqual([]);
    expect(screen.getByText('No faults active')).toBeTruthy();
  });

  it('follows a one-shot fault going off by itself', async () => {
    await render(<FaultMenu />);
    await fireEvent.press(screen.getByLabelText('Reads fail: Once'));
    expect(screen.getByLabelText('Reads fail: Once').props.accessibilityState.selected).toBe(true);

    // Used up elsewhere in the app, not from this menu.
    await act(async () => void takeFault('db-read'));

    expect(screen.getByLabelText('Reads fail: Off').props.accessibilityState.selected).toBe(true);
    expect(screen.getByText('No faults active')).toBeTruthy();
  });
});

describe('FaultBanner', () => {
  it('shows nothing while nothing is armed', async () => {
    await render(<FaultBanner />);

    expect(screen.queryByText(/Fault/i)).toBeNull();
  });

  it('says which faults are on, so a failure is not mistaken for a broken app', async () => {
    await render(<FaultBanner />);

    await act(async () => {
      setFault('db-write', 'on');
      setFault('cloud-network', 'once');
    });

    expect(screen.getByText(/Fault injection on/)).toBeTruthy();
    expect(screen.getByText(/Writes fail/)).toBeTruthy();
    expect(screen.getByText(/No connection/)).toBeTruthy();
  });

  it('goes away once everything is cleared', async () => {
    await render(<FaultBanner />);
    await act(async () => setFault('db-write', 'on'));

    await act(async () => clearFaults());

    expect(screen.queryByText(/Fault injection on/)).toBeNull();
  });

  it('never takes a touch, so it cannot get between you and the screen under it', async () => {
    await render(<FaultBanner />);
    await act(async () => setFault('db-write', 'on'));

    expect(screen.getByTestId('fault-banner').props.pointerEvents).toBe('none');
  });

  it('sits below the status bar', async () => {
    await render(<FaultBanner />);
    await act(async () => setFault('db-write', 'on'));

    const style = StyleSheet.flatten(screen.getByTestId('fault-banner').props.style) as { top: number };
    // The safe-area top is 47 here, and the strip clears it.
    expect(style.top).toBeGreaterThan(47);
  });
});

describe('FaultCrash', () => {
  const Wrapped = () => (
    <ErrorBoundary>
      <FaultCrash />
      <Text>the app</Text>
    </ErrorBoundary>
  );

  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('renders nothing, and leaves the app alone, while it is off', async () => {
    await render(<Wrapped />);

    expect(screen.getByText('the app')).toBeTruthy();
  });

  it('takes the screen down, through the same boundary a real crash would reach', async () => {
    await render(<Wrapped />);

    await act(async () => setFault('render-crash', 'on'));

    expect(screen.getByText('Something went wrong')).toBeTruthy();
    expect(screen.queryByText('the app')).toBeNull();
  });

  it('puts itself away as it crashes, so Try Again can succeed', async () => {
    // Left armed, Try Again would crash straight back, and with the app down there is no
    // menu left to turn it off.
    await render(<Wrapped />);
    await act(async () => setFault('render-crash', 'on'));

    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(getFault('render-crash')).toBe('off');

    await fireEvent.press(screen.getByLabelText('Try Again'));
    expect(screen.getByText('the app')).toBeTruthy();
  });

  it('crashes the first time it is mounted if it was armed before', async () => {
    setFault('render-crash', 'on');
    await render(<Wrapped />);

    expect(screen.getByText('Something went wrong')).toBeTruthy();
  });
});
