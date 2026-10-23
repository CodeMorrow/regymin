import { Component, type ErrorInfo, type ReactNode } from 'react';
import * as SplashScreen from 'expo-splash-screen';
import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/button';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Catches errors from providers rendered below it (notably SQLiteProvider's DB-init
 * failure, which otherwise rethrows during render with nothing to catch it) and shows
 * a plain fallback instead of a hard crash with the splash screen stuck on screen.
 * "Try Again" just remounts the children. That is safe when it is the migration that
 * failed, because each step of migrateDbIfNeeded is atomic with the version it ends on: a
 * failed step leaves the database exactly as it was. So a transient failure (lock
 * contention, first-launch timing) can succeed on retry, and one that cannot fails the
 * same way again without having damaged anything.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ErrorBoundary caught:', error, info.componentStack);
    SplashScreen.hideAsync().catch(() => {});
  }

  handleRetry = () => {
    this.setState({ error: null });
  };

  render() {
    if (this.state.error) {
      return (
        <ThemedView style={styles.container}>
          <SafeAreaView style={styles.safeArea}>
            <ThemedText type="subtitle" style={styles.title}>
              Something went wrong
            </ThemedText>
            <ThemedText themeColor="textSecondary" style={styles.message}>
              Regymin couldn&apos;t load your data.
            </ThemedText>
            {this.state.error.message ? (
              // What actually failed, small and plain, so it can be reported. The message is for a
              // person trying to work out what happened, and says nothing a user needs to act on.
              <ThemedText type="small" themeColor="textMuted" style={styles.message} testID="error-detail" numberOfLines={6} selectable>
                {this.state.error.message}
              </ThemedText>
            ) : null}
            <Button label="Try Again" onPress={this.handleRetry} />
          </SafeAreaView>
        </ThemedView>
      );
    }

    return this.props.children;
  }
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.four,
    gap: Spacing.two,
  },
  title: { textAlign: 'center' },
  message: { textAlign: 'center' },
});
