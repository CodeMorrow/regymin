import { withDecimalPoint } from '@/lib/measure';

/**
 * Reads a run duration typed as "29:42", "1:05:30", or a bare number of minutes.
 *
 * A bare number means minutes, not seconds. Typing "30" for a half-hour run is the obvious
 * thing to do, and reading it as thirty seconds would record a pace around 30 seconds a
 * mile -- wrong in a way that looks like a number rather than an error.
 */
export function parseDurationInput(raw: string): number | null {
  const text = withDecimalPoint(raw);
  if (text === '') return null;

  if (!text.includes(':')) {
    const minutes = Number(text);
    if (!Number.isFinite(minutes) || minutes < 0) return null;
    return Math.round(minutes * 60);
  }

  const parts = text.split(':');
  if (parts.length > 3) return null;
  const numbers = parts.map((part) => Number(part.trim()));
  if (numbers.some((n) => !Number.isInteger(n) || n < 0)) return null;
  // Every field but the first is a sixtieth of the one before it, so 5:75 is not a time.
  // Accepting it would silently mean 6:15.
  if (numbers.slice(1).some((n) => n > 59)) return null;

  return numbers.reduce((total, n) => total * 60 + n, 0);
}

/** The inverse, for showing a stored duration back in the field it was typed into. */
export function formatDuration(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '';
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  const mm = hours > 0 ? String(minutes).padStart(2, '0') : String(minutes);
  return `${hours > 0 ? `${hours}:` : ''}${mm}:${String(secs).padStart(2, '0')}`;
}

/**
 * Minutes per mile, as a clock string, or null when there is nothing to divide.
 *
 * Derived rather than stored, like the calorie targets: a saved pace could disagree with
 * the distance and time it came from, and there would be no way to tell which was right.
 */
export function runPace(distanceMi: number | null, durationSec: number | null): string | null {
  if (distanceMi == null || durationSec == null) return null;
  if (!(distanceMi > 0) || !(durationSec > 0)) return null;
  // Rounded to whole seconds *before* splitting, so 599.7s becomes 10:00 rather than the
  // 9:60 you get from rounding the seconds independently of the minutes.
  const secondsPerMile = Math.round(durationSec / distanceMi);
  const minutes = Math.floor(secondsPerMile / 60);
  const seconds = secondsPerMile % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')} /mi`;
}
