import { Stack } from 'expo-router';

/** A stack inside the Settings tab, so the tab bar stays while a sub-screen is open. */
export default function SettingsLayout() {
  return (
    <Stack screenOptions={{ headerBackTitle: 'Back', headerTransparent: false }}>
      <Stack.Screen name="index" options={{ headerShown: false, title: 'Settings' }} />
      <Stack.Screen name="body" options={{ title: 'Body and targets' }} />
      <Stack.Screen name="schedule" options={{ title: 'Schedule' }} />
      <Stack.Screen name="program" options={{ title: 'Program and kit' }} />
      <Stack.Screen name="reminders" options={{ title: 'Reminders and Health' }} />
      <Stack.Screen name="backup" options={{ title: 'Backup and export' }} />
    </Stack>
  );
}
