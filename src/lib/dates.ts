import { format } from 'date-fns';

export function toDateKey(date: Date): string {
  return format(date, 'yyyy-MM-dd');
}

/**
 * "Aug 3", optionally "Mon, Aug 3" or "Aug 3, 2026", for a `yyyy-MM-dd` day.
 *
 * Built from the calendar day in UTC, not from local midnight: in a timezone that skipped the day
 * (Samoa on 30 December 2011) midnight does not exist, and a label made from it names the next day.
 */
export function formatDay(date: string, opts: { weekday?: boolean; year?: boolean } = {}): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-US', {
    ...(opts.weekday && { weekday: 'short' }),
    month: 'short',
    day: 'numeric',
    ...(opts.year && { year: 'numeric' }),
    timeZone: 'UTC',
  });
}
