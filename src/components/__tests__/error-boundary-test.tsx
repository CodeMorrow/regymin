import { fireEvent, render, screen } from '@testing-library/react-native';
import * as SplashScreen from 'expo-splash-screen';
import { Text } from 'react-native';

import { ErrorBoundary } from '@/components/error-boundary';

/**
 * The last line of defence: what the app shows when something below the root throws, most
 * often the database failing to open. The failure it exists to prevent is a splash screen
 * that never goes away over an app that is not coming.
 */

jest.mock('expo-splash-screen', () => ({ hideAsync: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: unknown }) => children,
}));

const hideAsync = SplashScreen.hideAsync as jest.Mock;

/** Throws while `state.broken` is set, so a test can fix it before pressing Try Again. */
const state = { broken: true };
function Fragile() {
  if (state.broken) throw new Error('database failed to open');
  return <Text>the app</Text>;
}

beforeEach(() => {
  jest.clearAllMocks();
  state.broken = true;
  hideAsync.mockResolvedValue(undefined);
  // React logs every caught render error, and the boundary logs its own.
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('ErrorBoundary', () => {
  it('renders its children when nothing is wrong', async () => {
    state.broken = false;
    await render(
      <ErrorBoundary>
        <Fragile />
      </ErrorBoundary>
    );

    expect(screen.getByText('the app')).toBeTruthy();
    expect(screen.queryByText('Something went wrong')).toBeNull();
  });

  it('shows a plain fallback instead of crashing when a child throws', async () => {
    await render(
      <ErrorBoundary>
        <Fragile />
      </ErrorBoundary>
    );

    expect(screen.getByText('Something went wrong')).toBeTruthy();
    expect(screen.getByText(/couldn.t load your data/)).toBeTruthy();
    expect(screen.queryByText('the app')).toBeNull();
  });

  it('says what went wrong, so it can be reported, under the plain message', async () => {
    await render(
      <ErrorBoundary>
        <Fragile />
      </ErrorBoundary>
    );

    expect(screen.getByText('database failed to open')).toBeTruthy();
  });

  it('keeps a long error from pushing Try Again off the screen, and lets it be copied', async () => {
    function Wordy(): never {
      throw new Error('boom '.repeat(300));
    }
    await render(
      <ErrorBoundary>
        <Wordy />
      </ErrorBoundary>
    );

    const detail = screen.getByTestId('error-detail');
    expect(detail.props.numberOfLines).toBe(6);
    expect(detail.props.selectable).toBe(true);
    expect(screen.getByLabelText('Try Again')).toBeTruthy();
  });

  it('says nothing technical when the error has no message', async () => {
    function Silent(): never {
      throw new Error('');
    }
    await render(
      <ErrorBoundary>
        <Silent />
      </ErrorBoundary>
    );

    expect(screen.getByText('Something went wrong')).toBeTruthy();
    expect(screen.queryByTestId('error-detail')).toBeNull();
  });

  it('hides the splash screen, which would otherwise stay up over the fallback forever', async () => {
    await render(
      <ErrorBoundary>
        <Fragile />
      </ErrorBoundary>
    );

    expect(hideAsync).toHaveBeenCalledTimes(1);
  });

  it('survives the splash screen refusing to hide', async () => {
    hideAsync.mockRejectedValue(new Error('already hidden'));
    await render(
      <ErrorBoundary>
        <Fragile />
      </ErrorBoundary>
    );

    expect(screen.getByText('Something went wrong')).toBeTruthy();
  });

  it('logs what it caught, so the failure is not lost', async () => {
    await render(
      <ErrorBoundary>
        <Fragile />
      </ErrorBoundary>
    );

    expect(console.error).toHaveBeenCalledWith('ErrorBoundary caught:', expect.any(Error), expect.any(String));
  });

  it('mounts the children again on Try Again, which succeeds if the cause was transient', async () => {
    await render(
      <ErrorBoundary>
        <Fragile />
      </ErrorBoundary>
    );

    state.broken = false;
    await fireEvent.press(screen.getByLabelText('Try Again'));

    expect(screen.getByText('the app')).toBeTruthy();
    expect(screen.queryByText('Something went wrong')).toBeNull();
  });

  it('shows the fallback again when Try Again fails again', async () => {
    await render(
      <ErrorBoundary>
        <Fragile />
      </ErrorBoundary>
    );

    await fireEvent.press(screen.getByLabelText('Try Again'));

    expect(screen.getByText('Something went wrong')).toBeTruthy();
    expect(screen.getByLabelText('Try Again')).toBeTruthy();
  });
});
