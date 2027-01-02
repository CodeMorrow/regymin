import { StyleSheet } from 'react-native';

import { Button } from '@/components/button';
import { Card } from '@/components/card';
import { StatusText } from '@/components/status-text';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';

interface LoadFailureProps {
  /** What failed to load, as a noun phrase: "this day", "your settings". */
  what: string;
  /** Whether the screen has paused saving because of it. A failed load leaves the form
   *  blank or stale, and a save from there would write that over what is really stored. */
  savingPaused?: boolean;
  onRetry: () => void;
}

/**
 * Shown in place of an empty screen when a read from the database failed.
 *
 * A failed load used to look exactly like having no data, which is the one thing it must
 * not look like: an empty form with Save enabled invites you to log over a day that is
 * really there. Saying so plainly, and offering the retry, is the honest version.
 */
export function LoadFailure({ what, savingPaused = true, onRetry }: LoadFailureProps) {
  return (
    <Card style={styles.card}>
      <StatusText type="defaultBold">{`Couldn't load ${what}`}</StatusText>
      <ThemedText type="small" themeColor="textSecondary">
        {savingPaused
          ? 'What you see here is not what is stored, so saving is paused until it loads.'
          : 'Nothing was changed.'}
      </ThemedText>
      <Button label="Try again" onPress={onRetry} variant="secondary" />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two },
});
