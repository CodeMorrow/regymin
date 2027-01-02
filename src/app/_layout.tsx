import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { SQLiteDatabase, SQLiteProvider } from 'expo-sqlite';
import { useColorScheme } from 'react-native';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import { ErrorBoundary } from '@/components/error-boundary';
import { ReminderKeeper } from '@/components/reminder-keeper';
import { WaterResponder } from '@/components/water-responder';
import { DB_NAME, initDatabase } from '@/db/schema';
import { installDbFaults } from '@/dev/db-faults';
import { isFaultMenuEnabled } from '@/dev/faults';
import { FaultBanner, FaultCrash } from '@/dev/fault-ui';

SplashScreen.preventAutoHideAsync();

// Only in a build made with the developer menu: development, or a release built with
// EXPO_PUBLIC_FAULT_MENU=1 (the `preview` profile). Anywhere else the database is untouched.
if (isFaultMenuEnabled()) installDbFaults(SQLiteDatabase);

export default function RootLayout() {
  const colorScheme = useColorScheme();
  const faultMenu = isFaultMenuEnabled();
  return (
    <ErrorBoundary>
      {faultMenu ? <FaultCrash /> : null}
      <SQLiteProvider databaseName={DB_NAME} onInit={initDatabase}>
        <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
          <AnimatedSplashOverlay />
          <ReminderKeeper />
          <WaterResponder />
          {/* A Stack at the root with the tabs as one of its screens. Detail screens sit
              alongside `(tabs)` and push over the whole tab bar -- the documented way to
              reach a screen that is not a tab. */}
          {/* SDK 58 makes iOS 26 headers transparent, and content then starts underneath them. */}
          <Stack screenOptions={{ headerShown: false, headerTransparent: false }}>
            <Stack.Screen name="(tabs)" />
            {/* The detail screens, and the only ones with a native header: each needs the
                back button, and each takes its title from what you opened. */}
            <Stack.Screen name="exercise" options={{ headerShown: true, headerBackTitle: 'Back' }} />
            <Stack.Screen name="review" options={{ headerShown: true, headerBackTitle: 'Back' }} />
            <Stack.Screen name="finisher" options={{ headerShown: true, headerBackTitle: 'Back' }} />
          </Stack>
          {faultMenu ? <FaultBanner /> : null}
        </ThemeProvider>
      </SQLiteProvider>
    </ErrorBoundary>
  );
}
