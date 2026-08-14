import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { SQLiteProvider } from 'expo-sqlite';
import { useColorScheme } from 'react-native';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import { ErrorBoundary } from '@/components/error-boundary';
import { DB_NAME, migrateDbIfNeeded } from '@/db/schema';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const colorScheme = useColorScheme();
  return (
    <ErrorBoundary>
      <SQLiteProvider databaseName={DB_NAME} onInit={migrateDbIfNeeded}>
        <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
          <AnimatedSplashOverlay />
          {/* A Stack at the root with the tabs as one of its screens. Detail screens sit
              alongside `(tabs)` and push over the whole tab bar -- the documented way to
              reach a screen that is not a tab. */}
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="(tabs)" />
            {/* The detail screens, and the only ones with a native header: each needs the
                back button, and each takes its title from what you opened. */}
            <Stack.Screen name="exercise" options={{ headerShown: true, headerBackTitle: 'Back' }} />
            <Stack.Screen name="finisher" options={{ headerShown: true, headerBackTitle: 'Back' }} />
          </Stack>
        </ThemeProvider>
      </SQLiteProvider>
    </ErrorBoundary>
  );
}
