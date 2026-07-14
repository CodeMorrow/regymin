import { useSyncExternalStore } from 'react';
import { Appearance } from 'react-native';

function subscribe(callback: () => void) {
  const sub = Appearance.addChangeListener(callback);
  return () => sub.remove();
}

/**
 * To support static rendering, this value needs to be re-calculated on the client side for web.
 * useSyncExternalStore's getServerSnapshot lets us report 'light' during SSR and the real
 * scheme once hydrated, without an effect+setState render cascade.
 */
export function useColorScheme() {
  return useSyncExternalStore(
    subscribe,
    () => Appearance.getColorScheme(),
    () => 'light'
  );
}
