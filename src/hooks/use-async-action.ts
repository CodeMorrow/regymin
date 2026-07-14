import { useCallback, useState } from 'react';
import { Alert } from 'react-native';

/** Wraps an async write action with a shared busy flag and consistent error handling.
 *  Extracted after the same try/await/catch(console.error+Alert)/finally shape was
 *  independently copy-pasted at four call sites across log.tsx, lifting.tsx, and
 *  settings.tsx (settings.tsx's Save and Reset intentionally share one instance so
 *  they can't run concurrently). */
export function useAsyncAction() {
  const [isBusy, setIsBusy] = useState(false);

  const run = useCallback(async (task: () => Promise<void>, errorTitle: string, errorMessage: string) => {
    setIsBusy(true);
    try {
      await task();
    } catch (error) {
      console.error(`${errorTitle}:`, error);
      Alert.alert(errorTitle, errorMessage);
    } finally {
      setIsBusy(false);
    }
  }, []);

  return { isBusy, run };
}
