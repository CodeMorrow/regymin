import { useEffect, useRef, useState } from 'react';

/**
 * Keeps a screen's date on today across midnight, without throwing away what you typed.
 *
 * Log and Lifting stay mounted overnight with their date seeded from today once, so a weigh-in
 * typed the next morning was saved over yesterday. When `today` moves on while the screen is on
 * the day that just ended: with nothing unsaved it follows to the new day; with something typed it
 * stays put and returns true, so the screen can say it is not on today. A day you stepped or
 * linked to is never moved.
 */
export function useFollowToday(
  date: string,
  today: string,
  isDirty: () => boolean,
  setDate: (next: string) => void
): boolean {
  const seen = useRef(today);
  /** The day that ended under unsaved input, while the screen is still on it. */
  const [leftOn, setLeftOn] = useState<string | null>(null);

  // Once you move off the day the note is about, it has said its piece; coming back is a choice.
  // Reset during render, React's pattern for state that follows a prop.
  if (leftOn !== null && date !== leftOn) setLeftOn(null);

  useEffect(() => {
    const was = seen.current;
    seen.current = today;
    if (was === today || date !== was) return;
    if (isDirty()) setLeftOn(was);
    else setDate(today);
  }, [today, date, isDirty, setDate]);

  return leftOn === date;
}
