import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { toDateKey } from '@/lib/calculations';

/**
 * Today's date key, kept current across midnight.
 *
 * Every screen used to compute this with a bare `toDateKey(new Date())` during render, and
 * nothing re-renders at midnight. A phone left on the dashboard overnight kept yesterday's
 * window, and the date stepper kept calling yesterday "Today" -- so an app opened before
 * midnight and saved after it wrote to the wrong day while the header said otherwise.
 *
 * Foreground is the moment that matters: the phone was almost certainly asleep for the
 * rollover, and coming back to the app is when the wrong date would be believed. A timer
 * ticking to the next midnight would also work and would cost a wakeup a day to fix a case
 * that only exists while nobody is looking.
 */
export function useToday(): string {
  const [today, setToday] = useState(() => toDateKey(new Date()));

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      // Set through a callback rather than compared outside: identical strings bail out of
      // the render, so there is no cost to checking on every foreground.
      setToday((current) => {
        const now = toDateKey(new Date());
        return now === current ? current : now;
      });
    });
    return () => subscription.remove();
  }, []);

  return today;
}
