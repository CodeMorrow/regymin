import { isValid, parseISO } from 'date-fns';

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
/** The earliest day the app takes, from a link, a restore or the date stepper. */
export const EARLIEST_DAY = '1900-01-01';

/**
 * The day a link names, or null if it does not name one a screen can show.
 *
 * Links come from outside the screen, and a `date` that is not a real day would be saved as a day
 * with that name. Only the shape and the calendar are checked, not whether the day has come: a day
 * logged in another timezone can be ahead of local today, History lists it, and its Edit button
 * has to be able to open it.
 *
 * Not typed as a string, because a repeated query parameter arrives as an array whatever the hook
 * says, and a one-element array passes the pattern and then fails in `parseISO`.
 */
export function linkedDay(param: unknown): string | null {
  if (typeof param !== 'string' || !DATE_KEY.test(param)) return null;
  // `parseISO` refuses a day that does not exist (February 30th); the pattern above refuses the
  // other forms it accepts, a time on the end or no dashes, which are not keys the database holds.
  // Not before 1900: a year-zero date is a typo or a corrupt row, not a day anyone logged. The floor is
  // far below anything a phone clock gives (a reset clock logs 1970-01-01, or 1969-12-31 west of
  // Greenwich), because the app writes whatever its clock says and a restore must take back what it wrote.
  return isValid(parseISO(param)) && param >= EARLIEST_DAY ? param : null;
}
