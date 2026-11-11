import { parseISO } from 'date-fns';

import { EXTRA_PROGRAMS, PROGRAMS, RETIRED_PROGRAMS, type ScheduledProgram } from '@/constants/exercises';

/** A scheduled run. A workout type like the lifting programs, not an extra: it counts
 *  toward the week the same way a lift does. */
export const RUN_LABEL = 'Run';

/** Shown on a day you did not schedule. */
export const REST_LABEL = 'Rest/Walk';
/** Sunday's default when it is not a training day -- kept from the original split. */
export const GOLF_LABEL = 'Golf/Rest';

/** Mon-first, because the whole app treats Monday as the start of the week (see
 *  weeklySummaryForDate). JS numbers Sunday 0, which left alone would make Sunday the
 *  first training day of the week and shift every program assignment by one. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Mon/Wed/Fri -- three sessions, which is what the TDEE multiplier already assumes. */
export const DEFAULT_TRAINING_DAYS = [1, 3, 5];

/** A sensible spread for a given number of training days, used to seed the picker. The
 *  days are yours to change afterwards; this only decides where the picker starts. */
export function suggestedTrainingDays(count: number): number[] {
  const spreads: Record<number, number[]> = {
    1: [3],
    2: [1, 4],
    3: [1, 3, 5],
    4: [1, 2, 4, 5],
    5: [1, 2, 3, 4, 5],
    6: [1, 2, 3, 4, 5, 6],
    7: [0, 1, 2, 3, 4, 5, 6],
  };
  return spreads[Math.min(7, Math.max(1, Math.round(count)))];
}

/** Weekday numbers in Mon-first order, deduplicated -- the canonical shape everything
 *  downstream expects, regardless of the order they were picked or stored in. */
function orderTrainingDays(days: readonly number[]): number[] {
  return WEEK_ORDER.filter((d) => days.includes(d));
}

/** Serializes a weekday set for storage. Weekday numbers, Mon-first, comma separated --
 *  readable in the database and in a CSV export, unlike a bitmask. Shared by both
 *  schedules; only the parsing differs between them. */
export function serializeWeekdays(days: readonly number[]): string {
  return orderTrainingDays(days).join(',');
}

export const serializeTrainingDays = serializeWeekdays;

/**
 * Parses the `run_days` column.
 *
 * Identical to `parseTrainingDays` except in the one way that matters: an empty result
 * stays empty. Not running at all is an ordinary answer, so falling back to a default the
 * way the training schedule does would invent runs for someone who never asked for one,
 * and make every past week read as incomplete.
 */
export function parseRunDays(stored: string | null): number[] {
  return orderTrainingDays([...new Set(parseWeekdayList(stored))]);
}

/** Parses the stored column. Anything that would leave no training days at all falls back
 *  to the default: the schedule runs 1-7 days, so an empty week is not a choice you can
 *  make, and treating a corrupt value as "never train" would quietly make every week
 *  0 of 0 and the Training non-negotiable meaningless. */
export function parseTrainingDays(stored: string | null): number[] {
  const ordered = orderTrainingDays([...new Set(parseWeekdayList(stored))]);
  return ordered.length > 0 ? ordered : DEFAULT_TRAINING_DAYS;
}

/** The shared half: valid weekday numbers, in the order they were stored. */
function parseWeekdayList(stored: string | null): number[] {
  return (stored ?? '')
    .split(',')
    // Empty parts are dropped before Number(), because Number('') is 0 -- a valid weekday.
    // Without this an empty column parsed as "train on Sunday" rather than falling back.
    .filter((part) => part.trim() !== '')
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
}

/**
 * The program scheduled for a date, or null when it is not a training day.
 *
 * Programs are dealt out across the chosen days in week order and cycle once they run out,
 * so training five days a week runs Full Body / Posterior / Push/Pull / Full Body / Posterior.
 */
export function programForDate(date: string, trainingDays: readonly number[]): ScheduledProgram | null {
  const ordered = orderTrainingDays(trainingDays);
  const index = ordered.indexOf(parseISO(date).getDay());
  if (index === -1) return null;
  return PROGRAMS[index % PROGRAMS.length];
}

/** The Log screen's workout label for a date: the scheduled program, or a rest label.
 *  Only ever a default -- the label is editable per entry, and logging a session on an
 *  unscheduled day is normal rather than exceptional. */
export function workoutTypeForDate(
  date: string,
  trainingDays: readonly number[],
  runDays: readonly number[] = []
): string {
  // The lift wins a day that is both. Only one workout type fits on a daily entry, and the
  // lift is the one with a program behind it. Editable either way, so this is a default.
  const program = programForDate(date, trainingDays);
  if (program) return program;
  if (runDays.includes(parseISO(date).getDay())) return RUN_LABEL;
  return parseISO(date).getDay() === 0 ? GOLF_LABEL : REST_LABEL;
}

/** Mon-first, matching how the rest of the app counts a week. Indexed by JS weekday, so
 *  Sunday is 0 and sorts last through WEEK_ORDER. */
const WEEKDAY_NAMES: Record<number, string> = {
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
  0: 'Sun',
};

/** "Mon, Wed, Fri" from the stored weekday numbers, in week order rather than the order
 *  they happen to be stored in. */
export function weekdayNames(days: readonly number[]): string {
  return orderTrainingDays(days)
    .map((day) => WEEKDAY_NAMES[day])
    .filter(Boolean)
    .join(', ');
}

/**
 * The training plan said back to you: which days, at what time, in what place.
 *
 * This is an implementation intention, which is a specific and well-evidenced thing rather
 * than a nicety: deciding *when* and *where* in advance is among the cheapest interventions
 * in the behavioural literature, and the app knew the days and had never asked the rest.
 *
 * Null until there is something to say. A line reading "Mon, Wed, Fri" on its own is the
 * schedule, which is already visible everywhere else -- the point here is the time and the
 * place, so without either of those there is no intention to restate.
 */
export function describeIntention(input: {
  trainingDays: readonly number[];
  trainingTime: string | null;
  trainingPlace: string | null;
}): string | null {
  const time = input.trainingTime?.trim();
  const place = input.trainingPlace?.trim();
  if (!time && !place) return null;
  const days = weekdayNames(input.trainingDays);
  if (!days) return null;
  return [days, time ? `at ${time}` : null, place ? `in ${place}` : null].filter(Boolean).join(', ');
}

/**
 * How many sessions a week is planned to hold.
 *
 * A union, not a sum: one daily entry per date carries one workout type, so a day you both
 * lift and run can only ever be logged as one session. Counting it twice would make a
 * perfectly adherent week read as 4 of 5 forever.
 */
export function plannedSessionDays(trainingDays: readonly number[], runDays: readonly number[]): number {
  return new Set([...trainingDays, ...runDays]).size;
}

/**
 * True for anything that counts as a training session.
 *
 * Includes the retired upper/lower names, so past weeks keep the completion they were
 * logged with. Deliberately excludes the extra programs: ten minutes of mobility is not one
 * of your three training days, and counting it would let a Tuesday stretch read as 4 of 3
 * and make the Training non-negotiable stop meaning anything.
 */
export function isTrainingProgram(label: string | null): boolean {
  if (label == null) return false;
  if (label === RUN_LABEL) return true;
  return (PROGRAMS as readonly string[]).includes(label) || (RETIRED_PROGRAMS as readonly string[]).includes(label);
}

/** Every label the Log screen offers. Extras sit after the scheduled programs and before
 *  the rest days -- pickable any day, never assigned to one. */
export const WORKOUT_TYPE_OPTIONS: readonly string[] = [
  ...PROGRAMS,
  RUN_LABEL,
  ...EXTRA_PROGRAMS,
  REST_LABEL,
  GOLF_LABEL,
];

/** The 1-5 subjective energy/mood scale, as display strings (the Log screen renders them
 *  as a segmented control rather than a free-text field, so the domain stays 1-5). */
export const ENERGY_RATING_OPTIONS: readonly string[] = ['1', '2', '3', '4', '5'];

/** The 1-5 subjective sleep-quality scale, rendered as a segmented control like energy.
 *  Separate from sleepHours on purpose -- a watch can report how long you were asleep, but
 *  only you can say whether it was any good. */
export const SLEEP_QUALITY_OPTIONS: readonly string[] = ['1', '2', '3', '4', '5'];
